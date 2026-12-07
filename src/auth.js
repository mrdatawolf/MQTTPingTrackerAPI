import crypto from 'node:crypto';

// Cloudflare Access check (PLAN.md §6). Access signs in users at the edge
// and adds a signed JWT to every request it lets through (the
// Cf-Access-Jwt-Assertion header, and the CF_Authorization cookie). Checking
// that JWT here means a request that skips the tunnel, e.g. straight to the
// NAS's LAN port, is still refused. The JWT's email is the user's identity.
//
// Off unless CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD are both set, so local
// dev and the LAN test port keep working until it's switched on.

const LEEWAY_S = 60; // clock skew allowed on exp/nbf
const REFETCH_MIN_MS = 60_000; // an unknown kid refetches keys at most this often

const b64url = (s) => Buffer.from(s, 'base64url');

// Pure apart from the crypto check: getKey(kid) returns a public KeyObject
// or null. Returns { payload } or { error }.
export function verifyJwt(token, { getKey, audience, issuer, now = Date.now() }) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) return { error: 'malformed token' };
  let header;
  let payload;
  try {
    header = JSON.parse(b64url(parts[0]).toString('utf8'));
    payload = JSON.parse(b64url(parts[1]).toString('utf8'));
  } catch {
    return { error: 'malformed token' };
  }
  if (header.alg !== 'RS256') return { error: `unexpected alg ${header.alg}` };
  const key = getKey(header.kid);
  if (!key) return { error: 'unknown signing key' };
  const signed = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64url(parts[2]));
  if (!signed) return { error: 'bad signature' };

  const t = Math.floor(now / 1000);
  if (payload.iss !== issuer) return { error: 'wrong issuer' };
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(audience)) return { error: 'wrong audience' };
  if (typeof payload.exp !== 'number' || payload.exp + LEEWAY_S < t) return { error: 'expired' };
  if (typeof payload.nbf === 'number' && payload.nbf - LEEWAY_S > t) return { error: 'not yet valid' };
  return { payload };
}

export function readCookie(header, name) {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Express middleware. teamDomain like "example.cloudflareaccess.com";
// audience is the Access application's AUD tag.
export function createAccessAuth({ teamDomain, audience, fetchImpl = fetch, log = console }) {
  if (!teamDomain || !audience) return null;
  const host = teamDomain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const issuer = `https://${host}`;
  const keys = new Map();
  let lastFetch = 0;

  async function loadKeys() {
    lastFetch = Date.now();
    const res = await fetchImpl(`${issuer}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`Access certs: HTTP ${res.status}`);
    const { keys: jwks = [] } = await res.json();
    keys.clear();
    for (const jwk of jwks) {
      if (jwk.kid && jwk.kty === 'RSA') keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
    }
  }

  async function keyFor(token) {
    let kid;
    try {
      kid = JSON.parse(b64url(token.split('.')[0]).toString('utf8')).kid;
    } catch {
      return;
    }
    // Cloudflare rotates its keys; a new kid means it's time to refetch.
    if (!keys.has(kid) && Date.now() - lastFetch > REFETCH_MIN_MS) {
      try {
        await loadKeys();
      } catch (err) {
        log.error('[MQTTAPI] could not load Cloudflare Access keys:', err.message);
      }
    }
  }

  return async function accessAuth(req, res, next) {
    // The container healthcheck calls this directly, with no Access token.
    if (req.path === '/health') return next();
    const token = req.get('cf-access-jwt-assertion') || readCookie(req.get('cookie'), 'CF_Authorization');
    if (token) await keyFor(token);
    const { payload, error } = token
      ? verifyJwt(token, { getKey: (kid) => keys.get(kid) ?? null, audience, issuer })
      : { error: 'no Access token' };
    if (payload) {
      req.user = { email: payload.email ?? payload.common_name ?? null };
      return next();
    }
    // /api/login is opened as a page (see server.js), so it gets the page answer.
    if (req.path.startsWith('/api') && req.path !== '/api/login') {
      res.status(401).json({ error: `Not signed in (${error})` });
    } else {
      res.status(403).type('text').send('Open this app through its Cloudflare Access address to sign in.');
    }
  };
}

// Where /api/login sends the browser back to: a path on this site only, so
// the route can't be used to bounce someone to another site.
export function safeReturnPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  return value;
}
