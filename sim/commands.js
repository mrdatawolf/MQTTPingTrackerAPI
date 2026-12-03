// Parses the simulator's control requests into commands for model.apply().
// Pure, so the URL scheme is tested without an HTTP server.
//
//   POST /reset                                   everything back to normal
//   POST /devices/:deviceId/offline | online      device drops / returns
//   POST /targets/:deviceId/:targetId/:mode       normal | slow | flaky | down
//
// Names from the fixture work in place of UUIDs (e.g. /devices/hq-agent-1/offline)
// when a resolver is given.
export function parseCommand(method, url, resolve = (kind, v) => v) {
  if (method !== 'POST') return null;
  const parts = new URL(url, 'http://sim').pathname.split('/').filter(Boolean).map(decodeURIComponent);

  if (parts.length === 1 && parts[0] === 'reset') return { type: 'reset' };

  if (parts.length === 3 && parts[0] === 'devices' && (parts[2] === 'offline' || parts[2] === 'online')) {
    return { type: 'device', deviceId: resolve('device', parts[1]), state: parts[2] };
  }

  if (parts.length === 4 && parts[0] === 'targets') {
    const deviceId = resolve('device', parts[1]);
    return { type: 'target', deviceId, targetId: resolve('target', parts[2], deviceId), mode: parts[3] };
  }

  return null;
}

// Name → UUID lookup over the fixture. Unknown values pass through unchanged,
// so a UUID always works.
export function createResolver(fixture) {
  return (kind, value, deviceId) => {
    if (kind === 'device') return fixture.devices.find((d) => d.name === value)?.id ?? value;
    const dev = fixture.devices.find((d) => d.id === deviceId);
    return dev?.targets.find((t) => t.name === value)?.id ?? value;
  };
}
