import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTheme, saveTheme, resolveTheme } from '../src/theme.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('defaults to system, and ignores junk', () => {
  const storage = memoryStorage();
  assert.equal(readTheme(storage), 'system');
  storage.setItem('theme', 'purple');
  assert.equal(readTheme(storage), 'system');
  assert.equal(readTheme(undefined), 'system');
});

test('saves light/dark, and system clears the override', () => {
  const storage = memoryStorage();
  saveTheme(storage, 'light');
  assert.equal(readTheme(storage), 'light');
  saveTheme(storage, 'system');
  assert.equal(storage.getItem('theme'), null);
});

test('system follows the device; light/dark override it', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
});
