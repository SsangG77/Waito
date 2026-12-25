import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApnsRequest, ApnsResult } from '../src/services/apnsClient.js';
import { closeDb, getDb, initDb } from '../src/db/database.js';
import { notifyStalledTrackings } from '../src/services/stalledNotifier.js';
import { stalledDays } from '../src/services/stalledRule.js';
import { DeliveryStatus } from '../src/types/delivery.js';

const { sendAlertPush, sendLiveActivityPush } = vi.hoisted(() => ({
  sendAlertPush: vi.fn<(req: ApnsRequest) => Promise<ApnsResult>>(),
  sendLiveActivityPush: vi.fn<(req: ApnsRequest) => Promise<ApnsResult>>(),
}));
vi.mock('../src/services/apnsClient.js', () => ({
  sendAlertPush, sendLiveActivityPush, LIVE_ACTIVITY_TOPIC: 'test',
}));

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** 한국 시간 낮 12시 */
const NOON = Date.parse('2026-12-25T03:00:00Z');
const sqlite = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

describe('갱신 멈춤 판정', () => {
  const at = (days: number) => ({
    current_status: DeliveryStatus.InTransitIn,
    last_event_time: new Date(NOON - days * DAY).toISOString(),
    last_polled_at: sqlite(NOON),
    polling_stopped_at: null,
  });

  it('국내는 3일, 해외는 7일부터', () => {
    expect(stalledDays(at(2.99), false, NOON)).toBeNull();
    expect(stalledDays(at(3), false, NOON)).toBe(3);
    expect(stalledDays(at(6.99), true, NOON)).toBeNull();
    expect(stalledDays(at(7), true, NOON)).toBe(7);
  });
  it('시간대가 붙은 시각을 그대로 해석', () => {
    expect(stalledDays({ ...at(0), last_event_time: '2026-12-22T12:00:00.000+09:00' }, false, NOON)).toBe(3);
  });
  it('배송완료, 기록 없음, 조회를 멈춘 번호, 읽을 수 없는 시각은 판정하지 않음', () => {
    expect(stalledDays({ ...at(9), current_status: DeliveryStatus.Delivered }, false, NOON)).toBeNull();
    expect(stalledDays({ ...at(9), last_event_time: null }, false, NOON)).toBeNull();
    expect(stalledDays({ ...at(9), polling_stopped_at: sqlite(NOON) }, false, NOON)).toBeNull();
    expect(stalledDays({ ...at(9), last_event_time: '알 수 없음' }, false, NOON)).toBeNull();
  });
  it('우리 쪽 조회가 24시간 넘게 실패 중이면 판정하지 않음', () => {
    expect(stalledDays({ ...at(9), last_polled_at: sqlite(NOON - 25 * HOUR) }, false, NOON)).toBeNull();
    expect(stalledDays({ ...at(9), last_polled_at: null }, false, NOON)).toBeNull();
  });
});

describe('갱신 멈춤 전달', () => {
  const originalCwd = process.cwd();

  beforeEach(() => {
    // getDb 는 실행 폴더의 waito.db 를 연다. 로컬 DB 를 건드리지 않게 테스트마다 새 임시 폴더에서 연다.
    process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'waito-stalled-')));
    initDb();
    vi.useFakeTimers({ toFake: ['Date'], now: NOON });
    sendAlertPush.mockReset().mockResolvedValue({ ok: true, status: 200 });
    sendLiveActivityPush.mockReset().mockResolvedValue({ ok: true, status: 200 });
    getDb().prepare(`INSERT INTO devices (id, device_token, apns_token, live_activity_push_token, la_tracking_ids)
                     VALUES (1, 'dev', 'apns', 'la', '[1]')`).run();
    getDb().prepare(`INSERT INTO trackings (id, device_id, carrier_id, tracking_number, item_name, current_status)
                     VALUES (1, 1, 'cj', '123', '충전기', 'inTransitIn')`).run();
  });
  afterEach(() => {
    vi.useRealTimers();
    closeDb();
  });
  afterAll(() => process.chdir(originalCwd));

  const setEvent = (ms: number) =>
    getDb().prepare('UPDATE trackings SET last_event_time = ? WHERE id = 1').run(new Date(ms).toISOString());
  /** 그 시각에 조회가 성공한 뒤 판정을 돌린다 */
  const run = async (nowMs: number) => {
    vi.setSystemTime(nowMs);
    getDb().prepare('UPDATE trackings SET last_polled_at = ? WHERE id = 1').run(sqlite(nowMs));
    await notifyStalledTrackings(nowMs);
  };
  const aps = (req: ApnsRequest) => req.payload.aps as Record<string, any>;
  const cardDays = (call: number) =>
    aps(sendLiveActivityPush.mock.calls[call][0])['content-state'].items[0].stalledDays;

  it('멈춘 순간 알림 1번, 일수가 바뀔 때만 카드 갱신, 다시 움직이면 표시 해제', async () => {
    setEvent(NOON - 3 * DAY);
    await run(NOON);
    await run(NOON + 5 * MINUTE);
    expect(sendAlertPush).toHaveBeenCalledTimes(1);
    expect(aps(sendAlertPush.mock.calls[0][0]).alert).toEqual({
      title: '충전기',
      body: '3일째 새 배송 기록이 없어요. 택배사 앱에서 직접 확인해 보세요.',
    });
    expect(sendLiveActivityPush).toHaveBeenCalledTimes(1);
    expect(cardDays(0)).toBe(3);
    expect(aps(sendLiveActivityPush.mock.calls[0][0]).alert).toBeUndefined();

    await run(NOON + DAY);
    expect(cardDays(1)).toBe(4);
    expect(sendAlertPush).toHaveBeenCalledTimes(1);

    setEvent(NOON + DAY);
    await run(NOON + DAY + HOUR);
    expect(cardDays(2)).toBeNull();
    expect(sendAlertPush).toHaveBeenCalledTimes(1);

    // 새 기록 뒤에 다시 멈추면 새로 1번 알린다
    await run(NOON + 4 * DAY);
    expect(sendAlertPush).toHaveBeenCalledTimes(2);
  });

  it('심야에는 알림을 미뤘다가 아침에 보냄', async () => {
    const midnight = Date.parse('2026-12-25T15:00:00Z');   // 한국 시간 0시
    setEvent(midnight - 3 * DAY);
    await run(midnight);
    expect(sendAlertPush).not.toHaveBeenCalled();
    await run(midnight + 8 * HOUR);
    expect(sendAlertPush).toHaveBeenCalledTimes(1);
  });

  it('오래전에 멈춘 택배는 알림 없이 표시만', async () => {
    setEvent(NOON - 30 * DAY);
    await run(NOON);
    expect(sendAlertPush).not.toHaveBeenCalled();
    expect(cardDays(0)).toBe(30);
  });

  it('통신 실패는 다음 주기에 다시, 거부된 토큰은 다시 보내지 않음', async () => {
    setEvent(NOON - 3 * DAY);
    sendAlertPush.mockResolvedValueOnce({ ok: false, status: 0, reason: 'timeout' });
    sendLiveActivityPush.mockResolvedValueOnce({ ok: false, status: 503 });
    await run(NOON);
    sendAlertPush.mockResolvedValue({ ok: false, status: 400, reason: 'BadDeviceToken' });
    await run(NOON + 5 * MINUTE);
    await run(NOON + 10 * MINUTE);
    expect(sendAlertPush).toHaveBeenCalledTimes(2);
    expect(sendLiveActivityPush).toHaveBeenCalledTimes(2);
  });

  it('카드에 담기지 않은 택배는 카드를 건드리지 않음', async () => {
    getDb().prepare("UPDATE devices SET la_tracking_ids = '[99]' WHERE id = 1").run();
    setEvent(NOON - 3 * DAY);
    await run(NOON);
    expect(sendLiveActivityPush).not.toHaveBeenCalled();
    expect(sendAlertPush).toHaveBeenCalledTimes(1);
  });
});
