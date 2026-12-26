import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { request, pushTrackingUpdate } = vi.hoisted(() => ({ request: vi.fn(), pushTrackingUpdate: vi.fn() }));
vi.mock('graphql-request', async importOriginal => ({
  ...(await importOriginal<typeof import('graphql-request')>()),
  GraphQLClient: class { request = request; },
}));
vi.mock('../src/services/pushService.js', () => ({ pushTrackingUpdate, reviveExpiredActivities: vi.fn() }));

import { closeDb, getDb, initDb } from '../src/db/database.js';
import { processWebhook } from '../src/routes/webhooks.js';
import { registerWebhook } from '../src/services/trackerApi.js';

const event = { time: '2026-12-25T03:00:00Z', status: { code: 'DELIVERED' }, description: '배송완료', location: { name: '부산' } };
const delivered = { track: { lastEvent: event, events: { edges: [{ node: event }] } } };

describe('webhook 등록', () => {
  beforeEach(() => { request.mockReset().mockResolvedValue({}); });

  it('https 가 아닌 주소로는 요청하지 않는다', async () => {
    expect(await registerWebhook('kr.cjlogistics', '123', 'http://1.2.3.4:3001/webhooks/tracker')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it('https 주소면 등록하고 만료 시각을 돌려준다', async () => {
    expect((await registerWebhook('kr.cjlogistics', '123', 'https://example.com/webhooks/tracker'))?.expiresAt).toBeTruthy();
    expect(request).toHaveBeenCalledOnce();
  });
});

describe('webhook 수신', () => {
  const originalCwd = process.cwd();
  beforeEach(() => {
    process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'waito-webhook-')));
    initDb();
    request.mockReset().mockResolvedValue(delivered);
    pushTrackingUpdate.mockReset();
    getDb().prepare("INSERT INTO devices (id, device_token) VALUES (1, 'dev')").run();
    const add = getDb().prepare(`INSERT INTO trackings (id, device_id, carrier_id, tracking_number, current_status)
                                 VALUES (?, 1, ?, '123', 'inTransitIn')`);
    add.run(1, 'cj');
    add.run(2, 'logen');
  });
  afterEach(() => { closeDb(); process.chdir(originalCwd); });

  const count = () => (getDb().prepare('SELECT delivered_count c FROM devices').get() as { c: number }).c;
  const status = (id: number) => (getDb().prepare('SELECT current_status s FROM trackings WHERE id = ?').get(id) as { s: string }).s;

  it('같은 택배사의 번호만 갱신하고 배송완료 횟수를 올린다', async () => {
    await processWebhook({ carrierId: 'kr.cjlogistics', trackingNumber: '123' });
    expect([status(1), status(2), count()]).toEqual(['delivered', 'inTransitIn', 1]);
  });
  it('동시에 두 번 와도 횟수와 푸시는 한 번', async () => {
    const payload = { carrierId: 'kr.cjlogistics', trackingNumber: '123' };
    await Promise.all([processWebhook(payload), processWebhook(payload)]);
    expect(count()).toBe(1);
    expect(pushTrackingUpdate).toHaveBeenCalledOnce();
  });
  it('형식이 틀린 내용은 무시한다', async () => {
    await processWebhook(undefined);
    await processWebhook({ carrierId: 'kr.cjlogistics', trackingNumber: { $ne: 1 } });
    expect(request).not.toHaveBeenCalled();
  });
});
