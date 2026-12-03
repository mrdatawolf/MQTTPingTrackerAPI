import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, loadIgnores, saveIgnores, addIgnore, removeIgnore, pruneIgnores } from '../src/ignores.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); }, data };
}

const T = Date.parse('2026-12-03T12:00:00Z');

test('add, save, load, remove', () => {
  const storage = memoryStorage();
  let ignores = addIgnore(loadIgnores(storage), 'alton', T);
  saveIgnores(storage, ignores);
  assert.deepEqual(loadIgnores(storage), { alton: '2026-12-03T12:00:00.000Z' });
  ignores = removeIgnore(ignores, 'alton');
  assert.deepEqual(ignores, {});
});

test('bad or missing storage values load as empty', () => {
  assert.deepEqual(loadIgnores(memoryStorage()), {});
  assert.deepEqual(loadIgnores(memoryStorage({ [STORAGE_KEY]: 'not json' })), {});
  assert.deepEqual(loadIgnores(memoryStorage({ [STORAGE_KEY]: '[1,2]' })), {});
});

test('an ignore stays while the location is still down', () => {
  const ignores = { alton: new Date(T).toISOString() };
  const locations = [{ subjectId: 'alton', state: 'red', lastGreenAt: null }];
  assert.deepEqual(pruneIgnores(ignores, locations), { ignores, cleared: [] });
});

test('an ignore ends when the location is green', () => {
  const ignores = { alton: new Date(T).toISOString() };
  const res = pruneIgnores(ignores, [{ subjectId: 'alton', state: 'green' }]);
  assert.deepEqual(res, { ignores: {}, cleared: ['alton'] });
});

test('an ignore ends if it went green while the app was closed', () => {
  const ignores = { alton: new Date(T).toISOString() };
  const res = pruneIgnores(ignores, [{ subjectId: 'alton', state: 'red', lastGreenAt: new Date(T + 60_000).toISOString() }]);
  assert.deepEqual(res.cleared, ['alton']);
});

test('green before the ignore was set does not end it', () => {
  const ignores = { alton: new Date(T).toISOString() };
  const res = pruneIgnores(ignores, [{ subjectId: 'alton', state: 'red', lastGreenAt: new Date(T - 60_000).toISOString() }]);
  assert.deepEqual(res.cleared, []);
});

test('locations the gateway is not reporting keep their ignore', () => {
  const ignores = { alton: new Date(T).toISOString() };
  assert.deepEqual(pruneIgnores(ignores, []).ignores, ignores);
});
