// Independent, bounded subscription feed for the management webpage.  It
// publishes only native Web projects and never exposes local filesystem paths.
import crypto from 'node:crypto';

export const SYNC_LIMITS = Object.freeze({ pageSize: 12, maxPageSize: 50, maxRetries: 3, retryDelaysMs: [250, 750, 1500], defaultByteBudget: 2 * 1024 * 1024 });
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const abortError = () => Object.assign(new Error('Subscription sync cancelled'), { name: 'AbortError', code: 'ABORT_ERR' });
const wait = (ms, signal) => new Promise((resolve, reject) => { if (signal?.aborted) return reject(abortError()); const timer = setTimeout(done, ms); const onAbort = () => { clearTimeout(timer); cleanup(); reject(abortError()); }; const cleanup = () => signal?.removeEventListener('abort', onAbort); function done() { cleanup(); resolve(); } signal?.addEventListener('abort', onAbort, { once: true }); });

export function buildWebManifest(items, { generatedAt = new Date().toISOString() } = {}) {
  const rows = (Array.isArray(items) ? items : []).filter((item) => item?.type === 'web' && item.playable === true).map((item) => {
    const version = sha256(`${item.id}:${Number(item.mtimeMs) || 0}:${Number(item.bytes) || 0}:${item.title || ''}`).slice(0, 20);
    return Object.freeze({ id: String(item.id), title: String(item.title || item.id), version, bytes: Math.max(0, Number(item.bytes) || 0), preview: `/api/preview/${encodeURIComponent(item.id)}?v=${Math.round(Number(item.mtimeMs) || 0)}`, backend: 'isolated-chromium-oopif', quality: 'native-web', capabilities: Object.freeze({ html: true, css: true, javascript: true, webgl: true, audio: 'muted', filesystem: 'virtual-readonly' }) });
  }).sort((a, b) => a.id.localeCompare(b.id));
  const revision = sha256(JSON.stringify(rows)).slice(0, 24);
  return Object.freeze({ schemaVersion: 1, generatedAt, revision, total: rows.length, items: Object.freeze(rows) });
}

export function readManifestPage(manifest, { cursor = '0', limit = SYNC_LIMITS.pageSize } = {}) {
  const offset = Number(cursor); const size = Number(limit); if (!Number.isInteger(offset) || offset < 0) throw Object.assign(new Error('cursor must be a non-negative integer'), { status: 400 }); if (!Number.isInteger(size) || size < 1 || size > SYNC_LIMITS.maxPageSize) throw Object.assign(new Error(`limit must be 1..${SYNC_LIMITS.maxPageSize}`), { status: 400 });
  const end = Math.min(manifest.items.length, offset + size);
  return Object.freeze({ schemaVersion: manifest.schemaVersion, generatedAt: manifest.generatedAt, revision: manifest.revision, total: manifest.total, offset, nextCursor: end < manifest.items.length ? String(end) : null, items: manifest.items.slice(offset, end) });
}

export function diffWebManifests(previous, next) {
  const before = new Map((previous?.items || []).map((item) => [item.id, item.version])); const after = new Map((next?.items || []).map((item) => [item.id, item.version])); const added = [...after.keys()].filter((id) => !before.has(id)); const removed = [...before.keys()].filter((id) => !after.has(id)); const changed = [...after.keys()].filter((id) => before.has(id) && before.get(id) !== after.get(id));
  return { added, removed, changed, unchanged: [...after.keys()].filter((id) => before.has(id) && before.get(id) === after.get(id)), changedAny: Boolean(added.length || removed.length || changed.length) };
}

// Optional authenticated payload envelope.  The management feed itself is
// public metadata; private future relay payloads use AES-256-GCM with a key
// derived from the pairing secret.  No secret is accepted from URL input.
export function sealSyncPayload(value, secret, aad = 'codex-livewall-sync-v1') {
  if (typeof secret !== 'string' || secret.length < 16) throw new TypeError('pairing secret must contain at least 16 characters');
  const salt = crypto.randomBytes(16); const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret), salt, aad, 32)); const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from(aad)); const plaintext = Buffer.from(JSON.stringify(value)); const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]); return Object.freeze({ alg: 'A256GCM', aad, salt: salt.toString('base64url'), iv: iv.toString('base64url'), ciphertext: ciphertext.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), keyId: crypto.createHash('sha256').update(key).digest('hex').slice(0, 16) });
}

export function openSyncPayload(envelope, secret) {
  if (!envelope || envelope.alg !== 'A256GCM') throw new TypeError('unsupported sync envelope'); const aad = String(envelope.aad || 'codex-livewall-sync-v1'); const key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret), Buffer.from(envelope.salt, 'base64url'), aad, 32)); if (crypto.createHash('sha256').update(key).digest('hex').slice(0, 16) !== envelope.keyId) throw new Error('sync key id mismatch'); const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url')); decipher.setAAD(Buffer.from(aad)); decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url')); return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString('utf8'));
}

export class SubscriptionClient {
  constructor({ baseUrl, fetchImpl = fetch, retryDelaysMs = SYNC_LIMITS.retryDelaysMs, waitImpl = wait } = {}) { this.baseUrl = String(baseUrl || '').replace(/\/$/, ''); this.fetchImpl = fetchImpl; this.retryDelaysMs = [...retryDelaysMs]; this.wait = waitImpl; }

  async sync({ revision = null, pageSize = SYNC_LIMITS.pageSize, signal = null, budgetBytes = SYNC_LIMITS.defaultByteBudget, onUpdate = null } = {}) {
    if (!this.baseUrl) throw new Error('SubscriptionClient requires baseUrl'); let cursor = '0'; let received = 0; const items = []; let latestRevision = revision;
    while (cursor !== null) {
      if (signal?.aborted) throw abortError();
      let payload = null; let finalError = null;
      for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt += 1) {
        if (signal?.aborted) throw abortError();
        try {
          const response = await this.fetchImpl(`${this.baseUrl}/api/subscription/manifest?cursor=${encodeURIComponent(cursor)}&limit=${pageSize}`, { headers: latestRevision && cursor === '0' ? { 'If-None-Match': latestRevision } : {}, signal });
          if (response.status === 304 && cursor === '0' && !items.length) return { notModified: true, revision: latestRevision, items: [] };
          if (response.status === 429 || response.status >= 500) throw Object.assign(new Error(`transient subscription response ${response.status}`), { retryable: true, status: response.status });
          if (!response.ok) throw Object.assign(new Error(`subscription request failed ${response.status}`), { retryable: false, status: response.status });
          const declared = Number(response.headers?.get?.('content-length')); if (Number.isFinite(declared) && received + declared > budgetBytes) throw Object.assign(new Error('subscription download byte budget exceeded'), { retryable: false, code: 'BUDGET' });
          const raw = Buffer.from(await response.arrayBuffer()); received += raw.length; if (received > budgetBytes) throw Object.assign(new Error('subscription download byte budget exceeded'), { retryable: false, code: 'BUDGET' }); payload = JSON.parse(raw.toString('utf8')); if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.items) || typeof payload.revision !== 'string') throw Object.assign(new Error('invalid subscription page'), { retryable: false }); break;
        } catch (error) { if (signal?.aborted || error?.name === 'AbortError') throw abortError(); stopCheck(error); finalError = error; const delay = Number(error?.retryAfterMs && Number.isFinite(error.retryAfterMs) ? error.retryAfterMs : this.retryDelaysMs[Math.min(attempt, this.retryDelaysMs.length - 1)]); if (attempt >= this.retryDelaysMs.length) throw error; await this.wait(delay, signal); }
        function stopCheck(error) { if (!error?.retryable) throw error; }
      }
      if (!payload) throw finalError || new Error('subscription page unavailable'); if (latestRevision && payload.revision !== latestRevision) { items.length = 0; received = 0; cursor = '0'; latestRevision = payload.revision; continue; } latestRevision = payload.revision; items.push(...payload.items); onUpdate?.({ revision: latestRevision, received: items.length, total: payload.total }); cursor = payload.nextCursor; if (cursor !== null && !/^\d+$/.test(cursor)) throw new Error('invalid subscription cursor');
    }
    return { notModified: false, revision: latestRevision, items, receivedBytes: received };
  }
}

export class SlidingWindowLimiter {
  constructor({ limit = 60, windowMs = 60_000 } = {}) { this.limit = Math.max(1, Number(limit) || 1); this.windowMs = Math.max(100, Number(windowMs) || 60_000); this.entries = new Map(); }
  take(key = '*', now = Date.now()) {
    const recent = (this.entries.get(String(key)) || []).filter((time) => now - time < this.windowMs); if (recent.length >= this.limit) { this.entries.set(String(key), recent); return { allowed: false, remaining: 0, retryAfterMs: Math.max(1, this.windowMs - (now - recent[0])) }; } recent.push(now); this.entries.set(String(key), recent); return { allowed: true, remaining: this.limit - recent.length, retryAfterMs: 0 };
  }
  reset(key) { if (key == null) this.entries.clear(); else this.entries.delete(String(key)); }
}

// Resume an opaque subscription payload with Range requests.  Every retry
// continues at the last verified byte; malformed or shifted Content-Range
// responses are rejected.  The caller supplies the hard byte quota.
export async function downloadResumable({ url, fetchImpl = fetch, quotaBytes, signal = null, retryDelaysMs = SYNC_LIMITS.retryDelaysMs, waitImpl = wait, onProgress = null }) {
  const quota = Math.max(0, Number(quotaBytes)); if (!Number.isFinite(quota) || quota <= 0) throw new TypeError('quotaBytes must be positive'); const chunks = []; let received = 0; let attempts = 0; const maxAttempts = retryDelaysMs.length + 1;
  while (true) {
    if (signal?.aborted) throw abortError(); let finalError = null;
    try {
      const response = await fetchImpl(url, { headers: received ? { Range: `bytes=${received}-` } : {}, signal });
      if (response.status === 429 || response.status >= 500) throw Object.assign(new Error(`transient payload response ${response.status}`), { retryable: true });
      if (!response.ok) throw Object.assign(new Error(`payload request failed ${response.status}`), { retryable: false });
      if (received > 0 && response.status === 200) { chunks.length = 0; received = 0; }
      if (received > 0) { const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(response.headers?.get?.('content-range') || ''); if (response.status !== 206 || !range || Number(range[1]) !== received) throw Object.assign(new Error('invalid resume range'), { retryable: false }); }
      const declared = Number(response.headers?.get?.('content-length')); if (Number.isFinite(declared) && declared > 0 && received + declared > quota) throw Object.assign(new Error('subscription download byte quota exceeded'), { retryable: false, code: 'QUOTA' });
      const reader = response.body?.getReader?.(); if (!reader) { const raw = new Uint8Array(await response.arrayBuffer()); if (received + raw.length > quota) throw Object.assign(new Error('subscription download byte quota exceeded'), { retryable: false, code: 'QUOTA' }); chunks.push(raw); received += raw.length; } else { while (true) { const { done, value } = await reader.read(); if (done) break; const chunk = value instanceof Uint8Array ? value : new Uint8Array(value); if (received + chunk.length > quota) { try { await reader.cancel(); } catch {} throw Object.assign(new Error('subscription download byte quota exceeded'), { retryable: false, code: 'QUOTA' }); } chunks.push(chunk); received += chunk.length; onProgress?.({ received, quota }); } }
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0); const output = new Uint8Array(total); let offset = 0; for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; } return output;
    } catch (error) { if (signal?.aborted || error?.name === 'AbortError') throw abortError(); finalError = error; if (error?.retryable === false || ['QUOTA', 'ABORT_ERR'].includes(error?.code)) throw error; if (attempts >= maxAttempts - 1) throw finalError; const delay = retryDelaysMs[Math.min(attempts, retryDelaysMs.length - 1)]; attempts += 1; await waitImpl(delay, signal); }
  }
}
