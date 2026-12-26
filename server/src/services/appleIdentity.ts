import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { config } from '../config.js';

const APPLE_ISSUER = 'https://appleid.apple.com';
const appleKeys = createRemoteJWKSet(new URL(`${APPLE_ISSUER}/auth/keys`));

/**
 * Apple 로그인 토큰을 검증하고 Apple 사용자 식별자를 돌려준다.
 * 서명, 발급자, 대상 앱, 만료 중 하나라도 맞지 않으면 예외를 던진다.
 */
export async function verifyAppleIdentity(identityToken: string, keys: JWTVerifyGetKey = appleKeys): Promise<string> {
  const { payload } = await jwtVerify(identityToken, keys, {
    algorithms: ['RS256'],
    issuer: APPLE_ISSUER,
    audience: config.apns.bundleId,
    maxTokenAge: '10 minutes',   // 앱은 로그인 직후 바로 보낸다. 오래된 토큰 재사용을 막는다
    requiredClaims: ['sub', 'exp'],
  });
  return payload.sub!;
}
