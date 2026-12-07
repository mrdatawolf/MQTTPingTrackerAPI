import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyJwt, readCookie, createAccessAuth, safeReturnPath } from '../src/auth.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const ISSUER = 'https://team.cloudflareaccess.com';
const AUD = 'app-aud-tag';
const NOW = Date.parse('2026-12-04T12:00:00Z');
const t = Math.floor(NOW / 1000);

function sign(payload, { kid = 'k1', alg = 'RS256', key = privateKey } = {}) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${enc({ alg, kid })}.${enc(payload)}`;
  return `${head}.${crypto.sign('RSA-SHA256', Buffer.from(head), key).toString('base64url')}`;
}
const good = { iss: ISSUER, aud: [AUD], exp: t + 3600, nbf: t - 10, email: 'a@example.com' };
const opts = { getKey: (kid) => (kid === 'k1' ? publicKey : null), audience: AUD, issuer: ISSUER, now: NOW };

test('accepts a valid Access token', () => {
  assert.equal(verifyJwt(sign(good), opts).payload.email, 'a@example.com');
});

test('rejects bad signature, wrong audience or issuer, expiry and unknown key', () => {
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  assert.equal(verifyJwt(sign(good, { key: other }), opts).error, 'bad signature');
  assert.equal(verifyJwt(sign({ ...good, aud: ['other'] }), opts).error, 'wrong audience');
  assert.equal(verifyJwt(sign({ ...good, iss: 'https://evil' }), opts).error, 'wrong issuer');
  assert.equal(verifyJwt(sign({ ...good, exp: t - 3600 }), opts).error, 'expired');
  assert.equal(verifyJwt(sign(good, { kid: 'k2' }), opts).error, 'unknown signing key');
  assert.equal(verifyJwt(sign(good, { alg: 'HS256' }), opts).error, 'unexpected alg HS256');
  assert.equal(verifyJwt('nope', opts).error, 'malformed token');
});

test('readCookie finds the Access cookie', () => {
  assert.equal(readCookie('a=1; CF_Authorization=tok.en.x; b=2', 'CF_Authorization'), 'tok.en.x');
  assert.equal(readCookie(undefined, 'CF_Authorization'), null);
});

test('middleware is off without config, and guards /api but not /health when on', async () => {
  assert.equal(createAccessAuth({}), null);
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const fetchImpl = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });
  const mw = createAccessAuth({ teamDomain: 'team.cloudflareaccess.com', audience: AUD, fetchImpl });
  const run = async (path, headers = {}) => {
    const out = { next: false, status: 200, user: null };
    const req = { path, get: (h) => headers[h.toLowerCase()] };
    const res = { status(c) { out.status = c; return this; }, json() { return this; }, type() { return this; }, send() { return this; } };
    await mw(req, res, () => { out.next = true; out.user = req.user; });
    return out;
  };
  assert.equal((await run('/health')).next, true);
  assert.equal((await run('/api/connections')).status, 401);
  assert.equal((await run('/')).status, 403);
  const token = sign({ ...good, exp: Math.floor(Date.now() / 1000) + 3600, nbf: undefined });
  const ok = await run('/api/connections', { 'cf-access-jwt-assertion': token });
  assert.equal(ok.next, true);
  assert.equal(ok.user.email, 'a@example.com');
});

test('safeReturnPath keeps same-site paths only', () => {
  assert.equal(safeReturnPath('/?location=abc'), '/?location=abc');
  assert.equal(safeReturnPath('/'), '/');
  for (const bad of [undefined, '', 'https://evil.example/', '//evil.example/', '/\\evil.example', 'evil', ['/a']]) {
    assert.equal(safeReturnPath(bad), '/', String(bad));
  }
});

test('/api/login gets the page answer, not JSON, when not signed in', async () => {
  const mw = createAccessAuth({ teamDomain: 'team.cloudflareaccess.com', audience: AUD, fetchImpl: async () => ({ ok: true, json: async () => ({ keys: [] }) }) });
  const out = { status: 200, json: false };
  const res = { status(c) { out.status = c; return this; }, json() { out.json = true; return this; }, type() { return this; }, send() { return this; } };
  await mw({ path: '/api/login', get: () => undefined }, res, () => {});
  assert.equal(out.status, 403);
  assert.equal(out.json, false);
});
