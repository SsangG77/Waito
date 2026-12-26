import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// ESM 에는 __dirname 이 없으므로 import.meta.url 로 대체
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    db = new Database(path.join(process.cwd(), 'waito.db'));
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

export function initDb(): void {
  const database = getDb();
  const migrationPath = path.join(__dirname, 'migrations', '001_initial.sql');
  const migration = fs.readFileSync(migrationPath, 'utf-8');
  database.exec(migration);
  runColumnMigrations(database);
  runIndexMigrations(database);
}

// tracking_events 중복 1회 정리 — (tracking_id, event_time, description) 그룹당 최소 id만 남김.
export const TRACKING_EVENTS_DEDUP_SQL = `
  DELETE FROM tracking_events
  WHERE id NOT IN (
    SELECT MIN(id) FROM tracking_events
    GROUP BY tracking_id, event_time, description
  )
`;

// 같은 이벤트 재삽입을 막는 UNIQUE 인덱스. 이게 있어야 코드의 INSERT OR IGNORE 가 실제로 중복을 무시한다.
export const TRACKING_EVENTS_UNIQUE_INDEX_SQL =
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_tracking_events_unique ' +
  'ON tracking_events(tracking_id, event_time, description)';

/**
 * 멱등 인덱스 마이그레이션.
 * tracking_events 에 UNIQUE 제약이 없어 INSERT OR IGNORE 가 무력화 → 폴링마다 이벤트가 중복 누적됐다.
 * 기존 중복을 한 번 정리한 뒤 유니크 인덱스를 만들어 근본 차단한다.
 */
function runIndexMigrations(database: Database.Database): void {
  database.exec(TRACKING_EVENTS_DEDUP_SQL);
  database.exec(TRACKING_EVENTS_UNIQUE_INDEX_SQL);
}

/**
 * 기존 DB에도 안전하게 적용되는 멱등 컬럼 추가.
 * (별도 마이그레이션 러너가 없으므로 PRAGMA로 컬럼 존재를 확인하고 ADD COLUMN)
 */
function runColumnMigrations(database: Database.Database): void {
  addColumnIfMissing(database, 'devices', 'push_to_start_token', 'TEXT');
  addColumnIfMissing(database, 'devices', 'truck_config', 'TEXT');
  addColumnIfMissing(database, 'trackings', 'live_activity_started_at', 'TEXT');
  addColumnIfMissing(database, 'trackings', 'memo', 'TEXT');
  // 디바이스별 배송완료 누적 카운트 (트럭 부품 해제 보상용). 토큰은 클라 Keychain 에 영속.
  addColumnIfMissing(database, 'devices', 'delivered_count', 'INTEGER DEFAULT 0');
  // 포인트로 해제한 부품 목록(JSON 배열). 잔여 포인트 = delivered_count + ad_reward_points - 해제수 * 비용
  addColumnIfMissing(database, 'devices', 'unlocked_parts', 'TEXT');
  // 광고 보고 받은 포인트 누적 + 하루 상한 계산용(한국 날짜, 그날 받은 횟수)
  addColumnIfMissing(database, 'devices', 'ad_reward_points', 'INTEGER DEFAULT 0');
  addColumnIfMissing(database, 'devices', 'ad_reward_date', 'TEXT');
  addColumnIfMissing(database, 'devices', 'ad_reward_today', 'INTEGER DEFAULT 0');
  // 표준 원격알림(일반 배너)용 APNs device token. Live Activity 토큰과 별개.
  addColumnIfMissing(database, 'devices', 'apns_token', 'TEXT');
  // 디바이스당 단일 Live Activity 의 갱신(update) 토큰 — 어느 택배가 바뀌든 이 토큰으로 전체 items 갱신.
  addColumnIfMissing(database, 'devices', 'live_activity_push_token', 'TEXT');
  // 그 LA 에 현재 담긴 택배 id 목록(JSON 배열, 순서 보존). iOS 가 동기화 → 서버가 전체 items 재구성에 사용.
  addColumnIfMissing(database, 'devices', 'la_tracking_ids', 'TEXT');
  // LA 가 마지막으로 (재)시작된 시각 — Apple 8시간 한도 만료를 추정해 keep-alive 로 되살리는 근거.
  // 갱신 시점: 앱이 update 토큰을 등록할 때 / 서버 push-to-start 성공 시.
  addColumnIfMissing(database, 'devices', 'la_started_at', 'TEXT');
  // 해외 배송 세부 구간('customs' = 통관). 국내는 NULL. 한 번 설정되면 서버가 지우지 않는다.
  addColumnIfMissing(database, 'trackings', 'sub_stage', 'TEXT');
  // 이벤트 좌표 — 17TRACK(해외)이 준 값만 저장. 국내는 NULL 이고 허브 대응표에서 채워 내려준다.
  addColumnIfMissing(database, 'tracking_events', 'lat', 'REAL');
  addColumnIfMissing(database, 'tracking_events', 'lon', 'REAL');
  // 조회 안 되는 번호의 5분 조회를 멈춘 시각(NULL = 정상 조회 대상). 다시 조회되면 NULL 로 돌아감.
  addColumnIfMissing(database, 'trackings', 'polling_stopped_at', 'TEXT');
  // 모든 택배사에 다시 조회한 시각 — 번호당 1번만(17TRACK 은 새 번호 등록마다 1건 차감).
  addColumnIfMissing(database, 'trackings', 'redetect_done_at', 'TEXT');
  // 다시 조회로 찾은 다른 택배사 id. 서버가 바꾸지 않고 앱이 사용자에게 바꿀지 묻는다.
  addColumnIfMissing(database, 'trackings', 'suggested_carrier_id', 'TEXT');
  // Live Activity 에 마지막으로 보낸 갱신 멈춤 일수(NULL = 정상). 값이 달라질 때만 다시 보낸다.
  addColumnIfMissing(database, 'trackings', 'stalled_days_sent', 'INTEGER');
  // 갱신 멈춤 알림을 보낸 기준 기록 시각(last_event_time). 같은 멈춤에 알림을 1번만 보내는 근거.
  addColumnIfMissing(database, 'trackings', 'stalled_alert_event', 'TEXT');
}

function addColumnIfMissing(
  database: Database.Database,
  table: string,
  column: string,
  type: string,
): void {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some(c => c.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
