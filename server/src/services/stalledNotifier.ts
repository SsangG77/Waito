import { getDb } from '../db/database.js';
import { CARRIERS } from '../types/delivery.js';
import { isQuietHoursKST, refreshLiveActivity, sendStalledAlert } from './pushService.js';
import { stalledDays, stalledThresholdDays, type StalledInput } from './stalledRule.js';

/**
 * 멈춘 지 (기준 + 이 일수) 이상 지난 택배에는 알림을 보내지 않는다.
 * 이 기능을 처음 배포한 날이나 오래 멈춘 번호를 새로 등록했을 때 뒤늦은 알림이 몰리는 것을 막는다.
 * 2일은 심야 보류와 잠깐의 전송 실패를 넘기기 위한 여유.
 */
const ALERT_WINDOW_DAYS = 2;

interface Row extends StalledInput {
  id: number;
  device_id: number;
  carrier_id: string;
  stalled_days_sent: number | null;
  stalled_alert_event: string | null;
}

/**
 * 갱신이 멈춘 택배를 찾아 앱 밖에 알린다. 5분 조회가 끝날 때마다 실행한다.
 * - 알림은 멈춤 1번에 1개. 어느 기록에서 멈췄는지(last_event_time)를 남겨 중복을 막는다.
 * - Live Activity 는 일수가 바뀌거나 다시 움직였을 때만 소리 없이 갱신한다.
 */
export async function notifyStalledTrackings(nowMs = Date.now()): Promise<void> {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, device_id, carrier_id, current_status, last_event_time, last_polled_at, polling_stopped_at,
           stalled_days_sent, stalled_alert_event
    FROM trackings WHERE delivered_at IS NULL
  `).all() as Row[];

  const changedByDevice = new Map<number, Array<{ id: number; days: number | null }>>();

  for (const row of rows) {
    const isInternational = CARRIERS.find(c => c.id === row.carrier_id)?.international === true;
    const days = stalledDays(row, isInternational, nowMs);

    if (days !== row.stalled_days_sent) {
      const list = changedByDevice.get(row.device_id) ?? [];
      list.push({ id: row.id, days });
      changedByDevice.set(row.device_id, list);
    }

    if (days !== null && row.stalled_alert_event !== row.last_event_time) {
      await alertOnce(row, days, stalledThresholdDays(isInternational), nowMs);
    }
  }

  const markSent = db.prepare('UPDATE trackings SET stalled_days_sent = ? WHERE id = ?');
  for (const [deviceId, changed] of changedByDevice) {
    // 전송에 실패하면 기록하지 않아 다음 주기에 다시 시도한다.
    if (!(await refreshLiveActivity(deviceId, changed.map(c => c.id)))) continue;
    for (const c of changed) markSent.run(c.days, c.id);
  }
}

async function alertOnce(row: Row, days: number, threshold: number, nowMs: number): Promise<void> {
  const isLate = days >= threshold + ALERT_WINDOW_DAYS;
  if (!isLate && isQuietHoursKST(nowMs)) return;   // 아침에 보낸다

  // 먼저 "보냄"을 남겨, 조회가 길어져 두 주기가 겹쳐도 알림이 2번 가지 않게 한다.
  const db = getDb();
  const claimed = db.prepare(
    'UPDATE trackings SET stalled_alert_event = ? WHERE id = ? AND stalled_alert_event IS NOT ?',
  ).run(row.last_event_time, row.id, row.last_event_time).changes > 0;
  if (!claimed || isLate) return;

  if (!(await sendStalledAlert(row.id, days))) {
    db.prepare('UPDATE trackings SET stalled_alert_event = ? WHERE id = ?').run(row.stalled_alert_event, row.id);
  }
}
