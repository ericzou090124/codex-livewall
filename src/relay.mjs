// Standalone authenticated subscription relay.  It has no control or debug
// methods; the only data exposed is the playable-Web manifest and an encrypted
// snapshot.  Bind it to loopback locally or put it behind a TLS reverse proxy.
import http from 'node:http';
import crypto from 'node:crypto';
import { buildWebManifest, openSyncPayload, readManifestPage, sealSyncPayload, SlidingWindowLimiter, SYNC_LIMITS } from './subscription-sync.mjs';

const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();
function authorized(header, token) { const match = /^Bearer\s+(.+)$/i.exec(String(header || '')); if (!match) return false; return crypto.timingSafeEqual(digest(match[1]), digest(token)); }
function send(response, status, value, extra = {}) { const body = Buffer.from(JSON.stringify(value)); response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }); response.end(body); }

export function createRelayServer({ libraryProvider, token, rateLimit = 120, windowMs = 60_000, maxSnapshotBytes = 256 * 1024, now = () => Date.now() }) {
  if (typeof libraryProvider !== 'function') throw new TypeError('libraryProvider is required'); if (typeof token !== 'string' || token.length < 24) throw new TypeError('relay token must contain at least 24 characters');
  const limiter = new SlidingWindowLimiter({ limit: rateLimit, windowMs }); const keyId = digest(token).toString('hex').slice(0, 16);
  return http.createServer((request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/health') return send(response, 200, { ok: true, service: 'codex-livewall-relay', schemaVersion: 1 });
      if (request.method !== 'GET') return send(response, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
      if (!['/v1/manifest', '/v1/snapshot', '/v1/whoami'].includes(url.pathname)) return send(response, 404, { error: 'Not found' });
      if (!authorized(request.headers.authorization, token)) return send(response, 401, { error: 'Relay authentication required' }, { 'WWW-Authenticate': 'Bearer' });
      const gate = limiter.take(keyId, now()); if (!gate.allowed) return send(response, 429, { error: 'Relay rate limit exceeded', retryAfterMs: gate.retryAfterMs }, { 'Retry-After': String(Math.ceil(gate.retryAfterMs / 1000)) });
      if (url.pathname === '/v1/whoami') return send(response, 200, { keyId, remaining: gate.remaining, scope: ['manifest:read', 'snapshot:read'] });
      const manifest = buildWebManifest(libraryProvider());
      if (url.pathname === '/v1/manifest') { const etag = `"${manifest.revision}"`; if (request.headers['if-none-match'] === etag) { response.writeHead(304, { ETag: etag, 'Cache-Control': 'no-store' }); response.end(); return; } const page = readManifestPage(manifest, { cursor: url.searchParams.get('cursor') || '0', limit: url.searchParams.get('limit') || undefined }); return send(response, 200, page, { ETag: etag }); }
      if (Buffer.byteLength(JSON.stringify(manifest)) > maxSnapshotBytes) return send(response, 413, { error: 'Encrypted snapshot exceeds relay size limit' });
      const envelope = sealSyncPayload(manifest, token, 'codex-livewall-relay-snapshot-v1'); return send(response, 200, { keyId, envelope });
    } catch (error) { const status = Number(error?.status) || 500; send(response, status, { error: status === 500 ? 'Relay request failed' : String(error.message) }); }
  });
}

export async function listenRelay(server, { host = '127.0.0.1', port = 47879 } = {}) { await new Promise((resolve, reject) => { const onError = (error) => { server.off('listening', onListening); reject(error); }; const onListening = () => { server.off('error', onError); resolve(); }; server.once('error', onError); server.once('listening', onListening); server.listen(port, host); }); return server.address(); }

export { openSyncPayload, SYNC_LIMITS };
