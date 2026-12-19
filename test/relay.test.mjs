import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelayServer, listenRelay, openSyncPayload } from '../src/relay.mjs';

const items = [{ id: '20', type: 'web', playable: true, title: 'Native Web', bytes: 10, mtimeMs: 1, sourcePath: 'C:/private' }, { id: '10', type: 'web', playable: false }, { id: '30', type: 'scene', playable: true }];
const token = 'relay-test-secret-at-least-24-bytes-long';
async function start(options = {}) { const server = createRelayServer({ libraryProvider: () => items, token, ...options }); const address = await listenRelay(server, { port: 0 }); return { server, base: `http://127.0.0.1:${address.port}` }; }

test('relay exposes health but requires bearer authentication for subscription data', async () => {
  const { server, base } = await start(); try {
    assert.equal((await (await fetch(`${base}/health`)).json()).ok, true);
    assert.equal((await fetch(`${base}/v1/manifest`)).status, 401); assert.equal((await fetch(`${base}/v1/manifest`, { headers: { Authorization: 'Bearer wrong-token-wrong-token-wrong' } })).status, 401);
    const denied = await fetch(`${base}/api/status`, { headers: { Authorization: `Bearer ${token}` } }); assert.equal(denied.status, 404); assert.equal((await denied.text()).includes('30'), false);
    const who = await (await fetch(`${base}/v1/whoami`, { headers: { Authorization: `Bearer ${token}` } })).json(); assert.match(who.keyId, /^[a-f0-9]{16}$/); assert.equal(JSON.stringify(who).includes(token), false);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('authenticated relay pages only native Web entries and honors ETag', async () => {
  const { server, base } = await start(); const headers = { Authorization: `Bearer ${token}` }; try {
    const response = await fetch(`${base}/v1/manifest?limit=1`, { headers }); assert.equal(response.status, 200); const etag = response.headers.get('etag'); const page = await response.json(); assert.equal(page.total, 1); assert.deepEqual(page.items.map((item) => item.id), ['20']); assert.deepEqual(page.items[0].capabilities, { html: true, css: true, javascript: true, webgl: true, audio: 'muted', filesystem: 'virtual-readonly' }); assert.equal(JSON.stringify(page).includes('private'), false);
    assert.equal((await fetch(`${base}/v1/manifest?limit=1`, { headers: { ...headers, 'If-None-Match': etag } })).status, 304);
    assert.equal((await fetch(`${base}/v1/manifest?limit=999`, { headers })).status, 400);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('relay encrypts snapshots with the paired token and enforces rate limits', async () => {
  const { server, base } = await start({ rateLimit: 3 }); const headers = { Authorization: `Bearer ${token}` }; try {
    const response = await fetch(`${base}/v1/snapshot`, { headers }); assert.equal(response.status, 200); const body = await response.json(); assert.equal(body.envelope.alg, 'A256GCM'); assert.equal(JSON.stringify(body).includes('Native Web'), false); const manifest = openSyncPayload(body.envelope, token); assert.equal(manifest.total, 1); assert.deepEqual(manifest.items.map((item) => item.id), ['20']); assert.throws(() => openSyncPayload(body.envelope, 'different-secret-at-least-24-bytes'));
    assert.equal((await fetch(`${base}/v1/whoami`, { headers })).status, 200); assert.equal((await fetch(`${base}/v1/whoami`, { headers })).status, 200); const denied = await fetch(`${base}/v1/whoami`, { headers }); assert.equal(denied.status, 429); assert.ok(Number(denied.headers.get('retry-after')) >= 1);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
