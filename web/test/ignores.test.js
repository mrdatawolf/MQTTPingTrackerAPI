import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, legacyIgnores, clearLegacyIgnores } from '../src/ignores.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
    data,
  };
}

test('reads the old local list so it can move to the gateway', () => {
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify({ alton: '2026-12-03T12:00:00.000Z', b: 'x' }) });
  assert.deepEqual(legacyIgnores(storage), ['alton', 'b']);
  clearLegacyIgnores(storage);
  assert.deepEqual(legacyIgnores(storage), []);
});

test('bad or missing storage values give nothing to move', () => {
  assert.deepEqual(legacyIgnores(memoryStorage()), []);
  assert.deepEqual(legacyIgnores(memoryStorage({ [STORAGE_KEY]: 'not json' })), []);
  assert.deepEqual(legacyIgnores(memoryStorage({ [STORAGE_KEY]: '[1,2]' })), []);
});
