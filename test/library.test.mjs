import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLibraryFolders, scanVideoLibrary } from '../src/library.mjs';

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

test('libraryfolders parser handles escaped paths and adjacent workshop root', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-vdf-'));
  const library = path.join(directory, 'Steam Library');
  fs.mkdirSync(path.join(library, 'steamapps', 'workshop', 'content', '431960'), { recursive: true });
  const vdf = path.join(directory, 'libraryfolders.vdf');
  fs.writeFileSync(vdf, `"libraryfolders"\n{\n "0"\n {\n  "path" "${library.replaceAll('\\', '\\\\')}"\n }\n}`);
  const roots = parseLibraryFolders(vdf);
  assert.equal(roots.length, 1);
  assert.equal(roots[0], path.join(library, 'steamapps', 'workshop', 'content', '431960'));
  fs.rmSync(directory, { recursive: true, force: true });
});

test('scanner accepts only safe local Video projects and marks oversized items unplayable', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-scan-'));
  const root = path.join(directory, 'steamapps', 'workshop', 'content', '431960');
  const videoDir = path.join(root, '111');
  fs.mkdirSync(videoDir, { recursive: true });
  fs.writeFileSync(path.join(videoDir, 'clip.mp4'), Buffer.alloc(2048));
  fs.writeFileSync(path.join(videoDir, 'preview.jpg'), Buffer.alloc(128));
  writeJson(path.join(videoDir, 'project.json'), { type: 'video', title: 'Test Clip', file: 'clip.mp4', preview: 'preview.jpg' });
  const sceneDir = path.join(root, '222');
  fs.mkdirSync(sceneDir, { recursive: true });
  writeJson(path.join(sceneDir, 'project.json'), { type: 'scene', title: 'Not a video', file: 'scene.json' });
  const escapeDir = path.join(root, '333');
  fs.mkdirSync(escapeDir, { recursive: true });
  writeJson(path.join(escapeDir, 'project.json'), { type: 'video', title: 'Traversal', file: '../clip.mp4' });
  const previous = process.env.CODEX_LIVEWALL_LIBRARYFOLDERS;
  const vdf = path.join(directory, 'libraryfolders.vdf');
  fs.writeFileSync(vdf, `"libraryfolders" { "0" { "path" "${directory.replaceAll('\\', '\\\\')}" } }`);
  process.env.CODEX_LIVEWALL_LIBRARYFOLDERS = vdf;
  try {
    const tiny = scanVideoLibrary({ maxVideoMB: 0.000001 });
    assert.equal(tiny.items.length, 1);
    assert.equal(tiny.items[0].id, '111');
    assert.equal(tiny.items[0].title, 'Test Clip');
    assert.equal(tiny.items[0].playable, false);
    assert.equal(tiny.types.video, 2);
    assert.equal(tiny.types.scene, 1);
    const normal = scanVideoLibrary({ maxVideoMB: 512 });
    assert.equal(normal.items[0].playable, true);
  } finally {
    if (previous === undefined) delete process.env.CODEX_LIVEWALL_LIBRARYFOLDERS; else process.env.CODEX_LIVEWALL_LIBRARYFOLDERS = previous;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
