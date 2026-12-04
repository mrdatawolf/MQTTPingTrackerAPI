import { createAlerts, notificationFor } from './alerts.js';

// Runs the alert engine (alerts.js) on a timer against the current location
// health, stores what it decides and sends the pushes. Wiring only: the
// rules are in alerts.js, SQL in db.js, sending in push.js.

const INTERVAL_MS = 5_000;

export async function createAlerting({ getConnections, store, push, settings, log = console, now = Date.now }) {
  const alerts = createAlerts({
    openAlerts: await store.listOpenAlerts(),
    ignores: await store.listIgnores(),
    settings,
    startedAt: now(),
  });
  let timer = null;
  let busy = false;

  async function apply(action, at) {
    const name = action.alert?.label ?? action.alert?.subjectId ?? action.subjectId;
    if (action.type === 'open') {
      await store.openAlert(action.alert);
      log.log(`[MQTTAPI] alert opened: ${name} is down`);
    } else if (action.type === 'resolve') {
      await store.resolveAlert(action.alert.id, new Date(at).toISOString(), action.reason);
      log.log(`[MQTTAPI] alert resolved (${action.reason}): ${name}`);
    } else if (action.type === 'unignore') {
      await store.removeIgnore(action.subjectId);
      log.log(`[MQTTAPI] ignore ended, back up: ${action.subjectId}`);
    }
    if (action.notify) await push.sendToAll(notificationFor(action, at));
  }

  async function runOnce(at = now()) {
    const { locations } = await getConnections();
    const actions = alerts.evaluate(locations, at);
    for (const action of actions) await apply(action, at);
    return actions;
  }

  return {
    runOnce,
    start() {
      timer = setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
          await runOnce();
        } catch (err) {
          log.error('[MQTTAPI] alerting run failed:', err);
        } finally {
          busy = false;
        }
      }, INTERVAL_MS);
      timer.unref();
    },
    stop: () => clearInterval(timer),

    async ignore(subjectId, ignoredBy = null) {
      const record = alerts.ignore(subjectId, new Date(now()).toISOString(), ignoredBy);
      await store.addIgnore(subjectId, record.ignoredAt, ignoredBy);
      return record;
    },
    async unignore(subjectId) {
      alerts.unignore(subjectId);
      await store.removeIgnore(subjectId);
    },
    listIgnores: () => alerts.listIgnores(),
    listOpen: () => alerts.listOpen(),

    // Adds the shared ignore and any open alert to each location.
    annotate(snapshot) {
      return {
        ...snapshot,
        locations: snapshot.locations.map((l) => ({
          ...l,
          ignored: alerts.getIgnore(l.subjectId),
          alert: alerts.getOpen(l.subjectId),
        })),
      };
    },
  };
}
