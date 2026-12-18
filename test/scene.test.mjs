import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectScenePackage, readPackageEntry, readPackageIndex, closePackage } from '../src/scene-package.mjs';

function pkg(files, magic = 'PKGV0012') {
  const names = Object.keys(files); const encoded = names.map((name) => Buffer.from(name));
  const headerSize = 4 + magic.length + 4 + encoded.reduce((sum, name) => sum + 4 + name.length + 8, 0);
  const data = Buffer.concat(names.map((name) => Buffer.from(typeof files[name] === 'string' ? files[name] : JSON.stringify(files[name]))));
  let cursor = 0; const header = []; const magicBytes = Buffer.from(magic); const high = Buffer.alloc(4); high.writeUInt32LE(magicBytes.length); header.push(high, magicBytes); const count = Buffer.alloc(4); count.writeUInt32LE(names.length); header.push(count);
  for (const name of encoded) { const key = name.toString(); const length = Buffer.alloc(4); length.writeUInt32LE(name.length); const offset = Buffer.alloc(4); offset.writeUInt32LE(cursor); const size = Buffer.alloc(4); size.writeUInt32LE(Buffer.byteLength(typeof files[key] === 'string' ? files[key] : JSON.stringify(files[key]))); header.push(length, name, offset, size); cursor += size.readUInt32LE(); }
  return Buffer.concat([...header, data]);
}

function inspect(value) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-scene-')); const file = path.join(dir, 'scene.pkg'); fs.writeFileSync(file, value);
  try { return inspectScenePackage(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const baseScene = (object = {}) => ({ general: {}, objects: [{ id: 1, image: 'models/a.json', origin: '50 50 0', size: '100 100', ...object }] });
const baseFiles = (object) => ({
  'scene.json': baseScene(object),
  'models/a.json': { autosize: true, material: 'materials/a.json' },
  'materials/a.json': { passes: [{ shader: 'genericimage2', textures: ['a'], blending: 'translucent' }] },
});

test('PKGV index reads every embedded entry without relying on external packages', () => {
  const bytes = pkg({ 'scene.json': { objects: [] }, 'materials/纹理.tex': 'binary', 'shaders/custom.frag': 'void main(){}' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-pkg-')); const file = path.join(dir, 'scene.pkg'); fs.writeFileSync(file, bytes); const index = readPackageIndex(file);
  try { assert.equal(index.magic, 'PKGV0012'); assert.equal(index.index.size, 3); assert.equal(readPackageEntry(index, 'materials/纹理.tex').toString(), 'binary'); assert.match(readPackageEntry(index, 'shaders/custom.frag').toString(), /main/); }
  finally { closePackage(index); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Scene classifier marks only complete base-layer packages native', () => {
  const native = inspect(pkg(baseFiles())); assert.equal(native.support, 'native'); assert.equal(native.playable, true); assert.equal(native.features.images, 1); assert.deepEqual(native.blockers, []);
  const effects = inspect(pkg(baseFiles({ effects: [{ file: 'effects/blur/effect.json' }] }))); assert.equal(effects.support, 'experimental'); assert.equal(effects.playable, false); assert.match(effects.blockers.join(' '), /effect reference/);
  const animated = inspect(pkg(baseFiles({ animationlayers: [{ animation: 1 }] }))); assert.equal(animated.support, 'experimental'); assert.match(animated.blockers.join(' '), /animated model/);
});

test('Scene classifier records unsupported renderers and corrupt packages as non-native', () => {
  const ropeFiles = baseFiles({ image: null, particle: 'particles/rope.json' }); ropeFiles['particles/rope.json'] = { renderer: [{ name: 'rope' }], material: 'materials/p.json' }; ropeFiles['materials/p.json'] = { passes: [{ shader: 'genericparticle', textures: ['particle/rope'] }] };
  const rope = inspect(pkg(ropeFiles)); assert.equal(rope.support, 'experimental'); assert.match(rope.blockers.join(' '), /particle renderer rope/);
  const bad = inspect(Buffer.from('not a package')); assert.equal(bad.support, 'unsupported'); assert.equal(bad.playable, false); assert.match(bad.blockers[0], /unsupported size|signature/);
});
