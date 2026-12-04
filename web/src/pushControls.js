import { browserPushEnv, pushUnsupportedReason, currentSubscription, enablePush, resyncPush, disablePush, testPush } from './push.js';

// The "Alerts on this phone" section: shows whether this browser gets alert
// notifications and turns them on/off. DOM wiring only; the logic is in
// push.js.

export async function setupPushControls({ status, enable, test, disable, dev }) {
  let subscription = null;

  function show(text, { on = false, canEnable = false } = {}) {
    status.textContent = text;
    enable.hidden = !canEnable;
    test.hidden = !on;
    disable.hidden = !on;
  }

  const showOn = () => show("On: you'll get a notification when a location goes down, and when it's back up.", { on: true });
  const showOff = () => show('Off on this device.', { canEnable: true });

  async function run(button, action) {
    for (const b of [enable, test, disable]) b.disabled = true;
    try {
      await action();
    } catch (err) {
      status.textContent = err.message;
    } finally {
      for (const b of [enable, test, disable]) b.disabled = false;
      button.blur();
    }
  }

  enable.addEventListener('click', () => run(enable, async () => {
    subscription = await enablePush();
    showOn();
  }));
  test.addEventListener('click', () => run(test, async () => {
    await testPush(subscription);
    status.textContent = 'Test sent. It should appear in a few seconds.';
  }));
  disable.addEventListener('click', () => run(disable, async () => {
    await disablePush(subscription);
    subscription = null;
    showOff();
  }));

  if (dev) {
    show('Alerts need the built app (the dev server has no service worker). Use the Docker stack or WEB_ROOT=web/dist.');
    return;
  }
  const reason = pushUnsupportedReason(browserPushEnv());
  if (reason) {
    show(reason);
    return;
  }
  if (Notification.permission === 'denied') {
    show("Notifications are blocked for this site. Allow them in the browser's site settings, then reload.");
    return;
  }
  try {
    subscription = await currentSubscription();
    if (!subscription) {
      showOff();
      return;
    }
    await resyncPush(subscription);
    showOn();
  } catch (err) {
    show(`Couldn't check alerts: ${err.message}`, { canEnable: true });
  }
}
