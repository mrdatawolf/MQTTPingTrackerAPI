// Topics published by BiztechMQTTServerFrameWork (../BiztechMQTTServerFrameWork,
// src/publisher.js), both retained:
//   connections/<subjectId>/<projectId>/<systemId>/<checkId>   a watcher's view of a location
//   <projectId>/<systemId>/heartbeat                          every minute, per watching server
// The <projectId>/<systemId> pair identifies the watching server.
const CONNECTION_RE = /^connections\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)$/;
const HEARTBEAT_RE = /^([^/]+)\/([^/]+)\/heartbeat$/;

// Returns null for anything else, like topic.js.
export function parseFrameworkTopic(topic) {
  let m = CONNECTION_RE.exec(topic);
  if (m) {
    const [, subjectId, projectId, systemId, checkId] = m;
    return { kind: 'connection', subjectId, projectId, systemId, checkId };
  }
  m = HEARTBEAT_RE.exec(topic);
  if (m && m[1] !== 'connections') return { kind: 'heartbeat', projectId: m[1], systemId: m[2] };
  return null;
}
