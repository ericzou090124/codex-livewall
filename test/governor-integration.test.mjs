import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backgroundWarmOrder, LiveWallService } from '../src/app.mjs';
import { normalizeConfig } from '../src/config.mjs';

test('background warming prepares every eligible Video before smaller Scene packages', () => {
  const ordered = backgroundWarmOrder([
    { id: 'scene-small', type: 'scene', bytes: 1 },
    { id: 'video-b', type: 'video', bytes: 300 },
    { id: 'web-next', type: 'web', bytes: 2 },
    { id: 'video-a', type: 'video', bytes: 100 },
    { id: 'scene-b', type: 'scene', bytes: 50 },
  ]);
  assert.deepEqual(ordered.map((item) => item.id), ['video-a', 'video-b', 'scene-small', 'scene-b', 'web-next']);
});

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

test('a stale planned-next entry is evictable during a manual switch so outgoing Video plus incoming Scene stays within 512 MiB', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-cache-switch-')); const config = normalizeConfig({ cacheBudgetMB: 512, deliveryPaceMs: 0 }); const calls = [];
  const service = new LiveWallService({ configStore: { value: config, reload: () => config }, paths: { root: directory, state: path.join(directory, 'state.json'), log: path.join(directory, 'service.log') }, log: () => {} });
  service.connection = { closed: false, async evaluate(expression) { calls.push(expression); return true; } };
  const oldVideo = { type: 'video', bytes: 450_373_537, lastUsed: 1 }; const stalePlannedVideo = { type: 'video', bytes: 79_257_213, lastUsed: 2 }; const incomingSceneBytes = 22_343_043;
  service.delivered.set('old-video', oldVideo); service.delivered.set('stale-planned-video', stalePlannedVideo); service.state.plannedNextId = 'stale-planned-video';
  const runtime = { activeId: 'old-video', dormantId: 'old-video', cacheIds: ['old-video', 'stale-planned-video'] }; service.lastRuntime = runtime;
  const protectedDuringSwitch = new Set(service.protectedCacheIds(runtime, ['old-video', 'incoming-scene'])); assert.equal(protectedDuringSwitch.has('stale-planned-video'), false); assert.equal(protectedDuringSwitch.has('old-video'), true); assert.equal(protectedDuringSwitch.has('incoming-scene'), true);
  const allowed = await service.ensureCacheRoom(incomingSceneBytes, { runtime, protect: ['old-video', 'incoming-scene'], allowProtectedOverBudget: true, label: 'incoming-scene' });
  assert.equal(allowed, true); assert.equal(service.delivered.has('stale-planned-video'), false); assert.equal(service.delivered.has('old-video'), true); assert.ok(calls.some((line) => line.includes('discard("stale-planned-video")')));
  service.delivered.set('incoming-scene', { type: 'scene', bytes: incomingSceneBytes, lastUsed: 3 });
  const total = service.cacheEntries().reduce((sum, entry) => sum + entry.bytes, 0); assert.ok(total <= 512 * 1024 * 1024, `${total} > 512 MiB`); assert.equal(total, oldVideo.bytes + incomingSceneBytes);
  fs.rmSync(directory, { recursive: true, force: true });
});

test('Web delivery is deferred without opening a media circuit while the Codex renderer is hidden', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-web-hidden-')); const config = normalizeConfig({ cacheBudgetMB: 512, deliveryPaceMs: 0 }); const calls = [];
  const service = new LiveWallService({ configStore: { value: config, reload: () => config }, paths: { root: directory, state: path.join(directory, 'state.json'), log: path.join(directory, 'service.log') }, log: () => {} });
  service.connection = { closed: false, async evaluate(expression) { calls.push(expression); return expression === 'document.hidden === true'; }, send() { throw new Error('must not create an OOPIF while hidden'); } };
  await assert.rejects(() => service.deliverWeb({ id: 'web-hidden', title: 'Hidden Web', type: 'web' }), (error) => error.deferred === true && /hidden/.test(error.message));
  assert.deepEqual(calls, ['document.hidden === true']); assert.equal(service.delivered.size, 0); assert.equal(service.governanceStats.circuitOpenings, 0); assert.equal(service.circuit.isOpen('web-hidden'), false);
  fs.rmSync(directory, { recursive: true, force: true });
});
