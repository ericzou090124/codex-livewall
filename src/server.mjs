import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentTypeFor } from './library.mjs';
import { buildWebManifest, readManifestPage, SlidingWindowLimiter } from './subscription-sync.mjs';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 64 * 1024;

function json(response, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}

async function readBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body is too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
}

function serveAsset(response, file, contentType) {
  let body;
  try { body = fs.readFileSync(file); } catch { json(response, 404, { error: 'Asset not found' }); return; }
  response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}

export function createControlServer(app, configStore) {
  const manifestLimiter = new SlidingWindowLimiter({ limit: 120, windowMs: 60_000 });
  return http.createServer(async (request, response) => {
    try {
      const address = request.socket.localAddress;
      if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(address)) { json(response, 403, { error: 'Loopback only' }); return; }
      const url = new URL(request.url, 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/') return serveAsset(response, path.join(SRC, 'ui', 'index.html'), 'text/html; charset=utf-8');
      if (request.method === 'GET' && url.pathname === '/style.css') return serveAsset(response, path.join(SRC, 'ui', 'style.css'), 'text/css; charset=utf-8');
      if (request.method === 'GET' && url.pathname === '/polish.css') return serveAsset(response, path.join(SRC, 'ui', 'polish.css'), 'text/css; charset=utf-8');
      if (request.method === 'GET' && url.pathname === '/app.js') return serveAsset(response, path.join(SRC, 'ui', 'app.js'), 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && url.pathname === '/api/status') return json(response, 200, app.status());
      if (request.method === 'GET' && url.pathname === '/api/subscription/manifest') {
        const gate = manifestLimiter.take(request.socket.remoteAddress || 'loopback'); if (!gate.allowed) { response.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': String(Math.ceil(gate.retryAfterMs / 1000)) }); response.end(JSON.stringify({ error: 'Subscription manifest rate limit exceeded', retryAfterMs: gate.retryAfterMs })); return; }
        const manifest = buildWebManifest(app.library?.items || []); const etag = `"${manifest.revision}"`;
        if (request.headers['if-none-match'] === etag) { response.writeHead(304, { ETag: etag, 'Cache-Control': 'no-store' }); response.end(); return; }
        const page = readManifestPage(manifest, { cursor: url.searchParams.get('cursor') || '0', limit: url.searchParams.get('limit') || undefined });
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ETag: etag }); response.end(JSON.stringify(page)); return;
      }
      if (request.method === 'GET' && url.pathname.startsWith('/api/preview/')) {
        const id = decodeURIComponent(url.pathname.slice('/api/preview/'.length));
        const item = app.getItem(id);
        if (!item?.previewPath) { json(response, 404, { error: 'Preview unavailable' }); return; }
        const stat = fs.statSync(item.previewPath);
        if (stat.size > 25 * 1048576) { json(response, 413, { error: 'Preview is too large' }); return; }
        response.writeHead(200, { 'Content-Type': contentTypeFor(item.previewPath), 'Content-Length': stat.size, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' });
        fs.createReadStream(item.previewPath).pipe(response); return;
      }
      if (request.method === 'POST' && url.pathname === '/api/action') {
        const body = await readBody(request);
        if (body.action === 'shutdown') { json(response, 200, { ok: true, stopping: true }); setImmediate(() => app.stop()); return; }
        return json(response, 200, { ok: true, status: await app.action(String(body.action || ''), body) });
      }
      if (request.method === 'POST' && url.pathname === '/api/config') {
        const body = await readBody(request);
        if (Object.hasOwn(body, 'controlPort') && Number(body.controlPort) !== configStore.value.controlPort) {
          json(response, 400, { error: 'Restart the service before changing controlPort' }); return;
        }
        const current = configStore.value;
        configStore.update({ ...current, ...body });
        app.scanLibrary(true);
        await app.tick();
        return json(response, 200, { ok: true, status: app.status() });
      }
      json(response, 404, { error: 'Not found' });
    } catch (error) {
      json(response, error.status || 500, { error: String(error?.message || error) });
    }
  });
}

export async function listenControl(server, port) {
  await new Promise((resolve, reject) => {
    const onError = (error) => { server.off('listening', onListening); reject(error); };
    const onListening = () => { server.off('error', onError); resolve(); };
    server.once('error', onError); server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}
