import { createHash } from 'crypto';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { keys } = vi.hoisted(() => ({ keys: { current: null as any } }));
vi.mock('jose', async importOriginal => ({
  ...(await importOriginal<typeof import('jose')>()),
  createRemoteJWKSet: () => (...args: any[]) => keys.current(...args),
}));

import { config } from '../src/config.js';
import router from '../src/routes/adminAccess.js';

const OWNER = 'owner-id';
const OWNER_HASH = createHash('sha256').update(OWNER).digest('hex');
let server: Server;
let privateKey: CryptoKey;
let otherKey: CryptoKey;

function token({ sub = OWNER, aud = 'com.sangjin.Waito', iss = 'https://appleid.apple.com', iat = Math.floor(Date.now() / 1000), exp = iat + 3600, key = privateKey } = {}) {
  return new SignJWT().setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setSubject(sub).setAudience(aud).setIssuer(iss).setIssuedAt(iat).setExpirationTime(exp).sign(key);
}
async function status(identityToken?: string) {
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identityToken }),
  });
  return res.status;
}

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  keys.current = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256' }] });
  server = express().use(express.json()).use(router).listen(0);
});
afterAll(() => { server.close(); });
beforeEach(() => { config.admin.appleUserIdHash = OWNER_HASH; });

describe('앱 관리자 모드', () => {
  it('등록된 Apple 계정만 통과한다', async () => {
    expect(await status(await token())).toBe(200);
    expect(await status(await token({ sub: 'someone-else' }))).toBe(403);
    expect(await status(await token({ sub: OWNER_HASH }))).toBe(403);
  });
  it('관리자가 등록되지 않았으면 모두 거부한다', async () => {
    config.admin.appleUserIdHash = '';
    expect(await status(await token())).toBe(403);
    expect(await status(await token())).toBe(403);   // 먼저 로그인한 사람이 등록되지 않는다
    expect(await status(await token({ sub: '' }))).not.toBe(200);
  });
  it('위조, 다른 앱, 다른 발급자, 만료, 오래된 토큰을 거부한다', async () => {
    const now = Math.floor(Date.now() / 1000);
    expect(await status(await token({ key: otherKey }))).toBe(401);
    expect(await status(await token({ aud: 'com.other.app' }))).toBe(401);
    expect(await status(await token({ iss: 'https://example.com' }))).toBe(401);
    expect(await status(await token({ iat: now - 500, exp: now - 60 }))).toBe(401);
    expect(await status(await token({ iat: now - 1200, exp: now + 3600 }))).toBe(401);
    expect(await status('abc')).toBe(401);
  });
  it('토큰이 없으면 400', async () => { expect(await status()).toBe(400); });
});
