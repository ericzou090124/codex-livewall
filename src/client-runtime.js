/** Browser-side runtime. This function is serialized and injected through CDP. */
export function installCodexLiveWall(initialConfig) {
  const KEY = '__CODEX_LIVEWALL__';
  const VERSION = '0.1.0';
  window[KEY]?.destroy?.();

  let config = { ...initialConfig };
  const root = document.documentElement;
  const stage = document.createElement('div');
  stage.id = 'codex-livewall-stage';
  stage.setAttribute('aria-hidden', 'true');
  const style = document.createElement('style');
  style.id = 'codex-livewall-style';
  style.textContent = `
    #codex-livewall-stage{position:fixed!important;inset:0!important;pointer-events:none!important;user-select:none!important;overflow:hidden!important;contain:strict!important;background:transparent!important;transform:translateZ(0)}
    #root{position:relative!important;z-index:0!important;isolation:isolate!important}
    #codex-livewall-stage.clw-glass{z-index:-1!important;opacity:1!important;background:#090b10!important}
    #codex-livewall-stage.clw-glass::after{content:""!important;position:absolute!important;inset:0!important;z-index:5!important;pointer-events:none!important;opacity:var(--clw-glass-scrim,.82)!important;background:linear-gradient(90deg,rgba(7,10,16,.80) 0%,rgba(7,10,16,.62) 26%,rgba(7,10,16,.34) 58%,rgba(7,10,16,.56) 100%),linear-gradient(0deg,rgba(7,10,16,.80) 0%,rgba(7,10,16,.34) 34%,rgba(7,10,16,.12) 58%,rgba(7,10,16,.42) 100%)!important}
    #codex-livewall-stage.clw-standalone{z-index:2147479000!important;opacity:var(--clw-overlay-opacity,.24)!important;background:transparent!important}
    #codex-livewall-stage video.clw-video{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;display:block!important;pointer-events:none!important;user-select:none!important;background:#090b10!important;border:0!important;outline:0!important;will-change:opacity}
    html[data-codex-livewall="glass"]{--dream-skin-art:none!important}
  `;
  document.head.appendChild(style);
  document.getElementById('root')?.prepend(stage) || root.appendChild(stage);

  const cache = new Map();
  const uploads = new Map();
  const videos = new Set();
  let active = null;
  let paused = Boolean(config.startPaused);
  let transitioning = false;
  let loopScheduled = false;
  let desiredRevision = 0;
  let chain = Promise.resolve();
  let destroyed = false;
  let lastError = null;
  let lastReason = 'none';
  let frameCallback = 0;
  let frameCounter = { at: performance.now(), frames: 0, fps: 0 };
  let observer = null;

  function mode() {
    if (config.appearance === 'glass') return 'glass';
    if (config.appearance === 'standalone') return 'standalone';
    return root.hasAttribute('data-dream-skin') ? 'glass' : 'standalone';
  }

  function applyMode() {
    const current = mode();
    stage.classList.toggle('clw-glass', current === 'glass');
    stage.classList.toggle('clw-standalone', current === 'standalone');
    stage.style.setProperty('--clw-overlay-opacity', String(config.overlayOpacity));
    stage.style.setProperty('--clw-glass-scrim', String(config.glassScrim ?? 0.82));
    if (current === 'glass') root.setAttribute('data-codex-livewall', 'glass');
    else root.removeAttribute('data-codex-livewall');
    for (const video of videos) video.style.objectFit = config.fit === 'contain' ? 'contain' : 'cover';
  }

  function enqueue(task) {
    const result = chain.then(task);
    chain = result.catch(() => {});
    return result;
  }

  function waitForFrame(video, timeoutMs = 10000) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; resolve(); } };
      const timer = setTimeout(finish, timeoutMs);
      if (typeof video.requestVideoFrameCallback === 'function') {
        video.requestVideoFrameCallback(() => { clearTimeout(timer); finish(); });
      } else {
        requestAnimationFrame(() => { clearTimeout(timer); finish(); });
      }
    });
  }

  async function makeVideo(entry) {
    if (!entry?.url) throw new Error('Media is not buffered in the renderer');
    const video = document.createElement('video');
    video.className = 'clw-video';
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.preload = 'auto';
    video.controls = false;
    video.loop = false;
    video.style.objectFit = config.fit === 'contain' ? 'contain' : 'cover';
    video.style.opacity = '0';
    video.src = entry.url;
    videos.add(video);
    stage.appendChild(video);
    try {
      if (video.readyState < 2) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Timed out waiting for decoded video')), 20000);
          const ready = () => { cleanup(); resolve(); };
          const failed = () => { cleanup(); reject(new Error(`Video decode failed (${video.error?.code || 'unknown'})`)); };
          const cleanup = () => { clearTimeout(timer); video.removeEventListener('loadeddata', ready); video.removeEventListener('canplay', ready); video.removeEventListener('error', failed); };
          video.addEventListener('loadeddata', ready, { once: true });
          video.addEventListener('canplay', ready, { once: true });
          video.addEventListener('error', failed, { once: true });
        });
      }
      if (paused) throw new Error('Playback is paused');
      if (!document.hidden) {
        await video.play();
        await waitForFrame(video);
      }
      return video;
    } catch (error) {
      retire(video);
      throw error;
    }
  }

  function easeInOut(t) {
    return t * t * (3 - 2 * t);
  }

  async function crossfadeIn(incoming, outgoing, durationMs) {
    if (!outgoing || durationMs <= 0) {
      incoming.style.opacity = '1';
      if (outgoing) retire(outgoing);
      return;
    }
    incoming.style.zIndex = '2';
    outgoing.style.zIndex = '1';
    outgoing.style.opacity = '1';
    incoming.style.opacity = '0';
    await new Promise((resolve) => {
      const started = performance.now();
      const step = (now) => {
        if (destroyed) { resolve(); return; }
        const t = Math.max(0, Math.min(1, (now - started) / durationMs));
        incoming.style.opacity = String(easeInOut(t));
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    incoming.style.opacity = '1';
    retire(outgoing);
  }

  function retire(video) {
    try { video.pause(); } catch {}
    video.style.opacity = '0';
    videos.delete(video);
    video.remove();
    video.removeAttribute('src');
    try { video.load(); } catch {}
  }

  async function swapTo(id, durationMs, reason) {
    const entry = cache.get(id);
    if (!entry) throw new Error(`No buffered video for ${id}`);
    const outgoing = active?.video || null;
    let incoming;
    try { incoming = await makeVideo(entry); }
    catch (error) { lastError = String(error?.message || error); throw error; }
    await crossfadeIn(incoming, outgoing, durationMs);
    cancelAnimationFrame(frameCallback);
    active = { id, url: entry.url, video: incoming };
    stage.dataset.activeId = id;
    lastReason = reason;
    lastError = null;
    frameCounter = { at: performance.now(), frames: 0, fps: 0 };
    watchFrames();
    return status();
  }

  function watchFrames() {
    if (!active || destroyed) return;
    const video = active.video;
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    frameCallback = video.requestVideoFrameCallback(() => {
      if (active?.video !== video || destroyed) return;
      frameCounter.frames += 1;
      const now = performance.now();
      if (now - frameCounter.at >= 1000) {
        frameCounter.fps = Math.round(frameCounter.frames * 1000 / (now - frameCounter.at) * 10) / 10;
        frameCounter.frames = 0;
        frameCounter.at = now;
      }
      watchFrames();
    });
  }

  function tick() {
    if (destroyed) return;
    const video = active?.video;
    if (video && !paused && !document.hidden && !transitioning && !loopScheduled && Number.isFinite(video.duration) && video.duration > 0.5) {
      const fade = Math.min(Number(config.loopCrossfadeSeconds) || 1.2, video.duration * 0.28);
      if (video.currentTime >= video.duration - fade && video.currentTime > video.duration * 0.45) {
        loopScheduled = true;
        const revision = desiredRevision;
        const id = active.id;
        enqueue(async () => {
          if (destroyed || revision !== desiredRevision) return;
          transitioning = true;
          try { await swapTo(id, Math.round(fade * 1000), 'seamless-loop'); }
          catch (error) { lastError = String(error?.message || error); }
          finally { transitioning = false; }
        }).finally(() => { loopScheduled = false; });
      }
    }
    requestAnimationFrame(tick);
  }

  function status() {
    const video = active?.video;
    const quality = typeof video?.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
    return {
      version: VERSION, activeId: active?.id || null, cacheIds: [...cache.keys()],
      paused, hidden: document.hidden, transitioning, loopScheduled, mode: mode(), fit: config.fit,
      currentTime: video?.currentTime || 0, duration: Number.isFinite(video?.duration) ? video.duration : 0,
      videoWidth: video?.videoWidth || 0, videoHeight: video?.videoHeight || 0,
      readyState: video?.readyState || 0, measuredFps: frameCounter.fps,
      totalFrames: quality?.totalVideoFrames ?? null, droppedFrames: quality?.droppedVideoFrames ?? null,
      lastReason, lastError,
    };
  }

  function configure(next) {
    config = { ...config, ...next };
    if (!next.startPaused && paused && next.resumeRequested) paused = false;
    applyMode();
    return status();
  }

  const api = {
    version: VERSION,
    receiveStart(id, mime, expectedBytes) {
      uploads.set(id, { mime, expectedBytes: Number(expectedBytes), bytes: 0, parts: [] });
      return { id, started: true };
    },
    receivePush(id, base64) {
      const upload = uploads.get(id);
      if (!upload) throw new Error('Unknown media upload');
      const binary = atob(base64);
      const part = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) part[i] = binary.charCodeAt(i);
      upload.parts.push(part);
      upload.bytes += part.length;
      return upload.bytes;
    },
    receiveFinish(id) {
      const upload = uploads.get(id);
      if (!upload) throw new Error('Unknown media upload');
      uploads.delete(id);
      if (upload.bytes !== upload.expectedBytes) throw new Error(`Media size mismatch: ${upload.bytes} != ${upload.expectedBytes}`);
      cache.get(id)?.url && URL.revokeObjectURL(cache.get(id).url);
      const url = URL.createObjectURL(new Blob(upload.parts, { type: upload.mime }));
      cache.set(id, { id, url, bytes: upload.bytes, mime: upload.mime });
      return { id, url, bytes: upload.bytes, cached: [...cache.keys()] };
    },
    discard(id) {
      if (active?.id === id || uploads.has(id)) return false;
      const entry = cache.get(id);
      if (entry) URL.revokeObjectURL(entry.url);
      cache.delete(id);
      return true;
    },
    clearCache() {
      for (const [id, entry] of cache) {
        if (id === active?.id) continue;
        URL.revokeObjectURL(entry.url);
        cache.delete(id);
      }
      return [...cache.keys()];
    },
    play(id, options = {}) {
      desiredRevision += 1;
      const revision = desiredRevision;
      return enqueue(async () => {
        if (destroyed || revision !== desiredRevision) return status();
        transitioning = true;
        try { return await swapTo(id, Math.max(0, Number(options.durationMs) || 0), options.reason || 'initial'); }
        finally { transitioning = false; }
      });
    },
    transition(id, options = {}) {
      desiredRevision += 1;
      const revision = desiredRevision;
      return enqueue(async () => {
        if (destroyed || revision !== desiredRevision) return status();
        transitioning = true;
        try { return await swapTo(id, Math.max(0, Number(options.durationMs) || 0), options.reason || 'rotation'); }
        finally { transitioning = false; }
      });
    },
    pause() {
      paused = true;
      try { active?.video.pause(); } catch {}
      return status();
    },
    resume() {
      paused = false;
      if (active?.video && !document.hidden) active.video.play().catch((error) => { lastError = String(error?.message || error); });
      return status();
    },
    configure,
    status,
    destroy() {
      destroyed = true;
      desiredRevision += 1;
      cancelAnimationFrame(frameCallback);
      observer?.disconnect();
      for (const video of [...videos]) retire(video);
      for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
      cache.clear(); uploads.clear();
      stage.remove(); style.remove(); root.removeAttribute('data-codex-livewall'); delete window[KEY];
    },
  };

  observer = new MutationObserver(applyMode);
  observer.observe(root, { attributes: true, attributeFilter: ['data-dream-skin'] });
  document.addEventListener('visibilitychange', () => {
    if (!active?.video) return;
    if (document.hidden) active.video.pause();
    else if (!paused) active.video.play().catch((error) => { lastError = String(error?.message || error); });
  });
  if (!document.hidden && active?.video && !paused) active.video.play().catch(() => {});
  applyMode();
  window[KEY] = api;
  requestAnimationFrame(tick);
  return status();
}
