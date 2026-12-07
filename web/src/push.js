// Alerts on this phone (web/TODO.md §3): subscribe this browser to the
// gateway's Web Push (../PLAN.md §8). The pure helpers at the top are unit
// tested; the rest is thin browser glue.

import { api } from './api.js';

// The VAPID key comes as URL-safe base64; PushManager wants bytes.
export function urlBase64ToUint8Array(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// Why push can't work in this browser, or null if it can.
export function pushUnsupportedReason({ secure, serviceWorker, pushManager, notification, ios, standalone }) {
  if (ios && !standalone) {
    return 'On iPhone, alerts only work in the installed app: tap Share, then "Add to Home Screen", and open it from there.';
  }
  if (!secure) return 'Alerts need the https:// address of this app.';
  if (!serviceWorker || !pushManager || !notification) return "This browser doesn't support push notifications.";
  return null;
}

export function browserPushEnv(win = window) {
  const nav = win.navigator;
  return {
    secure: win.isSecureContext,
    serviceWorker: 'serviceWorker' in nav,
    pushManager: 'PushManager' in win,
    notification: 'Notification' in win,
    ios: /iPhone|iPad|iPod/.test(nav.userAgent),
    standalone: win.matchMedia?.('(display-mode: standalone)').matches || nav.standalone === true,
  };
}

async function post(url, body, method = 'POST') {
  const res = await api(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({}));
    throw new Error(error ?? `HTTP ${res.status}`);
  }
}

export async function currentSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

// Must run from a tap: browsers only show the permission prompt then.
export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications were not allowed.');
  const res = await api('/api/push/vapid-public-key');
  if (!res.ok) throw new Error(res.status === 503 ? "Alerts aren't set up on the server yet." : `HTTP ${res.status}`);
  const { publicKey } = await res.json();
  const reg = await navigator.serviceWorker.ready;
  const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
  await post('/api/push/subscribe', subscription.toJSON());
  return subscription;
}

// Re-sends an existing subscription, in case the gateway lost it (new
// database). Saving one is idempotent on the gateway.
export const resyncPush = (subscription) => post('/api/push/subscribe', subscription.toJSON());

export async function disablePush(subscription) {
  await post('/api/push/subscribe', { endpoint: subscription.endpoint }, 'DELETE');
  await subscription.unsubscribe();
}

export const testPush = (subscription) => post('/api/push/test', { endpoint: subscription.endpoint });
