import { Router, Request, Response } from 'express';
import { getDb } from '../db/database.js';
import { errorSummary } from '../services/trackerApi.js';
import { pollTracking } from '../services/pollingService.js';
import { CARRIERS } from '../types/delivery.js';

const router = Router();

// POST /webhooks/tracker — tracker.delivery 콜백
// Webhook 1초 응답 제한: 즉시 202 응답 후 비동기 처리
router.post('/tracker', (req: Request, res: Response) => {
  res.status(202).json({ ok: true });

  processWebhook(req.body).catch(error => {
    console.error('[Webhook] Processing error:', errorSummary(error));
  });
});

/**
 * 콜백에는 { carrierId, trackingNumber } 만 오고, 누구나 보낼 수 있어 내용을 믿지 않는다.
 * "바뀌었다"는 신호로만 쓰고 5분 조회와 같은 경로로 다시 조회한다.
 * (기록 저장, 배송완료 횟수, 푸시가 두 경로에서 달라지지 않게 처리 코드를 한 벌만 둔다)
 */
export async function processWebhook(payload: any): Promise<void> {
  const { trackingNumber, carrierId } = payload ?? {};
  if (typeof trackingNumber !== 'string' || typeof carrierId !== 'string') {
    console.warn('[Webhook] Invalid payload');
    return;
  }

  // carrierId 는 tracker.delivery 식별자(예: kr.coupangls) → 우리 택배사 id 로 바꾼다.
  const carrierIds = CARRIERS.filter(c => c.provider === 'tracker' && c.trackerId === carrierId).map(c => c.id);
  const rows = getDb().prepare(
    'SELECT id, carrier_id FROM trackings WHERE tracking_number = ? AND delivered_at IS NULL',
  ).all(trackingNumber) as Array<{ id: number; carrier_id: string }>;

  for (const row of rows) {
    if (carrierIds.includes(row.carrier_id)) await pollTracking(row.id);
  }
}

export default router;
