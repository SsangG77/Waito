import { createHash } from 'crypto';
import { Router, Request, Response } from 'express';
import { config } from '../config.js';
import { verifyAppleIdentity } from '../services/appleIdentity.js';

const router = Router();

// POST /api/admin-access: 앱 관리자 모드. 등록된 Apple 계정 한 개만 통과한다.
router.post('/', async (req: Request, res: Response) => {
  const identityToken: unknown = req.body?.identityToken;
  if (typeof identityToken !== 'string' || !identityToken) {
    res.status(400).json({ error: 'identityToken is required' });
    return;
  }

  let userId: string;
  try {
    userId = await verifyAppleIdentity(identityToken);
  } catch (error) {
    console.warn('[AdminAccess] Apple 로그인 확인 실패:', error instanceof Error ? error.message : error);
    res.status(401).json({ error: 'Apple sign-in could not be verified' });
    return;
  }

  // 계정 등록은 서버 설정으로만 한다. 설정이 비어 있으면 모두 거부한다
  const userIdHash = createHash('sha256').update(userId).digest('hex');
  if (!config.admin.appleUserIdHash || userIdHash !== config.admin.appleUserIdHash) {
    res.status(403).json({ error: 'Not an admin account' });
    return;
  }
  res.json({ success: true });
});

export default router;
