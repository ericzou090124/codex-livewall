import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CdpConnection, discoverCodexTarget } from './cdp.mjs';
import { installCodexLiveWall } from './client-runtime.js';
import { installSceneRuntime } from './scene-runtime.js';
import { sceneShaderCompiler } from './scene-shader.mjs';
import { createSceneTextRuntime } from './scene-text.mjs';
import { createSceneParticleMath } from './particle-math.mjs';
import { prepareWebPackage, readWebAsset, WEB_ASSET_ORIGIN } from './web-package.mjs';
import { scanWallpaperLibrary } from './library.mjs';
import { VERSION } from './paths.mjs';
import { CacheGovernor, CircuitBreaker, MIB, RESOURCE_LIMITS } from './resource-governor.mjs';

const CHUNK_BYTES = 256 * 1024;
const SCENE_RUNTIME_BUILD = '0.13.1';
const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' };
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

// Background warming exists first to preserve the Video baseline. Within the
// 512 MiB stability budget, prepare every eligible Video before spending the
// remaining room on Scene packages; larger Videos remain on-demand until the
// explicit full-list prewarm conflict is resolved.
export function backgroundWarmOrder(items) {
  const rank = (item) => item.type === 'video' ? 0 : item.type === 'scene' ? 1 : 2;
  return [...items].sort((a, b) => rank(a) - rank(b) || Number(a.bytes || 0) - Number(b.bytes || 0));
}

export class LiveWallService {
  constructor({ configStore, paths, log = console.log }) {
    this.configStore = configStore;
    this.paths = paths;
    this.logSink = log;
    this.library = { items: [], types: {}, roots: [], scannedAt: null, counts: {} };
    this.state = this.#loadState();
    this.connection = null;
    this.runtimeInjected = false;
    this.delivered = new Map();
    this.external = null;
    this.videoRuntime = null;
    this.webSessions = new Map();
    this.ticking = false;
    this.timer = null;
    this.startedAt = new Date().toISOString();
    this.lastScanMonotonic = 0;
    this.connectionState = 'starting';
    this.connectionError = null;
    this.scanError = null;
    this.circuit = new CircuitBreaker();
    this.cacheGovernor = new CacheGovernor({ budgetBytes: RESOURCE_LIMITS.cacheBudgetBytes });
    this.lastCachePlan = null;
    this.healthEvents = [];
    this.governanceStats = { fallbacks: 0, circuitOpenings: 0, admissionsBlocked: 0, cacheEvictions: 0, hardBudgetTrips: 0 };
    this.lastFallbackError = null;
    this.lastRuntime = null;
    this.lastTickAt = null;
  }

  #loadState() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.paths.state, 'utf8').replace(/^\uFEFF/, ''));
      return {
        currentId: raw.currentId || null, lastSwitchAt: Number(raw.lastSwitchAt) || null,
        rotationCount: Number(raw.rotationCount) || 0, history: Array.isArray(raw.history) ? raw.history.slice(-50) : [],
        requestNext: Boolean(raw.requestNext), requestPlayId: raw.requestPlayId || null,
        plannedNextId: raw.plannedNextId || null,
      };
    } catch {
      return { currentId: null, lastSwitchAt: null, rotationCount: 0, history: [], requestNext: false, requestPlayId: null, plannedNextId: null };
    }
  }

  saveState() {
    fs.mkdirSync(this.paths.root, { recursive: true });
    const temp = `${this.paths.state}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, this.paths.state);
  }

  log(message) {
    const line = `[${new Date().toISOString()}] ${message}`;
    this.logSink?.(line);
    try {
      fs.mkdirSync(this.paths.root, { recursive: true });
      try { if (fs.statSync(this.paths.log).size > 2_000_000) fs.renameSync(this.paths.log, `${this.paths.log}.old`); } catch {}
      fs.appendFileSync(this.paths.log, `${line}\n`, 'utf8');
    } catch {}
  }

  getItem(id) { return this.library.items.find((item) => item.id === String(id)); }

  async rendererHidden() {
    try { return (await this.connection.evaluate('document.hidden === true')) === true; } catch { return true; }
  }

  candidates(config = this.configStore.value) {
    const playable = new Map(this.library.items.filter((item) => item.playable).map((item) => [item.id, item]));
    const now = Date.now();
    const usable = [...playable.values()].filter((item) => !this.circuit.isOpen(item.id, now));
    const allowed = config.playlist.length ? config.playlist.map((id) => playable.get(id)).filter(Boolean) : usable;
    return allowed.filter((item) => !this.circuit.isOpen(item.id, now));
  }

  chooseNext(config = this.configStore.value, currentId = this.state.currentId) {
    const ordered = this.candidates(config);
    if (!ordered.length) return null;
    if (config.order === 'sequential') {
      const ids = config.playlist.length ? ordered.map((item) => item.id) : [...ordered].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')).map((item) => item.id);
      const index = ids.indexOf(currentId);
      if (index < 0) return ids[0];
      const next = ids[(index + 1) % ids.length];
      return next === currentId ? null : next;
    }
    let pool = ordered.map((item) => item.id);
    if (pool.length > 1) pool = pool.filter((id) => id !== currentId);
    else if (pool[0] === currentId) return null;
    return pool[crypto.randomInt(0, pool.length)];
  }

  scanLibrary(force = false) {
    const now = performance.now(); const config = this.configStore.value;
    if (!force && this.library.items.length && now - this.lastScanMonotonic < config.scanSeconds * 1000) return this.library;
    try {
      this.library = scanWallpaperLibrary({ maxVideoMB: config.maxVideoMB });
      this.lastScanMonotonic = now; this.scanError = null;
      const c = this.library.counts || {};
      this.log(`library scan: ${this.library.items.length} wallpapers (${c.native || 0} native, ${c.experimental || 0} experimental, ${c.unsupported || 0} unsupported) from ${this.library.roots.length} Workshop root(s)`);
    } catch (error) { this.scanError = String(error?.message || error); this.log(`library scan failed: ${this.scanError}`); }
    return this.library;
  }

  markFailed(id, error) {
    const record = this.circuit.open(id, String(error));
    this.governanceStats.circuitOpenings += 1;
    this.recordHealth('circuit-open', id, `${record.cooldownMs / 60000}m: ${error}`);
    this.log(`media ${id} circuit open for ${record.cooldownMs / 60000}m (failure ${record.count}): ${error}`);
  }

  recordHealth(kind, id, detail = '') {
    this.healthEvents = [...(this.healthEvents || []), { kind, id: id || null, detail: String(detail).slice(0, 500), at: new Date().toISOString() }].slice(-50);
  }

  bindConnectionEvents(connection) {
    connection.on('Runtime.exceptionThrown', (params, sessionId) => {
      const record = this.webSessions.get(sessionId); if (!record) return;
      const details = params.exceptionDetails || {}; record.errors.push(String(details.exception?.description || details.text || 'Web exception').slice(0, 500));
    });
    connection.on('Runtime.consoleAPICalled', (params, sessionId) => {
      if (params.type !== 'error') return; const record = this.webSessions.get(sessionId); if (!record) return;
      record.consoleErrors.push((params.args || []).map((item) => item.value ?? item.description ?? '').join(' ').slice(0, 400));
    });
    connection.on('Fetch.requestPaused', (params, sessionId) => { this.answerWebRequest(params, sessionId).catch((error) => this.log(`web asset request failed: ${String(error?.message || error)}`)); });
    connection.on('Target.detachedFromTarget', (params) => { if (params.sessionId) this.webSessions.delete(params.sessionId); });
  }

  async answerWebRequest(params, sessionId) {
    const connection = this.connection; const record = this.webSessions.get(sessionId);
    if (!connection || !record) return;
    const requestId = params.requestId;
    try {
      const url = new URL(params.request.url);
      const prefix = new URL(WEB_ASSET_ORIGIN).pathname;
      if (url.origin !== new URL(WEB_ASSET_ORIGIN).origin || !url.pathname.startsWith(prefix)) throw Object.assign(new Error('Unrecognized virtual origin'), { status: 404 });
      const relative = url.pathname.slice(prefix.length); const asset = readWebAsset(record.projectDir, relative);
      if (!asset) throw Object.assign(new Error(`Asset not found: ${relative}`), { status: 404 });
      let body = fs.readFileSync(asset.file); let status = 200; const range = params.request.headers?.Range || params.request.headers?.range;
      const responseHeaders = [
        { name: 'Content-Type', value: asset.mime }, { name: 'Accept-Ranges', value: 'bytes' }, { name: 'Cache-Control', value: 'no-store' },
        { name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
      ];
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
        if (match) {
          let start = match[1] ? Number(match[1]) : 0; let end = match[2] ? Number(match[2]) : body.length - 1;
          if (!match[1] && match[2]) { start = Math.max(0, body.length - Number(match[2])); end = body.length - 1; }
          if (start <= end && start < body.length) { end = Math.min(end, body.length - 1); body = body.subarray(start, end + 1); status = 206; responseHeaders.push({ name: 'Content-Range', value: `bytes ${start}-${end}/${asset.size}` }); }
        }
      }
      responseHeaders.push({ name: 'Content-Length', value: String(body.length) });
      await connection.sendSession('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders, body: body.toString('base64') }, sessionId, 120000);
      record.requests.push({ path: relative, bytes: body.length, status });
    } catch (error) {
      const status = error.status || 404;
      try { await connection.sendSession('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'text/plain' }], body: Buffer.from(String(error.message || error)).toString('base64') }, sessionId, 20000); } catch {}
      record.errors.push(String(error.message || error));
    }
  }

  async connect() {
    const { cdpPort } = this.configStore.value; this.connectionState = 'connecting'; this.connectionError = null;
    try {
      const target = await discoverCodexTarget(cdpPort);
      if (!target?.webSocketDebuggerUrl) throw new Error(`No Codex renderer on 127.0.0.1:${cdpPort}. Start Codex with a loopback debugging port.`);
      const connection = await new CdpConnection(target.webSocketDebuggerUrl).connect();
      connection.targetId = target.id; connection.port = cdpPort; this.bindConnectionEvents(connection);
      this.connection = connection; this.runtimeInjected = false; this.delivered.clear(); this.external = null; this.webSessions.clear(); this.videoRuntime = null;
      this.connectionState = 'connected'; this.log(`connected to Codex renderer on loopback port ${cdpPort}`); return true;
    } catch (error) { this.connectionState = 'waiting-for-codex'; this.connectionError = String(error?.message || error); return false; }
  }

  dropConnection(reason = 'connection lost') {
    if (this.connection) { try { this.connection.close(); } catch {} }
    this.connection = null; this.runtimeInjected = false; this.delivered.clear(); this.lastRuntime = null; this.videoRuntime = null; this.external = null; this.webSessions.clear();
    this.connectionState = 'waiting-for-codex'; this.connectionError = reason;
  }

  runtimeConfig(config) {
    return {
      crossfadeMs: config.crossfadeMs, loopCrossfadeSeconds: config.loopCrossfadeSeconds, fit: config.fit, overlayOpacity: config.overlayOpacity, glassScrim: config.glassScrim, appearance: config.appearance, webInteractive: config.webInteractive === true,
      resourceLimits: { targetFps: RESOURCE_LIMITS.targetFps, frameBudgetMs: RESOURCE_LIMITS.frameBudgetMs, gpuSoftBytes: RESOURCE_LIMITS.gpuSoftBytes, gpuHardBytes: RESOURCE_LIMITS.gpuHardBytes, maxSlowFrames: 12 },
    };
  }

  async injectRuntime() {
    const config = this.runtimeConfig(this.configStore.value);
    const result = await this.connection.evaluate(`(${installCodexLiveWall.toString()})(${JSON.stringify(config)})`);
    const scene = await this.connection.evaluate(`(${installSceneRuntime.toString()})(${sceneShaderCompiler.toString()},${createSceneTextRuntime.toString()},${createSceneParticleMath.toString()})`);
    this.runtimeInjected = true; this.delivered.clear(); this.external = null; this.webSessions.clear(); this.videoRuntime = result; this.lastRuntime = result;
    this.log(`renderer runtimes injected (video ${result.version}, scene ${scene.version}, mode ${result.mode})`); return result;
  }

  async externalRuntime() {
    const ext = this.external; if (!ext) return null;
    let detail = null; let lastError = null;
    try {
      if (ext.type === 'scene') detail = await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.runtime.player(${JSON.stringify(ext.id)})?.status() || null`);
      else { const record = this.webSessions.get(ext.sessionId); if (record) detail = await this.connection.evaluate(`window.__LIVEWALL_WEB__?.getStatus?.() || {readyState:document.readyState}`, { sessionId: ext.sessionId, timeoutMs: 4000 }); lastError = record?.errors?.[0] || null; }
    } catch (error) { lastError = String(error?.message || error); }
    const metrics = detail?.metrics || {}; const base = this.videoRuntime || {};
    if (ext.type === 'scene') {
      return { ...base, ...(detail || {}), activeId: ext.id, type: 'scene', backend: detail?.backend || 'livewall-scene-gl', quality: detail?.quality || 'native-realtime', paused: detail?.paused ?? ext.paused, hidden: false, transitioning: false, loopScheduled: false, cacheIds: base.cacheIds || [], lastReason: ext.reason, lastError: detail?.lastError || lastError, measuredFps: detail?.measuredFps || 0, totalFrames: detail?.drawnFrames ?? null, droppedFrames: detail?.droppedFrames ?? null };
    }
    const session = this.webSessions.get(ext.sessionId);
    return { ...base, type: 'web', version: VERSION, activeId: ext.id, cacheIds: base.cacheIds || [], paused: ext.paused, hidden: false, transitioning: false, loopScheduled: false, mode: base.mode || 'livewall', fit: this.configStore.value.fit, currentTime: metrics.time || 0, duration: 0, videoWidth: metrics.width || 0, videoHeight: metrics.height || 0, readyState: detail?.readyState === 'complete' ? 4 : 2, measuredFps: metrics.fps || 0, totalFrames: metrics.frames ?? null, droppedFrames: 0, lastReason: ext.reason, lastError, backend: 'isolated-chromium-oopif', quality: 'native-web', web: detail || null, diagnostics: session ? { errors: [...session.errors, ...session.consoleErrors], requests: session.requests } : null };
  }

  async readRuntime() {
    const value = await this.connection.evaluate(`window.__CODEX_LIVEWALL__ ? window.__CODEX_LIVEWALL__.status() : null`);
    if (!value) { await this.injectRuntime(); return this.lastRuntime; }
    const sceneBuild = await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.build || null`);
    if (sceneBuild !== SCENE_RUNTIME_BUILD) { this.log(`upgrading renderer Scene runtime ${sceneBuild || 'missing'} -> ${SCENE_RUNTIME_BUILD}`); await this.injectRuntime(); return this.lastRuntime; }
    this.videoRuntime = value;
    for (const [id, item] of this.delivered) if (item.type === 'video' && !value.cacheIds.includes(id)) this.delivered.delete(id);
    if (this.external) { const effective = await this.externalRuntime(); this.lastRuntime = effective; return effective; }
    this.lastRuntime = value; return value;
  }

  async deliver(id) {
    if (this.delivered.has(id)) { const existing = this.delivered.get(id); existing.lastUsed = Date.now(); return existing; }
    const item = this.getItem(id); if (!item) throw new Error(`Wallpaper ${id} is no longer in the library`);
    if (!item.playable) throw new Error(`${item.title} is not eligible for native playback: ${(item.blockers || []).join('; ')}`);
    if (item.type === 'video') return this.deliverVideo(item);
    if (item.type === 'scene') return this.deliverScene(item);
    if (item.type === 'web') return this.deliverWeb(item);
    throw new Error(`Unsupported wallpaper type: ${item.type}`);
  }

  async deliverVideo(idOrItem) {
    const item = typeof idOrItem === 'string' ? this.getItem(idOrItem) : idOrItem; const id = item.id;
    if (this.delivered.has(id)) return this.delivered.get(id);
    const config = this.configStore.value; if (!item.playable) throw new Error(`Video exceeds the configured ${config.maxVideoMB} MiB limit`);
    const fd = fs.openSync(item.sourcePath, 'r');
    try {
      const stat = fs.fstatSync(fd); if (stat.size !== item.bytes) throw new Error('Video changed during transfer; rescan required');
      const mime = MIME[item.extension] || 'application/octet-stream'; const started = Date.now();
      await this.connection.evaluate(`window.__CODEX_LIVEWALL__.receiveStart(${JSON.stringify(id)},${JSON.stringify(mime)},${stat.size})`);
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES); let position = 0;
      while (position < stat.size) {
        const length = fs.readSync(fd, buffer, 0, Math.min(buffer.length, stat.size - position), position); if (length <= 0) throw new Error('Unexpected end of video during transfer');
        const base64 = buffer.subarray(0, length).toString('base64'); await this.connection.evaluate(`window.__CODEX_LIVEWALL__.receivePush(${JSON.stringify(id)},${JSON.stringify(base64)})`, { timeoutMs: 20000 });
        position += length; if (Number(config.deliveryPaceMs) > 0) await sleep(Number(config.deliveryPaceMs));
      }
      await this.connection.evaluate(`window.__CODEX_LIVEWALL__.receiveFinish(${JSON.stringify(id)})`);
      const record = { type: 'video', bytes: stat.size, ms: Date.now() - started, lastUsed: Date.now() }; this.delivered.set(id, record); this.log(`buffered ${id} '${item.title}' ${(stat.size / 1048576).toFixed(1)} MiB in ${record.ms} ms`); return record;
    } finally { fs.closeSync(fd); }
  }

  async deliverScene(item) {
    const id = item.id; const scene = `window.__CODEX_LIVEWALL_SCENE__?.runtime`; if (!scene) throw new Error('Scene runtime is not installed');
    const fd = fs.openSync(item.sourcePath, 'r'); const started = Date.now();
    try {
      const stat = fs.fstatSync(fd); if (stat.size !== item.bytes) throw new Error('scene.pkg changed during transfer; rescan required');
      await this.connection.evaluate(`${scene}.receiveStart(${JSON.stringify(id)},${stat.size})`); const buffer = Buffer.allocUnsafe(CHUNK_BYTES); let position = 0;
      while (position < stat.size) {
        const length = fs.readSync(fd, buffer, 0, Math.min(buffer.length, stat.size - position), position); if (length <= 0) throw new Error('Unexpected end of scene.pkg during transfer');
        const base64 = buffer.subarray(0, length).toString('base64'); await this.connection.evaluate(`${scene}.receivePush(${JSON.stringify(id)},${JSON.stringify(base64)})`, { timeoutMs: 20000 }); position += length;
      }
      const summary = await this.connection.evaluate(`${scene}.receiveFinish(${JSON.stringify(id)})`); const record = { type: 'scene', bytes: stat.size, ms: Date.now() - started, summary, lastUsed: Date.now() }; this.delivered.set(id, record); this.log(`loaded scene ${id} '${item.title}' PKGV${summary.version}, ${summary.entries} entries in ${record.ms} ms`); return record;
    } finally { fs.closeSync(fd); }
  }

  async deliverWeb(item) {
    const id = item.id; if (this.delivered.has(id)) { const existing = this.delivered.get(id); existing.lastUsed = Date.now(); return existing; } const started = Date.now();
    if (await this.rendererHidden()) { const error = new Error('Isolated Web renderer deferred while Codex is hidden'); error.deferred = true; throw error; }
    const prepared = prepareWebPackage(item); let sessionId = null; let realUrl = null;
    try {
      const parent = await this.connection.evaluate(`(()=>{const api=window.__CODEX_LIVEWALL__;api.createExternal(${JSON.stringify(id)},'web');const node=api.externalNode(${JSON.stringify(id)});const blank=URL.createObjectURL(new Blob(['<!doctype html><meta charset="utf-8"><title>LiveWall Web loading</title>'],{type:'text/html'}));const real=URL.createObjectURL(new Blob([${JSON.stringify(prepared.html)}],{type:'text/html'}));window.__LIVEWALL_WEB_URLS__=window.__LIVEWALL_WEB_URLS__||{};window.__LIVEWALL_WEB_URLS__[${JSON.stringify(id)}]={blank,real};node.src=blank;return {blank,real}})()`, { timeoutMs: 30000 });
      realUrl = parent.real; let frame = null;
      for (let attempt = 0; attempt < 100 && !frame; attempt += 1) { const targets = (await this.connection.send('Target.getTargets')).targetInfos; frame = targets.find((target) => target.type === 'iframe' && target.url === parent.blank); if (!frame) await sleep(40); }
      if (!frame) { if (await this.rendererHidden()) { const error = new Error('Isolated Web renderer deferred while Codex is hidden'); error.deferred = true; throw error; } throw new Error('Isolated Web renderer did not start'); }
      const attached = await this.connection.send('Target.attachToTarget', { targetId: frame.targetId, flatten: true }); sessionId = attached.sessionId;
      const record = { id, targetId: frame.targetId, sessionId, projectDir: prepared.projectDir, errors: [], consoleErrors: [], requests: [], scriptCount: prepared.scripts.length }; this.webSessions.set(sessionId, record);
      await this.connection.sendSession('Runtime.enable', {}, sessionId); await this.connection.sendSession('Fetch.enable', { patterns: [{ urlPattern: WEB_ASSET_ORIGIN + '*', requestStage: 'Request' }] }, sessionId);
      await this.connection.sendSession('Page.navigate', { url: parent.real }, sessionId, 15000);
      let complete = false; for (let attempt = 0; attempt < 120 && !complete; attempt += 1) { await sleep(35); try { complete = (await this.connection.evaluate('document.readyState', { sessionId, timeoutMs: 2000 })) === 'complete'; } catch {} }
      if (!complete) throw new Error('Web document did not finish loading');
      await this.connection.evaluate(prepared.prelude, { sessionId, timeoutMs: 5000 });
      for (const script of prepared.scripts) {
        if (script.mode === 'module') throw new Error(`Web module script requires a dedicated import bridge: ${script.label}`);
        await this.connection.evaluate(script.code, { sessionId, awaitPromise: false, timeoutMs: 30000 });
      }
      const state = await this.connection.evaluate(`(()=>{document.dispatchEvent(new Event('DOMContentLoaded',{bubbles:true}));window.dispatchEvent(new Event('load'));return {readyState:document.readyState,href:location.href}})()`, { sessionId, awaitPromise: false, timeoutMs: 10000 });
      // Web wallpapers are often authored as interactive media players. Keep
      // their first visual layer alive without surprising audio: default every
      // media element to silent, then use a real CDP input gesture on the
      // author's own Play control when the opening frame is paused.
      await sleep(180);
      const playControl = await this.connection.evaluate(`(()=>{document.querySelectorAll('video,audio').forEach((media)=>{media.muted=true;media.defaultMuted=true});window.dispatchEvent(new Event('resize'));const candidates=[...document.querySelectorAll('#btn-play,[data-action=play],[aria-label=Play],[aria-label=play],[title=Play],[title=play],button')];const target=candidates.find((node)=>{const text=((node.id||'')+' '+(node.className||'')+' '+(node.getAttribute('aria-label')||'')+' '+(node.getAttribute('title')||'')).toLowerCase();if(!/play|播放/.test(text)||/playlist/.test(text))return false;const rect=node.getBoundingClientRect();return rect.width>4&&rect.height>4&&rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight});if(!target)return null;const rect=target.getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,label:(target.id||target.getAttribute('aria-label')||target.title||'play').slice(0,60)}})()`, { sessionId, timeoutMs: 5000 });
      if (playControl) {
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await this.connection.sendSession('Input.dispatchMouseEvent', { type, x: playControl.x, y: playControl.y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 }, sessionId);
        record.autoplay = `control:${playControl.label}`;
      } else {
        record.autoplay = await this.connection.evaluate(`(()=>{const media=[...document.querySelectorAll('video,audio')];if(!media.length||media.some((item)=>!item.paused))return 'already-playing';let count=0;for(const item of media){item.muted=true;if(item.paused&&item.readyState>=2){const result=item.play();if(result?.catch)result.catch(()=>{});count+=1}}return count?'muted-media-play':'no-action'})()`, { sessionId, timeoutMs: 5000 });
      }
      await sleep(350);
      // Only media explicitly captured by the author's Web Audio graph may be
      // unmuted. Its destination is the zero-gain sink installed by prelude;
      // plain media elements remain muted. This restores non-zero analyser
      // data for visualizers without allowing audio output.
      record.audioRouting = await this.connection.evaluate(`(()=>{const media=[...document.querySelectorAll('video,audio')];let analysis=0;for(const item of media){if(item.__livewallAudioRouted){item.muted=false;analysis+=1}}return {elements:media.length,routed:media.filter(item=>item.__livewallAudioRouted).length,analysisUnmuted:analysis,plainMuted:media.filter(item=>!item.__livewallAudioRouted&&item.muted).length,silentSink:Boolean(window.__LIVEWALL_SILENT_AUDIO_PATCH__)}})()`, { sessionId, timeoutMs: 5000 });
      const status = await this.connection.evaluate(`window.__LIVEWALL_WEB__?.getStatus?.() || {readyState:document.readyState}`, { sessionId, timeoutMs: 5000 });
      const sourceBytes = prepared.sourceBytes; const result = { type: 'web', bytes: sourceBytes, ms: Date.now() - started, sessionId, targetId: frame.targetId, status, audioRouting: record.audioRouting, requests: record.requests.length, errors: [...record.errors, ...record.consoleErrors], lastUsed: Date.now() };
      this.delivered.set(id, result); this.log(`mounted Web wallpaper ${id} '${item.title}' in isolated Chromium (${prepared.scripts.length} script(s), ${sourceBytes} source bytes, ${record.requests.length} intercepted asset response(s))`); return result;
    } catch (error) {
      if (sessionId) { try { await this.connection.sendSession('Fetch.disable', {}, sessionId, 2000); } catch {} try { await this.connection.send('Target.detachFromTarget', { sessionId }); } catch {} this.webSessions.delete(sessionId); }
      try { await this.connection.evaluate(`window.__CODEX_LIVEWALL__?.removeExternal(${JSON.stringify(id)})`); } catch {}
      throw error;
    }
  }

  async activateExternal(item, { durationMs = 0, reason = 'manual' } = {}) {
    const id = item.id; const api = `window.__CODEX_LIVEWALL__`; const previous = this.external; let sessionId = null;
    const activeFit = this.configStore.value.fit;
    const preparedWeb = item.type === 'web' ? [...this.webSessions.values()].find((entry) => entry.id === id) : null;
    if (!preparedWeb) await this.connection.evaluate(`${api}.createExternal(${JSON.stringify(id)},${JSON.stringify(item.type)})`);
    try {
      if (item.type === 'scene') {
        const config = this.runtimeConfig(this.configStore.value);
        await this.connection.evaluate(`(async()=>{const canvas=${api}.externalNode(${JSON.stringify(id)});window.__LIVEWALL_SCENE_ERRORS__=[];const status=await window.__CODEX_LIVEWALL_SCENE__.runtime.mount(${JSON.stringify(id)},canvas,{fit:${JSON.stringify(config.fit)},id:${JSON.stringify(id)},resourceLimits:${JSON.stringify(config.resourceLimits)},onLayerError:(message,name)=>window.__LIVEWALL_SCENE_ERRORS__.push(String(name)+': '+message)});window.__LIVEWALL_SCENE_ERRORS__.push(...(status.issues||[]));return status})()`, { timeoutMs: 60000 });
      } else {
        const record = preparedWeb || [...this.webSessions.values()].find((entry) => entry.id === id); if (!record) throw new Error('Web session is not prepared'); sessionId = record.sessionId;
      }
      const oldId = previous?.id || null; const oldType = previous?.type || null;
      await this.connection.evaluate(`(async()=>{const api=${api};const key=${JSON.stringify(id)};const node=api.externalNode(key);const ms=${Math.max(0, Number(durationMs) || 0)};const hasVideo=!!${api}.status().dormantId;if(ms>0)node.animate([{opacity:0},{opacity:1}],{duration:ms,easing:'ease-in-out',fill:'forwards'});const tasks=[];if(hasVideo)tasks.push(api.suspendVideo(ms));if(ms>0)await new Promise(r=>setTimeout(r,ms));await Promise.all(tasks);node.style.opacity='1';node.getAnimations().forEach(a=>{try{a.cancel()}catch{}});return true})()`, { timeoutMs: Math.max(30000, Number(durationMs) + 10000) });
      if (previous && (previous.id !== id || previous.type !== item.type)) {
        await this.stopExternal(previous);
        if (previous.type === 'scene') { try { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.runtime.player(${JSON.stringify(previous.id)})?.destroy?.()`); } catch {} }
        if (previous.type === 'web') { try { await this.connection.send('Target.detachFromTarget', { sessionId: previous.sessionId }); } catch {} this.webSessions.delete(previous.sessionId); this.delivered.delete(previous.id); }
        await this.connection.evaluate(`${api}.removeExternal(${JSON.stringify(previous.id)})`);
      }
      if (item.type === 'scene') { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.player(${JSON.stringify(id)})?.resume?.()`); }
      this.external = { id, type: item.type, reason, sessionId, paused: false, fit: item.type === 'scene' ? activeFit : null };
      return await this.externalRuntime();
    } catch (error) {
      if (!preparedWeb) { try { await this.connection.evaluate(`${api}.removeExternal(${JSON.stringify(id)})`); } catch {} }
      if (item.type === 'scene') { try { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.runtime.player(${JSON.stringify(id)})?.destroy?.()`); } catch {} }
      if (sessionId) { this.webSessions.delete(sessionId); try { await this.connection.send('Target.detachFromTarget', { sessionId }); } catch {} }
      throw error;
    }
  }

  async stopExternal(ext) { if (!ext) return; if (ext.type === 'scene') { try { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.player(${JSON.stringify(ext.id)})?.pause?.()`); } catch {} } else { try { await this.connection.evaluate(`(()=>{const w=window.__LIVEWALL_WEB__;if(w)w.paused=true;document.getAnimations?.().forEach(a=>a.pause());document.querySelectorAll?.('video,audio').forEach(m=>m.pause());return true})()`, { sessionId: ext.sessionId }); } catch {} } }

  async pauseExternal(ext = this.external) { await this.stopExternal(ext); if (ext) ext.paused = true; }
  async resumeExternal(ext = this.external) {
    if (!ext || !ext.paused) return; if (ext.type === 'scene') { try { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.player(${JSON.stringify(ext.id)})?.resume?.()`); } catch {} } else { try { await this.connection.evaluate(`(()=>{const w=window.__LIVEWALL_WEB__;if(w)w.paused=false;document.getAnimations?.().forEach(a=>a.play());document.querySelectorAll?.('video,audio').forEach(m=>m.play?.().catch(()=>{}));return true})()`, { sessionId: ext.sessionId }); } catch {} } ext.paused = false;
  }

  touchDelivered(id) { const record = this.delivered.get(String(id)); if (record) record.lastUsed = Date.now(); }

  syncVideoCache(runtime = this.lastRuntime) {
    const ids = new Set(runtime?.cacheIds || []);
    for (const id of ids) {
      if (this.delivered.has(id)) continue;
      const item = this.getItem(id); if (!item || item.type !== 'video') continue;
      this.delivered.set(id, { type: 'video', bytes: Number(item.bytes) || 0, lastUsed: 0, reconciled: true });
    }
    for (const [id, record] of this.delivered) if (record.type === 'video' && !ids.has(id)) this.delivered.delete(id);
  }

  cacheEntries() { return [...this.delivered.entries()].map(([id, record]) => ({ id, type: record.type, bytes: Number(record.bytes) || 0, lastUsed: Number(record.lastUsed) || 0 })); }

  protectedCacheIds(runtime = this.lastRuntime, extra = []) {
    // A handed-off Video remains alive only as a fast-return cache.  While an
    // external Scene/Web owns the stage it must not be protected from LRU:
    // otherwise a large Scene plus a large dormant Video can exceed the hard
    // 512 MiB cache budget indefinitely.  The dormant Video can be re-buffered.
    const dormant = this.external ? null : runtime?.dormantId;
    // The planned next item is protected only by callers that explicitly
    // pass it. During a manual/fallback switch the old plan must not pin a
    // third large entry alongside the outgoing active item and the incoming
    // wallpaper, otherwise a transient three-way overlap can exceed budget.
    return [runtime?.activeId, dormant, this.external?.id, ...extra].filter(Boolean).map(String);
  }

  async evictDelivered(id) {
    const key = String(id); const record = this.delivered.get(key); if (!record) return false;
    try {
      if (record.type === 'video') {
        const discarded = await this.connection.evaluate(`window.__CODEX_LIVEWALL__?.discard(${JSON.stringify(key)}) ?? false`);
        if (!discarded) return false;
        if (this.videoRuntime?.cacheIds) this.videoRuntime.cacheIds = this.videoRuntime.cacheIds.filter((entry) => entry !== key);
      } else if (record.type === 'scene') {
        await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.runtime.discard(${JSON.stringify(key)}) ?? false`);
      } else if (record.type === 'web') {
        const sessionId = record.sessionId || [...this.webSessions.values()].find((entry) => entry.id === key)?.sessionId;
        if (sessionId) { try { await this.connection.send('Target.detachFromTarget', { sessionId }); } catch {} this.webSessions.delete(sessionId); }
        await this.connection.evaluate(`(()=>{const api=window.__CODEX_LIVEWALL__;api.removeExternal(${JSON.stringify(key)});const urls=window.__LIVEWALL_WEB_URLS__?.[${JSON.stringify(key)}];if(urls){try{URL.revokeObjectURL(urls.blank);URL.revokeObjectURL(urls.real)}catch{}delete window.__LIVEWALL_WEB_URLS__[${JSON.stringify(key)}]}return true})()`);
      }
      this.delivered.delete(key); this.governanceStats.cacheEvictions += 1;
      this.log(`cache evicted ${key} (${record.type}, ${((Number(record.bytes) || 0) / MIB).toFixed(1)} MiB)`);
      return true;
    } catch (error) { this.log(`cache eviction failed for ${key}: ${String(error?.message || error)}`); return false; }
  }

  async enforceCacheBudget(runtime = this.lastRuntime, { protect = [], incomingBytes = 0 } = {}) {
    const config = this.configStore.value; const budgetBytes = Number(config.cacheBudgetMB) * MIB; this.cacheGovernor.configure({ budgetBytes });
    const protectedIds = this.protectedCacheIds(runtime, protect);
    let plan = this.cacheGovernor.plan(this.cacheEntries(), { protectedIds, incomingBytes });
    for (const victim of plan.victims) await this.evictDelivered(victim.id);
    if (plan.victims.length) { this.recordHealth('cache-evict', null, `${plan.victims.length} victim(s), ${(plan.freedBytes / MIB).toFixed(1)} MiB`); this.cacheGovernor.noteEviction(plan.victims.length); }
    this.lastCachePlan = this.cacheGovernor.snapshot(this.cacheEntries(), { protectedIds, incomingBytes });
    return this.lastCachePlan;
  }

  async ensureCacheRoom(bytes, { runtime = this.lastRuntime, protect = [], allowProtectedOverBudget = false, allowEvict = true, silent = false, label = '' } = {}) {
    if (!allowEvict) {
      const config = this.configStore.value; const budgetBytes = Number(config.cacheBudgetMB) * MIB; const totalBytes = this.cacheEntries().reduce((sum, entry) => sum + entry.bytes, 0); const incomingBytes = Math.max(0, Number(bytes) || 0);
      const fits = totalBytes + incomingBytes <= budgetBytes;
      this.lastCachePlan = this.cacheGovernor.plan(this.cacheEntries(), { protectedIds: this.protectedCacheIds(runtime, protect), incomingBytes });
      if (!fits && !silent) { this.governanceStats.admissionsBlocked += 1; this.recordHealth('cache-blocked', label || null, `background admission ${(incomingBytes / MIB).toFixed(1)} MiB would exceed ${(budgetBytes / MIB).toFixed(0)} MiB`); }
      return fits;
    }
    const plan = await this.enforceCacheBudget(runtime, { protect, incomingBytes: bytes });
    if (plan.fits || allowProtectedOverBudget) return true;
    this.governanceStats.admissionsBlocked += 1; this.recordHealth('cache-blocked', label || null, `need ${(bytes / MIB).toFixed(1)} MiB; protected ${(plan.protectedBytes / MIB).toFixed(1)} MiB`);
    return false;
  }

  async fallbackToSafe(reason) {
    const current = this.external; if (!current) return false;
    const failedId = current.id; const config = this.configStore.value;
    this.recordHealth('fallback', failedId, reason); this.log(`fallback from ${failedId}: ${reason}`);
    this.governanceStats.fallbacks += 1; if (/GPU budget|Frame CPU budget|over.?budget/i.test(reason)) this.governanceStats.hardBudgetTrips += 1;
    this.markFailed(failedId, reason);
    try { await this.stopExternal(current); } catch {}
    if (current.type === 'scene') { try { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.runtime.player(${JSON.stringify(failedId)})?.destroy?.()`); } catch {} }
    else if (current.sessionId) { try { await this.connection.send('Target.detachFromTarget', { sessionId: current.sessionId }); } catch {} this.webSessions.delete(current.sessionId); }
    try { await this.connection.evaluate(`window.__CODEX_LIVEWALL__?.removeExternal(${JSON.stringify(failedId)});window.__CODEX_LIVEWALL_SCENE__?.runtime.discard(${JSON.stringify(failedId)})`); } catch {}
    this.external = null; this.delivered.delete(failedId);
    const candidates = this.candidates(config).filter((item) => item.id !== failedId);
    const safe = candidates.sort((a, b) => Number(b.type === 'video') - Number(a.type === 'video') || (Number(a.bytes) || 0) - (Number(b.bytes) || 0))[0];
    if (!safe) { this.lastFallbackError = `No safe wallpaper remains after ${failedId}: ${reason}`; this.log(this.lastFallbackError); return false; }
    try {
      await this.ensureCacheRoom(Number(safe.bytes) || 0, { protect: [current.id], allowProtectedOverBudget: true, label: safe.id }); await this.deliver(safe.id);
      let nextRuntime;
      if (safe.type === 'video') { nextRuntime = await this.connection.evaluate(`window.__CODEX_LIVEWALL__.play(${JSON.stringify(safe.id)},{durationMs:0,reason:'fallback'})`, { timeoutMs: 60000 }); this.videoRuntime = nextRuntime; this.lastRuntime = nextRuntime; }
      else nextRuntime = await this.activateExternal(this.getItem(safe.id), { durationMs: 0, reason: 'fallback' });
      this.recordSwitch(safe.id, 'fallback', nextRuntime?.measuredFps || null); this.recordHealth('fallback-active', safe.id, `recovered from ${failedId}`); this.lastFallbackError = null; return true;
    } catch (error) { this.lastFallbackError = String(error?.message || error); this.markFailed(safe.id, this.lastFallbackError); this.log(`safe fallback ${safe.id} failed: ${this.lastFallbackError}`); return false; }
  }

  async handleRuntimeHealth(runtime) {
    if (!this.external || this.external.type !== 'scene' || this.external.paused) return false;
    const reason = runtime?.overBudget ? (runtime.lastError || 'Scene exceeded its frame budget') : runtime?.memory?.gpuPressure === 'hard' ? 'Scene exceeded the hard GPU budget' : null;
    if (!reason) return false;
    await this.fallbackToSafe(reason); return true;
  }

  async tick() {
    if (this.ticking) return; this.ticking = true;
    try {
      const config = this.configStore.reload(); this.scanLibrary();
      if (this.connection && this.connection.port !== config.cdpPort) this.dropConnection(`switching CDP port to ${config.cdpPort}`);
      if (!this.connection || this.connection.closed) { if (!(await this.connect())) return; }
      let runtime; try { runtime = await this.readRuntime(); } catch (error) { this.dropConnection(String(error?.message || error)); return; }
      await this.connection.evaluate(`window.__CODEX_LIVEWALL__.configure(${JSON.stringify(this.runtimeConfig(config))})`);
      this.syncVideoCache(runtime);
      await this.enforceCacheBudget(runtime, { protect: [this.state.plannedNextId] });
      if (config.enabled && this.external?.type === 'scene' && this.external.fit !== config.fit) {
        const item = this.getItem(this.external.id);
        if (item) { const previousFit = this.external.fit; runtime = await this.activateExternal(item, { durationMs: 0, reason: 'fit' }); this.lastRuntime = runtime; this.log(`fit remounted Scene ${item.id} ${previousFit || 'unknown'} -> ${config.fit}`); }
      }
      if (!config.enabled) {
        if (!this.external && !runtime.paused && this.videoRuntime?.activeId) await this.connection.evaluate('window.__CODEX_LIVEWALL__.pause()');
        if (this.external && !this.external.paused) await this.pauseExternal();
        return;
      }
      if (this.external?.paused) await this.resumeExternal();
      if (!this.external && runtime.paused && runtime.activeId) { await this.connection.evaluate('window.__CODEX_LIVEWALL__.resume()'); runtime = this.videoRuntime = await this.readRuntime(); }
      runtime = await this.readRuntime();
      if (await this.handleRuntimeHealth(runtime)) return;

      if (!runtime.activeId) {
        let desired = this.state.currentId;
        if (!desired || !this.candidates(config).some((item) => item.id === desired)) desired = this.chooseNext(config, null) || this.candidates(config)[0]?.id;
        if (!desired) { this.connectionError = 'No fully supported wallpapers found in local Wallpaper Engine Workshop libraries'; return; }
        const item = this.getItem(desired);
        try {
          await this.ensureCacheRoom(Number(item.bytes) || 0, { runtime, protect: [desired], allowProtectedOverBudget: true, label: desired });
          await this.deliver(desired);
          if (item.type === 'video') { runtime = await this.connection.evaluate(`window.__CODEX_LIVEWALL__.play(${JSON.stringify(desired)},{durationMs:0,reason:'initial'})`, { timeoutMs: 60000 }); this.videoRuntime = runtime; }
          else runtime = await this.activateExternal(item, { durationMs: 0, reason: 'initial' });
          this.recordSwitch(desired, 'initial', runtime.measuredFps || null);
        } catch (error) { if (error?.deferred) { this.log(`Web mount deferred: ${String(error.message || error)}`); return; } this.markFailed(desired, String(error?.message || error)); if (this.state.currentId === desired) this.state.currentId = null; this.saveState(); }
        return;
      }
      if (runtime.activeId !== this.state.currentId) { this.state.currentId = runtime.activeId; if (!this.state.lastSwitchAt) this.state.lastSwitchAt = Date.now(); this.saveState(); }
      if (runtime.transitioning || runtime.loopScheduled) return;
      let planned = this.state.plannedNextId;
      if (!planned || planned === runtime.activeId || !this.candidates(config).some((item) => item.id === planned)) { planned = null; if (this.state.plannedNextId) { this.state.plannedNextId = null; this.saveState(); } }
      const due = this.state.requestNext || this.state.requestPlayId || !this.state.lastSwitchAt || Date.now() - this.state.lastSwitchAt >= config.rotationSeconds * 1000;
      let desired = this.state.requestPlayId || (this.state.requestNext ? this.chooseNext(config, runtime.activeId) : null);
      if (!desired && due) desired = planned || this.chooseNext(config, runtime.activeId);
      if (due && !desired) { this.state.requestNext = false; this.state.requestPlayId = null; this.state.lastSwitchAt = Date.now(); this.saveState(); return; }
      if (desired && desired === runtime.activeId && this.state.requestPlayId) {
        const item = this.getItem(desired);
        try { if (item.type === 'video') { runtime = await this.connection.evaluate(`window.__CODEX_LIVEWALL__.play(${JSON.stringify(desired)},{durationMs:${config.crossfadeMs},reason:'replay'})`, { timeoutMs: 60000 }); this.videoRuntime = runtime; } else runtime = await this.activateExternal(item, { durationMs: config.crossfadeMs, reason: 'replay' }); this.recordSwitch(desired, 'replay', runtime.measuredFps || null); } catch (error) { if (error?.deferred) { this.log(`Web replay deferred: ${String(error.message || error)}`); return; } this.state.requestPlayId = null; this.markFailed(desired, String(error?.message || error)); this.saveState(); }
        return;
      }
      if (desired && desired !== runtime.activeId) {
        const item = this.getItem(desired); const reason = this.state.requestPlayId ? 'manual' : this.state.requestNext ? 'next' : 'rotation';
        try {
          await this.ensureCacheRoom(Number(item.bytes) || 0, { runtime, protect: [runtime.activeId, this.external?.id, desired], allowProtectedOverBudget: true, label: desired });
          await this.deliver(desired);
          if (item.type === 'video') {
            const hadExternal = Boolean(this.external); const oldExternal = this.external;
            runtime = await this.connection.evaluate(`window.__CODEX_LIVEWALL__.transition(${JSON.stringify(desired)},{durationMs:0,reason:${JSON.stringify(reason)}})`, { timeoutMs: 60000 }); this.videoRuntime = runtime;
            if (hadExternal) {
              await this.connection.evaluate(`(async()=>{const old=window.__CODEX_LIVEWALL__.externalNode(${JSON.stringify(oldExternal.id)});if(!old)return true;old.style.zIndex='1';const ms=${Number(config.crossfadeMs) || 0};if(ms>0)old.animate([{opacity:1},{opacity:0}],{duration:ms,easing:'ease-in-out',fill:'forwards'});if(ms>0)await new Promise(r=>setTimeout(r,ms));return true})()`, { timeoutMs: 30000 });
              await this.stopExternal(oldExternal); if (oldExternal.type === 'scene') { try { await this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.player(${JSON.stringify(oldExternal.id)})?.destroy?.()`); } catch {} } else { this.webSessions.delete(oldExternal.sessionId); this.delivered.delete(oldExternal.id); try { await this.connection.send('Target.detachFromTarget', { sessionId: oldExternal.sessionId }); } catch {} }
              await this.connection.evaluate(`window.__CODEX_LIVEWALL__.removeExternal(${JSON.stringify(oldExternal.id)})`); this.external = null; runtime = this.videoRuntime = await this.connection.evaluate('window.__CODEX_LIVEWALL__.status()');
            }
          } else runtime = await this.activateExternal(item, { durationMs: config.crossfadeMs, reason });
          this.recordSwitch(desired, reason, runtime.measuredFps || null);
          if (!config.warmAllVideos) await this.evictExcept([desired], this.videoRuntime);
          return;
        } catch (error) { if (error?.deferred) { this.log(`Web switch deferred: ${String(error.message || error)}`); return; } this.state.requestNext = false; this.state.requestPlayId = null; this.markFailed(desired, String(error?.message || error)); this.saveState(); return; }
      }

      const next = planned || this.chooseNext(config, runtime.activeId);
      if (next && this.state.plannedNextId !== next) { this.state.plannedNextId = next; this.saveState(); }
      const nextItem = next ? this.getItem(next) : null;
      if (next && nextItem?.type !== 'video' && nextItem?.type !== 'web' && !this.delivered.has(next)) { if (!(await this.ensureCacheRoom(Number(nextItem.bytes) || 0, { runtime, protect: [next], label: next }))) return; try { await this.deliver(next); } catch (error) { this.markFailed(next, String(error?.message || error)); } return; }
      if (next && nextItem?.type === 'web' && !this.delivered.has(next) && !this.external?.id) { if (await this.rendererHidden()) return; if (!(await this.ensureCacheRoom(Number(nextItem.bytes) || 0, { runtime, protect: [next], label: next }))) return; try { await this.deliver(next); } catch (error) { if (error?.deferred) { this.log(`Web prefetch deferred: ${String(error.message || error)}`); return; } this.markFailed(next, String(error?.message || error)); } return; }
      const cached = new Set((this.videoRuntime?.cacheIds) || []);
      const backgroundLimit = Math.min(RESOURCE_LIMITS.backgroundPrefetchBytes, Number(config.prefetchMaxMB) * MIB);
      const nextNeedsWarm = next && nextItem?.type === 'video' && !cached.has(next) && !this.delivered.has(next) && Number(nextItem.bytes) <= backgroundLimit && (config.warmAllVideos || nextItem.megabytes <= Number(config.prefetchMaxMB));
      if (nextNeedsWarm) { if (!(await this.ensureCacheRoom(Number(nextItem.bytes) || 0, { runtime, protect: [next], label: next }))) return; try { await this.deliver(next); } catch (error) { this.markFailed(next, String(error?.message || error)); } return; }
      if (config.warmAllVideos) {
        const extras = backgroundWarmOrder(this.candidates(config).filter((item) => item.id !== runtime.activeId && item.id !== next && !cached.has(item.id) && !this.delivered.has(item.id) && (item.type === 'video' || item.type === 'scene') && Number(item.bytes) <= backgroundLimit));
        for (const item of extras) { if (!(await this.ensureCacheRoom(Number(item.bytes) || 0, { runtime, protect: [next], allowEvict: false, silent: true, label: item.id }))) continue; try { await this.deliver(item.id); } catch (error) { this.markFailed(item.id, String(error?.message || error)); } break; }
      }
    } catch (error) { if (this.connection?.closed) this.dropConnection(String(error?.message || error)); else this.log(`tick error: ${String(error?.message || error)}`); }
    finally { this.lastTickAt = new Date().toISOString(); this.ticking = false; }
  }

  async evictExcept(keep, runtime) {
    const wanted = new Set(keep.filter(Boolean)); for (const id of runtime?.cacheIds || []) if (!wanted.has(id)) { await this.connection.evaluate(`window.__CODEX_LIVEWALL__.discard(${JSON.stringify(id)})`); this.delivered.delete(id); }
  }

  recordSwitch(id, reason, fps) {
    const item = this.getItem(id); const now = Date.now(); const entry = { id, title: item?.title || id, reason, at: new Date(now).toISOString(), fps, type: item?.type || null };
    this.circuit.succeed(id); this.touchDelivered(id);
    this.state.currentId = id; this.state.lastSwitchAt = now; this.state.rotationCount = (this.state.rotationCount || 0) + 1; this.state.requestNext = false; this.state.requestPlayId = null; this.state.plannedNextId = null; this.state.history = [...(this.state.history || []), entry].slice(-50); this.saveState(); this.log(`active -> ${id} '${item?.title || id}' type=${item?.type} reason=${reason}`);
  }

  async start() { this.scanLibrary(true); await this.tick(); this.timer = setInterval(() => { this.tick().catch(() => {}); }, 400); this.log(`service started v${VERSION}, pid=${process.pid}, cdpPort=${this.configStore.value.cdpPort}`); }

  stop() {
    clearInterval(this.timer); this.timer = null;
    if (this.connection) { try { this.connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__?.destroy?.();window.__CODEX_LIVEWALL__?.destroy?.()`); } catch {} this.connection.close(); }
    this.connection = null; this.runtimeInjected = false; this.external = null; this.webSessions.clear(); this.log('service stopped'); const hook = this.shutdownHook; this.shutdownHook = null; hook?.();
  }

  async action(action, payload = {}) {
    const config = this.configStore.value;
    if (action === 'next') { if (!config.enabled) throw new Error('Playback is disabled; resume first'); this.state.requestNext = true; this.saveState(); await this.tick(); return this.status(); }
    if (action === 'play') { const id = String(payload.id || ''); const item = this.getItem(id); if (!item?.playable) throw new Error(item ? `Wallpaper is not native-ready: ${(item.blockers || []).join('; ')}` : 'Wallpaper is missing'); if (!config.enabled) this.configStore.update({ ...config, enabled: true }); this.state.requestPlayId = id; this.saveState(); await this.tick(); return this.status(); }
    if (action === 'pause') { this.configStore.update({ ...config, enabled: false }); await this.tick(); return this.status(); }
    if (action === 'resume') { this.configStore.update({ ...config, enabled: true }); await this.tick(); return this.status(); }
    if (action === 'scan') { this.scanLibrary(true); await this.tick(); return this.status(); }
    throw new Error(`Unknown action: ${action}`);
  }

  status() {
    const config = this.configStore.value; const runtime = this.lastRuntime; const planned = this.state.plannedNextId && this.candidates(config).some((item) => item.id === this.state.plannedNextId) ? this.state.plannedNextId : null; const nextId = config.enabled ? planned || this.chooseNext(config, runtime?.activeId || this.state.currentId) : null;
    const playable = this.library.items.filter((item) => item.playable); const cacheIds = runtime?.cacheIds || []; let cacheBytes = 0; for (const id of cacheIds) cacheBytes += Number(this.delivered.get(id)?.bytes) || this.getItem(id)?.bytes || 0; for (const [id, record] of this.delivered) if (record.type === 'scene' && !cacheIds.includes(id)) cacheBytes += Number(record.bytes) || 0;
    const cachedCount = playable.filter((item) => cacheIds.includes(item.id) || this.external?.id === item.id || this.delivered.has(item.id) && (item.type === 'scene' || item.type === 'web')).length;
    const cachePlan = this.cacheGovernor.snapshot(this.cacheEntries(), { protectedIds: this.protectedCacheIds(runtime, [this.state.plannedNextId]) });
    return {
      app: 'codex-livewall', version: VERSION, pid: process.pid, startedAt: this.startedAt, tickAt: this.lastTickAt,
      connection: this.connectionState, connectionError: this.connectionError, cdpPort: config.cdpPort, config, state: this.state, runtime, nextId,
      warm: { cached: cachedCount, total: playable.length, bytes: cacheBytes, budgetBytes: Number(config.cacheBudgetMB) * 1048576 },
      governance: { limits: { ...RESOURCE_LIMITS, cacheBudgetBytes: Number(config.cacheBudgetMB) * 1048576 }, cache: cachePlan, circuit: this.circuit.snapshot(), stats: { ...this.governanceStats }, healthEvents: this.healthEvents || [], lastFallbackError: this.lastFallbackError },
      nextRotationAt: this.state.lastSwitchAt && config.enabled ? new Date(this.state.lastSwitchAt + config.rotationSeconds * 1000).toISOString() : null,
      library: {
        scannedAt: this.library.scannedAt, roots: this.library.roots, types: this.library.types, counts: this.library.counts, scanError: this.scanError,
        items: this.library.items.map((item) => ({ id: item.id, title: item.title, megabytes: item.megabytes, extension: item.extension, type: item.type, support: item.support, quality: item.quality, blockers: item.blockers || [], features: item.features || {}, playable: item.playable, preview: item.previewPath ? `/api/preview/${item.id}?v=${Math.round(item.mtimeMs)}` : null, selected: config.playlist.length ? config.playlist.includes(item.id) : true, cached: Boolean(cacheIds.includes(item.id) || this.external?.id === item.id || this.delivered.has(item.id) && item.type !== 'video') })),
      },
    };
  }
}
