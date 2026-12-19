import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore, DEFAULT_CONFIG, normalizeConfig } from '../src/config.mjs';

test('defaults target five minute random rotation and safe bounded playback', () => {
  assert.equal(DEFAULT_CONFIG.rotationSeconds, 300);
  assert.equal(DEFAULT_CONFIG.order, 'random');
  assert.equal(DEFAULT_CONFIG.cdpPort, 9337);
  assert.equal(DEFAULT_CONFIG.appearance, 'livewall');
  assert.equal(DEFAULT_CONFIG.glassScrim, 0.24);
  assert.equal(DEFAULT_CONFIG.warmAllVideos, true);
  assert.equal(DEFAULT_CONFIG.cacheBudgetMB, 512);
  assert.equal(DEFAULT_CONFIG.fit, 'cover');
  assert.equal(DEFAULT_CONFIG.webInteractive, false);
  assert.equal(DEFAULT_CONFIG.schemaVersion, 4);
  assert.deepEqual(DEFAULT_CONFIG.playlist, []);
});

test('normalizer validates enum values, de-duplicates playlist and clamps ranges', () => {
  const value = normalizeConfig({ rotationSeconds: 1, crossfadeMs: 99999, order: 'sequential', playlist: ['123', '123', 'bad', 456], glassScrim: 2 });
  assert.equal(value.rotationSeconds, 5);
  assert.equal(value.crossfadeMs, 5000);
  assert.equal(value.order, 'sequential');
  assert.deepEqual(value.playlist, ['123', '456']);
  assert.equal(value.glassScrim, 1);
  assert.equal(normalizeConfig({ appearance: 'glass' }).appearance, 'livewall');
  assert.equal(normalizeConfig({ appearance: 'auto' }).appearance, 'livewall');
  assert.equal(normalizeConfig({ fit: 'cover' }).fit, 'cover');
  assert.equal(normalizeConfig({ fit: 'contain' }).fit, 'contain');
  assert.equal(normalizeConfig({ webInteractive: true }).webInteractive, true);
  assert.equal(normalizeConfig({ webInteractive: 'yes' }).webInteractive, false);
  assert.equal(normalizeConfig({ schemaVersion: 2, fit: 'contain' }).fit, 'cover');
  assert.equal(normalizeConfig({ schemaVersion: 2, fit: 'contain' }).schemaVersion, 4);
  assert.throws(() => normalizeConfig({ order: 'shuffle' }), /random or sequential/);
});

test('config store persists atomically and reloads external edits', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-config-'));
  const file = path.join(directory, 'config.json');
  const store = new ConfigStore(file);
  assert.equal(store.value.rotationSeconds, 300);
  store.update({ rotationSeconds: 600, order: 'sequential', playlist: ['42'], fit: 'cover' });
  const second = new ConfigStore(file);
  assert.equal(second.value.rotationSeconds, 600);
  assert.equal(second.value.order, 'sequential');
  assert.deepEqual(second.value.playlist, ['42']);
  assert.equal(second.value.fit, 'cover');
  fs.rmSync(directory, { recursive: true, force: true });
});

test('config store migrates legacy contain and cover defaults to full-window cover', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-config-migrate-'));
  const file = path.join(directory, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 2, fit: 'contain', rotationSeconds: 600 }));
  const store = new ConfigStore(file);
  assert.equal(store.value.schemaVersion, 4);
  assert.equal(store.value.fit, 'cover');
  assert.equal(store.value.rotationSeconds, 600);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).fit, 'cover');
  store.update({ fit: 'contain' });
  assert.equal(new ConfigStore(file).value.fit, 'contain');
  fs.rmSync(directory, { recursive: true, force: true });
});

test('schema 4 migrates the legacy 2 GiB cache default to the 512 MiB stability budget', () => {
  const legacy = normalizeConfig({ schemaVersion: 3, cacheBudgetMB: 2048, fit: 'cover' });
  assert.equal(legacy.schemaVersion, 4);
  assert.equal(legacy.cacheBudgetMB, 512);
  const configured = normalizeConfig({ schemaVersion: 4, cacheBudgetMB: 768 });
  assert.equal(configured.cacheBudgetMB, 768);
});
