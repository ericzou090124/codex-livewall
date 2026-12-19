import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LiveWallService } from '../src/app.mjs';
import { normalizeConfig } from '../src/config.mjs';

test('an over-budget Scene is circuit-broken, destroyed and replaced by a native Video', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-governor-'));
  const safeFile = path.join(directory, 'safe.mp4'); fs.writeFileSync(safeFile, Buffer.alloc(64, 7));
  const config = normalizeConfig({ warmAllVideos: false, cacheBudgetMB: 256, deliveryPaceMs: 0 });
  const calls = [];
  const connection = {
    closed: false,
    async evaluate(expression) {
      calls.push(expression);
      if (expression.includes('__CODEX_LIVEWALL__.play(')) return { activeId: '100', type: 'video', backend: 'video-native', measuredFps: 60 };
      if (expression.includes('receiveFinish')) return { id: '100' };
      return true;
    },
  };
  const service = new LiveWallService({
    configStore: { value: config, reload: () => config }, paths: { root: directory, state: path.join(directory, 'state.json'), log: path.join(directory, 'service.log') }, log: () => {},
  });
  service.connection = connection;
  service.library = { items: [
    { id: '200', title: 'Over-budget Scene', type: 'scene', playable: true, bytes: 32, megabytes: 0.001 },
    { id: '100', title: 'Safe native Video', type: 'video', playable: true, bytes: 64, megabytes: 0.001, extension: '.mp4', sourcePath: safeFile },
  ], types: {}, roots: [], counts: {} };
  service.external = { id: '200', type: 'scene', paused: false, fit: 'cover' };
  service.delivered.set('200', { type: 'scene', bytes: 32, lastUsed: Date.now() });
  const handled = await service.handleRuntimeHealth({ overBudget: true, lastError: 'Frame CPU budget exceeded: 18 ms > 16.67 ms for 12 frames' });
  assert.equal(handled, true);
  assert.equal(service.circuit.isOpen('200'), true);
  assert.equal(service.governanceStats.fallbacks, 1);
  assert.equal(service.governanceStats.hardBudgetTrips, 1);
  assert.equal(service.state.currentId, '100');
  assert.equal(service.videoRuntime.activeId, '100');
  assert.equal(service.external, null);
  assert.ok(calls.some((line) => line.includes('player("200")?.destroy')));
  assert.ok(calls.some((line) => line.includes('__CODEX_LIVEWALL__.play("100"')));
  assert.equal(fs.existsSync(path.join(directory, 'state.json')), true);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('a dormant Video is evicted when an active Scene pushes the hard cache budget', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-cache-dormant-')); const config = normalizeConfig({ cacheBudgetMB: 512, deliveryPaceMs: 0 }); const calls = [];
  const service = new LiveWallService({ configStore: { value: config, reload: () => config }, paths: { root: directory, state: path.join(directory, 'state.json'), log: path.join(directory, 'service.log') }, log: () => {} });
  service.connection = { closed: false, async evaluate(expression) { calls.push(expression); return true; } }; service.lastRuntime = { activeId: 'scene-large', dormantId: 'video-large', cacheIds: ['video-large'] }; service.external = { id: 'scene-large', type: 'scene', paused: false }; service.delivered.set('scene-large', { type: 'scene', bytes: 300 * 1024 * 1024, lastUsed: 1 }); service.delivered.set('video-large', { type: 'video', bytes: 250 * 1024 * 1024, lastUsed: 2 });
  const plan = await service.enforceCacheBudget(service.lastRuntime); assert.equal(plan.fits, true); assert.equal(plan.pressure, 'normal'); assert.equal(service.delivered.has('video-large'), false); assert.equal(service.delivered.has('scene-large'), true); assert.ok(calls.some((line) => line.includes('discard("video-large")'))); assert.ok(plan.totalBytes <= 512 * 1024 * 1024);
  fs.rmSync(directory, { recursive: true, force: true });
});
