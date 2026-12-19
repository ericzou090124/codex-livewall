import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('runtime has no third-party npm packages or external stylesheet dependency', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.version, '0.13.1');
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.devDependencies, undefined);
  const runtime = fs.readFileSync(path.join(root, 'src', 'client-runtime.js'), 'utf8');
  assert.match(runtime, /Codex LiveWall native glass surfaces/);
  assert.match(runtime, /data-codex-livewall/);
  assert.doesNotMatch(runtime, /@import|fonts\.googleapis|unpkg\.com|cdn\.jsdelivr/);
});

test('native glass is the default and legacy appearance names migrate locally', () => {
  const runtime = fs.readFileSync(path.join(root, 'src', 'client-runtime.js'), 'utf8');
  assert.match(runtime, /return 'livewall';/);
  assert.doesNotMatch(runtime, /root\.hasAttribute\('data-dream-skin'\) \? 'glass'/);
});
