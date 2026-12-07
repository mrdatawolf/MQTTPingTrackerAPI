import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSignedOut, loginUrl, shouldAutoSignIn, AUTO_SIGN_IN_GAP_MS, signIn } from '../src/api.js';

test('a redirect or a 401 from /api means signed out', () => {
  assert.equal(isSignedOut({ type: 'opaqueredirect', status: 0 }), true);
  assert.equal(isSignedOut({ type: 'basic', status: 401 }), true);
  assert.equal(isSignedOut({ type: 'basic', status: 200 }), false);
  assert.equal(isSignedOut({ type: 'basic', status: 503 }), false);
});

test('loginUrl goes through /api/login and back', () => {
  assert.equal(loginUrl('/?location=a b'), '/api/login?to=%2F%3Flocation%3Da%20b');
  assert.equal(loginUrl(), '/api/login?to=%2F');
});

test('auto sign-in only when it was not just tried', () => {
  const now = 1_000_000_000;
  assert.equal(shouldAutoSignIn(null, now), true);
  assert.equal(shouldAutoSignIn('junk', now), true);
  assert.equal(shouldAutoSignIn(String(now - 10_000), now), false);
  assert.equal(shouldAutoSignIn(String(now - AUTO_SIGN_IN_GAP_MS - 1), now), true);
});

test('signIn records the try and opens the login, returning to the same page', () => {
  const store = new Map();
  const storage = { setItem: (k, v) => store.set(k, v) };
  let went;
  signIn({ storage, location: { pathname: '/', search: '?location=x', assign: (u) => { went = u; } } });
  assert.equal(went, '/api/login?to=%2F%3Flocation%3Dx');
  assert.ok(Number(store.get('signInTriedAt')) > 0);
});
