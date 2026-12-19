import test from 'node:test';
import assert from 'node:assert/strict';
import { CacheGovernor, CircuitBreaker, MIB, RESOURCE_LIMITS } from '../src/resource-governor.mjs';

test('resource policy matches the stability-first 60 FPS, 512 MiB cache and 384/512 MiB GPU bounds', () => {
  assert.equal(RESOURCE_LIMITS.targetFps, 60);
  assert.equal(Math.round(RESOURCE_LIMITS.frameBudgetMs * 100) / 100, 16.67);
  assert.equal(RESOURCE_LIMITS.cacheBudgetBytes, 512 * MIB);
  assert.equal(RESOURCE_LIMITS.backgroundPrefetchBytes, 128 * MIB);
  assert.equal(RESOURCE_LIMITS.gpuSoftBytes, 384 * MIB);
  assert.equal(RESOURCE_LIMITS.gpuHardBytes, 512 * MIB);
});

test('cache governor evicts least-recently-used unprotected entries and never evicts the active scene', () => {
  const governor = new CacheGovernor({ budgetBytes: 512 * MIB, softBytes: 448 * MIB });
  const entries = [
    { id: 'active', bytes: 240 * MIB, type: 'video', lastUsed: 1 },
    { id: 'old', bytes: 160 * MIB, type: 'video', lastUsed: 20 },
    { id: 'newer', bytes: 160 * MIB, type: 'scene', lastUsed: 30 },
    { id: 'incoming-conflict', bytes: 100 * MIB, type: 'video', lastUsed: 40 },
  ];
  const plan = governor.plan(entries, { protectedIds: ['active', 'incoming-conflict'], incomingBytes: 140 * MIB });
  assert.equal(plan.fits, true);
  assert.deepEqual(plan.victims.map((entry) => entry.id), ['old', 'newer']);
  assert.equal(plan.retainedBytes, 480 * MIB);
  assert.equal(plan.pressure, 'evict');
  assert.ok(!plan.victims.some((entry) => entry.protected));
});

test('cache governor reports hard pressure instead of evicting protected active resources', () => {
  const governor = new CacheGovernor({ budgetBytes: 512 * MIB });
  const entries = [
    { id: 'active', bytes: 360 * MIB, type: 'video', lastUsed: 1 },
    { id: 'next', bytes: 220 * MIB, type: 'video', lastUsed: 2 },
  ];
  const plan = governor.plan(entries, { protectedIds: ['active', 'next'] });
  assert.equal(plan.victims.length, 0);
  assert.equal(plan.fits, false);
  assert.equal(plan.pressure, 'hard');
  assert.equal(plan.protectedBytes, 580 * MIB);
});

test('cache governor tracks soft pressure and explicit protection of the next candidate', () => {
  const governor = new CacheGovernor({ budgetBytes: 512 * MIB, softBytes: 448 * MIB });
  const entries = [
    { id: 'active', bytes: 200 * MIB, type: 'scene', lastUsed: 1 },
    { id: 'next', bytes: 180 * MIB, type: 'video', lastUsed: 2 },
    { id: 'spare', bytes: 80 * MIB, type: 'scene', lastUsed: 3 },
  ];
  const soft = governor.plan(entries, { protectedIds: ['active', 'next'], incomingBytes: 0 });
  assert.equal(soft.fits, true);
  assert.equal(soft.pressure, 'soft');
  const plan = governor.plan(entries, { protectedIds: ['active', 'next'], incomingBytes: 80 * MIB });
  assert.deepEqual(plan.victims.map((entry) => entry.id), ['spare']);
  assert.equal(plan.fits, true);
});

test('circuit breaker escalates repeated failures, half-opens after cooldown and closes on success', () => {
  const breaker = new CircuitBreaker({ cooldownsMs: [1000, 5000, 30000], resetAfterMs: 100000 });
  const first = breaker.open('scene-a', 'gpu hard', 1000);
  assert.equal(first.cooldownMs, 1000);
  assert.equal(breaker.isOpen('scene-a', 1500), true);
  assert.equal(breaker.isOpen('scene-a', 2000), false);
  const second = breaker.open('scene-a', 'gpu hard again', 2100);
  assert.equal(second.count, 2); assert.equal(second.cooldownMs, 5000);
  const third = breaker.open('scene-a', 'gpu hard again', 3000);
  assert.equal(third.cooldownMs, 30000);
  assert.equal(breaker.state('scene-a', 33000).state, 'half-open');
  breaker.succeed('scene-a');
  assert.equal(breaker.state('scene-a', 33000), null);
});

