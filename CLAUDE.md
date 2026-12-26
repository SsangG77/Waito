# Waito - 프로젝트 컨텍스트

## 앱 개요

**앱 이름**: Waito ("기다려"의 뉘앙스 + Wait + -o)
**플랫폼**: iOS (iPhone 14 Pro 이상, Dynamic Island 탑재 기기)
**핵심 컨셉**: 택배 트럭이 Dynamic Island 테두리를 따라 이동하며 배송 상태를 시각적으로 보여주는 앱

### 타겟 유저 (2026-08 전환)

**해외 배송을 기다리는 사용자** — 특히 해외 거주자·해외직구 이용자.

전환 근거(실사용자 피드백):
- 국내 배송은 대부분 **하루 만에 도착** → "굳이 왜 써야 하는지 모르겠다"는 의견이 다수
- 반면 **해외 거주자들은 배송이 오래 걸려 기다리는 기간이 길고**, 그 구간에서 유용하다는 응답을 받음

즉 앱의 가치는 **기다리는 시간의 길이에 비례**한다. 하루 만에 끝나는 배송에는 트럭을 띄워둘 이유가 약하고,
일주일 이상 걸리는 배송에서 진행 상황이 계속 보이는 것이 실제 효용이 된다.

→ 그래서 **해외 배송 지원을 전제로 설계**한다. 기능·문구·페이월 우선순위 판단 시 이 기준을 따른다.
(기존에 잡았던 "국내 쇼핑 헤비유저" 타겟은 폐기)

⚠️ 해외 택배사 지원 현황은 아래 "택배사 API" 참조 — tracker.delivery 가 DHL·Cainiao·Japan Post 등을 이미 지원하므로
`CARRIERS` 상수 추가만으로 확장 가능(앱 빌드 불필요). FedEx·UPS·USPS 는 미지원이라 별도 검토 필요.

---

## 명령어 (Commands)

### 서버 (`server/`)
```bash
npm run dev      # tsx watch src/index.ts (로컬 개발)
npm run build    # tsc + migrations 복사 → dist/
npm start        # node dist/index.js (운영)
npm test         # vitest run
```
- 포트: 기본 `PORT=3000`, **운영 Vultr 는 3001**(`.env` 로 지정).
- DB: `server/waito.db` (better-sqlite3, `process.cwd()` 기준 — 반드시 `server/` 에서 실행).
- 시크릿: `server/.env` (gitignore). 필요한 키 목록은 `server/.env.example`(`KAKAO_REST_API_KEY` 포함 — 없으면 허브 좌표 변환만 비활성). APNs `.p8` 는 `server/certs/` (gitignore, 서버엔 scp).

### iOS (`ios/Waito/Waito.xcodeproj`)
- scheme: `Waito` (앱), `WaitoWidgetExtension` (Live Activity 위젯)
- 빌드·실행·스크린샷은 **XcodeBuildMCP** 사용(`session_show_defaults` → `build_run_sim`). `xcodebuild` 직접 호출 지양.
- 로컬 StoreKit 테스트: `ios/Waito/Waito.storekit` 을 Xcode 에서 수동 추가 + Scheme 에 지정.
- 버전 상향: `scripts/bump-version.sh` (patch +0.0.1, 앱+위젯 4곳 동시).

### 폴더 구조 주의
이 프로젝트는 전역 iOS 규칙의 `Features/<Feature>/...` 구조가 **아니다** — 앱 규모가 작아
`Views/` · `ViewModels 없음(@Observable Service 가 상태 보유)` · `Services/` · `Models/` 평면 구조.
신규 화면도 이 평면 구조를 따르고, 레이어 금지 패턴(View 에서 네트워크·JSON 직접 호출 금지)만 지킨다.

---

## 핵심 기술 원리

> ⚠️ 아래 "착시 효과"는 **초기 컨셉**이다. 실제 출시 구현은 테두리 순회가 아니라
> **접힌 DI = 진행링 + 트럭 / 펼침·잠금화면 = 고정 5단계 타임라인**(아래 "배송 타임라인" 참조).
> 경로 계산기(`Models/TruckPathCalculator.swift`)는 현재 **어디서도 호출되지 않는 잔존 코드**.

### Dynamic Island 착시 효과 (Pixel Pals 방식)
- Dynamic Island의 검정 하드웨어 컷아웃 + Live Activity의 검정(#000000) 배경이 시각적으로 합쳐지는 착시를 이용
- 실제로 테두리에 그리는 것이 아님 — Apple 공식 API(ActivityKit) 범위 내에서 구현
- 트럭 아이콘이 검정 배경 위에서 움직이면, 테두리 위를 달리는 것처럼 보임

```
실제 구조:
┌────────────────────────────┐  ← Live Activity Expanded View
│        (검정 배경 #000000)  │
│   ╭━━━━━━━━━━━━━━━━━╮      │
│   ┃  [Dynamic Island] ┃  🚚 │  ← 트럭이 테두리 밖에 있는 것처럼 보임
│   ╰━━━━━━━━━━━━━━━━━╯      │
└────────────────────────────┘
```

---

## 배송 단계 → progress (실제, `Models/DeliveryStatus.swift`)

**표시는 고정 5단계**(`collapsedStages`). enum 케이스는 7개지만 `inTransitOut`·`delivering` 은
deprecated(하위호환용)라 앞 단계와 같은 값으로 접힌다.

| 표시 단계 | enum case | progress | collapsedStepIndex |
|---|---|---|---|
| 접수 | `registered` | 0.1 | 0 |
| 집화완료 | `pickedUp` | 0.3 | 1 |
| 간선 | `inTransitIn` (+`inTransitOut`) | 0.5 | 2 |
| 배송출발 | `outForDelivery` (+`delivering`) | 0.7 | 3 |
| 배송완료 | `delivered` | 0.9 | 4 |

- `progress` 는 **게이지·진행링 표시 전용**(5단계 균등). 서버의 전진 판정(`STATUS_T_VALUES`)과 별개.
- 회전각은 enum 프로퍼티가 아니다 — 경로 각도는 `TruckPathCalculator`(현재 미사용)에만 있음.

<details>
<summary>초기 컨셉: DI 외곽선 순회 경로 (미사용 — <code>TruckPathCalculator</code>)</summary>

```
        ④ 상단 직선
    ③╭━━━━━━━━━━━━━━━━━╮⑤
     ┃                 ┃
    ②┃                 ┃⑥
     ┃                 ┃
    ①╰━━━━━━━━━━━━━━━━━╯⑦
        ⑧ 하단 직선
```

시계방향 t(0~1) 정규화 + 구간별 회전각(하단 180° / 좌측 270° / 상단 0° / 우측 90°, 곡선은 선형 보간).
호출부가 없어 화면에는 반영되지 않는다.

</details>

---

## View 레이어 구조

```
Live Activity Expanded View
├── 배경: #000000 (필수 — 착시 효과의 핵심)
├── Layer 1: Dynamic Island 외곽선
│           - 완료 구간: 흰색
│           - 미완료 구간: 회색(opacity 0.3)
├── Layer 2: 트럭 아이콘
│           - t값 기반 x, y 좌표 계산
│           - 이동 방향에 따라 rotation 적용
│           - spring animation으로 이동
└── Layer 3: 보조 텍스트 (선택)
            - "오늘 도착 예정" 등 하단 표시
```

---

## 상태 변경 애니메이션 시퀀스

```
배송 상태 변경 감지
        ↓
① 트럭 현재 위치에서 bounce (제자리 점프)
        ↓
② 경로 따라 다음 t값 위치로 이동 (spring animation)
        ↓
③ 도착 후 살짝 wiggle
        ↓
④ 완료 구간 외곽선 색상 업데이트
```

---

## 프로젝트 구조 (실제)

### iOS (`ios/Waito/Waito/`)
```
├── WaitoApp.swift                      # 진입점
├── ContentView.swift                   # 루트 + 인앱 Dynamic Island 트럭 오버레이 + 토큰 관찰 시작
├── LiveActivity/
│   └── DeliveryAttributes.swift        # ContentState(items + truckConfig), TrackingItemState
├── Views/
│   ├── DeliveryListView.swift          # 택배 목록 + 인라인 추가 폼 + 정렬바 + 액션 버튼
│   ├── TrackingRowView.swift           # 택배 행(가로 진행바/타임라인, 슬라이드 삭제, 확인중 표시)
│   ├── PixelTheme.swift                # 픽셀 공용 컴포넌트(PixelBox/TextField/Button/Toggle/Dropdown/Alert/Confirm)
│   ├── PixelNavBar.swift, SettingsView.swift, PixelExampleView.swift(컴포넌트 데모)
│   ├── PaywallView.swift               # StoreKit SubscriptionStoreView(상품 미등록 시 Unavailable)
│   ├── PlusPaywallView.swift           # 커스텀 풀스크린 페이월(트럭 그리드+혜택+CTA), 잠금 항목 탭 시
│   ├── TruckCustomizeView.swift        # 트럭 꾸미기(잠금 탭 → PlusPaywallView)
│   ├── DeliveryMapView.swift           # 배송 경로 지도(구독 전용): 지나온 지점 도트 + 현재 위치 커스텀 트럭 + 점선 경로
│   ├── NativeAdRowView.swift           # AdMob 네이티브 광고 행(픽셀 상자 + "광고" 배지, NativeAdView UIKit 래핑)
│   ├── BannerAdView.swift              # 빈 화면 하단 적응형 배너(BannerAdSlot)
│   └── TruckDrawing/                    # CatalogTruckView(이미지 기반) 등 트럭 렌더링
│       └── RunningTruckScene.swift      # RunningTruckView: 트럭 바운스+속도선 "달리는" 효과 래퍼(@ViewBuilder), 위젯 타깃 공유 / Color(hex:UInt32)
├── Models/
│   ├── DeliveryStatus.swift            # 배송 단계 enum(String raw) + t값/회전각
│   ├── TruckConfig.swift, TruckConfigStore.swift
│   ├── PixelTruckCatalog.swift         # cab33/body39/wheel32 enum, rawValue=에셋 imageset명, PartTier(free/pointUnlockable/plusOnly)
│   ├── SubscriptionManager.swift       # @Observable, 실구독(entitlement)+디버그언락 결합 → isSubscribed
│   ├── TruckPathCalculator.swift       # (미사용) DI 외곽선 경로·회전각 계산 — 초기 컨셉 잔존
│   ├── DeliveryMapPoint.swift          # 지도 지점(이벤트 id + 좌표 + 위치명 + 원본 메시지)
│   └── API/APIModels.swift             # Carrier, TrackingListItem, 요청/응답 DTO (TrackingEvent 에 lat/lon Optional)
├── Services/
│   ├── TrackingService.swift           # @Observable 상태관리 + Live Activity + push 토큰 관찰
│   ├── TrackingListCache.swift         # 마지막 목록 JSON 저장(Application Support) — 앱 시작 시 서버 응답 전 먼저 표시
│   ├── APIClient.swift                 # actor, 서버 REST 호출
│   ├── StoreKitService.swift           # StoreKit2 접근(상품 로드/purchase/restore/entitlement) — SwiftUI 비의존
│   ├── CaptureTrackingParser.swift     # 배송알림 스크린샷 OCR(Vision, 온디바이스) → 운송장/택배사/품명 추출
│   ├── DeliveryMapService.swift        # @Observable, 이벤트 → 지도 지점(서버 좌표 우선, 없으면 CLGeocoder 폴백 + UserDefaults 캐시, 화면당 12회 상한)
│   ├── NativeAdLoader.swift            # @Observable, AdMob 네이티브 광고 1개 로드/보관(슬롯당 1인스턴스) + SDK start
│   └── RewardedAdLoader.swift          # @Observable, 보상형 광고 1편 로드/표시(닫힌 뒤 보상 콜백) — 포인트 받기, 지도 1번 보기
└── (WaitoWidgetExtension/)             # Live Activity 위젯 UI

# AddTrackingView 는 제거됨 — 추가는 DeliveryListView 의 인라인 폼에서 처리
```

### 서버 (`server/src/`) — Express + better-sqlite3(SQLite)
```
├── index.ts                            # 앱 부팅(initDb, 폴링/credential 스케줄러)
├── config.ts                           # 환경변수(tracker credential, APNS_*, KAKAO_REST_API_KEY)
├── db/database.ts, migrations/001_initial.sql  # 멱등 컬럼 + 인덱스 마이그레이션(tracking_events UNIQUE(tracking_id,event_time,description) — INSERT OR IGNORE 중복 차단)
├── routes/
│   ├── carriers.ts                     # GET /api/carriers (CARRIERS 상수)
│   ├── trackings.ts                    # 택배 CRUD(PUT /:id = 품명·메모 수정) + push-token 등록 + force 추가 + POST /:id/carrier-suggestion(다른 택배사 제안 수락/거절)
│   ├── devices.ts                      # 디바이스 등록 + push-to-start-token + PUT /apns-token(일반알림) + GET /me(포인트) + POST /unlock-part + POST /ad-reward(광고 보상 1P, 하루 3번)
│   ├── webhooks.ts                     # tracker.delivery 콜백 → track 재조회
│   ├── legal.ts                        # GET /privacy · /terms (App Store 3.1.2(c)) + GET /app-ads.txt(AdMob 판매자 인증)
│   └── admin.ts                        # credential 관리 HTML + GET /admin/force-push(디버그) + GET/POST /admin/hubs(허브 좌표 수동 입력·재검색)
└── services/
    ├── trackerApi.ts                   # tracker.delivery GraphQL(track/registerWebhook)
    ├── pollingService.ts               # 폴링 + webhook keep-alive 스케줄러 (이벤트 저장 시 lat/lon 포함, 기존 행 좌표 보강)
    ├── hubGeocoder.ts                  # 국내 허브명 → 좌표(카카오 장소검색) + hub_locations 대응표 + 10분 cron
    ├── pushService.ts                  # Live Activity update/end + push-to-start
    ├── apnsClient.ts                   # APNs HTTP/2 + ES256 JWT (Node 내장 crypto/http2)
    ├── carrierDetect.ts                # 운송장만으로 택배사 찾기(국내 6곳 순서 조회 → 17TRACK 자동 감지). 'auto' 등록과 조회 중단 시 다시 찾기 공용
    ├── statusMapper.ts, credentialMonitor.ts
    └── emailService.ts                  # Resend HTTP API — credential 만료 알림 메일
```

---

## 데이터 모델

### DeliveryStatus enum

```swift
enum DeliveryStatus {
    case registered       // 접수       t = 0.05
    case pickedUp         // 집화완료   t = 0.2
    case inTransitIn      // 간선상차   t = 0.35
    case inTransitOut     // 간선하차   t = 0.5
    case outForDelivery   // 배송출발   t = 0.65
    case delivering       // 배송중     t = 0.8
    case delivered        // 배송완료   t = 0.95

    var progress: CGFloat { /* t값 반환 */ }
    var rotationAngle: Double { /* 회전각 반환 */ }
}
```

### ActivityKit ContentState (실제 구현)

```swift
struct TrackingItemState: Codable, Hashable {
    var trackingNumber: String
    var status: DeliveryStatus
    var carrierName: String
    var itemName: String
    var estimatedDelivery: String?
    // 가변 이벤트 타임라인 compact 필드(위젯 타깃은 TrackingEvent 전체를 못 봄). 전부 Optional(하위호환).
    var eventCount: Int?       // 원본 이벤트 개수 → 점 개수(가변). nil/0 이면 status 기반 7단계 폴백
    var statusLabel: String?   // 마지막 이벤트 원본 description. nil 이면 status.displayName
    var departureDate: String? // 목록 createdAt(출발/등록일). 위젯에서 "YYYY.MM.DD"로 표시
    var truckBounce: Double?   // idle 트럭 y오프셋(LA bounce). > BOUNCE 버튼이 갱신
}

struct DeliveryAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var items: [TrackingItemState]        // 여러 택배(무료 1개 / 유료 2개)
        var truckConfig: TruckConfig = .default  // 사용자가 고른 트럭 외형
    }
    var deviceId: String                      // 디바이스 식별(= device_token)
}
```

> ⚠️ 서버가 보내는 APNs `content-state` 는 이 구조와 **정확히 일치**해야 디코딩됨.
> `TruckConfig` 는 키 누락/잘못된 enum 값에도 견디도록 커스텀 `init(from:)` 으로 폴백 처리.
> **신규 필드는 반드시 Optional** — 기본값을 주면 합성 Codable 이 키를 필수로 간주해 구 payload/persisted Activity 디코딩이 실패함.
> `eventCount`/`statusLabel`/`departureDate` 는 iOS `buildContentState` 와 서버 `pushService` 둘 다 동일하게 채움.

---

## 데이터 흐름 (실제)

```
서버: tracker.delivery webhook(상태변경 시) 또는 폴링(2h/30m)
        ↓
trackPackage(GraphQL) → 이벤트 파싱 → DeliveryStatus 매핑 → DB 갱신
        ↓
상태 변경 시 pushService.pushTrackingUpdate:
  ├─ Live Activity 살아있음(시작 후 8h 미만) → APNs update (무음 화면 갱신)
  └─ 죽음(8h 경과/미시작) → APNs push-to-start 로 되살림 (알림 동반)
        ↓
iOS: 위젯이 content-state(items+truckConfig) 렌더 → 트럭 표시
```

### Live Activity 푸시 아키텍처 (핵심)
- **APNs 토큰 인증**: `apnsClient.ts` 가 `.p8` 키로 ES256 JWT 서명(Node 내장 crypto) + HTTP/2 전송. 외부 패키지 0.
  - 키/설정 없으면 모든 푸시 graceful skip (앱은 인앱 동작). `.p8` 설정법은 Notion "p8 파일 설정" 참고.
  - sandbox/production 은 `APNS_PRODUCTION` 로 전환. `apnsClient.sendPush(generic)` → LA: push-type `liveactivity` + topic `<bundleId>.push-type.liveactivity` / 일반 알림: `sendAlertPush` push-type `alert` + topic `<bundleId>`.
- **세 종류 토큰**: update 토큰(**디바이스당 단일 LA**, `devices.live_activity_push_token`, 갱신용) / push-to-start 토큰(디바이스당, 되살리기용, iOS 17.2+) / **표준 원격알림 토큰(`devices.apns_token`, 일반 배너용)**.
- **다중 아이템 정합(디바이스 단위 LA)**: LA 는 디바이스당 1개 + `items` 배열. iOS 가 LA 에 담긴 택배 id 목록을 `PUT /api/devices/live-activity`(`devices.la_tracking_ids`)로 동기화하고 update 토큰도 여기서 디바이스 단위로 등록. 서버 `pushTrackingUpdate` 는 **바뀐 1개가 아니라 그 목록으로 전체 items 를 재구성**해 한 번에 갱신(배송완료=도착은 items 에서 제외 → 자동 삭제, 마지막 하나면 LA 종료). → 상태 변경 시 다른 택배가 사라지거나(③) LA 박스가 중복 생기던(④) 문제 해결.
  - 앱이 `Activity.pushToStartTokenUpdates` 관찰 → `truckConfig` 와 함께 서버 등록. 표준 토큰은 `AppDelegate.didRegisterForRemoteNotifications` → `PUT /api/devices/apns-token`(ContentView.task 의 `syncAPNsToken` 재시도 경로 병행).
- **8시간 한도 대응**: Live Activity 는 8h 후 시스템이 종료. 별도 타이머 없이 **상태 변경 시점에** 죽었으면 push-to-start 로 되살리는 이벤트 기반.
  - ⚠️ push-to-start 로 **되살아난 LA 의 update 토큰은 반드시 디바이스 레벨**(`PUT /api/devices/live-activity`, `devices.live_activity_push_token`)에 등록. 서버 update 경로가 이 컬럼만 읽으므로, tracking 레벨(`trackings.live_activity_push_token`)에만 등록하면 **매 상태변경마다 push-to-start → 같은 택배가 새 LA 로 계속 재생성**됨(`registerUpdateToken` 이 `syncLiveActivity` 로 등록, `trackingIds: nil` 로 목록은 안 덮어씀).
  - **단일 인스턴스 강제**: 새 Activity 감지(`observeActivityUpdates`)·갱신(`updateLiveActivity`) 시 나머지 중복 Activity 를 end → 쌓인 옛 LA(예: 접수로 멈춘 것) 정리.
- **알림 정책**: 상태 변경당 **배너 정확히 1개**. LA 중간 update = 무음 / 배송완료 end = 배너 + **도착 시 LA/DI 카드 즉시 제거**(`dismissal-date` = 현재시각) / push-to-start 되살림 = 배너(Apple 강제). **그 외(LA가 배너 안 띄운 모든 경우) = 표준 일반 알림(`sendStatusAlert`)** 으로 배너 — LA 미사용 택배 포함 모든 택배가 상태 변경 시 알림 받음. `pushService` 의 `bannerShown` 플래그로 중복 방지.
  - ⚠️ 표준 원격알림은 Xcode **Push Notifications capability(aps-environment entitlement)** 필요.
- **조회 실패(NOT_FOUND) 처리**: 등록 시 force 미지정이면 422 → 앱이 확인 다이얼로그. 등록 후 데이터 없으면 앱에서 "확인 중"(12h 경과 시 "번호 확인 필요") 회색 표시.
  - **5분 조회 중단**(`polling_stopped_at`): 자릿수 오류("운송장 번호는 …자리")는 즉시, 한 번도 조회 안 된 번호는 등록 후 240시간(운영 최장 216시간 근거) 뒤 중단. 중단 시 번호당 1번(`redetect_done_at`) 다른 택배사로 다시 찾기 → 찾으면 `suggested_carrier_id` 만 저장(택배사 자동 변경 금지, 남의 택배 위험). 중단된 번호는 `GET /api/trackings` 때 번호당 30분 간격으로 조회, 성공하면 중단 해제.
  - 이미 배송완료인 번호를 추가하면 등록 시점에 `delivered_at` 을 찍음(폴링은 상태가 바뀔 때만 찍으므로).
  - 서버: 자릿수 오류는 즉시, 한 번도 조회 안 된 번호는 등록 후 `NOT_FOUND_STOP_HOURS`(240h, 운영 DB 최대 216h 기준) 지나면 5분 조회 중단(`polling_stopped_at`) + 번호당 1회 `detectCarrier` 재조회(`redetect_done_at`). 다른 택배사에서 찾으면 `suggested_carrier_id` 만 저장(자동 변경 금지) → 앱 행에 "OO에서 찾았어요. 바꿀까요?" → `POST /api/trackings/:id/carrier-suggestion {accept}`. 중단된 번호는 목록 요청 시 번호당 30분 간격으로만 조회, 조회되면 중단 해제.

---

## 택배사 API (tracker.delivery)

- 한국 택배사는 공식 개인 개발자 API 없음 → **tracker.delivery(Delivery Tracker) GraphQL** 사용
- 인증: `TRACKQL-API-KEY {clientId}:{clientSecret}`. **무료 티어 credential 은 21일마다 콘솔에서 수동 재발급** → `admin.ts` 페이지에서 갱신
- 사용 쿼리: `track`(상태 조회), `registerTrackWebhook`(Boolean 반환, expirationTime 필수, 48h TTL → 24h마다 keep-alive 갱신)
- webhook 콜백 payload 는 `{carrierId, trackingNumber}` 만 → 콜백 시 `track` 재조회로 상태 갱신
- 조회 안 되면 NOT_FOUND (잘못된 번호 / 배송준비중 / 데이터 만료를 API가 구분 못 함)

### 지원 택배사 (`server/src/types/delivery.ts` 의 `CARRIERS` 상수)

각 항목은 `provider` 로 어느 API 를 쓸지 정한다 — `tracker`(국내) / `track17`(해외).

**국내 — tracker.delivery** (`trackerId` = tracker.delivery 식별자)
1. cj — CJ대한통운 — kr.cjlogistics
2. hanjin — 한진택배 — kr.hanjin
3. lotte — 롯데택배 — kr.lotte
4. epost — 우체국택배 — kr.epost
5. logen — 로젠택배 — kr.logen
6. coupang — 쿠팡 — kr.coupangls

**해외 — 17TRACK** (`trackerId` = 17TRACK carrier key, `international: true`)
7. cainiao — Cainiao (알리·테무) — 190271
8. dhl — DHL — 101266
9. fedex — FedEx — 100003
10. ups — UPS — 100002
11. usps — USPS — 21051
12. japanpost — Japan Post — 10021

> 택배사는 코드 상수. 앱은 `GET /api/carriers` 로 목록을 받아오므로 **상수만 추가하면 앱 빌드·심사 없이 반영**된다.
> 해외 carrier key 는 [공식 CSV](https://res.17track.net/asset/carrier/info/apicarrier.all.csv)(3,486개)에서 확인할 것 — 이름이 비슷한 항목이 여럿 있어 추측하면 틀린다(DHL 은 101266, Japan Post 는 10021).

### 17TRACK (해외 조회) — `server/src/services/track17Api.ts`

- **왜 집계 API 인가**: 해외 캐리어 공식 API 는 전부 "발송인(계약 화주)" 모델이라 수취인이 남의 운송장을 조회할 수 없다. Cainiao·J&T 는 가맹점 전용, Yamato·Royal Mail 은 자사 발송분 한정, Japan Post 는 추적 API 자체가 없음. FedEx·UPS 만 임의 운송장 조회가 되지만 최대 물량인 Cainiao 를 못 잡아 실익이 없다.
- **인증**: 헤더 `17token` (`TRACK17_API_KEY`). **21일 갱신 없음**(tracker.delivery 와 대비되는 장점).
- **과금**: **운송장 등록당 1건**. 등록 이후 조회·재조회·푸시는 무과금 → **폴링 주기를 줄여도 비용이 늘지 않는다.** 무료 200건(신규 계정 1회), 유료는 $119/5,000건(선불, 12개월 유효).
- **등록 지점은 한 곳**: `POST /api/trackings` 의 초기 조회(`trackPackage17` 내부에서 미등록이면 자동 등록). 이미 등록된 운송장 재등록은 중복 차감 없음(에러코드 -18019901 통과 처리).
- **응답 변환**: 17TRACK 응답을 `TrackerDeliveryResponse` 모양으로 변환해 돌려준다 → `pollTracking` 의 이벤트 저장·상태 판정 로직을 제공자별로 나누지 않아도 됨. 분기는 "어느 API 를 부를지" 뿐.
- **상태 매핑**(`mapTrack17Status`): 9개 상태를 기존 5단계에 접는다. InfoReceived→접수 / InTransit(**통관 포함**)→간선 / AvailableForPickup·OutForDelivery→배송출발 / Delivered→배송완료 / NotFound·Expired·DeliveryFailure·Exception→**전진 없음(현재 유지)**.
  - ⚠️ 해외는 통관에서 며칠 머무는 게 흔한데 지금은 '간선'으로 뭉뚱그려진다. 단계 추가는 앱·위젯 3면을 모두 고쳐야 해서 보류 — 실제 해외 배송 데이터를 본 뒤 판단.
- **webhook 미사용**: 17TRACK 콜백은 TLSv1.2 이상 필수인데 현재 서버는 도메인 없는 HTTP(`158.247.223.154:3001`) → **폴링으로만 갱신**. 조회가 무과금이라 실질 문제 없음. webhook 갱신 cron 도 `provider === 'tracker'` 인 것만 처리한다.
- **키 미설정 시**: 해외 택배만 graceful skip(국내는 정상 동작). 키는 서버 `.env` 에만 두고 커밋 금지.
- **이벤트 좌표**(`parseEventCoords`): 응답의 `address.coordinates` 를 읽어 `location.lat/lon` 으로 넘긴다. 공식 문서 예시에도 위도·경도가 뒤바뀐 값이 있어 범위(|lat|≤90, |lon|≤180) 검사 후 뒤바뀐 경우 교환, 둘 다 이상하면 버림. 비어 있는 이벤트가 흔하므로 앱 쪽 지오코딩 폴백이 항상 필요.

### 배송 경로 지도 (구독 전용) — 좌표 확보 구조

목적: 유료 사용자가 택배의 출발~현재 위치들을 지도로 본다. **실시간 GPS 는 어떤 API 도 안 줌** — 지도의 실체는 "이력 이벤트 지점 핀 + 점선 연결, 마지막 핀 = 현재 추정 위치".

| 출처 | 좌표 | 처리 |
|---|---|---|
| 국내(tracker.delivery) | 없음, 위치 이름만(`옥천HUB`, `서울 강남`) | 서버 `hubGeocoder` 가 카카오 장소검색으로 변환 → `hub_locations(name, lat, lon, status, source)` 대응표. 목록/상세 API 가 `LEFT JOIN` 으로 이벤트에 `lat/lon` 채워 내려줌 |
| 해외(17TRACK) | 이벤트별 좌표 칸 있음, 자주 비어 있음 | 파서가 캡처 → `tracking_events.lat/lon` 저장. `INSERT OR IGNORE` 는 기존 행을 안 건드리므로 좌표 없이 저장된 과거 이벤트는 `UPDATE ... WHERE lat IS NULL` 로 보강 |
| 둘 다 없을 때 | — | 앱 `DeliveryMapService` 가 `CLGeocoder` 로 위치 이름 변환(결과·실패 모두 UserDefaults 캐시, 화면당 최대 12회). 그래도 없으면 핀 생략 + "위치 확인 안 됨 N곳" |

- **카카오 변환(`hubGeocoder.ts`)**: 10분 cron 이 "대응표에 없는 국내 위치 이름"을 최대 30개씩 처리(과거 이력·신규 이력 같은 경로 → 별도 백필 불필요). 원문 검색 실패 시 `HUB/터미널/물류센터` 접미사 떼고 재시도. 결과가 한반도 범위(위도 33~39, 경도 124~132) 밖이면 폐기. 검색 0건은 `status='failed'` 로 기록해 재호출 차단(통신·한도 오류는 기록 안 하고 다음 주기 재시도). **키(`KAKAO_REST_API_KEY`) 없으면 통째로 skip**(실패로 안 남김 → 나중에 키 넣으면 그대로 처리). 무료 한도: 카카오 전체 월 300만·장소검색 일 10만 — 이름당 1회라 여유.
  - ⚠️ 처음 보는 허브명은 최대 10분 지연. 대응표가 채워질수록 지연 0.
- **관리자 `/admin/hubs?secret=`**: 실패 목록을 등장 횟수순으로 위에, 좌표 직접 입력(`source='manual'`) / 재검색(행 삭제 → 다음 주기 재시도). 관리자 홈에 링크.
- **앱**: 행 펼침 액션 `MAP` 버튼(`row_map_button`) → 구독자는 `DeliveryMapView` 풀스크린, 비구독자는 자물쇠 아이콘 + 탭 시 `PlusPaywallView`. 지도는 MapKit `Map` + `Annotation` + `MapPolyline`(빨강 점선), POI 숨김. 현재 지점 = `CatalogTruckView`(사용자 트럭, 4pt 바운스, reduceMotion 존중), 지나온 지점 = 픽셀 사각 도트. 하단: 물품명·현재 위치명·원본 메시지·미확인 개수.
- 더미 데이터: 해외 2건(알리·DHL)은 실좌표, 국내는 좌표 없음 → 지오코딩 폴백 경로 확인용.
- ⚠️ 미확인: Cainiao·DHL·Japan Post 가 실제로 좌표를 채워 보내는지(운영 키로 실데이터 1건 조회 필요). 지도 화면 실기기/시뮬 실물 확인 아직 안 됨(빌드만 통과).

---

## 기기 대응

| 기기 | Dynamic Island | 대응 방식 |
|---|---|---|
| iPhone 14 Pro / 14 Pro Max | ✅ | 풀 경험 |
| iPhone 15 전 라인업 | ✅ | 풀 경험 |
| iPhone 16 전 라인업 | ✅ | 풀 경험 |
| 그 외 iPhone (노치/홈버튼) | ❌ | Lock Screen Widget으로 대체 |

- Dynamic Island 크기는 기기별로 다름 → 기기 분기 처리 필요
- Pro / Pro Max 너비 다름 주의

---

## 수익 모델 (Pixel Pals 참고)

> 가격: 코드/StoreKit 기준 **₩3,000/월**(상품 `com.sangjin.Waito.plus.monthly`). 페이월은 "하루 ₩110" 마케팅 표기 + 실제 월가격 병기. (노션 Lean Canvas 와 불일치 시 ASC 등록가 기준으로 통일 필요)

| 티어 | 내용 | 가격 |
|---|---|---|
| 무료 | 기본 트럭 + Live Activity 1개 + 배송완료, 광고 보상 포인트로 트럭 계열 부품 해제(3P/개) + **광고(목록 사이, 펼친 상세, 빈 화면 배너, 보상형)** | 무료 |
| Waito Plus | 프리미엄 스킨(탱크·기차·물탱크·건설·컨테이너) 즉시 전부 + Live Activity 2개 + 데코(항상 노출) + **배송 경로 지도** + **광고 제거** | ₩3,000/월 |

### AdMob 네이티브 광고 (무료 사용자)
- **SDK**: SPM `swift-package-manager-google-mobile-ads` 13.9+ (`project.pbxproj` 에 직접 추가, `Package.resolved` 커밋). 앱 시작 시 `NativeAdLoader.startSDK()`(AppDelegate). `Info.plist` 에 `GADApplicationIdentifier` + `SKAdNetworkItems`.
- **ID**: 앱 ID(Info.plist) = 실계정 `ca-app-pub-3545555975398754~3446922381`. 광고 단위는 `NativeAdLoader.unitID` 가 **DEBUG=구글 테스트 단위 / RELEASE=실계정 `…/8244575612`** 로 분기 — 개발 중 실광고 호출은 무효 트래픽으로 계정 정지 사유라 시뮬·디버그에선 절대 실단위 안 씀. 실기기 릴리즈 확인 시엔 애드몹 콘솔에 테스트 기기 등록 필수.
- **app-ads.txt 인증**: `https://ssangg77.github.io/app-ads.txt` 에 같은 줄이 이미 있음(같은 게시자 계정) → 앱스토어 "개발자 웹사이트"가 이 주소면 별도 작업 없음.
- **삽입 규칙**(`DeliveryListView.showsAd`): 택배 1개면 그 아래 1개, 2개 이상이면 3개마다 1개. 고른 칩 목록 기준. **구독자(`isSubscribed`)는 0개.**
- **그 외 광고 자리(무료만)**: 펼친 상세 MAP/DEL/EDIT 아래 네이티브 1칸(`TrackingRowView.showsExpandedAd`, 버튼과 간격) / 고른 칩이 비어 달리는 트럭이 보일 때 화면 하단 배너(`BannerAdSlot`, safeAreaInset) / 보상형(`RewardedAdLoader`): 트럭 꾸미기 "광고 보고 +1P"(하루 3번, 서버 `POST /api/devices/ad-reward`), 잠긴 MAP 탭 시 "광고 보고 보기 / Plus 구독" 선택 → 끝까지 보면 지도 1번. 광고 미준비면 바로 페이월.
- **광고 단위**: 전부 `#if DEBUG` = 구글 테스트 단위 / RELEASE = 실계정 — 목록 네이티브 `…/8244575612`, 빈 화면 배너 `…/2973981728`, 보상형 `…/9284239206`.
- ⚠️ 광고 보상은 앱 신고만 믿음(애드몹 서버 확인 SSV 미사용) — 하루 3P 상한으로 피해 제한.
- **행 UI**(`NativeAdRowView`): 목록 행과 같은 픽셀 상자 + 주황 "광고" 배지 + AdChoices(우상단) + 빨강 CTA. 정책상 택배 항목과 100% 동일하게 만들면 안 됨. 에셋을 `NativeAdView` 에 등록 후 마지막에 `nativeAd` 대입, CTA 는 `isUserInteractionEnabled=false`(SDK 가 클릭 처리). 구글 native ad validator "No implementation issues found" 통과.
- ⚠️ **LazyVStack 함정**: 광고가 없을 때 뷰를 완전히 비우면(EmptyView) LazyVStack 이 그 칸을 만들지 않아 `.task` 로드 트리거가 실행되지 않음 → 광고가 영원히 안 뜸. 높이 1pt 투명 placeholder 유지로 해결.
- **슬롯당 로더 1개**(`@State NativeAdLoader`) — 같은 광고 객체를 여러 자리에 붙이면 노출 집계 중복.
- **app-ads.txt**: `GET /app-ads.txt` → `google.com, pub-3545555975398754, DIRECT, f08c47fec0942fa0`. ⚠️ 애드몹 크롤러는 **앱스토어 "개발자 웹사이트" 도메인 루트**에서 읽음 → IP:포트 서버로는 인증 불가. 도메인 연결 또는 기존 웹사이트 루트에 같은 줄 게시 필요.
- **동의 절차(`AdConsentService`, UMP SDK `GoogleUserMessagingPlatform` 3.1+)**: 앱 시작 `.task` 에서 **동의 상태 조회(매 실행) → 필요 시 동의 창(유럽 사용자만) → ATT 추적 권한 → `MobileAds.start`** 순서. `canRequestAds` 가 true 되기 전엔 `NativeAdLoader.load` 가 아무것도 안 부르고, `NativeAdRowView` 는 `.task(id: canRequestAds)` 로 허용 시점에 재시도. SDK start 는 AppDelegate 에서 제거됨. DEBUG 는 `DebugSettings.geography = .EEA` 로 시뮬에서도 동의 창이 뜸(1회 동의 후 안 뜸). 설정 화면 "광고 개인정보 설정" 행은 `privacyOptionsRequirementStatus == .required` 일 때만(유럽) 노출. 애드몹 콘솔 EU 메시지 게시 완료(2026-09-09). `Info.plist` `NSUserTrackingUsageDescription` 추가. ASC 개인정보 항목: 기기 ID(추적 예)·대략 위치·제품 상호작용·광고 데이터·충돌·성능·기타(운송장) 등록 완료. 페이월 혜택에 "광고 없이 깔끔하게" 행(`noAdIcon`).
- 미완: SKAdNetwork 최신 목록. 운영 서버 카카오 키는 투입 완료(2026-09-09).

### StoreKit 구독 (실제 결제)
- **상품**: 월간 자동갱신 `com.sangjin.Waito.plus.monthly`(₩3,000) — 가격은 App Store Connect 에서 설정. 로컬 테스트는 `ios/Waito/Waito.storekit`(Xcode 수동 추가 + Scheme 지정).
- **`StoreKitService`**(StoreKit2): `loadProducts`/`purchase`(검증·finish)/`restore`(AppStore.sync)/`isEntitled`(currentEntitlements)/`observeTransactionUpdates`.
- **`SubscriptionManager`**: `isSubscribed = isStoreSubscribed(entitlement) || isDebugUnlocked`. 앱시작 `start()` 로 상품로드+권한확인+트랜잭션 관찰. `purchaseMonthly()`/`restore()`/`refreshEntitlement()`. 디버그 언락은 `debug_unlocked` 키로 **실구독과 완전 분리**(디버그 끄기가 실구독 안 끔). 결합값을 `waito_is_subscribed` 키에 미러(TrackingService/위젯 재확인용).
- **페이월 구매 동선**: `PlusPaywallView` "구독 시작하기" → `purchaseMonthly()`(Apple 결제 시트 즉시) + 복원 버튼. `PaywallView`(StoreKit `SubscriptionStoreView`)는 `PlusMarketingHero` 공유 + `containerBackground`로 다크. 두 페이월 모두 `@Environment(SubscriptionManager.self)` → 시트/커버에 **명시 재주입 필수**(자동 전파 보장 안 됨).
- ⚠️ ASC 상품 미등록/유료앱계약 미체결이면 `monthlyProduct=nil` → 구매 버튼 무동작.
- **구독 필수 링크(App Store 3.1.2(c))**: 두 페이월 모두 **개인정보처리방침·이용약관(EULA) 링크 + 상품명·기간·가격** 노출. URL 상수 `WaitoLegal`(PaywallView.swift). 페이지는 **서버가 제공**(`server/src/routes/legal.ts` → `GET /privacy`·`/terms`). `PlusPaywallView` footer에 `Link` 2개, `PaywallView`는 `.subscriptionStorePolicyDestination(for: .privacyPolicy/.termsOfService)`. ⚠️ ASC 메타데이터(Privacy Policy URL 필드 + 앱 설명/EULA)에도 같은 URL 필요.
- **페이월 UX 보강**: 구매 결과 `PurchaseOutcome`(success/cancelled/failed/unavailable) — 진짜 실패만 오류 알림(취소는 조용히). 이미 구독 중이면 CTA 대신 "이미 이용 중" 표시. 상품 로딩 전이면 CTA 비활성("상품 불러오는 중…").
- **오퍼 코드(특가 코드, 예 `monthly_free` 첫해 무료)**: 페이월 하단 "프로모션 코드" → `.offerCodeRedemption`(Apple 공식 입력 시트, 인앱 직접 입력칸은 불가). 성공 시 `refreshEntitlement`. `import StoreKit` 필요. ⚠️ ASC "구독 프로모션"이 진행 중이어야 코드 적용됨. TestFlight/실기기에서만 테스트.

- **포인트 경제**: 배송완료 1건 = 1P, 광고 1편 = 1P(하루 3번), 부품 1개 해제 = 3P(차감형). 탱크·기차·물탱크·건설·컨테이너는 **Plus 전용**(포인트 불가, 트럭 계열만 포인트 해제)
- 장기 리텐션: "택배 없을 때도 켜두고 싶은 기능"(데코/시즌 스킨) + 포인트 보상

---

## 구현 현황 (개발 완료)

### 목록 화면 (DeliveryListView / TrackingRowView)
- **택배사 선택**: 시스템 Menu 대신 픽셀 스타일 펼침 드롭다운(`PixelDropdown`)
- **추가 폼**: 인라인 폼(AddTrackingView 제거). 조회 실패(NOT_FOUND) 시 "그래도 추가" 확인 다이얼로그(`PixelConfirm`) → `force` 재요청
- **캡처로 추가(OCR)**: 배송 알림 스크린샷을 `PhotosPicker` 로 고르면 `CaptureTrackingParser`(Apple Vision, **온디바이스·서버 전송 없음**)가 운송장번호·택배사·품명을 뽑아 추가 폼에 prefill. 아무것도 못 찾으면 안내 팝업(`showCaptureNoInfo`).
- **택배사 자동 채움**: 캡처·클립보드·**바코드 스캔**(`BarcodeScannerSheet`) 어디서 들어오든 `fillCarrier(detected:)` 한 곳을 거친다. OCR 이 택배사 키워드를 찾으면 그 값으로, 못 찾으면(바코드는 항상 해당) 드롭다운 첫 항목 **`"auto"`(자동 감지)** 로 채워 서버 `detectCarrier` 에 맡김. 사용자가 이미 고른 택배사는 덮지 않음.
- **공유시트로 추가(WaitoShareExtension)**: 이미지(스크린샷)·텍스트(문자·카톡) 공유 → 익스텐션이 App Group(`group.com.sangjin.Waito`)에 저장(이미지=`shared_capture.dat` 파일, 텍스트=`shared_text` UserDefaults) 후 `waito://capture` 로 앱 오픈 → 앱이 소비해 OCR/라인 파싱 후 ADD 폼 prefill. OCR/파싱은 전부 앱 쪽(익스텐션은 저장만, 파서 타깃 공유 불필요).
- **클립보드 자동인식**: 문자·카톡 내용 복사 후 앱 진입 시 `CaptureTrackingParser.parse(text:)`로 운송장·택배사·품명 추출 → 운송장이 있으면 ADD 폼 자동 오픈+prefill. `changeCount` 로 1회만. **프리필 공통 가드 `canAutofill`** = 편집 중 금지, ADD 폼 열려 있어도 비어 있으면 허용. 포그라운드 복귀 시 0.4s 지연 실행(클립보드 권한 프롬프트/익스텐션 파일쓰기 타이밍) + `onOpenURL(waito://)` 직접 신호.
- **정렬**: 도착임박순(기본) / 최근 업데이트순 / 등록순 — 칩으로 선택, `@AppStorage` 영구 저장
- **진행/완료 칩**: 정렬 드롭다운(폭 118) 같은 줄 왼쪽에 `전체 N / 진행 N / 완료 N` 칩(`DeliveryListFilter`, `@AppStorage("delivery_list_filter")`, 기본 진행). 정렬은 칩 목록 안에서 그대로 적용. 고른 칩에 항목이 없으면 달리는 트럭 빈 화면.
- **행 슬라이드 → 삭제/수정**: 왼쪽 슬라이드 → "> DEL_"(빨강)·"> EDIT_"(오렌지) **2버튼 세로 분할**(각 절반 높이, 스프링/고무줄). 한 번에 하나만 열림(`openRowId` 공유), 바깥 탭/ADD 누르면 닫힘.
  - **펼친 상태에선 슬라이드 비활성**(`.gesture(dragGesture, isEnabled: !isExpanded)`) — 대신 상세 아래에 구분선 + 같은 DEL/EDIT 버튼을 **가로 2분할**로 배치(`row_expanded_actions`, 높이 34). 버튼 뷰는 슬라이드 쪽과 동일 인스턴스 재사용.
  - EDIT 탭 시 펼친 상세는 접힘(편집 폼이 상단에 열리므로).
  - 펼침 액션은 **MAP / DEL / EDIT 가로 3분할**(MAP 은 슬라이드 쪽엔 없음). MAP 동작은 "배송 경로 지도" 섹션 참조.
- **LA 대표(DI) 선택**: LA 를 켠 택배가 **2개 이상일 때만** 각 행 스위치 아래에 `PixelRadio`(`DI ON`, 식별자 `row_la_primary_radio`)가 나타난다. 선택 = `promoteToLiveActivityPrimary`(순서 배열 맨 앞으로) → 단일 선택이 구조적으로 보장. 1개로 줄면 라디오 숨김. 2개째를 켤 때마다 `PixelAlert`("다이나믹 아일랜드 설정") 노출. (구) `① DI·잠금 / ② 잠금` 뱃지는 폐기.
  - **삭제**: 탭 시 즉시 삭제 X → 상위(`DeliveryListView`)에서 `PixelConfirm`("삭제하면 되돌릴 수 없어요") 한 번 더 확인 후 `service.deleteTracking`. (확인 팝업은 전체화면 오버레이라 행이 아닌 상위에 부착)
  - **수정(EDIT)**: 탭 시 상단 입력 폼이 **편집 모드**로 열리며 기존 값 prefill. 운송장번호/택배사는 '신원'이라 **읽기전용**(회색), **품명·메모만 수정**. 제출 버튼 라벨이 ADD→**EDIT**. `service.updateTracking`(PUT /api/trackings/:id) 호출. (`editingTrackingId`로 add/edit 분기)
- **추가 직후 강조**: 새로 추가된 행이 한 번 통통 바운스(`justAddedId` → `scaleEffect` 스프링). 사용자가 추가됨을 인지.
- **메모(memo)**: 추가/수정 시 입력, 펼친 상세에 "MEMO" 표시. **풀스택 영속**(DB `trackings.memo` 컬럼 + 서버 create/update/list 반영 + `TrackingListItem.memo`).
- **조회 안 되는 운송장**: `last_event_time` 없으면 회색 + "확인 중", 등록 12시간 경과 시 "번호 확인 필요"(오렌지). 서버가 다른 택배사에서 찾으면 행 위쪽에 주황 "OO에서 찾았어요. 바꿀까요?"(`row_carrier_suggestion_button`) → `PixelConfirm` 바꾸기/안 바꾸기
- **갱신 멈춤**: 목록 응답의 `stalled_days`(Optional) 가 있으면 "· N일째 갱신 없음"(오렌지) + 트럭 앞 남은 길을 주황 ╳ 무늬로, 트럭에 주황 "!" 배지, 펼침 상단에 택배사 앱 확인 안내. 라이브 액티비티(잠금화면 타임라인, DI 펼침)도 `TrackingItemState.stalledDays` 로 같은 ╳ 무늬 + "!" 배지 + "N일째 갱신 없음" 표시(공용 `WStalledRoadMarks`/`WStalledBadge`). 판정은 서버 `services/stalledRule.ts` 한 곳(국내 3일, 해외 7일, 정상은 null). 목록 응답과 푸시 content-state 에 같이 보내고, 알림은 같은 멈춤에 1번만 보냄(`stalledNotifier.ts`).
- **목록 저장본 선표시**: `TrackingListCache` 에 목록이 바뀔 때마다(조회, 수정, 삭제, 새로고침) 저장 → 앱 시작 시 저장본을 먼저 표시해 빈 화면 깜빡임 방지. 서버 목록 교체 시 `listRevision` +1 → 목록 ScrollView 스프링 애니메이션.
- **트럭 버튼**(우상단): 사용자가 선택한 트럭(`CatalogTruckView`)을 표시 — `TruckConfigStore` 변경 시 자동 갱신
- **빈 상태(택배 0개)**: 빈 화면 대신 `emptyState` — 사용자가 고른 트럭이 화면 가운데서 `RunningTruckView`로 "달리는" 효과(인앱이라 연속 애니메이션 정상 재생) + 위쪽 `chevron.up`과 "위 ADD 버튼으로 택배를 추가해보세요" 안내(상단 ADD 버튼을 가리킴, 중복 버튼 없음). pull-to-refresh 유지.
- **첫 추가 업셀 페이월**: 첫 택배 추가 성공 직후 `PlusPaywallView`를 풀스크린 1회 노출. 평생 1회(`@AppStorage("has_shown_first_add_paywall")`) + 비구독자(`subscription.isSubscribed == false`) 한정(`maybeShowFirstAddPaywall()`). 콜드 첫 화면 하드 페이월 대신 "가치 경험(첫 추가) 직후" 노출 정책.

### 설정 (SettingsView)
- (DEBUG) **테스트 데이터 토글**: 켜면 목록에 더미 택배 표시. 기존 "Dynamic Island 데모" 버튼은 제거. **토글 OFF 시 LA/DI 에 남은 더미 정리**: `TrackingService.purgeDummyFromLiveActivity()`(SettingsView `onChange`) + `loadTrackings` 정리 로직이 더미를 토글 ON 일 때만 유효로 포함(`showDummyDataKey`) → 끄면 더미가 위젯에서 사라짐
- **항상 노출 토글**(구독 전용): 배송이 없어도 Dynamic Island에 트럭 상시 표시. 무료는 회색 잠금+크라운, 탭 시 PaywallView. 동작 게이팅은 `TrackingService.ambientEnabled`(토글 && 구독) 이중 확인 — 배송 없을 때 ambient Live Activity(`pushType:nil`, 빈 items) 시작/종료. ⚠️ iOS 제약: Live Activity는 잠금화면 카드에도 함께 노출(DI 단독 표시 불가) → 위젯에 idle 뷰 추가. 배송 없을 때 idle 표시: **접힘** = leading 트럭 / trailing 없음, **펼침·잠금화면** = `RunningTruckView`(달리는 효과). `PixelToggle`은 `isEnabled`로 비활성 표시. (`RoamingTruckView`는 좌우 왕복 컴포넌트로 `CompactIslandViews.swift`에 남아 있으나 현재 미사용.)

### 트럭 꾸미기 (TruckCustomizeView)
- **픽셀 카탈로그(이미지 기반)**: cab 33 / body 39 / wheel 32 — 6계열(🚚트럭·🪖탱크·🚆기차·🏗️건설·🦖공룡·💀해골) 자유 조합 ≈ 41,184가지. `CatalogTruckView`가 `Image(에셋명)`으로 렌더(에셋: `Assets.xcassets/PixelCatalog/{Cabs,Bodies,Wheels}`, SVG). **enum rawValue = 에셋 imageset 이름과 1:1** → 이름 누락/불일치 시 트럭이 빈 화면이 됨(주의).
- **부품 등급(`PartTier`, PixelTruckCatalog)**: 3단계.
  - **무료**: 각 enum `freeCases`(헤드2/바디3/바퀴2)
  - **포인트 해제(`pointUnlockable`, 비용 `pointUnlockCost`=3)**: 트럭 계열 추가 부품만(에셋명 2번째 토큰 `TruckHead`/`Truck`/`Wheels`). 배송완료 포인트로 해제.
  - **Plus 전용(`plusOnly`, 포인트로도 불가)**: 탱크·기차·물탱크(탱크로리)·건설·컨테이너·공룡·해골(`TankGun/Tank/TankTrack/Train/LiquidTank/Construction/ConstructionTrack/Container/Dino/Skeleton`) — 판정은 화이트리스트가 아니라 "`pointUnlockableFamilies`(TruckHead/Truck/Wheels) 외 전부"라 새 계열은 자동 Plus 전용(서버 `devices.ts` 동일 로직)
- **포인트 경제**: 배송완료 1건=1포인트(디바이스별, 서버 `devices.delivered_count`). 부품 1개 해제=3포인트(서버 `devices.unlocked_parts` JSON). 잔액 = 배송완료 + 광고 보상(`devices.ad_reward_points`, 하루 횟수 `ad_reward_date/ad_reward_today` 한국 날짜) − 해제수×3. `TrackingService.pointBalance/isUnlocked/loadDeviceProgress/unlockPart`. delivered 전환 +1은 `pollingService`, 해제 검증(Plus계열 403/잔액 400)은 `devices.ts` POST `/unlock-part`. ⚠️ 디바이스 단위(키체인 토큰) — 기기 간 동기화는 2차 로그인.
- **My Truck 게이팅**: 셀 잠금 = 무료/구독이면 없음, `pointUnlockable` 미해제면 "3P"(코인), `plusOnly`면 크라운. 저장 시 `handleSave` — Plus전용 끼면 페이월, 포인트대상이면 `PixelConfirm`로 N×3P 차감 후 커밋. **포인트 부족 시 중간 안내 없이 바로 `PlusPaywallView` 직행** — 페이월 가격 위에 보유/부족 포인트 표시(`PlusPaywallView.pointStatus`, 옵셔널이라 잠금탭·첫추가 업셀 등 다른 진입점은 미표시).
- cab/body/wheel 조합 → `TruckConfigStore`(UserDefaults). 변경 시 실행 중 Activity 갱신(`pushTruckConfig`) + 서버 push-to-start 설정 갱신(`refreshPushToStartConfig`)
- **포인트 안내 = i 버튼 토글**: 포인트 바 오른쪽 `info.circle` 탭 시 적립·차감 규칙 문구가 펼쳐짐(`showPointInfo`). 평소엔 숨겨 잔액만 노출.
- **본문 크기**: Apple HIG 최소 11pt 기준으로 상향(8/10pt 제거) — 안내문 11, 섹션 제목 13, 잔액 14, 저장 버튼 15. 픽셀폰트 고정 레이아웃이라 Dynamic Type 은 미적용.

### Live Activity 푸시 (서버 + iOS)
- APNs 실제 전송 + push-to-start 이벤트 기반 (위 "데이터 흐름" 참조)
- 무료 1개 / 유료 **2개** 추적 제한(`SubscriptionManager.liveActivityLimit`). 잠금화면은 토글된 전부를 `ForEach`로 표시(primary+secondary 고정 아님). 한도 도달 시 무료는 Plus 페이월, 유료는 "표시 제한" 안내 팝업(`showLiveActivityLimitAlert`). ⚠️ ActivityKit ContentState 4KB·잠금화면 높이 제약상 상한 둠.
- **트럭 표시(위젯)**: 접힌 DI = **왼쪽(compact leading) 픽셀 원형 진행링(`DeliveryProgressRingView`, 둘레에 사각 블록), 오른쪽(compact trailing) `CatalogTruckView` 트럭**. **타임라인의 현재 단계 노드 = 커스텀 트럭**(네모점 대체, 인앱 목록 접힘 바·DI 펼침·잠금화면 3면 동일 디자인) — 트럭 중심이 점 위치, 3pt 위 오프셋, 인접 라인은 클램프된 트럭 가장자리 기준 gap×1.5 간격으로 잘라냄. **잠금화면 idle 과 펼친 DI idle(배송 없음 + 항상노출)은 동일한 `LockScreenIdleRow`(좌측 트럭 + `> BOUNCE_` 버튼) 공유** — `ExpandedMetroTimelineView.idleContent` 가 그대로 재사용.
  - ⚠️ **iOS 제약**: Live Activity(잠금화면/DI)는 시스템이 SwiftUI 애니메이션 모디파이어를 무시 → `repeatForever` 등 연속 애니메이션이 **실기기/시뮬에서 안 돎**(공식 문서 "Animating data updates in widgets and Live Activities"). 위젯에선 **오직 content state(ContentState) 변경 시에만** 화면이 갱신됨. → 위젯에선 자율 애니메이션 효과를 쓰지 않음.
    - **실기기 검증 결과(2026-06)**: idle 트럭을 "스스로 움직이게" 하려는 3가지 시도 모두 정지 확인 — ①`ProgressView(timerInterval:)`+커스텀 `ProgressViewStyle`(시스템이 `fractionCompleted` 를 커스텀 스타일에 안 흘려줌), ②`PhaseAnimator`(위젯에서 순환 안 함), ③`repeatForever`+`onAppear`(트리거 미발동). **자동 동력이 필요하면 서버 push 뿐이나 APNs Live Activity update 는 15초 throttle → walk-cycle 불가.** 결론: idle 트럭은 정적 + `> BOUNCE` 버튼(탭=state 변경)으로만 움직임.
  - **`RunningTruckView`(`RunningTruckScene.swift`)**: 트럭 바운스+속도선 "달리는" 효과 래퍼(`animated` 플래그). **인앱/프리뷰 전용**(일반 SwiftUI라 정상 재생). 현재 **목록 빈 상태(DeliveryListView)** 에서 사용. 모션은 `TimelineView(.animation)` 공유 시간축 + 위상(phase) 기반 — 각 속도선이 항상 화면 전체에 균등 분배돼 우→좌로 흐름(이전 `repeatForever`+`delay` 방식의 뭉침/트럭 뒤 출현 문제 해결). `Color(hex: UInt32)` 포함. 위젯에선 미사용.
  - (`RoamingTruckView` 좌우 왕복도 `CompactIslandViews.swift`에 미사용 잔존.)

### 배송 타임라인 (전 화면 고정 5단계 통일)
- **모든 타임라인 = 고정 5단계 진행바**(`collapsedStages`/`collapsedStepIndex`): 전체 배송 과정을 항상 깔고 진행된 만큼만 채움(남은 단계 흐리게), 트럭은 현재 단계. DI 접힘 원형링(`status.progress`)도 동일 기준.
- **예외 — 인앱 목록 아이템을 펼쳤을 때만** 지나온 **택배사 원본 이벤트 메시지**(세로 타임라인, 점마다 `description`) 표시.
- (구) 위젯의 "이벤트 개수 기반 가변 점(전부 지나감)" 방식은 폐기 — "지나온 것만 보이고 남은 과정이 안 보이던" 문제 때문. `eventCount` compact 필드는 계속 채우지만 **위젯 타임라인에선 미사용**.
- 데이터: 서버 `GET /api/trackings` 목록이 각 택배의 `events` 전체 포함(`TrackingListItem.events`). LA는 위젯 타깃이 `TrackingEvent`를 못 보므로 **compact 필드(`eventCount`/`statusLabel`)만** 전달.
- **상태 단계 = 택배사 코드 5개**(접수·집화완료·간선·배송출발·배송완료). `statusMapper` 가 tracker.delivery 코드를 **1:1 매핑**(IN_TRANSIT→간선(inTransitIn), OUT_FOR_DELIVERY→배송출발). **간선상차/하차·배송중 세분화(문구 키워드 추측)는 폐기** → enum 의 `inTransitOut`/`delivering` 은 미사용(deprecated, 호환용 유지). `DeliveryStatus.collapsedStages`(5)/`collapsedStepIndex`(inTransitOut→간선2, delivering→배송출발3). 게이지·트럭 위치용 `progress`는 **5단계 균등 0.1/0.3/0.5/0.7/0.9**(표시 전용, 서버 전진 판정 STATUS_T_VALUES 와 별개 — 파일 상단 표 참조).
- 인앱(`TrackingRowView`): **접힘 가로바·폴백 타임라인 = 고정 5단계**(`collapsedStages`). **펼침 세로 타임라인 = 실제 events 기반**(점마다 원본 `description` 라벨). (②) `eventDotBar` 미사용.
- 위젯: 잠금화면 `LockScreenStatusTimeline`·DI 펼침 `ExpandedMetroTimelineView` 모두 **고정 5단계**(`collapsedStepIndex`). DI 펼침 center = 물품명 → 가로 타임라인(현재 노드=커스텀 트럭) → 단계 라벨 → 상태·날짜 가로줄(bottom 영역 미사용, 좌측 고정 트럭 제거 — 2개 동시 표시는 펼침 160pt 상한으로 폐기, primary 1개만). 인앱 펼침 세로 타임라인은 노드마다 원본 메시지→위치→시간 세로 정렬(레일 구조, 점-선 간격 4pt). **현재 상태 텍스트 = `status.displayName`(예: 간선상차)로 인앱·DI·잠금화면 전부 통일**. 택배사 **원본 메시지는 인앱 펼침 타임라인 점 라벨에만**(`TrackingRowView`).
- `ExpandedTruckPathView`(폐기된 Island Circuit 1차 디자인) 삭제됨.

### 잠금화면 idle (항상 노출)
- 좌측 정적 트럭 + 우측 **`> BOUNCE` 버튼**(`BounceTruckIntent: LiveActivityIntent`). 탭 시 트럭 y오프셋(`truckBounce`)을 단계 갱신 → **8비트풍 스냅 바운스**(위젯 트럭에 `.animation(nil)`). `BounceGate` 액터로 진행 중 재탭 무시.
- BOUNCE 버튼 외형 = 앱 빨강 ADD 버튼과 동일한 픽셀 박스. 앱 `PixelTheme` 는 위젯에서 못 쓰므로 `WaitoWidgetColors.swift` 에 self-contained 복제(`wPixelBox`/`wPixelRed`/`WNotchedRectangle`/`WPixelBorderShape`).
- 배경 = `Color("bg")`(에셋), idle 카드 세로 꽉 채움.
- **픽셀 폰트 Galmuri9**: `pixelFont(_:)` 가 `PixelFont.swift`(앱·위젯 공유)로 이동, `Font.custom("Galmuri9-Regular")`. `Fonts/Galmuri9.ttf` + 두 타깃 `UIAppFonts` 등록.

### 디버그
- DEBUG 빌드에선 오류 팝업 억제(`DeliveryListView`에서 `showError` 게이팅) — 로컬 서버 미가동 시 네트워크 오류 팝업 방지.
- **테스트 운송장 `test970719`**(서버 `trackerApi.ts`/`pollingService.ts`): tracker.delivery 실제 조회 없이 더미 배송 데이터 응답. **`created_at` 기준 2시간마다 1단계 전진**(접수→집화→간선→배송출발→배송완료, 5단계 = 택배사 코드), **배송완료에서 멈춤(순환 없음 — `testStepIndex` 가 마지막 단계에 cap)**. 배송완료 시 `delivered_at` 설정 → 이후 폴링·푸시 제외(재등록 전까지). 30분 cron 은 `tracking_number=test970719 AND delivered_at IS NULL` 이면서 **활성 디바이스(apns_token 보유)** 인 행만 폴링(`pollTestTracking` 진입 시 재확인) — 앱에서 지운 뒤 구설치/desync 행이 계속 푸시하던 문제 방지(부팅 시 apns_token 없는 디바이스의 test 행도 정리). webhook 등록은 skip. 빠른 확인은 `TEST_STEP_INTERVAL_MS` 를 임시 단축.
- **관리자 모드(릴리즈에서도 동작)**: `SettingsView` 버전 박스 **5탭 → 비밀번호 `970719`** 입력 시 ON(`@AppStorage("admin_mode")`). 효과 = **디버그 토글(TEST DATA / DEBUG SUBSCRIPTION)만 노출**(`showDebugTools = DEBUG || adminMode`). 더미·구독을 자동으로 켜지 않고 사용자가 토글로 직접 제어. **켜진 상태에서 버전 5탭 재실행 → OFF**: 토글 숨김 + 켜뒀던 효과 원복(`showDummyData=false`, `setDebugUnlocked(false)`). 토글 정의/게이팅(`dummyTrackings`/`showDummyData`)은 `#if DEBUG` 밖이라 릴리즈에서도 동작. ⚠️ `admin_mode`(UI 가시성)와 `debug_unlocked`(유료 해제, DEBUG SUBSCRIPTION 토글이 제어)는 **별도 키로 분리** — 실구독과도 무관(`setDebugUnlocked` 가 실구독을 끄지 않음). 항상노출은 구독 게이팅이라 DEBUG SUBSCRIPTION 을 켜야 실제 동작.

---

## 배포 / 운영 (실제)
- **서버**: Vultr 인스턴스 `158.247.223.154`(Ubuntu, 기존 brawlytics와 공존). Waito는 **포트 3001**, pm2 `waito`, `/var/www/waito/server`(repo sparse-checkout: `server/`만). `APNS_PRODUCTION=true`.
- **앱 ↔ 서버**: RELEASE `APIClient.baseURL = http://158.247.223.154:3001` (도메인/HTTPS 미사용 → `Info.plist` ATS `NSAllowsArbitraryLoads`). DEBUG는 로컬 IP.
  - ⚠️ **ATS 함정**: `NSAllowsArbitraryLoads` 와 `NSAllowsLocalNetworking` 을 **함께** 넣으면 iOS 10+ 에서 세분화 키(LocalNetworking)가 우선 적용되어 ArbitraryLoads 가 무시됨 → 사설 IP만 허용, **공인 IP(운영 서버) 차단**. DEBUG(사설 IP)는 통과·Release/TestFlight(공인 IP)만 네트워크 오류 나는 원인이었음. → `NSAllowsArbitraryLoads` **단독**으로 유지.
- **자동배포**: `.github/workflows/deploy.yml` — `server/**` push 시 GitHub Actions가 SSH로 Vultr 접속 → `git pull && npm ci && build && pm2 restart`. 시크릿 `VULTR_SSH_KEY`/`VULTR_HOST`.
- ⚠️ **브랜치 정책**: `main` 직접 푸시 금지 — push 시 자동배포가 트리거됨. 모든 작업은 **`dev` 브랜치**에 커밋·푸시하고, 검증 후 main 으로 머지(배포)한다.
- **버전 상향 (main 머지 시 — 확인 후 선택)**: main 머지 전에 Claude 는 **버전(MARKETING_VERSION)을 올릴지 사용자에게 한 번 확인**한다. 올리라고 하면 `scripts/bump-version.sh`(patch +0.0.1, 앱+위젯 4곳 동시) 실행 후 커밋, 유지하라고 하면 그대로 머지. (자동/강제 버전업 없음 — pre-push 훅은 제거됨)
  - ⚠️ Xcode Cloud 가 매 빌드를 App Store Connect 에 올리므로, **App Store 심사 제출**용이면 이전 승인 버전보다 높은 버전이어야 한다(같은 버전 유지는 TestFlight 반복 빌드엔 무방, 심사 제출엔 트레인 마감 ITMS-90062/90186 유발).
  - `scripts/bump-version.sh` 는 수동 버전업 도구로 유지.
- **credential 만료 알림**: 만료 3일 전부터 매일 이메일(`emailService` = Resend HTTP API, `RESEND_API_KEY`). 메일에 운영 admin 갱신 링크(시크릿 포함) 버튼.
- `.env`/`certs/*.p8`/`*.ttf 위치` 주의: `.env`·`certs/`는 gitignore — 서버엔 scp로 직접.

---

## Swift 동시성 / 빌드 설정

- **최소 배포 타깃 = iOS 18.6**(앱 타깃 `IPHONEOS_DEPLOYMENT_TARGET`). 기술적 하한은 push-to-start(17.2)·`LiveActivityIntent`·`@Observable`(17) 때문에 17.2 이나, 현재 18.6 로 설정. ⚠️ 위젯 익스텐션 타깃은 프로젝트 기본값을 상속하므로 앱과 동일 하한인지 확인 필요.
- **`SWIFT_DEFAULT_ACTOR_ISOLATION = nonisolated`** (`project.pbxproj` 4개 빌드설정). Xcode가 한때 이를 `MainActor` 로 자동 설정 → 모든 타입이 암묵적 `@MainActor` 가 되어, `actor APIClient`/위젯 `BounceTruckIntent` 가 데이터 모델(DTO·`DeliveryAttributes`)의 MainActor 격리 conformance 와 충돌(Swift 6 모드 에러). `nonisolated` 로 되돌려 해결.
- 대신 UI 상태관리 클래스는 **`@MainActor` 명시**: `TrackingService`·`TruckConfigStore`·`SubscriptionManager`(모두 `@Observable`). 데이터 모델/DTO 는 격리 없음 → actor·위젯 어디서든 인코딩/디코딩 가능.
- ⚠️ 새 `@Observable` 상태관리 클래스 추가 시 `@MainActor` 를 직접 붙일 것(자동 추론 없음).

---

## 구현 우선순위

```
1단계: Live Activity 기본 틀 + 검정 배경 착시 확인
2단계: 트럭 아이콘 t값 기반 위치/회전 계산
3단계: 배송 단계 → t값 매핑 + 애니메이션
4단계: 택배사 API 연동 + 폴링
5단계: 수익 모델 (구독 + 트럭 스킨)
```

---

## 참고 레퍼런스

- **Pixel Pals** (Christian Selig) — Dynamic Island 착시 구현 방식
- **Apple ActivityKit 공식 문서** — Live Activity API
- **DeliveryTracker (tracker.delivery)** — 한국 택배사 비공식 API

## Skill routing

When the user's request matches an available skill, ALWAYS invoke it using the Skill
tool as your FIRST action. Do NOT answer directly, do NOT use other tools first.
The skill has specialized workflows that produce better results than ad-hoc answers.

Key routing rules:
- Product ideas, "is this worth building", brainstorming → invoke office-hours
- Bugs, errors, "why is this broken", 500 errors → invoke investigate
- Ship, deploy, push, create PR → invoke ship
- QA, test the site, find bugs → invoke qa
- Browser testing, screenshot, page interaction, headless browser, navigate URL → invoke browse
- 화면(SwiftUI) 구현·수정 루프 → invoke build-screen
- Code review, check my diff → invoke review
- Update docs after shipping → invoke document-release
- Weekly retro → invoke retro
- Design system, brand → invoke design-consultation
- Visual audit, design polish → invoke design-review
- Architecture review → invoke plan-eng-review
- Save progress, checkpoint, resume → invoke context-save / context-restore
- Code quality, health check → invoke health
- 노션 프로젝트에 할일/태스크 등록 → invoke project-task-add
  - 한국어 트리거(아래 표현이면 직접 답하지 말고 무조건 project-task-add 호출):
    "이거 (어떤) 프로젝트에 할일로 추가해줘", "OO 프로젝트에 OO 작업 등록", "할일 만들어줘",
    "노션에 태스크 추가", "이거 할일로 등록", "process database에 추가"
  - 대상 프로젝트가 불명확하면 스킬 실행 중 사용자에게 어떤 프로젝트인지 물어 진행
