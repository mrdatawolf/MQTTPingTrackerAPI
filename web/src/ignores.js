// "Ignore until it's back up" used to be a per-browser list in localStorage.
// It moved to the gateway (../PLAN.md §7b) so ignores are shared by every
// phone and also silence pushes. This only hands an old local list over to
// the gateway once, then forgets it. Pure apart from the storage passed in.

export const STORAGE_KEY = 'pingtracker.ignoredLocations';

// Location ids from the old local list, or [] when there's nothing to move.
export function legacyIgnores(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(STORAGE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed) : [];
  } catch {
    return [];
  }
}

export function clearLegacyIgnores(storage) {
  storage.removeItem(STORAGE_KEY);
}
