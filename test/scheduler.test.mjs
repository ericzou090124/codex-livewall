import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore } from '../src/config.mjs';
import { LiveWallService } from '../src/app.mjs';

function serviceWith(items) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-app-'));
  const paths = { root, config: path.join(root, 'config.json'), state: path.join(root, 'state.json'), lock: path.join(root, 'lock'), log: path.join(root, 'log') };
  const service = new LiveWallService({ configStore: new ConfigStore(paths.config), paths, log: () => {} });
  service.library = { items, types: { video: items.length }, roots: [], scannedAt: new Date().toISOString() };
  return { service, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const items = ['1', '2', '3'].map((id) => ({ id, title: `Video ${id}`, bytes: 100, megabytes: 1, extension: '.mp4', playable: true }));

test('sequential rotation follows a custom curated order and wraps', () => {
  const { service, cleanup } = serviceWith(items);
  try {
    service.configStore.update({ order: 'sequential', playlist: ['3', '1', '2'] });
    assert.equal(service.chooseNext(service.configStore.value, '3'), '1');
    assert.equal(service.chooseNext(service.configStore.value, '1'), '2');
    assert.equal(service.chooseNext(service.configStore.value, '2'), '3');
  } finally { cleanup(); }
});

test('random rotation avoids immediate repeats and never selects a non-playable video', () => {
  const { service, cleanup } = serviceWith([...items, { id: '4', title: 'Too large', bytes: 999, megabytes: 999, extension: '.mp4', playable: false }]);
  try {
    service.configStore.update({ order: 'random', playlist: [] });
    for (let i = 0; i < 40; i += 1) {
      const next = service.chooseNext(service.configStore.value, '1');
      assert.ok(['2', '3'].includes(next));
      assert.notEqual(next, '4');
    }
  } finally { cleanup(); }
});

test('single-item playlists do not repeatedly reload the active video', () => {
  const { service, cleanup } = serviceWith(items);
  try {
    service.configStore.update({ order: 'sequential', playlist: ['2'] });
    assert.equal(service.chooseNext(service.configStore.value, '2'), null);
  } finally { cleanup(); }
});
