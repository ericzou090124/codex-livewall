import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWebManifest, diffWebManifests, downloadResumable, openSyncPayload, readManifestPage, sealSyncPayload, SlidingWindowLimiter, SubscriptionClient, SYNC_LIMITS } from '../src/subscription-sync.mjs';
import { createControlServer } from '../src/server.mjs';

const items = [
  { id: '20', type: 'web', playable: true, title: 'Good Web', bytes: 500, mtimeMs: 20, sourcePath: 'C:/secret/a.html' },
  { id: '10', type: 'web', playable: false, title: 'Experimental Web', bytes: 100 },
  { id: '30', type: 'scene', playable: true, title: 'Scene', bytes: 300 },
  { id: '40', type: 'web', playable: true, title: 'Other Web', bytes: 700, mtimeMs: 40 },
];

test('subscription manifest exposes only playable Web metadata and stable pages', () => {
  const manifest = buildWebManifest(items, { generatedAt: '2026-12-19T08:00:00Z' });
  assert.equal(manifest.total, 2); assert.deepEqual(manifest.items.map((item) => item.id), ['20', '40']); assert.match(manifest.revision, /^[a-f0-9]{24}$/); assert.equal(JSON.stringify(manifest).includes('C:/secret'), false); assert.equal(JSON.stringify(manifest).includes('Experimental'), false);
  const first = readManifestPage(manifest, { cursor: '0', limit: 1 }); assert.deepEqual(first.items.map((item) => item.id), ['20']); assert.equal(first.nextCursor, '1');
  const second = readManifestPage(manifest, { cursor: first.nextCursor, limit: 1 }); assert.deepEqual(second.items.map((item) => item.id), ['40']); assert.equal(second.nextCursor, null);
  assert.throws(() => readManifestPage(manifest, { cursor: '-1' }), /cursor/); assert.throws(() => readManifestPage(manifest, { limit: SYNC_LIMITS.maxPageSize + 1 }), /limit/);
});

test('manifest diff reports scan additions, removals and changed versions', () => {
  const before = buildWebManifest(items); const after = buildWebManifest([{ ...items[0], mtimeMs: 21 }, items[1], items[3], { id: '50', type: 'web', playable: true, title: 'New Web', bytes: 1 }]);
  const diff = diffWebManifests(before, after); assert.deepEqual(diff.added, ['50']); assert.deepEqual(diff.removed, []); assert.deepEqual(diff.changed, ['20']); assert.deepEqual(diff.unchanged, ['40']); assert.equal(diff.changedAny, true);
});

test('AES-256-GCM payload envelope round-trips and rejects tampering or wrong secrets', () => {
  const secret = 'correct horse battery staple'; const envelope = sealSyncPayload({ items: ['20'], private: true }, secret); assert.equal(envelope.alg, 'A256GCM'); assert.deepEqual(openSyncPayload(envelope, secret), { items: ['20'], private: true });
  assert.throws(() => openSyncPayload({ ...envelope, ciphertext: envelope.ciphertext.slice(0, -2) + 'AA' }, secret)); assert.throws(() => openSyncPayload(envelope, 'another sufficiently long secret'), /key id/); assert.throws(() => sealSyncPayload({}, 'short'), /16/);
});

test('subscription client paginates, retries transient failures and handles not-modified', async () => {
  const manifest = buildWebManifest(items); let calls = 0; const delays = [];
  const fakeFetch = async (url, options) => {
    calls += 1; if (calls === 1) throw Object.assign(new Error('network down'), { retryable: true }); const u = new URL(url); const page = readManifestPage(manifest, { cursor: u.searchParams.get('cursor') || '0', limit: Number(u.searchParams.get('limit')) }); assert.equal(options.headers['If-None-Match'], undefined); return new Response(JSON.stringify(page), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const client = new SubscriptionClient({ baseUrl: 'http://127.0.0.1:47878', fetchImpl: fakeFetch, waitImpl: async (ms) => delays.push(ms) });
  const result = await client.sync({ pageSize: 1 }); assert.equal(result.notModified, false); assert.deepEqual(result.items.map((item) => item.id), ['20', '40']); assert.equal(result.revision, manifest.revision); assert.deepEqual(delays, [250]); assert.equal(calls, 3);
  const cached = new SubscriptionClient({ baseUrl: 'http://127.0.0.1:47878', fetchImpl: async () => new Response(null, { status: 304 }) }); assert.deepEqual(await cached.sync({ revision: manifest.revision }), { notModified: true, revision: manifest.revision, items: [] });
});

test('subscription client enforces byte budget and supports cancellation', async () => {
  const manifest = buildWebManifest(items); const page = readManifestPage(manifest, { limit: 2 }); const body = JSON.stringify(page);
  const client = new SubscriptionClient({ baseUrl: 'http://127.0.0.1:47878', fetchImpl: async () => new Response(body, { status: 200 }) }); await assert.rejects(() => client.sync({ budgetBytes: 10 }), (error) => error.code === 'BUDGET');
  const aborted = new AbortController(); aborted.abort(); await assert.rejects(() => client.sync({ signal: aborted.signal }), (error) => error.name === 'AbortError');
  let retries = 0; const limited = new SubscriptionClient({ baseUrl: 'http://127.0.0.1:47878', waitImpl: async () => { retries += 1; }, fetchImpl: async () => new Response('busy', { status: 429 }) }); await assert.rejects(() => limited.sync(), /429/); assert.equal(retries, 3);
});

test('loopback control server serves paged Web subscriptions with ETag and validates bounds', async () => {
  const app = { library: { items }, status: () => ({}), getItem: () => null }; const server = createControlServer(app, { value: {} });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); const port = server.address().port;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/subscription/manifest?limit=1`); assert.equal(response.status, 200); const etag = response.headers.get('etag'); const page = await response.json(); assert.equal(page.total, 2); assert.deepEqual(page.items.map((item) => item.id), ['20']); assert.equal(page.nextCursor, '1'); assert.equal(JSON.stringify(page).includes('sourcePath'), false);
    const cached = await fetch(`http://127.0.0.1:${port}/api/subscription/manifest?limit=1`, { headers: { 'If-None-Match': etag } }); assert.equal(cached.status, 304);
    const invalid = await fetch(`http://127.0.0.1:${port}/api/subscription/manifest?limit=999`); assert.equal(invalid.status, 400);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('sliding-window limiter enforces quota and reports retry delay', () => {
  const limiter = new SlidingWindowLimiter({ limit: 2, windowMs: 1000 }); assert.equal(limiter.take('peer', 100).allowed, true); assert.equal(limiter.take('peer', 200).remaining, 0); const denied = limiter.take('peer', 300); assert.equal(denied.allowed, false); assert.equal(denied.retryAfterMs, 800); assert.equal(limiter.take('other', 300).allowed, true); assert.equal(limiter.take('peer', 1100).allowed, true);
});

test('resumable download continues from the last received byte after a stream failure', async () => {
  const payload = new TextEncoder().encode('0123456789'); const ranges = []; let calls = 0;
  const broken = (firstBytes, message) => ({ ok: true, status: 200, headers: new Headers(), body: { getReader() { let sent = false; return { async read() { if (!sent) { sent = true; return { done: false, value: firstBytes }; } throw new Error(message); }, async cancel() {} }; } } });
  const fakeFetch = async (_url, options) => {
    calls += 1; ranges.push(options.headers.Range || null);
    if (calls === 1) return broken(payload.slice(0, 4), 'connection reset');
    return new Response(payload.slice(4), { status: 206, headers: { 'content-range': 'bytes 4-9/10', 'content-length': '6' } });
  };
  let retries = 0; const output = await downloadResumable({ url: 'https://example.invalid/payload', fetchImpl: fakeFetch, quotaBytes: 10, retryDelaysMs: [1], waitImpl: async () => { retries += 1; } }); assert.equal(new TextDecoder().decode(output), '0123456789'); assert.deepEqual(ranges, [null, 'bytes=4-']); assert.equal(retries, 1);
});

test('resumable download rejects shifted ranges and quota overruns', async () => {
  await assert.rejects(() => downloadResumable({ url: 'x', retryDelaysMs: [], quotaBytes: 2, fetchImpl: async () => new Response('123', { status: 200 }) }), (error) => error.code === 'QUOTA');
  let first = true; const shifted = async () => { if (first) { first = false; let sent = false; return { ok: true, status: 200, headers: new Headers(), body: { getReader() { return { async read() { if (!sent) { sent = true; return { done: false, value: new Uint8Array([1, 2]) }; } throw new Error('reset'); }, async cancel() {} }; } } }; } return new Response(new Uint8Array([3]), { status: 206, headers: { 'content-range': 'bytes 3-3/4' } }); };
  await assert.rejects(() => downloadResumable({ url: 'x', fetchImpl: shifted, quotaBytes: 10, retryDelaysMs: [1], waitImpl: async () => {} }), /invalid resume range/);
});
