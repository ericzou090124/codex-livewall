import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareWebPackage, readWebAsset, webMime, WEB_ASSET_ORIGIN } from '../src/web-package.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-web-'));
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true }); fs.mkdirSync(path.join(root, 'fonts'), { recursive: true }); fs.mkdirSync(path.join(root, 'video'), { recursive: true });
  fs.writeFileSync(path.join(root, 'assets', 'bg 1.png'), Buffer.from([137, 80, 78, 71])); fs.writeFileSync(path.join(root, 'fonts', 'a.woff2'), Buffer.from('font-bytes')); fs.writeFileSync(path.join(root, 'video', 'clip.webm'), Buffer.from('video-bytes'));
  fs.writeFileSync(path.join(root, 'style.css'), '@font-face{src:url("./fonts/a.woff2")}body{background:url("./assets/bg 1.png")}');
  fs.writeFileSync(path.join(root, 'app.js'), 'const img="assets/bg 1.png"; const mv=`video/${current}.webm`; window.ready=true;');
  fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><link rel="stylesheet" href="style.css"><img src="./assets/bg 1.png"><video><source src="video/clip.webm" type="video/webm"></video><script src="app.js"></script><script>window.inlineRan=true;</script>');
  return root;
}

test('Web packages execute original local scripts inside our isolated host and rewrite assets to virtual HTTPS', () => {
  const root = fixture(); try {
    const prepared = prepareWebPackage({ sourcePath: path.join(root, 'index.html') });
    assert.equal(prepared.scripts.length, 2); assert.equal(prepared.scripts[0].label, 'app.js'); assert.equal(prepared.scripts[1].mode, 'classic');
    assert.match(prepared.scripts[0].code, new RegExp(`${WEB_ASSET_ORIGIN}assets/bg 1.png`)); assert.match(prepared.scripts[0].code, new RegExp(`${WEB_ASSET_ORIGIN}video/`));
    assert.doesNotMatch(prepared.html, /<script\b/i); assert.match(prepared.html, /<style data-livewall-source="style\.css">/); assert.match(prepared.html, /data:font\/woff2;base64,/); assert.match(prepared.html, /https:\/\/livewall\.local\/asset\/assets\/bg%201\.png/);
    assert.doesNotThrow(() => new Function(prepared.prelude)); assert.match(prepared.prelude, /isolated-chromium/); assert.ok(prepared.sourceBytes > 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('virtual asset resolver stays inside the project and reports media types', () => {
  const root = fixture(); try {
    const found = readWebAsset(root, 'assets/bg%201.png'); assert.ok(found); assert.equal(found.size, 4); assert.equal(found.mime, 'image/png');
    assert.equal(readWebAsset(root, '../outside.txt'), null); assert.equal(readWebAsset(root, 'missing.webm'), null); assert.equal(webMime('x.webm'), 'video/webm'); assert.equal(webMime('x.unknown'), 'application/octet-stream');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Web prelude reroutes Web Audio destinations through a zero-gain sink and marks captured media', () => {
  const root = fixture(); try {
    const prepared = prepareWebPackage({ sourcePath: path.join(root, 'index.html') });
    const connections = [];
    class FakeNode {
      constructor(context, id) { this.context = context; this.id = id; }
      connect(destination, ...args) { connections.push([this.id, destination.id, args.length]); return destination; }
    }
    class FakeGain extends FakeNode { constructor(context) { super(context, 'gain'); this.gain = { value: 1 }; } }
    class FakeAudioContext {
      constructor() { this.destination = new FakeNode(this, 'destination'); }
      createGain() { return new FakeGain(this); }
      createMediaElementSource(media) { this.media = media; return new FakeNode(this, 'source'); }
    }
    const fakeWindow = { AudioNode: FakeNode, AudioContext: FakeAudioContext };
    new Function('window', 'requestAnimationFrame', 'document', prepared.prelude)(fakeWindow, () => 1, { querySelectorAll: () => [] });
    const context = new fakeWindow.AudioContext(); const media = {}; context.createMediaElementSource(media); const analyser = new FakeNode(context, 'analyser');
    assert.equal(media.__livewallAudioRouted, true);
    assert.equal(analyser.connect(context.destination), context.__livewallSilentSink);
    assert.equal(context.__livewallSilentSink.gain.value, 0);
    assert.deepEqual(connections, [['gain', 'destination', 0], ['analyser', 'gain', 0]]);
    assert.equal(fakeWindow.__LIVEWALL_WEB__.silentAudioRouting, true);
    assert.deepEqual(fakeWindow.__LIVEWALL_WEB__.mediaRouting(), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
