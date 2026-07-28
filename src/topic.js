// Topic shape published by MQTTPingTracker agents:
//   <clientId>/<locationId>/<deviceId>/live/<targetId>    qos 0, not retained
//   <clientId>/<locationId>/<deviceId>/rollup/<targetId>  qos 1, not retained
//   <clientId>/<locationId>/<deviceId>/status             qos 1, retained (+ LWT)
// See MQTTPingTracker/PLAN.md for the full data model this depends on.
const TOPIC_RE = /^([^/]+)\/([^/]+)\/([^/]+)\/(live|rollup|status)(?:\/([^/]+))?$/;

// Returns null for anything that doesn't match — including a well-formed kind
// missing its required targetId — so callers can silently skip topics that
// aren't ours (the broker may carry unrelated traffic) rather than throwing.
export function parseTopic(topic) {
  const m = topic.match(TOPIC_RE);
  if (!m) return null;
  const [, clientId, locationId, deviceId, kind, targetId] = m;
  if ((kind === 'live' || kind === 'rollup') && !targetId) return null;
  if (kind === 'status' && targetId) return null;
  return { clientId, locationId, deviceId, kind, targetId: targetId ?? null };
}
