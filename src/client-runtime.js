/** Browser-side runtime. This function is serialized and injected through CDP. */
export function installCodexLiveWall(initialConfig) {
  const KEY = '__CODEX_LIVEWALL__';
  const VERSION = '0.13.1';
  window[KEY]?.destroy?.();

  let config = { ...initialConfig };
  const root = document.documentElement;
  const suppressedSkin = new Map();
  function suppressOtherSkin() {
    const value = root.getAttribute('data-dream-skin');
    if (value && value !== 'disabled-by-livewall' && !suppressedSkin.has('data-dream-skin')) suppressedSkin.set('data-dream-skin', value);
    if (value && value !== 'disabled-by-livewall') root.setAttribute('data-dream-skin', 'disabled-by-livewall');
  }
  suppressOtherSkin();
  const stage = document.createElement('div');
  stage.id = 'codex-livewall-stage';
  stage.setAttribute('aria-hidden', 'true');
  const style = document.createElement('style');
  style.id = 'codex-livewall-style';
  style.textContent = `
    #codex-livewall-stage{position:fixed!important;inset:0!important;pointer-events:none!important;user-select:none!important;overflow:hidden!important;contain:strict!important;background:transparent!important;transform:translateZ(0)}
    #root{position:relative!important;z-index:0!important;isolation:isolate!important}
    #codex-livewall-stage.clw-livewall{z-index:-1!important;opacity:1!important;background:#080c13!important}
    #codex-livewall-stage.clw-livewall::after{content:""!important;position:absolute!important;inset:0!important;z-index:5!important;pointer-events:none!important;opacity:var(--clw-glass-scrim,.24)!important;background:linear-gradient(90deg,rgba(5,9,16,.80) 0%,rgba(5,9,16,.54) 28%,rgba(5,9,16,.24) 58%,rgba(5,9,16,.44) 100%),linear-gradient(0deg,rgba(5,9,16,.72) 0%,rgba(5,9,16,.24) 36%,rgba(5,9,16,.06) 60%,rgba(5,9,16,.30) 100%)!important}
    #codex-livewall-stage.clw-standalone{z-index:2147479000!important;opacity:var(--clw-overlay-opacity,.24)!important;background:transparent!important}
    #codex-livewall-stage video.clw-video{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;display:block!important;pointer-events:none!important;user-select:none!important;background:#080c13!important;border:0!important;outline:0!important;will-change:opacity}
    #codex-livewall-stage .clw-external{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;display:block!important;border:0!important;outline:0!important;pointer-events:none!important;user-select:none!important;will-change:opacity;background:transparent!important}
    /* Explicit interactive Web mode temporarily places the isolated iframe above Codex so
       author pointer/wheel/keyboard controls receive real input. Closing the toggle in the
       loopback management panel immediately returns the wallpaper behind Codex. */
    #codex-livewall-stage.clw-web-interactive{z-index:2147479000!important;pointer-events:auto!important;background:#080c13!important}
    #codex-livewall-stage.clw-web-interactive .clw-external[data-livewall-external="web"]{pointer-events:auto!important;user-select:auto!important}

    /* Codex LiveWall native glass surfaces. Written against the rendered Codex geometry; no Dream Skin rules are loaded. */
    html[data-codex-livewall="livewall"]{color-scheme:dark!important;--clw-panel:rgba(9,15,25,.72);--clw-line:rgba(175,210,255,.12);--clw-highlight:rgba(190,225,255,.09)}
    html[data-codex-livewall="livewall"],html[data-codex-livewall="livewall"] body{background:transparent!important;background-color:transparent!important;background-image:none!important}
    html[data-codex-livewall="livewall"] #root div[class*="shell-debug-panel-margins"]{background:transparent!important;background-image:none!important}
    html[data-codex-livewall="livewall"] #root div.pointer-events-none.absolute[class*="bg-surface"]{background:transparent!important;background-image:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important}
    html[data-codex-livewall="livewall"] #root div[class*="bg-surface"]{background:linear-gradient(180deg,rgba(9,15,25,.16),rgba(8,14,24,.10))!important;backdrop-filter:saturate(1.10)!important;-webkit-backdrop-filter:saturate(1.10)!important}
    html[data-codex-livewall="livewall"] #root div[class*="electron:bg-surface"]{background:linear-gradient(180deg,rgba(9,15,25,.40),rgba(8,14,24,.30))!important;backdrop-filter:blur(10px) saturate(1.16)!important;-webkit-backdrop-filter:blur(10px) saturate(1.16)!important}
    html[data-codex-livewall="livewall"] #app-shell-sidebar{background:linear-gradient(180deg,rgba(7,12,21,.48) 0%,rgba(8,14,24,.32) 55%,rgba(7,12,20,.44) 100%)!important;backdrop-filter:blur(6px) saturate(1.24)!important;-webkit-backdrop-filter:blur(6px) saturate(1.24)!important;border-right:1px solid var(--clw-line)!important;box-shadow:12px 0 32px rgba(0,0,0,.18)!important}
    html[data-codex-livewall="livewall"] main{background:linear-gradient(180deg,rgba(8,14,24,.18) 0%,rgba(8,14,24,.10) 52%,rgba(7,13,22,.16) 100%)!important;backdrop-filter:saturate(1.10) brightness(1.02)!important;-webkit-backdrop-filter:saturate(1.10) brightness(1.02)!important;border-left:1px solid rgba(185,218,255,.10)!important;border-top:1px solid rgba(185,218,255,.07)!important;box-shadow:0 18px 60px rgba(0,0,0,.22)!important;text-shadow:0 1px 2px rgba(0,0,0,.58)!important}
    /* Every thread renders a native app-shell content fade (data-app-shell-fade) that paints an opaque grey slab across the top of the conversation. LiveWall already tints the main pane, so clear that layer and let the wallpaper run to the header edge. */
    html[data-codex-livewall="livewall"] #root [data-app-shell-fade]{background-image:none!important;background-color:transparent!important;opacity:0!important}
    html[data-codex-livewall="livewall"] main [class*="bg-user-message"]{background:linear-gradient(135deg,rgba(28,42,63,.42),rgba(15,24,39,.32))!important;border:1px solid rgba(173,211,255,.16)!important;box-shadow:0 8px 24px rgba(0,0,0,.16),inset 0 1px rgba(255,255,255,.04)!important}
    html[data-codex-livewall="livewall"] main div[class*="ActionBar-"],html[data-codex-livewall="livewall"] main div.relative[class*="Root-"]{background-color:rgba(10,17,28,.38)!important;background-image:linear-gradient(180deg,rgba(255,255,255,.055),rgba(255,255,255,.012))!important;border-color:rgba(181,214,255,.12)!important;box-shadow:0 8px 24px rgba(0,0,0,.15)!important}
    html[data-codex-livewall="livewall"] main [class*="frame-"]{background:rgba(9,16,27,.34)!important;border-color:rgba(181,214,255,.13)!important}
    html[data-codex-livewall="livewall"] main [class*="ComposerLayoutRoot"]{background:linear-gradient(155deg,rgba(18,29,46,.28),rgba(8,14,24,.18))!important;border:1px solid rgba(196,221,255,.19)!important;box-shadow:0 18px 48px rgba(0,0,0,.24),inset 0 1px rgba(255,255,255,.08)!important;backdrop-filter:blur(3px) saturate(1.24)!important;-webkit-backdrop-filter:blur(3px) saturate(1.24)!important}
    html[data-codex-livewall="livewall"] main [class*="ComposerLayoutRoot"] [class*="ActionBar-"],html[data-codex-livewall="livewall"] main [class*="ComposerLayoutRoot"] [class*="Root-"]{background:transparent!important;box-shadow:none!important}
    /* Unify the composer: the thread footer is only a layout wrapper. Clear its surface, frosted backdrop and native fades so no full-width dark band is painted beside the composer. */
    html[data-codex-livewall="livewall"] #root main [class*="footer-"][class*="shiftWithTranscript"]{background:transparent!important;background-image:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important}
    html[data-codex-livewall="livewall"] #root main div:has(> [data-thread-scroll-footer="true"])::before,html[data-codex-livewall="livewall"] #root main div:has(> [data-thread-scroll-footer="true"])::after,html[data-codex-livewall="livewall"] #root main [class*="footer-"][class*="shiftWithTranscript"]::before,html[data-codex-livewall="livewall"] #root main [class*="footer-"][class*="shiftWithTranscript"]::after{content:none!important;background:transparent!important;background-image:none!important;opacity:0!important}
    html[data-codex-livewall="livewall"] #root main [class*="ComposerLayoutRoot"] [class*="Frame-"]{background:transparent!important;background-color:transparent!important;box-shadow:none!important}
    html[data-codex-livewall="livewall"] #root main [class*="ComposerLayoutRoot"]{background:linear-gradient(155deg,rgba(18,29,46,.22),rgba(8,14,24,.12))!important;backdrop-filter:blur(4px) saturate(1.26)!important;-webkit-backdrop-filter:blur(4px) saturate(1.26)!important}
    /* Home/new-chat composer: clear its opaque body and give the attached project bar the same glass as thread composers. */
    html[data-codex-livewall="livewall"] #root main [class*="ComposerLayoutRoot"][class*="HomeComposer"]{border-radius:22px!important}
    html[data-codex-livewall="livewall"] #root main [class*="ComposerLayoutRoot"] [class*="HomeDefaultSurface"]{background:transparent!important;background-color:transparent!important;box-shadow:none!important}
    html[data-codex-livewall="livewall"] #root main [class*="ComposerRegion"] [class*="bg-background-composer-action-bar"]{background:linear-gradient(155deg,rgba(18,29,46,.22),rgba(8,14,24,.12))!important;backdrop-filter:blur(4px) saturate(1.26)!important;-webkit-backdrop-filter:blur(4px) saturate(1.26)!important;border:1px solid rgba(196,221,255,.19)!important;border-bottom:0!important;box-shadow:inset 0 1px rgba(255,255,255,.08)!important}
    html[data-codex-livewall="livewall"] [role="dialog"],html[data-codex-livewall="livewall"] [role="menu"],html[data-codex-livewall="livewall"] [role="listbox"]{background-color:rgba(11,18,30,.94)!important;border-color:rgba(181,214,255,.15)!important;backdrop-filter:blur(24px) saturate(1.1)!important;-webkit-backdrop-filter:blur(24px) saturate(1.1)!important}

    /* Settings is a full-window surface outside <main>. Frost its single inner surface and keep adjacent wrappers clear. */
    html[data-codex-livewall="livewall"] #root div:has(> [data-settings-panel="true"]){background:transparent!important;background-color:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;box-shadow:none!important}
    html[data-codex-livewall="livewall"] #root [data-settings-panel="true"]{background:transparent!important;background-color:transparent!important}
    html[data-codex-livewall="livewall"] #root [data-settings-panel="true"] [class~="electron:bg-surface"]{background:radial-gradient(115% 70% at 82% 0%,rgba(165,215,255,.045),transparent 58%),linear-gradient(180deg,rgba(185,220,255,.025) 0%,rgba(165,205,245,.006) 46%,rgba(150,195,240,.015) 100%)!important;background-color:transparent!important;backdrop-filter:blur(9px) saturate(1.40) brightness(1.72) contrast(1.05)!important;-webkit-backdrop-filter:blur(9px) saturate(1.40) brightness(1.72) contrast(1.05)!important;border-left:1px solid rgba(205,232,255,.16)!important;border-top:1px solid rgba(205,232,255,.12)!important;box-shadow:0 18px 60px rgba(0,0,0,.14),inset 0 1px rgba(255,255,255,.09)!important}
    /* Native rows are transparent in full-page mode; do not stack another dark slab on the frosted pane. */
    html[data-codex-livewall="livewall"] #root [data-settings-panel="true"] [class~="rounded-2xl"][class~="border"][class~="[--settings-surface-background:initial]"]{background:transparent!important;background-color:transparent!important;box-shadow:none!important}
    /* Cards and controls that need their own surface use lighter glass instead of opaque native fills. */
    html[data-codex-livewall="livewall"] #root [data-settings-panel="true"] :is([class~="bg-surface"],[class~="bg-surface-secondary"],[class~="bg-surface-tertiary"],[class~="bg-surface-elevated"],[class~="bg-surface-elevated-secondary"]):not(button):not([role="button"]):not([role="switch"]):not([role="combobox"]){background:linear-gradient(180deg,rgba(185,220,255,.045) 0%,rgba(140,190,240,.018) 100%)!important;background-color:transparent!important;border-color:rgba(205,232,255,.17)!important;box-shadow:inset 0 1px rgba(255,255,255,.075),0 8px 24px rgba(0,0,0,.05)!important;backdrop-filter:blur(8px) saturate(1.16) brightness(1.08)!important;-webkit-backdrop-filter:blur(8px) saturate(1.16) brightness(1.08)!important}
    html[data-codex-livewall="livewall"] #root [data-settings-panel="true"] [class~="bg-page-search"]{background:rgba(200,230,255,.055)!important;background-color:rgba(200,230,255,.055)!important;border-color:rgba(205,232,255,.17)!important;box-shadow:inset 0 1px rgba(255,255,255,.075)!important;backdrop-filter:blur(9px) saturate(1.16) brightness(1.08)!important;-webkit-backdrop-filter:blur(9px) saturate(1.16) brightness(1.08)!important}
  `;
  document.head.appendChild(style);
  document.getElementById('root')?.prepend(stage) || root.appendChild(stage);

  const cache = new Map();
  const uploads = new Map();
  const videos = new Set();
  const externalNodes = new Map();
  let active = null;
  let paused = Boolean(config.startPaused);
  let videoVisible = true;
  let handedOff = false;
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
    if (config.appearance === 'standalone') return 'standalone';
    return 'livewall';
  }

  function applyMode() {
    const current = mode();
    stage.classList.toggle('clw-livewall', current === 'livewall');
    stage.classList.toggle('clw-standalone', current === 'standalone');
    stage.classList.toggle('clw-web-interactive', config.webInteractive === true && [...externalNodes.values()].some((node) => node.dataset.livewallExternal === 'web'));
    stage.style.setProperty('--clw-overlay-opacity', String(config.overlayOpacity));
    stage.style.setProperty('--clw-glass-scrim', String(config.glassScrim ?? 0.24));
    if (current === 'livewall') root.setAttribute('data-codex-livewall', 'livewall');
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
    if (!outgoing || durationMs <= 0 || document.hidden) {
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
      let raf = 0; let finished = false;
      const finish = () => { if (finished) return; finished = true; clearTimeout(timer); cancelAnimationFrame(raf); resolve(); };
      const step = (now) => {
        if (destroyed) { finish(); return; }
        const t = Math.max(0, Math.min(1, (now - started) / durationMs));
        incoming.style.opacity = String(easeInOut(t));
        if (t < 1) raf = requestAnimationFrame(step);
        else finish();
      };
      // rAF stops when Codex is hidden; a timer completes the fade so rotation
      // can never remain permanently "transitioning" in the background.
      const timer = setTimeout(finish, Math.max(50, durationMs + 80));
      raf = requestAnimationFrame(step);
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
    const wasVisible = videoVisible && !handedOff;
    const outgoing = wasVisible ? (active?.video || null) : null;
    const dormant = !wasVisible ? (active?.video || null) : null;
    let incoming;
    try { incoming = await makeVideo(entry); }
    catch (error) { lastError = String(error?.message || error); throw error; }
    if (dormant) retire(dormant);
    await crossfadeIn(incoming, outgoing, durationMs);
    cancelAnimationFrame(frameCallback);
    videoVisible = true;
    handedOff = false;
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
    if (videoVisible && video && !paused && !document.hidden && !transitioning && !loopScheduled && Number.isFinite(video.duration) && video.duration > 0.5) {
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
      version: VERSION, activeId: videoVisible ? (active?.id || null) : null, dormantId: active?.id || null, type: videoVisible && active ? 'video' : null, backend: 'video-native', quality: 'native-video', cacheIds: [...cache.keys()],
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
      // Once a Video has been handed off to a Scene/Web stage it is only a
      // re-bufferable cache entry.  Keep visible/active media pinned, but let
      // LRU release the dormant video element and its Blob URL so a large
      // Scene cannot coexist with it beyond the controller's hard budget.
      if (active?.id === id && !videoVisible && handedOff) {
        const dormant = active; const entry = cache.get(id); try { retire(dormant.video); } catch {} if (entry?.url) URL.revokeObjectURL(entry.url); cache.delete(id); active = null; lastReason = 'discarded';
        return true;
      }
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
      if (videoVisible && active?.video && !document.hidden) active.video.play().catch((error) => { lastError = String(error?.message || error); });
      return status();
    },
    async suspendVideo(durationMs = 0) {
      desiredRevision += 1;
      handedOff = true;
      const video = active?.video || null;
      if (video) {
        const fade = Math.max(0, Number(durationMs) || 0);
        const started = performance.now();
        if (fade > 0 && !document.hidden) {
          await new Promise((resolve) => {
            let raf = 0; let finished = false;
            const finish = () => { if (finished) return; finished = true; clearTimeout(timer); cancelAnimationFrame(raf); resolve(); };
            const step = (now) => {
              if (destroyed || !videoVisible) { finish(); return; }
              const t = Math.max(0, Math.min(1, (now - started) / fade));
              video.style.opacity = String(1 - easeInOut(t));
              if (t < 1) raf = requestAnimationFrame(step); else finish();
            };
            const timer = setTimeout(finish, Math.max(50, fade + 80));
            raf = requestAnimationFrame(step);
          });
        }
        try { video.pause(); } catch {}
        video.style.opacity = '0';
      }
      videoVisible = false;
      return status();
    },
    createExternal(id, kind) {
      const key = String(id);
      if (externalNodes.has(key)) api.removeExternal(key);
      const node = document.createElement(kind === 'web' ? 'iframe' : 'canvas');
      node.id = `clw-external-${kind}-${key}`;
      node.className = 'clw-external';
      node.dataset.livewallExternal = kind;
      node.style.opacity = '0'; node.style.zIndex = '4';
      if (kind === 'web') {
        node.setAttribute('sandbox', 'allow-scripts');
        node.setAttribute('tabindex', '-1');
        node.setAttribute('aria-hidden', 'true');
      }
      stage.appendChild(node); externalNodes.set(key, node); if (kind === 'web') applyMode(); return { id: key, tag: node.tagName };
    },
    externalNode(id) { return externalNodes.get(String(id)) || null; },
    removeExternal(id) {
      const key = String(id); const node = externalNodes.get(key);
      if (node) { if (node.tagName === 'IFRAME') { try { node.src = 'about:blank'; } catch {} } node.remove(); externalNodes.delete(key); applyMode(); }
      return !externalNodes.has(key);
    },
    externalIds() { return [...externalNodes.keys()]; },
    configure,
    status,
    destroy() {
      destroyed = true;
      desiredRevision += 1;
      cancelAnimationFrame(frameCallback);
      observer?.disconnect();
      for (const video of [...videos]) retire(video);
      for (const node of externalNodes.values()) { if (node.tagName === 'IFRAME') { try { node.src = 'about:blank'; } catch {} } node.remove(); }
      externalNodes.clear();
      for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
      cache.clear(); uploads.clear();
      stage.remove(); style.remove(); root.removeAttribute('data-codex-livewall');
      for (const [name, value] of suppressedSkin) { if (value === null) root.removeAttribute(name); else root.setAttribute(name, value); }
      suppressedSkin.clear(); delete window[KEY];
    },
  };

  observer = new MutationObserver(() => { suppressOtherSkin(); applyMode(); });
  observer.observe(root, { attributes: true, attributeFilter: ['data-dream-skin'] });
  document.addEventListener('visibilitychange', () => {
    if (!active?.video) return;
    if (document.hidden) active.video.pause();
        else if (videoVisible && !paused) active.video.play().catch((error) => { lastError = String(error?.message || error); });
  });
  if (!document.hidden && videoVisible && active?.video && !paused) active.video.play().catch(() => {});
  applyMode();
  window[KEY] = api;
  requestAnimationFrame(tick);
  return status();
}
