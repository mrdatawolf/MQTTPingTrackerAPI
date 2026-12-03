import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cacheControlFor, wantsAppShell } from '../src/webApp.js';
import { createApp } from '../src/server.js';

test('hashed assets are immutable, everything else revalidates', () => {
  assert.equal(cacheControlFor('assets/index-abc123.js'), 'public, max-age=31536000, immutable');
  assert.equal(cacheControlFor('index.html'), 'no-cache');
  assert.equal(cacheControlFor('sw.js'), 'no-cache');
  assert.equal(cacheControlFor('manifest.webmanifest'), 'no-cache');
});

test('app shell is only for HTML page requests outside the API', () => {
  const html = () => 'html';
  const json = () => false;
  assert.equal(wantsAppShell({ method: 'GET', path: '/alerts/42', accepts: html }), true);
  assert.equal(wantsAppShell({ method: 'HEAD', path: '/', accepts: html }), true);
  assert.equal(wantsAppShell({ method: 'POST', path: '/alerts', accepts: html }), false);
  assert.equal(wantsAppShell({ method: 'GET', path: '/api/nope', accepts: html }), false);
  assert.equal(wantsAppShell({ method: 'GET', path: '/api', accepts: html }), false);
  assert.equal(wantsAppShell({ method: 'GET', path: '/health', accepts: html }), false);
  assert.equal(wantsAppShell({ method: 'GET', path: '/apix', accepts: html }), true);
  assert.equal(wantsAppShell({ method: 'GET', path: '/missing.png', accepts: json }), false);
});

// One real HTTP round trip against a throwaway dist/ folder.
let server;
let base;
let dir;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webapp-test-'));
  await fs.mkdir(path.join(dir, 'assets'));
  await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><title>shell</title>');
  await fs.writeFile(path.join(dir, 'assets', 'app-abc.js'), 'console.log(1)');
  const fakeApi = { getAllDeviceStatuses: async () => [] };
  server = createApp(fakeApi, { webRoot: dir }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await fs.rm(dir, { recursive: true, force: true });
});

test('serves the app, its assets, and keeps the API separate', async () => {
  const root = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
  assert.equal(root.status, 200);
  assert.equal(root.headers.get('cache-control'), 'no-cache');
  assert.match(await root.text(), /shell/);

  const deep = await fetch(`${base}/alerts/42`, { headers: { accept: 'text/html' } });
  assert.equal(deep.status, 200);
  assert.match(await deep.text(), /shell/);

  const asset = await fetch(`${base}/assets/app-abc.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('cache-control'), /immutable/);

  const api = await fetch(`${base}/api/devices`);
  assert.deepEqual(await api.json(), []);

  const missingApi = await fetch(`${base}/api/nope`, { headers: { accept: 'text/html' } });
  assert.equal(missingApi.status, 404);
  assert.deepEqual(await missingApi.json(), { error: 'Not found' });

  const missingFile = await fetch(`${base}/missing.png`, { headers: { accept: 'image/png' } });
  assert.equal(missingFile.status, 404);
});
