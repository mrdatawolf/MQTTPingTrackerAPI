// "Ignore until it's green again" for locations, kept in this browser's
// localStorage (each phone has its own list). Pure apart from the storage
// object passed in, so it's testable with a plain stand-in.
//
// An ignore ends when the location is green now, or the gateway says it was
// green after the ignore was set (lastGreenAt), which catches a recovery
// that happened while the app was closed.

export const STORAGE_KEY = 'pingtracker.ignoredLocations';

export function loadIgnores(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveIgnores(storage, ignores) {
  storage.setItem(STORAGE_KEY, JSON.stringify(ignores));
}

export function addIgnore(ignores, subjectId, now = Date.now()) {
  return { ...ignores, [subjectId]: new Date(now).toISOString() };
}

export function removeIgnore(ignores, subjectId) {
  const { [subjectId]: _removed, ...rest } = ignores;
  return rest;
}

// Drops ignores whose location has been green since. Locations the gateway
// doesn't report right now are kept (it may have just restarted).
export function pruneIgnores(ignores, locations) {
  const byId = new Map(locations.map((l) => [l.subjectId, l]));
  const kept = {};
  const cleared = [];
  for (const [id, ignoredAt] of Object.entries(ignores)) {
    const l = byId.get(id);
    const greenSince = l && (l.state === 'green' || (l.lastGreenAt && Date.parse(l.lastGreenAt) > Date.parse(ignoredAt)));
    if (greenSince) cleared.push(id);
    else kept[id] = ignoredAt;
  }
  return { ignores: kept, cleared };
}
