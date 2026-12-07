// Every /api call goes through here, so an expired Cloudflare Access session
// is noticed in one place (../PLAN.md §6).
//
// Without a session, Access answers with a 302 to its own login site. A
// normal fetch would follow that to another origin and fail as a vague
// network error, so redirects are not followed: a redirect from /api can only
// mean "sign in". The gateway's own JWT check answers 401 instead.
//
// Signing in needs a full page load that reaches the network. A reload is no
// good, because the service worker answers it from cache. /api/login is under
// /api, which the service worker never handles: Access catches it, shows its
// login, and the gateway then sends the browser back into the app.

export class SignedOutError extends Error {
  constructor() {
    super('Your sign-in has expired.');
    this.name = 'SignedOutError';
  }
}

export function isSignedOut(res) {
  return res.type === 'opaqueredirect' || res.status === 401;
}

export function loginUrl(returnTo = '/') {
  return `/api/login?to=${encodeURIComponent(returnTo)}`;
}

// Go to the login on our own only if we haven't just tried: if a sign-in
// comes back still signed out, a button beats a redirect loop.
export const AUTO_SIGN_IN_GAP_MS = 2 * 60_000;
export function shouldAutoSignIn(lastTriedAt, now = Date.now()) {
  const last = Number(lastTriedAt);
  return !Number.isFinite(last) || last <= 0 || now - last > AUTO_SIGN_IN_GAP_MS;
}

const listeners = new Set();
export function onSignedOut(listener) {
  listeners.add(listener);
}

export async function api(url, init = {}) {
  const res = await fetch(url, { ...init, redirect: 'manual' });
  if (isSignedOut(res)) {
    for (const listener of listeners) listener();
    throw new SignedOutError();
  }
  return res;
}

export async function getJson(url, init) {
  const res = await api(url, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const TRIED_KEY = 'signInTriedAt';

// The full-page trip to Cloudflare's login, back to where the user was.
export function signIn({ storage = sessionStorage, location: loc = location } = {}) {
  storage.setItem(TRIED_KEY, String(Date.now()));
  loc.assign(loginUrl(loc.pathname + loc.search));
}

export function canAutoSignIn(storage = sessionStorage) {
  return shouldAutoSignIn(storage.getItem(TRIED_KEY));
}
