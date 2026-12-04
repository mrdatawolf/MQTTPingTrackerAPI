// Display theme: 'system' follows the phone, 'light'/'dark' override it.
// The choice is per device (localStorage). index.html has a copy of the
// resolve step inline in <head>, so the first paint is already right.

export const THEMES = ['system', 'light', 'dark'];
const KEY = 'theme';
const COLORS = { dark: '#0f172a', light: '#f8fafc' };

export function readTheme(storage) {
  const value = storage?.getItem(KEY);
  return THEMES.includes(value) ? value : 'system';
}

export function saveTheme(storage, choice) {
  if (choice === 'system') storage.removeItem(KEY);
  else storage.setItem(KEY, choice);
}

export function resolveTheme(choice, prefersDark) {
  if (choice === 'light' || choice === 'dark') return choice;
  return prefersDark ? 'dark' : 'light';
}

// DOM wiring: the radio buttons named "theme", plus following the OS when
// the choice is 'system'.
export function setupTheme({ inputs, storage = localStorage }) {
  const media = matchMedia('(prefers-color-scheme: dark)');
  let choice = readTheme(storage);

  function apply() {
    const resolved = resolveTheme(choice, media.matches);
    document.documentElement.dataset.theme = resolved;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[resolved]);
  }

  for (const input of inputs) {
    input.checked = input.value === choice;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      choice = input.value;
      saveTheme(storage, choice);
      apply();
    });
  }
  media.addEventListener('change', apply);
  apply();
}
