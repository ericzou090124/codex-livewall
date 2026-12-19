/**
 * Original WebGL2 Wallpaper Engine scene runtime.
 *
 * The browser-side function is serialized by the controller. It intentionally
 * has no imports: all resources arrive as immutable bytes and are decoded in
 * the Codex renderer, where Chromium provides the GPU and image codecs.
 */
export function installSceneRuntime(createShaderCompiler, createTextRuntime, createParticleMath) {
  const KEY = '__CODEX_LIVEWALL_SCENE__';
  const GL = WebGL2RenderingContext;
  const shaderCompiler = typeof createShaderCompiler === 'function' ? createShaderCompiler() : null;
  const textRuntime = typeof createTextRuntime === 'function' ? createTextRuntime() : null;
  const particleMath = typeof createParticleMath === 'function' ? createParticleMath() : null;
  // Wallpaper Engine samples Scene pointer feedback at 60 Hz. Keeping that
  // cadence avoids frame-rate dependent pointer deltas and shader decay.
  const POINTER_SAMPLE_SECONDS = 1 / 60;
  // Stability-first resource policy.  The controller passes the same values
  // through mount options; these fallbacks keep standalone probes bounded.
  const MIB = 1024 * 1024;
  const RESOURCE_DEFAULTS = Object.freeze({ targetFps: 60, frameBudgetMs: 1000 / 60, gpuSoftBytes: 384 * MIB, gpuHardBytes: 512 * MIB, maxSlowFrames: 12 });

  function text(bytes) {
    return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  }

  function json(bytes) {
    return JSON.parse(text(bytes));
  }

  function parsePackage(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u32 = (offset) => view.getUint32(offset, true);
    if (bytes.length < 16) throw new Error('scene.pkg is truncated');
    const magicLength = u32(0);
    if (magicLength < 4 || magicLength > 16) throw new Error('scene.pkg has an invalid signature');
    const magic = String.fromCharCode(...bytes.subarray(4, 4 + magicLength));
    if (!magic.startsWith('PKGV')) throw new Error(`Unsupported package signature: ${magic}`);
    const count = u32(4 + magicLength);
    if (count > 200000) throw new Error('scene.pkg has an invalid entry count');
    let cursor = 8 + magicLength;
    const raw = [];
    const decoder = new TextDecoder('utf-8');
    for (let i = 0; i < count; i += 1) {
      if (cursor + 12 > bytes.length) throw new Error('scene.pkg entry table is truncated');
      const nameLength = u32(cursor); cursor += 4;
      if (nameLength > 65536 || cursor + nameLength + 8 > bytes.length) throw new Error('scene.pkg entry name is invalid');
      const name = decoder.decode(bytes.subarray(cursor, cursor + nameLength)); cursor += nameLength;
      const offset = u32(cursor); const size = u32(cursor + 4); cursor += 8;
      raw.push([name, offset, size]);
    }
    const dataStart = cursor;
    const entries = new Map();
    for (const [name, offset, size] of raw) {
      const start = dataStart + offset;
      if (start < dataStart || start + size > bytes.length) throw new Error(`scene.pkg entry is outside the file: ${name}`);
      entries.set(name, bytes.subarray(start, start + size));
    }
    return { magic, version: Number(magic.slice(4)) || 0, entries };
  }

  function lz4(data, outputLength) {
    const out = new Uint8Array(outputLength);
    let s = 0; let d = 0;
    while (s < data.length) {
      const token = data[s++];
      let literals = token >>> 4;
      if (literals === 15) { let extra; do { extra = data[s++]; literals += extra; } while (extra === 255 && s < data.length); }
      if (s + literals > data.length || d + literals > out.length) throw new Error('Invalid LZ4 literal length');
      out.set(data.subarray(s, s + literals), d); s += literals; d += literals;
      if (s >= data.length) break;
      if (s + 2 > data.length) throw new Error('Invalid LZ4 match offset');
      const offset = data[s] | (data[s + 1] << 8); s += 2;
      if (!offset || offset > d) throw new Error('Invalid LZ4 back reference');
      let length = (token & 15) + 4;
      if ((token & 15) === 15) { let extra; do { extra = data[s++]; length += extra; } while (extra === 255 && s < data.length); }
      if (d + length > out.length) throw new Error('Invalid LZ4 match length');
      if (offset >= length) out.copyWithin(d, d - offset, d - offset + length);
      else { const first = offset; out.copyWithin(d, d - offset, d); let filled = first; while (filled < length) { const chunk = Math.min(filled, length - filled); out.copyWithin(d + filled, d, d + chunk); filled += chunk; } }
      d += length;
    }
    if (d !== outputLength) throw new Error(`LZ4 size mismatch: ${d} != ${outputLength}`);
    return out;
  }

  // Resumable LZ4 block decoder used to prepare the next animated-texture
  // atlas in small time slices instead of stalling one render frame.
  function createLz4Decoder(data, outputLength, out = new Uint8Array(outputLength)) {
    let s = 0; let d = 0;
    function token() {
      const value = data[s++]; let literals = value >>> 4;
      if (literals === 15) { let extra; do { extra = data[s++]; literals += extra; } while (extra === 255 && s < data.length); }
      if (s + literals > data.length || d + literals > out.length) throw new Error('Invalid LZ4 literal length');
      out.set(data.subarray(s, s + literals), d); s += literals; d += literals; if (s >= data.length) return literals;
      if (s + 2 > data.length) throw new Error('Invalid LZ4 match offset'); const offset = data[s] | (data[s + 1] << 8); s += 2; if (!offset || offset > d) throw new Error('Invalid LZ4 back reference');
      let length = (value & 15) + 4; if ((value & 15) === 15) { let extra; do { extra = data[s++]; length += extra; } while (extra === 255 && s < data.length); }
      if (d + length > out.length) throw new Error('Invalid LZ4 match length');
      if (offset >= length) out.copyWithin(d, d - offset, d - offset + length);
      else { out.copyWithin(d, d - offset, d); let filled = offset; while (filled < length) { const chunk = Math.min(filled, length - filled); out.copyWithin(d + filled, d, d + chunk); filled += chunk; } }
      d += length; return literals + length;
    }
    return { out, progress() { return { s, d, input: data.length, output: outputLength }; }, step(maxOutputBytes) { let produced = 0; let largest = 0; while (s < data.length && produced < maxOutputBytes) { const amount = token(); produced += amount; if (amount > largest) largest = amount; } if (s >= data.length) { if (d !== outputLength) throw new Error(`LZ4 size mismatch: ${d} != ${outputLength}`); return { done: true, produced, largest }; } return { done: false, produced, largest }; } };
  }

  function parseTexture(bytes) {
    const ascii = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u32 = (offset) => dv.getUint32(offset, true);
    const i32 = (offset) => dv.getInt32(offset, true);
    if (bytes.length < 64 || ascii(0, 9) !== 'TEXV0005\0' || ascii(9, 9) !== 'TEXI0001\0') throw new Error('Unsupported TEX header');
    const format = u32(18); const flags = u32(22);
    let container = -1;
    for (let p = 34; p < Math.min(bytes.length - 9, 65); p += 1) {
      if (/^TEXB000[1-4]$/.test(ascii(p, 8)) && bytes[p + 8] === 0) { container = p; break; }
    }
    if (container < 0) throw new Error('TEXB container not found');
    const declaredWidth = u32(container - 12); const declaredHeight = u32(container - 8);
    let p = container + 9; const imageCount = u32(p); p += 4;
    const rawVersion = bytes[container + 7] - 48;
    let freeImage = -1; let layout = rawVersion;
    if (rawVersion >= 3) { freeImage = i32(p); p += 4; }
    if (rawVersion === 4) { const extension = u32(p); p += 4; layout = extension === 1 ? 4 : 3; }
    if (!imageCount || imageCount > 64) throw new Error('Invalid TEX image count');
    const mipCount = u32(p); p += 4;
    if (!mipCount || mipCount > 32) throw new Error('Invalid TEX mip count');
    if (layout === 4) {
      p += 8;
      while (p < bytes.length && bytes[p] !== 0) p += 1;
      p += 5;
    }
    const width = u32(p); const height = u32(p + 4); p += 8;
    let compression = 0; let unpackedSize = 0;
    if (layout >= 2) { compression = u32(p); unpackedSize = i32(p + 4); p += 8; }
    const packedSize = i32(p); p += 4;
    if (packedSize < 0 || p + packedSize > bytes.length) throw new Error('TEX mip payload is truncated');
    const packed = bytes.subarray(p, p + packedSize);
    const video = (flags & 32) !== 0;
    let pixels = packed;
    if (!video && compression === 1 && !((flags & 4) !== 0 && format === 0 && rawVersion === 3)) {
      pixels = lz4(packed, unpackedSize);
    }
    return { format, flags, declaredWidth, declaredHeight, width, height, freeImage, rawVersion, layout, video, compression, pixels, container, imageCount, mipCount };
  }

  // Animated TEX files (flags bit 2) store a list of atlas images followed by
  // a TEXS frame table. Each frame selects an image and a pixel rectangle in
  // it, and carries its own display duration. The legacy parser above only
  // returned the first image, which made SPRITESHEET materials sample the
  // whole atlas as one picture.
  function parseAnimationInfo(bytes, info) {
    if (!info || info.format !== 0 || (info.flags & 4) === 0 || info.rawVersion !== 3) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const u32 = (offset) => dv.getUint32(offset, true); const i32 = (offset) => dv.getInt32(offset, true);
    let p = info.container + 9; const imageCount = u32(p); p += 4; p += 4; // version 3 carries a free-image index before the image list
    if (!imageCount || imageCount > 64 || imageCount !== info.imageCount) return null;
    const atlases = [];
    for (let image = 0; image < imageCount; image += 1) {
      const mipCount = u32(p); p += 4; if (!mipCount || mipCount > 32) return null;
      for (let mip = 0; mip < mipCount; mip += 1) {
        const width = u32(p); const height = u32(p + 4); p += 8; const compression = u32(p); const unpackedSize = i32(p + 4); p += 8; const packedSize = i32(p); p += 4;
        if (width < 1 || height < 1 || width > 16384 || height > 16384 || packedSize < 0 || p + packedSize > bytes.length || unpackedSize < 0) return null;
        if (mip === 0) atlases.push({ image, width, height, compression, unpackedSize, packed: bytes.subarray(p, p + packedSize) });
        p += packedSize;
      }
    }
    if (p + 21 > bytes.length || String.fromCharCode(...bytes.subarray(p, p + 8)) !== 'TEXS0003') return null;
    p += 9; const frameCount = u32(p); const gifWidth = u32(p + 4); const gifHeight = u32(p + 8); p += 12;
    if (!frameCount || frameCount > 4096 || !gifWidth || !gifHeight || gifWidth > 8192 || gifHeight > 8192 || p + frameCount * 32 > bytes.length) return null;
    const frames = []; let totalDuration = 0;
    for (let index = 0; index < frameCount; index += 1) {
      const offset = p + index * 32; const image = u32(offset); const duration = dv.getFloat32(offset + 4, true); const x = Math.round(dv.getFloat32(offset + 8, true)); const y = Math.round(dv.getFloat32(offset + 12, true)); const width = Math.round(dv.getFloat32(offset + 16, true)); const height = Math.round(dv.getFloat32(offset + 28, true));
      const atlas = atlases[image]; if (!atlas || !Number.isFinite(duration) || duration <= 0 || width < 1 || height < 1 || x < 0 || y < 0 || x + width > atlas.width || y + height > atlas.height) return null;
      frames.push({ index, image, x, y, width, height, duration, start: totalDuration }); totalDuration += duration;
    }
    return { frames, atlases, gifWidth, gifHeight, totalDuration };
  }

  function decodeAtlas(animation, index) {
    const atlas = animation.atlases[index]; if (!atlas) throw new Error(`Animated texture atlas ${index} is missing`);
    if (atlas.compression === 0 && atlas.unpackedSize === 0) return atlas.packed;
    if (atlas.compression === 1) return lz4(atlas.packed, atlas.unpackedSize);
    throw new Error(`Animated texture atlas compression ${atlas.compression} is unsupported`);
  }

  class SceneRuntime {
    constructor() {
      this.library = new Map();
      this.players = new Map();
      this.uploads = new Map();
      this.libraryBytes = 0;
      this.evictions = 0;
    }

    receiveStart(id, expectedBytes) { this.uploads.set(String(id), { expected: Number(expectedBytes), parts: [] }); return true; }

    receivePush(id, base64) {
      const upload = this.uploads.get(String(id));
      if (!upload) throw new Error('Unknown scene package upload');
      const binary = atob(base64); const part = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) part[i] = binary.charCodeAt(i);
      upload.parts.push(part); return binary.length;
    }

    receiveFinish(id, options = {}) {
      const key = String(id); const upload = this.uploads.get(key);
      if (!upload) throw new Error('Unknown scene package upload');
      this.uploads.delete(key);
      let total = 0; for (const part of upload.parts) total += part.length;
      if (total !== upload.expected) throw new Error(`Scene package size mismatch: ${total} != ${upload.expected}`);
      const bytes = new Uint8Array(total); let offset = 0; for (const part of upload.parts) { bytes.set(part, offset); offset += part.length; }
      const parsed = parsePackage(bytes);
      const previous = this.library.get(key); if (previous) this.libraryBytes -= Number(previous.packageBytes) || 0;
      this.library.set(key, { ...parsed, options, packageBytes: total }); this.libraryBytes += total;
      return { id: key, version: parsed.version, entries: parsed.entries.size, bytes: total };
    }

    discard(id) {
      const key = String(id); const removed = this.library.delete(key);
      if (removed) { this.evictions += 1; const player = this.players.get(key); if (player) { player.destroy(); this.players.delete(key); } }
      this.libraryBytes = [...this.library.values()].reduce((sum, item) => sum + (Number(item.packageBytes) || 0), 0);
      return removed;
    }

    async mount(id, canvas, options = {}) {
      const key = String(id); const pkg = this.library.get(key);
      if (!pkg) throw new Error(`Scene package ${id} is not loaded`);
      const player = new ScenePlayer(pkg, canvas, options);
      try { await player.init(); } catch (error) { try { player.destroy(); } catch {} throw error; }
      player.onDestroy = () => { if (this.players.get(key) === player) this.players.delete(key); };
      this.players.get(key)?.destroy(); this.players.set(key, player);
      return player.status();
    }

    player(id) { return this.players.get(String(id)) || null; }

    status() {
      return {
        libraryIds: [...this.library.keys()], libraryBytes: this.libraryBytes, uploads: this.uploads.size, evictions: this.evictions,
        players: [...this.players.values()].map((player) => player.status()),
      };
    }
  }

  class ScenePlayer {
    constructor(pkg, canvas, options) {
      this.pkg = pkg; this.canvas = canvas; this.options = options;
      this.gl = null; this.alive = false; this.paused = false; this.raf = 0;
      this.started = 0; this.lastFrame = 0; this.measuredFps = 0; this.tickAt = 0; this.tickFrames = 0;
      this.totalFrames = 0; this.droppedFrames = 0; this.lastError = null; this.readyState = 0;
      this.textures = new Map(); this.programs = new Map(); this.layers = []; this.particleLayers = []; this.videos = new Set();
      this.effectPrograms = new Set(); this.renderTargets = new Set(); this.prepareIssues = [];
      this.effectStats = { layers: 0, passes: 0 };
      this.width = 0; this.height = 0; this.lastReport = null;
      this.lastDrawnAt = null; this.frameDelta = 0;
      this.propertyValues = options.properties && typeof options.properties === 'object' ? options.properties : {};
      this.objectById = new Map(); this.transformCache = new Map();
      this.pointer = { x: 0.5, y: 0.5, lastX: 0.5, lastY: 0.5, held: false, pressed: false };
      this.pointerListeners = null;
      this.ambientSource = null; this.ambientTargets = null; this.ambientSignature = null; this.ambientProgram = null; this.ambientBuffer = null;
      const limits = options.resourceLimits && typeof options.resourceLimits === 'object' ? options.resourceLimits : {};
      this.limits = {
        targetFps: Math.max(1, Math.min(RESOURCE_DEFAULTS.targetFps, Number(limits.targetFps) || RESOURCE_DEFAULTS.targetFps)),
        frameBudgetMs: Math.max(4, Number(limits.frameBudgetMs) || RESOURCE_DEFAULTS.frameBudgetMs),
        gpuSoftBytes: Math.max(1, Number(limits.gpuSoftBytes) || RESOURCE_DEFAULTS.gpuSoftBytes),
        gpuHardBytes: Math.max(1, Number(limits.gpuHardBytes) || RESOURCE_DEFAULTS.gpuHardBytes),
        maxSlowFrames: Math.max(1, Number(limits.maxSlowFrames) || RESOURCE_DEFAULTS.maxSlowFrames),
      };
      this.frameIntervalMs = 1000 / this.limits.targetFps;
      this.nextFrameAt = 0; this.lastDrawAt = 0; this.framesSkipped = 0; this.totalDrawFrames = 0;
      this.cpuFrameMs = 0; this.maxCpuFrameMs = 0; this.slowFrames = 0; this.slowStreak = 0; this.overBudget = false;
      this.gpuAllocations = new Map(); this.gpuBytes = 0; this.gpuPeakBytes = 0; this.gpuPressure = 'normal'; this.memoryError = null; this.destroyed = false;
      this.fonts = new Map(); this.fontFaces = []; this.textLayers = 0; this.textUpdates = 0;
    }

    entry(name) { return this.pkg.entries.get(name) || null; }

    updateGpuPressure() {
      this.gpuPressure = this.gpuBytes > this.limits.gpuHardBytes ? 'hard' : this.gpuBytes >= this.limits.gpuSoftBytes ? 'soft' : 'normal';
      return this.gpuPressure;
    }

    trackTexture(texture, bytes, kind = 'texture') {
      const size = Math.max(0, Math.ceil(Number(bytes) || 0));
      if (!texture || !size) return texture;
      if (this.destroyed) { try { this.gl.deleteTexture(texture); } catch {} throw new Error('Scene player was destroyed during texture allocation'); }
      const previous = Number(this.gpuAllocations.get(texture)) || 0;
      const projected = this.gpuBytes - previous + size;
      if (projected > this.limits.gpuHardBytes) {
        this.memoryError = new Error(`GPU budget exceeded: ${(projected / MIB).toFixed(1)} MiB > ${(this.limits.gpuHardBytes / MIB).toFixed(0)} MiB while allocating ${kind}`);
        this.lastError = this.memoryError.message; this.gpuPressure = 'hard';
        try { this.gl.deleteTexture(texture); } catch {}
        throw this.memoryError;
      }
      this.gpuBytes = projected; this.gpuAllocations.set(texture, size); this.gpuPeakBytes = Math.max(this.gpuPeakBytes, projected); this.updateGpuPressure();
      return texture;
    }

    releaseTexture(texture) {
      const size = Number(this.gpuAllocations.get(texture)) || 0;
      try { if (texture && this.gl) this.gl.deleteTexture(texture); } catch {}
      if (this.gpuAllocations.delete(texture)) this.gpuBytes = Math.max(0, this.gpuBytes - size);
      this.updateGpuPressure();
    }

    memoryStatus() {
      return {
        gpuEstimatedBytes: this.gpuBytes, gpuPeakBytes: this.gpuPeakBytes, gpuSoftBytes: this.limits.gpuSoftBytes, gpuHardBytes: this.limits.gpuHardBytes,
        gpuPressure: this.gpuPressure, trackedAllocations: this.gpuAllocations.size, textures: this.textures.size, renderTargets: this.renderTargets.size,
      };
    }

    governanceStatus() {
      return {
        targetFps: this.limits.targetFps, frameBudgetMs: this.limits.frameBudgetMs, cpuFrameMs: Math.round(this.cpuFrameMs * 100) / 100,
        maxCpuFrameMs: Math.round(this.maxCpuFrameMs * 100) / 100, slowFrames: this.slowFrames, slowStreak: this.slowStreak, maxSlowFrames: this.limits.maxSlowFrames,
        overBudget: this.overBudget, framesDrawn: this.totalDrawFrames, framesSkipped: this.framesSkipped,
      };
    }

    particleFadeStatus() {
      const layers = this.particleLayers || []; if (!layers.length) return null; let count = 0; let alphaEnergy = 0; let simTime = 0;
      for (const layer of layers) { simTime = Math.max(simTime, layer.simTime || 0); const override = layer.object.instanceoverride || {}; const opacity = this.number(override.alpha ?? layer.object.alpha, 1); for (const particle of layer.particles) { count += 1; alphaEnergy += this.particleAlpha(layer, particle) * opacity; } }
      return { layers: layers.length, count, alphaEnergy: Math.round(alphaEnergy * 1000) / 1000, simTime: Math.round(simTime * 1000) / 1000 };
    }

    async init() {
      const sceneBytes = this.entry('scene.json');
      if (!sceneBytes) throw new Error('scene.json is missing from scene.pkg');
      this.scene = json(sceneBytes);
      this.general = this.scene.general || {};
      this.camera = this.scene.camera || {};
      this.gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!this.gl) throw new Error('WebGL2 is unavailable in the Codex renderer');
      this.ext = {
        dxt: this.gl.getExtension('WEBGL_compressed_texture_s3tc'),
        lossless: this.gl.getExtension('EXT_texture_compression_bptc'),
      };
      this.resize();
      await this.prepareLayers();
      this.alive = true; this.paused = Boolean(this.options.startPaused); this.started = performance.now(); this.lastFrame = this.started; this.tickAt = this.started;
      this.attachPointer();
      this.draw(0);
      this.readyState = 4;
      if (!this.paused) this.raf = requestAnimationFrame((now) => this.frame(now));
      return this.status();
    }

    attachPointer() {
      if (this.pointerListeners || typeof window === 'undefined' || !window.addEventListener) return;
      const state = this.pointer;
      const position = (event) => {
        const width = Math.max(1, Number(window.innerWidth) || this.canvas.clientWidth || 1);
        const height = Math.max(1, Number(window.innerHeight) || this.canvas.clientHeight || 1);
        state.x = Math.max(0, Math.min(1, Number(event?.clientX || 0) / width));
        state.y = Math.max(0, Math.min(1, Number(event?.clientY || 0) / height));
      };
      const move = (event) => { if (!this.paused) position(event); };
      const down = (event) => { if (this.paused || event.button !== 0) return; position(event); state.held = true; state.pressed = true; };
      const up = (event) => { if (!this.paused) position(event); state.held = Boolean(Number(event?.buttons) & 1); };
      const release = () => { state.held = false; };
      const options = { capture: true, passive: true };
      window.addEventListener('pointermove', move, options);
      window.addEventListener('pointerdown', down, options);
      window.addEventListener('pointerup', up, options);
      window.addEventListener('pointercancel', release, options);
      window.addEventListener('blur', release);
      this.pointerListeners = { move, down, up, release, options };
    }

    detachPointer() {
      const listeners = this.pointerListeners; if (!listeners || typeof window === 'undefined' || !window.removeEventListener) return;
      window.removeEventListener('pointermove', listeners.move, listeners.options);
      window.removeEventListener('pointerdown', listeners.down, listeners.options);
      window.removeEventListener('pointerup', listeners.up, listeners.options);
      window.removeEventListener('pointercancel', listeners.release, listeners.options);
      window.removeEventListener('blur', listeners.release);
      this.pointerListeners = null;
    }

    resetPointerSampling() {
      this.pointer.lastX = this.pointer.x; this.pointer.lastY = this.pointer.y; this.pointer.pressed = false;
      for (const layer of this.layers) delete layer.pointerSampledAt;
    }

    async prepareLayers() {
      const objects = Array.isArray(this.scene.objects) ? this.scene.objects : [];
      this.objectById = new Map(objects.map((object) => [String(object.id), object])); this.transformCache = new Map();
      for (let index = 0; index < objects.length; index += 1) {
        const object = objects[index];
        if (!this.isVisible(object.visible)) continue;
        if (object.image) {
          try { await this.prepareImageLayer(object, index); }
          catch (error) { const message = String(error?.message || error); this.prepareIssues.push(`${object.name || index}: ${message}`); this.options.onLayerError?.(message, object.name || index); }
        } else if (object.particle) {
          try { await this.prepareParticleLayer(object, index); }
          catch (error) { const message = String(error?.message || error); this.prepareIssues.push(`${object.name || index}: ${message}`); this.options.onLayerError?.(message, object.name || index); }
        } else if (object.shape !== undefined) {
          try { await this.prepareShapeLayer(object, index); }
          catch (error) { const message = String(error?.message || error); this.prepareIssues.push(`${object.name || index}: ${message}`); this.options.onLayerError?.(message, object.name || index); }
        } else if (Object.hasOwn(object, 'text')) {
          try { await this.prepareTextLayer(object, index); }
          catch (error) { const message = String(error?.message || error); this.prepareIssues.push(`${object.name || index}: ${message}`); this.options.onLayerError?.(message, object.name || index); }
        }
      }
    }

    materialFor(name) {
      const bytes = this.entry(name);
      if (!bytes) throw new Error(`Material or model is missing: ${name}`);
      return json(bytes);
    }

    async shaderFor(name) {
      if (this.programs.has(name)) return this.programs.get(name);
      const promise = this.buildShader(name); this.programs.set(name, promise); try { return await promise; } catch (error) { this.programs.delete(name); throw error; }
    }

    async buildShader(name) {
      // The core image pass is implemented from the documented pass semantics.
      // Effect shaders are added by dedicated independent renderers below.
      if (!/^(genericimage[234]|genericparticle)$/.test(name)) {
        if (this.options.strictShaders) throw new Error(`Unsupported material shader: ${name}`);
        return this.buildBaseProgram('generic');
      }
      if (name === 'genericparticle') return this.buildParticleProgram();
      return this.buildBaseProgram(name);
    }

    buildParticleProgram() {
      const gl = this.gl;
      const vs = this.compile(gl.VERTEX_SHADER, `#version 300 es\nprecision highp float; in vec2 aPos; in vec2 aUv; in vec4 aColor; out vec2 vUv; out vec4 vColor; void main(){vUv=aUv;vColor=aColor;gl_Position=vec4(aPos,0.0,1.0);}`);
      const fs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; uniform sampler2D uTexture; in vec2 vUv; in vec4 vColor; out vec4 color; void main(){vec4 c=texture(uTexture,vUv); color=c*vColor; if(color.a<0.0005)discard;}`);
      const program = gl.createProgram(); gl.attachShader(program, vs); gl.attachShader(program, fs); gl.bindAttribLocation(program, 0, 'aPos'); gl.bindAttribLocation(program, 1, 'aUv'); gl.bindAttribLocation(program, 2, 'aColor'); gl.linkProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`WebGL particle program link failed: ${gl.getProgramInfoLog(program)}`);
      return { program, uTexture: gl.getUniformLocation(program, 'uTexture'), kind: 'genericparticle' };
    }

    compile(type, source) {
      const gl = this.gl; const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { const message = gl.getShaderInfoLog(shader); gl.deleteShader(shader); throw new Error(`WebGL shader compilation failed: ${message}`); }
      return shader;
    }

    buildBaseProgram(kind) {
      const gl = this.gl;
      const vs = this.compile(gl.VERTEX_SHADER, `#version 300 es\nprecision highp float; in vec2 aPos; in vec2 aUv; out vec2 vUv; void main(){vUv=aUv;gl_Position=vec4(aPos,0.0,1.0);}`);
      const fs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; uniform sampler2D uTexture; uniform vec4 uColor; uniform float uAlpha; uniform float uFeather; in vec2 vUv; out vec4 color; void main(){vec4 c=texture(uTexture,vUv); float edge=min(vUv.x,1.0-vUv.x); float feather=uFeather>0.0001?smoothstep(0.0,uFeather,edge):1.0; color=vec4(c.rgb*uColor.rgb*uColor.a,c.a*uColor.a*uAlpha*feather); if(color.a<0.0005)discard;}`);
      const program = gl.createProgram(); gl.attachShader(program, vs); gl.attachShader(program, fs); gl.bindAttribLocation(program, 0, 'aPos'); gl.bindAttribLocation(program, 1, 'aUv'); gl.linkProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`WebGL program link failed: ${gl.getProgramInfoLog(program)}`);
      return { program, uTexture: gl.getUniformLocation(program, 'uTexture'), uColor: gl.getUniformLocation(program, 'uColor'), uAlpha: gl.getUniformLocation(program, 'uAlpha'), uFeather: gl.getUniformLocation(program, 'uFeather'), kind };
    }

    buildAmbientProgram() {
      const gl = this.gl;
      const vs = this.compile(gl.VERTEX_SHADER, `#version 300 es
precision highp float; in vec2 aPos; in vec2 aUv; out vec2 vUv;
void main(){vUv=aUv;gl_Position=vec4(aPos,0.0,1.0);}`);
      const fs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; uniform sampler2D uTexture; uniform vec2 uStep; uniform float uGain; in vec2 vUv; out vec4 color;
void main(){
  vec4 c=texture(uTexture,vUv)*0.2255859375;
  c+=(texture(uTexture,vUv+uStep)+texture(uTexture,vUv-uStep))*0.193359375;
  vec2 s2=uStep*2.0; c+=(texture(uTexture,vUv+s2)+texture(uTexture,vUv-s2))*0.120849609375;
  vec2 s3=uStep*3.0; c+=(texture(uTexture,vUv+s3)+texture(uTexture,vUv-s3))*0.0537109375;
  vec2 s4=uStep*4.0; c+=(texture(uTexture,vUv+s4)+texture(uTexture,vUv-s4))*0.01611328125;
  vec2 s5=uStep*5.0; c+=(texture(uTexture,vUv+s5)+texture(uTexture,vUv-s5))*0.0029296875;
  vec2 s6=uStep*6.0; c+=(texture(uTexture,vUv+s6)+texture(uTexture,vUv-s6))*0.000244140625;
  color=vec4(c.rgb*uGain,1.0);
}`);
      const program = gl.createProgram(); gl.attachShader(program, vs); gl.attachShader(program, fs); gl.bindAttribLocation(program, 0, 'aPos'); gl.bindAttribLocation(program, 1, 'aUv'); gl.linkProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { const message = gl.getProgramInfoLog(program); gl.deleteProgram(program); throw new Error(`Scene ambient program link failed: ${message}`); }
      return { program, uTexture: gl.getUniformLocation(program, 'uTexture'), uStep: gl.getUniformLocation(program, 'uStep'), uGain: gl.getUniformLocation(program, 'uGain') };
    }

    ensureAmbientBackdrop(width, height) {
      const source = this.ambientSource;
      if (!source || !this.usesAmbientLayout(width, height)) { if (this.ambientTargets) for (const target of this.ambientTargets) this.deleteRenderTarget(target); this.ambientTargets = null; this.ambientSignature = null; return null; }
      const signature = `${width}x${height}:${source.width}x${source.height}`; if (signature === this.ambientSignature && this.ambientTargets?.length === 2) return this.ambientTargets[0];
      const gl = this.gl;
      if (!this.ambientProgram) this.ambientProgram = this.buildAmbientProgram();
      if (this.ambientTargets) for (const target of this.ambientTargets) this.deleteRenderTarget(target);
      const targetWidth = Math.max(1, Math.ceil(width / 4)); const targetHeight = Math.max(1, Math.ceil(height / 4));
      if (this.gpuBytes + targetWidth * targetHeight * 8 > this.limits.gpuSoftBytes) { this.updateGpuPressure(); return null; }
      const [first, second] = [this.createRenderTarget(targetWidth, targetHeight), this.createRenderTarget(targetWidth, targetHeight)]; this.ambientTargets = [first, second]; this.ambientSignature = signature;
      if (!this.ambientBuffer) this.ambientBuffer = gl.createBuffer(); if (!this.ambientQuadBuffer) { this.ambientQuadBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.ambientQuadBuffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, -1, 1, 0, 1, 1, -1, 1, 0, 1, 1, 1, 1]), gl.STATIC_DRAW); }
      const vertices = Float32Array.from(this.worldVertices(source.object, source.width, source.height, 'cover')); for (let index = 1; index < vertices.length; index += 4) vertices[index] = -vertices[index];
      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer); gl.viewport(0, 0, targetWidth, targetHeight); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      const base = source.program; gl.useProgram(base.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.ambientBuffer); gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source.texture.texture); gl.uniform1i(base.uTexture, 0); const tint = this.vec(source.object.color, [1, 1, 1]); gl.uniform4f(base.uColor, tint[0] ?? 1, tint[1] ?? 1, tint[2] ?? 1, 1); gl.uniform1f(base.uAlpha, 1); gl.uniform1f(base.uFeather, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
      const ambient = this.ambientProgram; gl.useProgram(ambient.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.ambientQuadBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8); gl.uniform1i(ambient.uTexture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, second.framebuffer); gl.viewport(0, 0, targetWidth, targetHeight); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, first.texture); gl.uniform2f(ambient.uStep, 3.0 / targetWidth, 0); gl.uniform1f(ambient.uGain, 1); gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer); gl.viewport(0, 0, targetWidth, targetHeight); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, second.texture); gl.uniform2f(ambient.uStep, 0, 3.0 / targetHeight); gl.uniform1f(ambient.uGain, 0.72); gl.drawArrays(gl.TRIANGLES, 0, 6);
      return first;
    }

    drawAmbientBackdrop(target, width, height) {
      const gl = this.gl; if (!target) return;
      if (!this.presentProgram) this.presentProgram = this.buildBaseProgram('present'); const present = this.presentProgram;
      if (!this.screenBuffer) { this.screenBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.screenBuffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, -1, 1, 0, 0, 1, -1, 1, 1, 1, 1, 1, 0]), gl.STATIC_DRAW); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(false); gl.useProgram(present.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.screenBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, target.texture); gl.uniform1i(present.uTexture, 0); gl.uniform4f(present.uColor, 1, 1, 1, 1); gl.uniform1f(present.uAlpha, 1); gl.uniform1f(present.uFeather, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    compileEffectProgram(compiled, label) {
      const gl = this.gl; let vertex; let fragment;
      try { vertex = this.compile(gl.VERTEX_SHADER, compiled.vertex); } catch (error) { throw new Error(`effect ${label} vertex: ${error.message}`); }
      try { fragment = this.compile(gl.FRAGMENT_SHADER, compiled.fragment); } catch (error) { gl.deleteShader(vertex); throw new Error(`effect ${label} fragment: ${error.message}`); }
      const program = gl.createProgram(); gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.bindAttribLocation(program, 0, 'a_Position'); gl.bindAttribLocation(program, 1, 'a_TexCoord'); gl.linkProgram(program); gl.deleteShader(vertex); gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { const message = gl.getProgramInfoLog(program); gl.deleteProgram(program); throw new Error(`effect ${label} link: ${message}`); }
      const uniforms = new Map(); const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
      for (let index = 0; index < count; index += 1) { const active = gl.getActiveUniform(program, index); if (!active) continue; const location = gl.getUniformLocation(program, active.name); if (location !== null) uniforms.set(active.name, location); }
      const item = { program, uniforms, label, kind: 'scene-effect' }; this.effectPrograms.add(item); return item;
    }

    async resolveEffectTextures(materialPass, instancePass, compiled, activeNames, bindings, namespace) {
      const instanceTextures = Array.isArray(instancePass.textures) ? instancePass.textures : []; const materialTextures = Array.isArray(materialPass.textures) ? materialPass.textures : []; const samplers = new Map(); const binds = new Map((bindings || []).map((item) => [Number(item.index), String(item.name)]));
      for (const definition of Object.values(compiled.uniforms)) {
        const active = !activeNames || activeNames.has(definition.name);
        if (definition.type !== 'sampler2D') continue; const match = /^g_Texture(\d+)$/.exec(definition.name); if (!match) continue; const slot = Number(match[1]);
        const bound = binds.get(slot);
        if (bound === 'previous') { samplers.set(slot, { kind: 'previous' }); continue; }
        if (bound) { if (!bound.startsWith('_rt_')) throw new Error(`effect sampler g_Texture${slot} binds unsupported resource ${bound}`); samplers.set(slot, { kind: 'fbo', namespace, name: bound }); continue; }
        if (!slot) { samplers.set(slot, { kind: 'previous' }); continue; }
        const name = instanceTextures[slot] ?? materialTextures[slot] ?? definition.metadata?.default;
        if (name === null || name === undefined || name === '') { if (active) throw new Error(`effect sampler g_Texture${slot} has no bound image or stock default`); continue; }
        samplers.set(slot, { kind: 'static', texture: await this.texture(name) });
      }
      return samplers;
    }

    async prepareEffects(object, effects) {
      if (!shaderCompiler) throw new Error('Scene shader compiler is unavailable'); this.resize(); const prepared = [];
      for (let effectIndex = 0; effectIndex < effects.length; effectIndex += 1) {
        const effect = effects[effectIndex]; const definition = this.materialFor(effect.file); const label = definition.replacementkey || definition.name || effect.file;
        const declared = Array.isArray(definition.passes) ? definition.passes : []; if (!declared.length) throw new Error(`effect ${label} has no passes`);
        const fboDefinitions = Array.isArray(definition.fbos) ? definition.fbos : []; const fboNames = new Set(fboDefinitions.map((item) => String(item.name || ''))); const namespace = `effect-${effectIndex}`;
        if (fboDefinitions.some((item) => !item.name) || fboNames.size !== fboDefinitions.length) throw new Error(`effect ${label} has invalid render-target definitions`);
        for (const effectPass of declared) { if (effectPass.source) throw new Error(`effect ${label} has an unsupported source target`); if (effectPass.target && !fboNames.has(String(effectPass.target))) throw new Error(`effect ${label} targets undeclared render target ${effectPass.target}`); for (const binding of effectPass.bind || []) if (String(binding.name) !== 'previous' && !fboNames.has(String(binding.name))) throw new Error(`effect ${label} binds undeclared render target ${binding.name}`); }
        for (let passIndex = 0; passIndex < declared.length; passIndex += 1) {
          const effectPass = declared[passIndex]; if (!effectPass.material) throw new Error(`effect ${label} pass ${passIndex} has no material`); const material = this.materialFor(effectPass.material); const materialPasses = Array.isArray(material.passes) ? material.passes : [];
          const instancePass = Array.isArray(effect.passes) ? (effect.passes[passIndex] || effect.passes[0] || {}) : {};
          for (let index = 0; index < materialPasses.length; index += 1) {
            const materialPass = materialPasses[index]; if (materialPass.target || materialPass.source) throw new Error(`effect ${label} material pass targets another surface`);
            const shaderName = String(materialPass.shader || ''); if (!shaderName) throw new Error(`effect ${label} material pass has no shader`);
            const vertexBytes = this.entry(`shaders/${shaderName}.vert`); const fragmentBytes = this.entry(`shaders/${shaderName}.frag`); if (!vertexBytes || !fragmentBytes) throw new Error(`effect ${label} shader ${shaderName} is incomplete`);
            const vertexSource = text(vertexBytes); const fragmentSource = text(fragmentBytes);
            const resolveInclude = (name) => { const direct = this.entry(name); if (direct) return text(direct); const relative = `shaders/${name}`; return this.entry(relative) ? text(this.entry(relative)) : null; };
            const combos = shaderCompiler.resolveCombos(vertexSource, fragmentSource, materialPass, instancePass);
            const compiled = shaderCompiler.compilePair(vertexSource, fragmentSource, { combos, resolveInclude }); if (!compiled.ok) throw new Error(`effect ${label} ${shaderName}: ${compiled.error}`);
            const program = this.compileEffectProgram(compiled, `${label}/${shaderName}`); const samplers = await this.resolveEffectTextures(materialPass, instancePass, compiled, program.uniforms, effectPass.bind || [], namespace);
            prepared.push({ kind: 'effect', label, shaderName, program, uniforms: compiled.uniforms, combos: compiled.combos, constants: instancePass.constantshadervalues || {}, samplers, materialPass, output: effectPass.target ? String(effectPass.target) : null, namespace, fboDefinitions });
          }
        }
      }
      this.effectStats.layers += 1; this.effectStats.passes += prepared.length; return prepared;
    }

    async texture(name) {
      let key = String(name).replace(/\\/g, '/').replace(/^\.\//, '');
      if (this.textures.has(key)) return this.textures.get(key);
      let bytes = this.entry(key);
      if (!bytes && !key.endsWith('.tex')) { key = `materials/${key}.tex`; bytes = this.entry(key); }
      if (this.textures.has(key)) return this.textures.get(key);
      if (!bytes) {
        // Wallpaper Engine's stock particle sprites are external to project
        // packages. LiveWall paints its own original shapes with the same
        // semantic role instead of copying engine assets.
        const fallback = this.proceduralTexture(key); this.textures.set(key, Promise.resolve(fallback)); return fallback;
      }
      const promise = this.uploadTexture(bytes, key); this.textures.set(key, promise); try { return await promise; } catch (error) { this.textures.delete(key); throw error; }
    }

    proceduralTexture(name) {
      const gl = this.gl; const lower = name.toLowerCase(); let width = 128; let height = 128;
      if (/light_shaft|beam/.test(lower)) { width = 256; height = 512; }
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; const g = canvas.getContext('2d'); g.clearRect(0, 0, width, height);
      let seed = 2166136261; for (let i = 0; i < lower.length; i += 1) { seed ^= lower.charCodeAt(i); seed = Math.imul(seed, 16777619) >>> 0; }
      const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
      if (/gradient[\\/]/.test(lower)) return this.proceduralGradient(lower);
      if (/util[\\/]noise/.test(lower)) {
        // The stock util/noise role is an unfiltered 256px RGBA white-noise
        // sheet with independent uniform channels.  For light shafts its red
        // channel is sampled sparsely and magnified into streaked rays.
        width = 256; height = 256; canvas.width = width; canvas.height = height; const image = g.createImageData(width, height);
        for (let index = 0; index < image.data.length; index += 1) image.data[index] = Math.floor(random() * 256);
        g.putImageData(image, 0, 0); const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        this.trackTexture(texture, width * height * 4, 'procedural-white-noise');
        return { texture, width, height, procedural: true, role: 'procedural-white-noise' };
      }
      if (/noise|clouds?_256|util[\\/]clouds/.test(lower)) {
        // Original periodic value-noise textures for effect parameters whose
        // stock-engine defaults are not embedded in Workshop packages.
        const isCloud = /clouds?_256|util[\\/]clouds/.test(lower); width = 256; height = 256; canvas.width = width; canvas.height = height;
        const image = g.createImageData(width, height); const lattice = (ix, iy, period, salt) => { ix = ((ix % period) + period) % period; iy = ((iy % period) + period) % period; let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(salt, 2246822519)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
        const valueNoise = (x, y, period, salt) => { const ix = Math.floor(x); const iy = Math.floor(y); const fx = x - ix; const fy = y - iy; const sx = fx * fx * (3 - 2 * fx); const sy = fy * fy * (3 - 2 * fy); const a = lattice(ix, iy, period, salt); const b = lattice(ix + 1, iy, period, salt); const c = lattice(ix, iy + 1, period, salt); const d = lattice(ix + 1, iy + 1, period, salt); return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy; };
        const fractal = (u, v, base, octaves, salt) => { let amplitude = 0.5; let sum = 0; let norm = 0; let period = base; for (let octave = 0; octave < octaves; octave += 1) { sum += amplitude * valueNoise(u * period, v * period, period, salt + octave * 17); norm += amplitude; amplitude *= 0.5; period *= 2; } return sum / norm; };
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const u = x / width; const v = y / height; const index = (y * width + x) * 4;
          if (isCloud) { const raw = fractal(u, v, 4, 5, 71); const density = Math.max(0, Math.min(1, (raw - 0.27) / 0.58)); const shaped = density * density * (3 - 2 * density); const byte = Math.round(255 * shaped); image.data[index] = byte; image.data[index + 1] = byte; image.data[index + 2] = byte; image.data[index + 3] = 255; }
          else { image.data[index] = Math.round(255 * fractal(u, v, 4, 4, 11)); image.data[index + 1] = Math.round(255 * fractal(u, v, 4, 4, 47)); image.data[index + 2] = Math.round(255 * fractal(u, v, 4, 4, 83)); image.data[index + 3] = 255; }
        }
        g.putImageData(image, 0, 0); const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        this.trackTexture(texture, Math.ceil(width * height * 4 * 4 / 3), isCloud ? 'procedural-cloud-density-mips' : 'procedural-effect-noise-mips');
        return { texture, width, height, procedural: true, role: isCloud ? 'procedural-cloud-density' : 'procedural-effect-noise' };
      }
      g.save(); g.translate(width / 2, height / 2);
      if (/light_shaft|beam/.test(lower)) {
        g.rotate((random() - 0.5) * 0.22); g.scale(width / height * 0.58, 1); const grad = g.createRadialGradient(0, 0, 0, 0, 0, height * 0.5); grad.addColorStop(0, 'rgba(255,255,255,.42)'); grad.addColorStop(0.22, 'rgba(255,255,255,.21)'); grad.addColorStop(0.7, 'rgba(255,255,255,.035)'); grad.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grad; g.beginPath(); g.arc(0, 0, height * 0.5, 0, Math.PI * 2); g.fill();
      } else if (/petal|rose|leaf|leaves/.test(lower)) {
        g.rotate((random() - 0.5) * 0.9); const grad = g.createLinearGradient(0, -36, 0, 36); grad.addColorStop(0, 'rgba(255,255,255,.98)'); grad.addColorStop(0.5, 'rgba(255,246,250,.96)'); grad.addColorStop(1, 'rgba(255,225,239,.9)'); g.fillStyle = grad; g.beginPath(); g.moveTo(0, 42); g.bezierCurveTo(-42, 22, -40, -17, -8, -38); g.quadraticCurveTo(0, -44, 8, -38); g.bezierCurveTo(40, -17, 42, 22, 0, 42); g.closePath(); g.fill(); g.strokeStyle = 'rgba(255,255,255,.65)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(0, 34); g.lineTo(0, -30); g.stroke();
      } else if (/rain|drop/.test(lower)) {
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, 46); grad.addColorStop(0, 'rgba(255,255,255,.96)'); grad.addColorStop(0.28, 'rgba(235,247,255,.76)'); grad.addColorStop(1, 'rgba(210,235,255,0)'); g.scale(0.26, 1); g.fillStyle = grad; g.beginPath(); g.arc(0, 0, 46, 0, Math.PI * 2); g.fill();
      } else if (/fog|smoke|cloud/.test(lower)) {
        for (let i = 0; i < 15; i += 1) { const x = (random() - 0.5) * 62; const y = (random() - 0.5) * 46; const r = 18 + random() * 32; const grad = g.createRadialGradient(x, y, 0, x, y, r); grad.addColorStop(0, 'rgba(255,255,255,.12)'); grad.addColorStop(0.55, 'rgba(255,255,255,.055)'); grad.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grad; g.fillRect(x - r, y - r, r * 2, r * 2); }
      } else if (/fire/.test(lower)) {
        const grad = g.createRadialGradient(0, 10, 0, 0, 10, 54); grad.addColorStop(0, 'rgba(255,250,220,1)'); grad.addColorStop(0.25, 'rgba(255,190,75,.92)'); grad.addColorStop(0.62, 'rgba(255,90,20,.5)'); grad.addColorStop(1, 'rgba(140,25,0,0)'); g.fillStyle = grad; g.beginPath(); g.moveTo(0, -58); g.bezierCurveTo(46, -6, 43, 48, 0, 54); g.bezierCurveTo(-45, 44, -40, 5, -20, -16); g.bezierCurveTo(-12, 2, -3, -34, 0, -58); g.fill();
      } else if (/spark|magic|glyph|glint|debris|flame|star/.test(lower)) {
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, 54); grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.18, 'rgba(255,255,255,.65)'); grad.addColorStop(0.52, 'rgba(255,255,255,.16)'); grad.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grad; g.beginPath(); g.arc(0, 0, 54, 0, Math.PI * 2); g.fill(); g.globalCompositeOperation = 'lighter'; g.fillStyle = grad; g.scale(0.14, 1); g.beginPath(); g.arc(0, 0, 54, 0, Math.PI * 2); g.fill(); g.scale(1 / 0.0196, 0.14); g.beginPath(); g.arc(0, 0, 54, 0, Math.PI * 2); g.fill();
      } else {
        const grad = g.createRadialGradient(0, 0, 0, 0, 0, 56); grad.addColorStop(0, 'rgba(255,255,255,.98)'); grad.addColorStop(0.24, 'rgba(255,255,255,.72)'); grad.addColorStop(0.58, 'rgba(255,255,255,.15)'); grad.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = grad; g.beginPath(); g.arc(0, 0, 56, 0, Math.PI * 2); g.fill();
      }
      g.restore(); const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.trackTexture(texture, width * height * 4, 'procedural-sprite');
      return { texture, width, height, procedural: true, role: lower };
    }

    proceduralGradient(name) {
      // Original colour ramps for stock gradient-map roles.  They are painted
      // directly into an RGBA texture so the author's light-shaft shader can
      // sample real RGB instead of a missing engine asset or a flat fallback.
      const iridescent = [[0, [255, 170, 148]], [0.16, [235, 180, 190]], [0.32, [166, 198, 226]], [0.48, [86, 170, 252]], [0.64, [108, 148, 255]], [0.8, [177, 137, 250]], [1, [102, 180, 248]]];
      const ice = [[0, [83, 164, 238]], [0.28, [139, 211, 255]], [0.52, [210, 241, 255]], [0.72, [143, 204, 255]], [1, [78, 150, 226]]];
      const fire = [[0, [255, 244, 196]], [0.28, [255, 180, 72]], [0.58, [242, 92, 38]], [0.8, [156, 28, 24]], [1, [54, 12, 24]]];
      const palette = /ice|frost/.test(name) ? ice : /fire|flame|sunset/.test(name) ? fire : iridescent;
      const width = 256; const height = 4; const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; const context = canvas.getContext('2d'); const image = context.createImageData(width, height);
      for (let x = 0; x < width; x += 1) {
        const position = width === 1 ? 0 : x / (width - 1); let right = 1; while (right < palette.length - 1 && palette[right][0] < position) right += 1; const left = right - 1; const a = palette[left]; const b = palette[right]; const t = Math.max(0, Math.min(1, (position - a[0]) / Math.max(0.0001, b[0] - a[0])));
        const rgb = [0, 1, 2].map((channel) => Math.round(a[1][channel] + (b[1][channel] - a[1][channel]) * t));
        for (let y = 0; y < height; y += 1) { const index = (y * width + x) * 4; image.data[index] = rgb[0]; image.data[index + 1] = rgb[1]; image.data[index + 2] = rgb[2]; image.data[index + 3] = 255; }
      }
      context.putImageData(image, 0, 0); const gl = this.gl; const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.trackTexture(texture, width * height * 4, 'procedural-gradient');
      const role = /ice|frost/.test(name) ? 'ice' : /fire|flame|sunset/.test(name) ? 'fire' : 'iridescent'; return { texture, width, height, procedural: true, role: `procedural-${role}-gradient` };
    }

    async uploadTexture(bytes, name) {
      const gl = this.gl; const info = parseTexture(bytes); const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const clamp = (info.flags & 2) !== 0; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const animation = parseAnimationInfo(bytes, info);
      if (!animation && (info.flags & 4) !== 0) throw new Error(`Animated texture header is unsupported: format=${info.format} flags=${info.flags} rawVersion=${info.rawVersion} images=${info.imageCount} container=${info.container} bytes=${bytes.length}`);
      if (animation) {
        animation.atlasOrder = [...new Set(animation.frames.map((item) => item.image))]; animation.decoded = new Map(); animation.recycle = []; animation.prefetch = null; animation.stats = { switches: 0, prefetched: 0, syncFallbacks: 0, pushes: 0, pops: 0, pumps: 0, decodeMs: 0, misses: [] };
        const frame = { texture, width: animation.gifWidth, height: animation.gifHeight, info, animation, animated: true, decodedAtlas: null, loadedAtlas: -1, framePixels: new Uint8Array(animation.gifWidth * animation.gifHeight * 4), lastFrame: -1, lastFrameAt: -1 };
        this.updateAnimatedFrame(frame, 0, true); this.trackTexture(texture, animation.gifWidth * animation.gifHeight * 4, 'scene-animated-frame'); return frame;
      }
      if (info.video) {
        const blob = new Blob([info.pixels], { type: 'video/mp4' }); const url = URL.createObjectURL(blob); const video = document.createElement('video'); video.muted = true; video.loop = true; video.playsInline = true; video.preload = 'auto'; video.src = url;
        await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Video texture did not become ready')), 20000); video.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(); }, { once: true }); video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Video texture decode failed')); }, { once: true }); });
        await video.play(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        const item = { texture, width: info.width, height: info.height, info, video, url }; this.videos.add(item); this.trackTexture(texture, info.width * info.height * 4, 'scene-video-texture'); return item;
      }
      if ((info.freeImage === 2 || info.freeImage === 13) && info.format === 0) {
        const mime = info.freeImage === 13 ? 'image/png' : 'image/jpeg'; const blob = new Blob([info.pixels], { type: mime }); let bitmap;
        try { bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch { bitmap = await createImageBitmap(blob); }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap); const width = bitmap.width; const height = bitmap.height; bitmap.close(); this.trackTexture(texture, width * height * 4, 'scene-image-rgba'); return { texture, width, height, info };
      }
      const { format, width, height, pixels } = info;
      if (format === 0) { if (pixels.length < width * height * 4) throw new Error(`RGBA texture is short: ${name}`); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels.subarray(0, width * height * 4)); this.trackTexture(texture, width * height * 4, 'scene-image-rgba'); return { texture, width, height, info }; }
      if (format === 8) { if (pixels.length < width * height * 2) throw new Error(`RG texture is short: ${name}`); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, width, height, 0, gl.RG, gl.UNSIGNED_BYTE, pixels.subarray(0, width * height * 2)); this.trackTexture(texture, width * height * 2, 'scene-image-rg'); return { texture, width, height, info }; }
      if (format === 9) { if (pixels.length < width * height) throw new Error(`R8 texture is short: ${name}`); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, pixels.subarray(0, width * height)); this.trackTexture(texture, width * height, 'scene-image-r8'); return { texture, width, height, info }; }
      if ((format === 4 || format === 6 || format === 7) && this.ext.dxt) {
        const block = format === 7 ? 8 : 16; const expected = Math.ceil(width / 4) * Math.ceil(height / 4) * block; if (pixels.length < expected) throw new Error(`Compressed texture is short: ${name}`);
        const internal = format === 4 ? 0x83F3 : format === 6 ? 0x83F2 : 0x83F1; gl.compressedTexImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, pixels.subarray(0, expected)); this.trackTexture(texture, expected, 'scene-image-compressed'); return { texture, width, height, info };
      }
      gl.deleteTexture(texture); throw new Error(`Texture format ${format} is unsupported for ${name}`);
    }

    frameAt(animation, time) {
      const duration = Math.max(0.0001, animation.totalDuration); const elapsed = Math.max(0, Number(time) || 0); const wrapped = elapsed >= duration ? elapsed % duration : elapsed;
      for (const frame of animation.frames) if (wrapped < frame.start + frame.duration) return frame;
      return animation.frames[animation.frames.length - 1];
    }

    updateAnimatedFrame(texture, time, force = false) {
      const animation = texture.animation; const frame = this.frameAt(animation, time); const prefetchBudget = Math.max(3, Math.min(12, this.frameDelta > 0 ? this.frameDelta * 1000 * 0.42 : 4)); if (!force && texture.lastFrame === frame.index) { this.pumpAtlasPrefetch(texture, prefetchBudget); return; }
      if (texture.loadedAtlas !== frame.image) {
        const previous = texture.decodedAtlas; const ready = animation.decoded.get(frame.image); animation.decoded.delete(frame.image); if (!ready && animation.prefetch?.index === frame.image) animation.prefetch = null; texture.decodedAtlas = ready || decodeAtlas(animation, frame.image); texture.loadedAtlas = frame.image;
        animation.stats.switches += 1; if (ready) animation.stats.prefetched += 1; else { animation.stats.syncFallbacks += 1; animation.stats.misses.push(frame.image); }
        if (previous && previous !== texture.decodedAtlas) { animation.recycle.push(previous); animation.stats.pushes += 1; }
        this.startNextAtlasPrefetch(texture, force);
      }
      const atlas = animation.atlases[frame.image]; const width = animation.gifWidth; const height = animation.gifHeight; const pixels = texture.framePixels; const rowBytes = width * 4;
      if (frame.width !== width || frame.height !== height) throw new Error(`Animated texture frame ${frame.index} is ${frame.width}x${frame.height}, expected ${width}x${height}`);
      for (let y = 0; y < height; y += 1) { const source = ((frame.y + y) * atlas.width + frame.x) * 4; pixels.set(texture.decodedAtlas.subarray(source, source + rowBytes), y * rowBytes); }
      const gl = this.gl; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture.texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (force || texture.uploadedFrame === undefined) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels); texture.uploadedFrame = true; } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      texture.lastFrame = frame.index; texture.lastFrameAt = time; this.pumpAtlasPrefetch(texture, prefetchBudget);
    }

    startNextAtlasPrefetch(texture, warmup = false) {
      const animation = texture.animation; if (animation.prefetch || animation.atlasOrder.length < 2) return; const position = animation.atlasOrder.indexOf(texture.loadedAtlas); if (position < 0) return;
      let index = -1; for (let step = 1; step < animation.atlasOrder.length; step += 1) { const candidate = animation.atlasOrder[(position + step) % animation.atlasOrder.length]; if (candidate !== texture.loadedAtlas && !animation.decoded.has(candidate)) { index = candidate; break; } } if (index < 0) return;
      const atlas = animation.atlases[index]; if (!atlas || atlas.compression !== 1 || !atlas.unpackedSize) return;
      const recycled = animation.recycle.pop(); if (recycled) animation.stats.pops += 1; const capacity = recycled && recycled.buffer ? recycled.buffer.byteLength : 0; let out;
      if (capacity >= atlas.unpackedSize && atlas.unpackedSize >= capacity * 0.5) out = new Uint8Array(recycled.buffer, 0, atlas.unpackedSize);
      else { out = new Uint8Array(atlas.unpackedSize); if (recycled) animation.recycle.push(recycled); }
      animation.prefetch = { index, decoder: createLz4Decoder(atlas.packed, atlas.unpackedSize, out) };
      if (warmup) this.pumpAtlasPrefetch(texture, 120);
    }

    pumpAtlasPrefetch(texture, budget = 4) {
      const animation = texture.animation; const pending = animation.prefetch; if (!pending) return;
      const started = performance.now(); const result = pending.decoder.step(Math.max(262144, budget * 800000)); animation.stats.pumps += 1; animation.stats.decodeMs += performance.now() - started; animation.stats.largestToken = Math.max(animation.stats.largestToken || 0, result.largest || 0); if (result.done) { animation.decoded.set(pending.index, pending.decoder.out); animation.prefetch = null; if (animation.recycle.length) this.startNextAtlasPrefetch(texture, false); }
    }

    vec(value, fallback) {
      if (Array.isArray(value)) return value.map(Number);
      if (typeof value === 'string') { const parts = value.trim().split(/\s+/).map(Number); if (parts.length && parts.every(Number.isFinite)) return parts; }
      return fallback;
    }

    isVisible(value) {
      let resolved = value;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        resolved = Object.hasOwn(value, 'value') ? value.value : true;
        if (typeof value.user === 'string' && Object.hasOwn(this.propertyValues, value.user)) {
          resolved = this.propertyValues[value.user];
          if (resolved && typeof resolved === 'object' && Object.hasOwn(resolved, 'value')) resolved = resolved.value;
        }
      }
      return resolved !== false && resolved !== 0 && resolved !== 'false';
    }

    localMatrix(object) {
      const origin = this.vec(object.origin, [0, 0, 0]); const scale = this.vec(object.scale, [1, 1, 1]); const angles = this.vec(object.angles, [0, 0, 0]);
      const sx = Number.isFinite(Number(scale[0])) ? Number(scale[0]) : 1; const sy = Number.isFinite(Number(scale[1])) ? Number(scale[1]) : 1;
      // Scene angles are stored in radians.  Values such as 1.5708 and
      // 3.14159 in the local workshop corpus are quarter/half turns.
      const rz = this.number(angles[2], 0); const c = Math.cos(rz); const s = Math.sin(rz);
      return { a: c * sx, b: s * sx, c: -s * sy, d: c * sy, tx: this.number(origin[0], 0), ty: this.number(origin[1], 0) };
    }

    composeMatrix(parent, local) {
      return {
        a: parent.a * local.a + parent.c * local.b, b: parent.b * local.a + parent.d * local.b,
        c: parent.a * local.c + parent.c * local.d, d: parent.b * local.c + parent.d * local.d,
        tx: parent.a * local.tx + parent.c * local.ty + parent.tx, ty: parent.b * local.tx + parent.d * local.ty + parent.ty,
      };
    }

    worldMatrix(object, visiting = null) {
      if (this.transformCache.has(object)) return this.transformCache.get(object);
      const local = this.localMatrix(object);
      if (object.parent === undefined || object.parent === null) { this.transformCache.set(object, local); return local; }
      const active = visiting || new Set(); if (active.has(object)) return local;
      const parent = this.objectById.get(String(object.parent)); if (!parent || parent === object || active.has(parent)) { this.transformCache.set(object, local); return local; }
      active.add(object); const matrix = this.composeMatrix(this.worldMatrix(parent, active), local); active.delete(object);
      this.transformCache.set(object, matrix); return matrix;
    }

    transformPoint(matrix, x, y) { return [matrix.a * x + matrix.c * y + matrix.tx, matrix.b * x + matrix.d * y + matrix.ty]; }

    projectWorld(worldX, worldY, fitMode = this.effectiveFit()) {
      const ortho = this.general.orthogonalprojection || {}; const worldW = Number(ortho.width) || this.canvas.width; const worldH = Number(ortho.height) || this.canvas.height;
      const fitScale = fitMode === 'contain' ? Math.min(this.canvas.width / worldW, this.canvas.height / worldH) : Math.max(this.canvas.width / worldW, this.canvas.height / worldH);
      const sx = (worldX - worldW / 2) * fitScale + this.canvas.width / 2; const sy = (worldH / 2 - worldY) * fitScale + this.canvas.height / 2;
      return [sx / this.canvas.width * 2 - 1, 1 - sy / this.canvas.height * 2];
    }

    usesAmbientLayout(width = this.canvas.width, height = this.canvas.height) {
      if (this.options.fit !== 'contain') return false;
      const ortho = this.general.orthogonalprojection || {}; const worldAspect = (Number(ortho.width) || width) / Math.max(1, Number(ortho.height) || height); const canvasAspect = width / Math.max(1, height);
      const oppositeOrientation = (worldAspect < 0.85 && canvasAspect > 1.1) || (worldAspect > 1.15 && canvasAspect < 0.9);
      return oppositeOrientation && Math.abs(canvasAspect / worldAspect - 1) > 0.02;
    }

    effectiveFit(width = this.canvas.width, height = this.canvas.height) {
      return this.options.fit === 'contain' && this.usesAmbientLayout(width, height) ? 'contain' : 'cover';
    }

    worldVertices(object, width, height, fitMode = this.effectiveFit()) {
      const matrix = this.worldMatrix(object); const hw = width / 2; const hh = height / 2;
      // Scene space uses a +Y upward orthographic world.  Local vertices are
      // transformed through the full parent chain before projection.
      const points = [[-hw, -hh, 0, 1], [hw, -hh, 1, 1], [-hw, hh, 0, 0], [-hw, hh, 0, 0], [hw, -hh, 1, 1], [hw, hh, 1, 0]];
      const out = [];
      for (const [px, py, u, v] of points) {
        const world = this.transformPoint(matrix, px, py); const projected = this.projectWorld(world[0], world[1], fitMode); out.push(projected[0], projected[1], u, v);
      }
      return out;
    }

    async prepareImageLayer(object, index) {
      if (typeof object.image !== 'string') throw new Error('Image layer has no model reference');
      const effects = (Array.isArray(object.effects) ? object.effects : []).filter((effect) => effect && this.isVisible(effect.visible));
      if (/^models[\\/]util[\\/]fullscreenlayer\.json$/i.test(object.image)) {
        // This stock placeholder post-processes the frame rendered so far and
        // intentionally has no embedded model in Workshop packages.
        if (!effects.length) return; const effectPasses = await this.prepareEffects(object, effects); this.layers.push({ type: 'image', object, index, postprocess: true, effects: effectPasses }); return;
      }
      const model = this.materialFor(object.image); const materialName = model.material; if (!materialName) throw new Error(`Model has no material: ${object.image}`);
      const material = this.materialFor(materialName); const passes = Array.isArray(material.passes) ? material.passes : []; const prepared = [];
      for (const pass of passes) {
        if (pass.target || pass.source) continue;
        const program = await this.shaderFor(pass.shader || 'genericimage2');
        const textureName = Array.isArray(pass.textures) ? pass.textures[0] : null; if (!textureName) continue;
        const texture = await this.texture(textureName); const size = this.vec(object.size, []); const width = size[0] || (model.autosize ? texture.width : texture.width); const height = size[1] || (model.autosize ? texture.height : texture.height);
        prepared.push({ pass, program, texture, width, height, vertices: this.worldVertices(object, width, height) });
      }
      if (!this.ambientSource && prepared.length) { const source = prepared[0]; this.ambientSource = { object, width: source.width, height: source.height, program: source.program, texture: source.texture }; }
      if (effects.length) {
        if (prepared.length < 1 || prepared.length > 4) throw new Error(`effect chain ${effects.length} reference(s) requires 1..4 base material passes; found ${prepared.length}`);
        const effectPasses = await this.prepareEffects(object, effects);
        if (effectPasses.length) { this.layers.push({ type: 'image', object, index, passes: prepared, effects: effectPasses }); return; }
      }
      if (prepared.length) this.layers.push({ type: 'image', object, index, passes: prepared });
    }

    async loadTextFont(path) {
      if (this.fonts.has(path)) return this.fonts.get(path);
      const bytes = this.entry(path); if (!bytes) throw new Error(`Embedded font is missing: ${path}`);
      let hash = 2166136261; for (let i = 0; i < path.length; i += 1) { hash ^= path.charCodeAt(i); hash = Math.imul(hash, 16777619) >>> 0; }
      const family = `LiveWallFont_${hash}`;
      if (typeof FontFace === 'function' && document.fonts?.add) {
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const face = new FontFace(family, copy); await face.load(); document.fonts.add(face); this.fontFaces.push(face);
      }
      this.fonts.set(path, family); return family;
    }

    async prepareTextLayer(object, index) {
      if (!textRuntime) throw new Error('Restricted SceneScript runtime is unavailable');
      const profile = textRuntime.analyze(object.text?.script); if (!profile) throw new Error('SceneScript is outside the verified clock/calendar subset');
      if (object.opaquebackground === true || object.limitrows === true || object.limitwidth === true || object.limituseellipsis === true || object.blockalign === true) throw new Error('Advanced text layout is not verified');
      const family = await this.loadTextFont(object.font); const size = this.vec(object.size, [256, 128]); const width = Math.max(1, Math.min(4096, Math.ceil(size[0] || 256))); const height = Math.max(1, Math.min(4096, Math.ceil(size[1] || 128)));
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; const context = canvas.getContext('2d'); if (!context) throw new Error('2D canvas is unavailable for text layer');
      const gl = this.gl; const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.trackTexture(texture, width * height * 4, 'text-atlas');
      const effects = (Array.isArray(object.effects) ? object.effects : []).filter((effect) => effect && this.isVisible(effect.visible)); let blurRadius = 0;
      for (const effect of effects) { const definition = this.materialFor(effect.file); if (definition.replacementkey !== 'blur_precise') throw new Error(`Unsupported text effect: ${definition.replacementkey || effect.file}`); const values = effect.passes?.[0]?.constantshadervalues?.scale; const scale = Number(String(values || '').trim().split(/\s+/)[0]); if (!Number.isFinite(scale) || scale < 0.01 || scale > 2) throw new Error('Text blur scale is outside 0.01..2'); blurRadius = scale; }
      const program = await this.shaderFor('genericimage2'); const layer = { type: 'text', object, index, profile, family, canvas, context, texture, width, height, program, vertices: this.worldVertices(object, width, height), blurRadius, lastText: null, lastCheck: 0 };
      this.renderTextLayer(layer, new Date()); this.layers.push(layer); this.textLayers += 1;
    }

    renderTextLayer(layer, date) {
      const value = textRuntime.evaluate(layer.object.text, date); if (value == null) throw new Error('Text script is outside the verified subset');
      if (value === layer.lastText) return false;
      const { context: ctx, canvas, object, width, height } = layer; ctx.save(); ctx.clearRect(0, 0, width, height); ctx.imageSmoothingEnabled = true; ctx.filter = layer.blurRadius > 0 ? `blur(${layer.blurRadius}px)` : 'none';
      const points = Math.max(1, Number(object.pointsize) || 32); const padding = this.vec(object.padding, [32, 32]); const align = String(object.horizontalalign || 'center').toLowerCase(); const x = align === 'left' ? (padding[0] || 0) : align === 'right' ? width - (padding[0] || 0) : width / 2;
      ctx.font = `${points}px "${layer.family}"`; ctx.fillStyle = '#ffffff'; ctx.textAlign = align === 'left' || align === 'right' ? align : 'center'; ctx.textBaseline = 'middle';
      const lines = String(value).split('\n'); const lineHeight = points * 1.16; const startY = height / 2 - (lines.length - 1) * lineHeight / 2; for (let i = 0; i < lines.length; i += 1) ctx.fillText(lines[i], x, startY + i * lineHeight);
      ctx.restore(); const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, layer.texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      layer.lastText = value; this.textUpdates += 1; return true;
    }

    updateTextLayer(layer, now) {
      if (now - layer.lastCheck < 200) return; layer.lastCheck = now; try { this.renderTextLayer(layer, new Date()); } catch (error) { this.lastError = String(error?.message || error); }
    }

    drawTextLayer(layer, now) {
      this.updateTextLayer(layer, now); const gl = this.gl; const program = layer.program; const color = this.vec(layer.object.color, [1, 1, 1]); const alpha = (Number.isFinite(Number(layer.object.alpha)) ? Number(layer.object.alpha) : 1) * (Number.isFinite(Number(layer.object.brightness)) ? Number(layer.object.brightness) : 1);
      gl.useProgram(program.program); if (!this.vertexBuffer) this.vertexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(layer.vertices), gl.DYNAMIC_DRAW);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, layer.texture); gl.uniform1i(program.uTexture, 0); gl.uniform4f(program.uColor, color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, 1); gl.uniform1f(program.uAlpha, alpha); gl.uniform1f(program.uFeather, 0); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    async prepareShapeLayer(object, index) {
      if (object.shape !== 'quad') throw new Error(`Shape primitive ${object.shape} is not implemented`);
      const effects = (Array.isArray(object.effects) ? object.effects : []).filter((effect) => effect && this.isVisible(effect.visible));
      if (!effects.length) throw new Error('Quad shape has no direct-draw effect');
      const ortho = this.general.orthogonalprojection || {}; const width = Number(ortho.width) || this.canvas.width; const height = Number(ortho.height) || this.canvas.height;
      const effectPasses = await this.prepareEffects(object, effects);
      if (!effectPasses.length || effectPasses.some((effect) => effect.label !== 'lightshafts' || Number(effect.combos.DIRECTDRAW) !== 1)) throw new Error('Quad shape requires verified direct-draw lightshafts');
      this.layers.push({ type: 'shape', object, index, width, height, effects: effectPasses, vertices: this.worldVertices(object, width, height) });
    }

    number(value, fallback = 0) { const number = Number(value); return Number.isFinite(number) ? number : fallback; }

    randomBetween(rng, min, max) { return min + (max - min) * rng(); }

    randomVector(rng, minValue, maxValue, fallback = 1) {
      const high = this.vec(maxValue, []); const low = this.vec(minValue, []);
      if (!high.length) return [fallback, fallback, fallback];
      return [0, 1, 2].map((axis) => { const hi = high[axis] ?? high[0] ?? fallback; const lo = low[axis] ?? low[0] ?? (axis >= high.length ? hi : 0); return this.randomBetween(rng, lo, hi); });
    }

    seedFor(value) { let seed = (Number(value) || 2166136261) >>> 0; return () => { seed += 0x6D2B79F5; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

    async prepareParticleLayer(object, index) {
      if (typeof object.particle !== 'string') throw new Error('Particle layer has no system reference');
      const definition = this.materialFor(object.particle); const material = this.materialFor(definition.material);
      const pass = (material.passes || []).find((item) => !item.target && !item.source && item.shader === 'genericparticle') || (material.passes || [])[0];
      if (!pass) throw new Error(`Particle material has no pass: ${definition.material}`);
      const textureName = Array.isArray(pass.textures) ? pass.textures[0] : null; if (!textureName) throw new Error(`Particle material has no texture: ${definition.material}`);
      const texture = await this.texture(textureName); const program = await this.shaderFor(pass.shader || 'genericparticle');
      const renderers = (Array.isArray(definition.renderer) ? definition.renderer : []).map((item) => item.name).filter(Boolean);
      const withSprite = !renderers.length || renderers.includes('sprite');
      const ropeRenderer = Array.isArray(definition.renderer) && definition.renderer.length === 1 && definition.renderer[0]?.name === 'ropetrail' ? definition.renderer[0] : null;
      const ropeLength = Number(ropeRenderer?.length); const initNames = new Set((definition.initializer || []).map((item) => item.name)); const operatorNames = new Set((definition.operator || []).map((item) => item.name)); const emitterNames = new Set((definition.emitter || []).map((item) => item.name));
      const withRope = Boolean(ropeRenderer) && pass.shader === 'genericparticle' && Number.isFinite(ropeLength) && ropeLength >= 0.05 && ropeLength <= 5 && Number(definition.maxcount) >= 1 && Number(definition.maxcount) <= 32 && Number(definition.starttime || 0) <= 12 && [...initNames].every((name) => ['lifetimerandom', 'sizerandom', 'velocityrandom', 'colorrandom'].includes(name)) && [...operatorNames].every((name) => ['movement', 'alphafade'].includes(name)) && [...emitterNames].every((name) => ['boxrandom', 'sphererandom'].includes(name));
      const layer = {
        type: 'particle', object, index, definition, pass, texture, program, particles: [], accumulator: 0,
        rng: this.seedFor((Number(object.id) || 1) * 2654435761 + index * 97), lastTime: 0, simTime: 0,
        maxCount: Math.max(0, Math.min(20000, Math.trunc(this.number(definition.maxcount, 0)))),
        initializers: new Map(), operators: new Map(), operatorLists: new Map(), emitters: [], renderer: withRope ? 'ropetrail' : withSprite ? 'sprite' : 'unsupported', trailLength: withRope ? ropeLength : 0, unsupportedRenderers: renderers.filter((name) => name !== 'sprite' && !(withRope && name === 'ropetrail')),
      };
      for (const item of definition.initializer || []) layer.initializers.set(item.name, item);
      for (const item of definition.operator || []) { layer.operators.set(item.name, item); if (item.name === 'sizechange' || item.name === 'colorchange') { const list = layer.operatorLists.get(item.name) || []; list.push(item); layer.operatorLists.set(item.name, list); } }
      for (const item of definition.emitter || []) layer.emitters.push({ ...item, accumulator: 0, rate: Math.max(0, this.number(item.rate, 0)) });
      if (!withSprite && !withRope) {
        // Rope/trail renderers are tracked explicitly until their spring
        // integration is available. The rest of the scene remains usable.
        this.unsupportedRenderers = this.unsupportedRenderers || []; this.unsupportedRenderers.push({ object: object.name || index, systems: renderers });
        return;
      }
      const warmup = Math.max(0, Math.min(30, this.number(definition.starttime, 0)));
      const dt = 1 / 30; const steps = Math.ceil(warmup / dt);
      for (let step = 0; step < steps; step += 1) { this.emitParticles(layer, dt); this.stepParticles(layer, dt); layer.simTime += dt; }
      this.particleLayers.push(layer);
    }

    particleEmitterPosition(layer, emitter, rng) {
      const origin = this.vec(emitter.origin, [0, 0, 0]); const directions = this.vec(emitter.directions, [1, 1, 1]);
      if (emitter.name === 'boxrandom') {
        const low = this.vec(emitter.distancemin, [0, 0, 0]); const high = this.vec(emitter.distancemax, [0, 0, 0]);
        return [0, 1, 2].map((axis) => (origin[axis] || 0) + this.randomBetween(rng, low[axis] ?? 0, high[axis] ?? low[axis] ?? 0));
      }
      const minimum = this.number(emitter.distancemin, 0); const maximum = this.number(emitter.distancemax, minimum); let x; let y; let z; let length;
      do { x = rng() * 2 - 1; y = rng() * 2 - 1; z = rng() * 2 - 1; length = Math.sqrt(x * x + y * y + z * z); } while (length > 1 || length < 0.0001);
      const radius = this.randomBetween(rng, minimum, maximum); const scale = radius / Math.max(length, 1e-6);
      return [(origin[0] || 0) + x * (directions[0] ?? 1) * (length > 1 ? 1 : length) * (radius ? radius / Math.max(length, 1e-6) : 0), (origin[1] || 0) + y * (directions[1] ?? 1) * length * (radius ? radius / Math.max(length, 1e-6) : 0), (origin[2] || 0) + z * (directions[2] ?? 1) * length * (radius ? radius / Math.max(length, 1e-6) : 0)];
    }

    spawnParticle(layer, emitter) {
      const rng = layer.rng; const init = layer.initializers; const p = {};
      const life = init.get('lifetimerandom'); p.life = Math.max(0.05, this.randomBetween(rng, this.number(life?.min, 8), this.number(life?.max, life?.min ?? 16))); p.age = 0;
      const size = init.get('sizerandom'); const sizeLow = this.number(size?.min, 32); const sizeHigh = this.number(size?.max, sizeLow); let sample = this.randomBetween(rng, sizeLow, sizeHigh); const exponent = this.number(size?.exponent, 1); if (exponent > 0 && exponent !== 1) sample = sizeLow + (sizeHigh - sizeLow) * Math.pow(rng(), exponent); p.size = Math.max(0, sample);
      const position = this.particleEmitterPosition(layer, emitter, rng); p.x = position[0]; p.y = position[1]; p.z = position[2];
      const velocity = init.get('velocityrandom'); const v = this.randomVector(rng, velocity?.min, velocity?.max, 0); p.vx = v[0]; p.vy = v[1]; p.vz = v[2];
      const rotation = init.get('rotationrandom'); let angle = 0; if (rotation) { const r = this.randomVector(rng, rotation.min, rotation.max, 0); angle = r.length > 1 ? r[2] : r[0]; } p.rotation = angle;
      const angular = init.get('angularvelocityrandom'); let spin = 0; if (angular) { const r = this.randomVector(rng, angular.min, angular.max, 0); spin = r.length > 1 ? r[2] : r[0]; if (Math.abs(spin) > 7) spin *= Math.PI / 180; } p.spin = spin;
      const color = init.get('colorrandom'); const low = this.vec(color?.min, [255, 255, 255]); const high = this.vec(color?.max, [255, 255, 255]); p.r = this.randomBetween(rng, low[0] ?? 255, high[0] ?? 255) / 255; p.g = this.randomBetween(rng, low[1] ?? 255, high[1] ?? 255) / 255; p.b = this.randomBetween(rng, low[2] ?? 255, high[2] ?? 255) / 255;
      const alpha = init.get('alpharandom'); p.alpha = alpha ? this.randomBetween(rng, this.number(alpha.min, 1), this.number(alpha.max, alpha.min ?? 1)) : 1;
      const turbulent = init.get('turbulentvelocityrandom'); p.turbAmp = turbulent ? this.randomBetween(rng, this.number(turbulent.speedmin, 0), this.number(turbulent.speedmax, turbulent.speedmin ?? 0)) : 0; p.turbScale = this.number(turbulent?.scale, 0.5); p.phase = rng() * Math.PI * 2; p.phase2 = rng() * Math.PI * 2 + 1.7; p.phase3 = rng() * Math.PI * 2 + 3.1;
      p.frequencyAlpha = rng() * Math.PI * 2; p.frequencySize = rng() * Math.PI * 2; p.frequencyPosition = rng() * Math.PI * 2; p.scaleOsc = rng(); p.scalePos = rng(); p.scaleSize = rng();
      if (layer.renderer === 'ropetrail') p.trail = [{ x: p.x, y: p.y, time: layer.simTime, age: p.age }];
      layer.particles.push(p);
    }

    emitParticles(layer, dt) {
      if (!layer.active) layer.active = [];
      for (const emitter of layer.emitters) {
        emitter.accumulator += emitter.rate * dt;
        let guard = 0;
        while (emitter.accumulator >= 1 && layer.particles.length < layer.maxCount && guard < 500) { emitter.accumulator -= 1; this.spawnParticle(layer, emitter); guard += 1; }
        if (layer.particles.length >= layer.maxCount) emitter.accumulator = Math.min(emitter.accumulator, 1);
      }
    }

    stepParticles(layer, dt) {
      const ops = layer.operators; const movement = ops.get('movement'); const gravity = this.vec(movement?.gravity, [0, 0, 0]); const angular = ops.get('angularmovement'); const force = this.vec(angular?.force, [0, 0, 0]);
      const turbulence = ops.get('turbulence'); const mask = this.vec(turbulence?.mask, [1, 1, 1]); const time = layer.simTime;
      let write = 0; const particles = layer.particles;
      for (let read = 0; read < particles.length; read += 1) {
        const p = particles[read]; p.age += dt; if (p.age >= p.life) continue;
        p.vx += (gravity[0] || 0) * dt; p.vy += (gravity[1] || 0) * dt; p.vz += (gravity[2] || 0) * dt; p.spin += (force[2] || 0) * dt;
        if (p.turbAmp) { const wave = Math.sin(time * (0.7 + p.turbScale) + p.phase) * p.turbAmp; const wave2 = Math.cos(time * (0.43 + p.turbScale * 0.6) + p.phase2) * p.turbAmp; p.vx += wave * 0.035 * dt; p.vy += wave2 * 0.035 * dt; }
        if (turbulence) { const amplitude = this.randomBetween(() => 0.5, this.number(turbulence.speedmin, 20), this.number(turbulence.speedmax, turbulence.speedmin ?? 40)); const frequency = this.number(turbulence.scale, 0.01) * 12; p.vx += Math.sin(time * frequency + p.phase) * amplitude * (mask[0] ?? 1) * dt; p.vy += Math.cos(time * frequency + p.phase2) * amplitude * (mask[1] ?? 1) * dt; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rotation += p.spin * dt;
        if (layer.renderer === 'ropetrail') { const nextTime = layer.simTime + dt; if (!Array.isArray(p.trail)) p.trail = []; p.trail.push({ x: p.x, y: p.y, time: nextTime, age: p.age }); while (p.trail.length > 2 && nextTime - p.trail[0].time > layer.trailLength) p.trail.shift(); if (p.trail.length > 181) p.trail.splice(0, p.trail.length - 180); }
        particles[write] = p; write += 1;
      }
      particles.length = write; layer.simTime += dt;
    }

    particleAlpha(layer, p) {
      let alpha = p.alpha; const ops = layer.operators;
      const fade = ops.get('alphafade'); if (fade && particleMath) alpha *= particleMath.alphaFade(p.age, p.life, fade);
      const oscillate = ops.get('oscillatealpha'); if (oscillate) { const frequency = this.randomBetween(() => p.scaleOsc, this.number(oscillate.frequencymin, 0.5), this.number(oscillate.frequencymax, oscillate.frequencymin ?? 1.2)); const wave = 0.5 + 0.5 * Math.sin(layer.simTime * Math.PI * 2 * frequency + p.frequencyAlpha); alpha *= this.randomBetween(() => wave, this.number(oscillate.scalemin, 0.7), this.number(oscillate.scalemax, 1)); }
      return Math.max(0, Math.min(1, alpha));
    }

    particleSize(layer, p) {
      let factor = 1; const ops = layer.operators; const fraction = Math.min(1, Math.max(0, p.age / Math.max(0.0001, p.life)));
      for (const change of layer.operatorLists?.get('sizechange') || []) factor *= Math.max(0, particleMath.ramp(fraction, change.starttime, change.endtime, this.number(change.startvalue, 1), this.number(change.endvalue, 0)));
      const osc = ops.get('oscillatesize'); if (osc) { const frequency = this.randomBetween(() => p.scaleSize, this.number(osc.frequencymin, 0.5), this.number(osc.frequencymax, osc.frequencymin ?? 1)); const mix = 0.5 + 0.5 * Math.sin(layer.simTime * Math.PI * 2 * frequency + p.frequencySize); factor *= this.number(osc.scalemin, 1) * (1 - mix) + this.number(osc.scalemax, 1) * mix; }
      return p.size * factor;
    }

    particleColor(layer, p) {
      let r = p.r; let g = p.g; let b = p.b; const fraction = Math.min(1, Math.max(0, p.age / Math.max(0.0001, p.life)));
      for (const change of layer.operatorLists?.get('colorchange') || []) { const from = this.vec(change.startvalue, [1, 1, 1]); const to = this.vec(change.endvalue, [0, 0, 0]); r *= Math.max(0, particleMath.ramp(fraction, change.starttime, change.endtime, from[0] ?? 1, to[0] ?? 0)); g *= Math.max(0, particleMath.ramp(fraction, change.starttime, change.endtime, from[1] ?? 1, to[1] ?? 0)); b *= Math.max(0, particleMath.ramp(fraction, change.starttime, change.endtime, from[2] ?? 1, to[2] ?? 0)); }
      return [r, g, b];
    }

    drawParticleLayer(layer, time) {
      const gl = this.gl; const object = layer.object; const matrix = this.worldMatrix(object); const fitMode = this.effectiveFit();
      const override = object.instanceoverride || {}; const tint = this.vec(override.color || override.colorn || object.color, [1, 1, 1]); const opacity = this.number(override.alpha ?? object.alpha, 1);
      const data = new Float32Array(layer.particles.length * 48); let offset = 0; const oscillatePosition = layer.operators.get('oscillateposition');
      const aspect = layer.texture.width && layer.texture.height ? layer.texture.width / layer.texture.height : 1;
      for (const p of layer.particles) {
        let localX = p.x; let localY = p.y;
        if (oscillatePosition) { const f = this.randomBetween(() => p.scaleOsc, this.number(oscillatePosition.frequencymin, 0.3), this.number(oscillatePosition.frequencymax, oscillatePosition.frequencymin ?? 0.8)); const amplitude = this.randomBetween(() => p.scalePos, this.number(oscillatePosition.scalemin, 0), this.number(oscillatePosition.scalemax, oscillatePosition.scalemin ?? 10)); localX += Math.sin(layer.simTime * Math.PI * 2 * f + p.phase) * amplitude; localY += Math.cos(layer.simTime * Math.PI * 2 * f + p.phase2) * amplitude; }
        const size = this.particleSize(layer, p); const halfX = size * (aspect > 1 ? aspect : 1) * 0.5; const halfY = size * (aspect < 1 ? 1 / aspect : 1) * 0.5;
        const c = Math.cos(p.rotation); const s = Math.sin(p.rotation); const color = this.particleColor(layer, p); const alpha = this.particleAlpha(layer, p) * opacity; const cr = color[0] * (tint[0] ?? 1); const cg = color[1] * (tint[1] ?? 1); const cb = color[2] * (tint[2] ?? 1);
        const corner = (dx, dy, u, v) => {
          const lx = localX + dx * c * halfX - dy * s * halfY; const ly = localY + dx * s * halfX + dy * c * halfY;
          const world = this.transformPoint(matrix, lx, ly); const projected = this.projectWorld(world[0], world[1], fitMode);
          data.set([projected[0], projected[1], u, v, cr, cg, cb, alpha], offset); offset += 8;
        };
        corner(-1, -1, 0, 1); corner(1, -1, 1, 1); corner(-1, 1, 0, 0); corner(-1, 1, 0, 0); corner(1, -1, 1, 1); corner(1, 1, 1, 0);
      }
      if (!offset) return; gl.useProgram(layer.program.program); if (!this.particleBuffer) this.particleBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, offset), gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 8); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, layer.texture.texture); gl.uniform1i(layer.program.uTexture, 0); gl.enable(gl.BLEND); if (layer.pass.blending === 'additive') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, offset / 8); layer.renderedSegments = offset / 48; layer.renderedVertices = offset / 8; layer.renderedFrames = (layer.renderedFrames || 0) + 1; gl.disableVertexAttribArray(2);
    }

    drawRopeTrailLayer(layer) {
      const gl = this.gl; const object = layer.object; const matrix = this.worldMatrix(object); const fitMode = this.effectiveFit(); const override = object.instanceoverride || {}; const tint = this.vec(override.color || override.colorn || object.color, [1, 1, 1]); const opacity = this.number(override.alpha ?? object.alpha, 1); const now = layer.simTime;
      const histories = []; let segments = 0;
      for (const p of layer.particles) { const points = (p.trail || []).filter((point) => now - point.time <= layer.trailLength + 0.0001); if (points.length < 2) continue; histories.push({ p, points }); segments += points.length - 1; }
      if (!segments) return; const data = new Float32Array(segments * 6 * 8); let offset = 0;
      for (const { p, points } of histories) {
        const width = Math.max(0.5, this.particleSize(layer, p)); const color = this.particleColor(layer, p); const baseAlpha = this.particleAlpha(layer, p) * opacity; const cr = color[0] * (tint[0] ?? 1); const cg = color[1] * (tint[1] ?? 1); const cb = color[2] * (tint[2] ?? 1); const half = width * 0.5;
        const emit = (point, nx, ny, u, side) => { const localX = point.x + nx * half * side; const localY = point.y + ny * half * side; const world = this.transformPoint(matrix, localX, localY); const projected = this.projectWorld(world[0], world[1], fitMode); const tail = Math.max(0, Math.min(1, 1 - (now - point.time) / Math.max(0.0001, layer.trailLength))); const alpha = Math.max(0, Math.min(1, baseAlpha * tail)); data.set([projected[0], projected[1], u, side < 0 ? 0 : 1, cr, cg, cb, alpha], offset); offset += 8; };
        for (let i = 0; i < points.length - 1; i += 1) {
          const a = points[i]; const b = points[i + 1]; const dx = b.x - a.x; const dy = b.y - a.y; const length = Math.hypot(dx, dy); if (length < 0.0001) continue; const nx = -dy / length; const ny = dx / length; const ua = i / Math.max(1, points.length - 1); const ub = (i + 1) / Math.max(1, points.length - 1);
          emit(a, nx, ny, ua, -1); emit(a, nx, ny, ua, 1); emit(b, nx, ny, ub, -1); emit(a, nx, ny, ua, 1); emit(b, nx, ny, ub, 1); emit(b, nx, ny, ub, -1);
        }
      }
      if (!offset) return; gl.useProgram(layer.program.program); if (!this.particleBuffer) this.particleBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, offset), gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 8); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, layer.texture.texture); gl.uniform1i(layer.program.uTexture, 0); gl.enable(gl.BLEND); if (layer.pass.blending === 'additive') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, offset / 8); layer.renderedSegments = offset / 48; layer.renderedVertices = offset / 8; layer.renderedFrames = (layer.renderedFrames || 0) + 1; gl.disableVertexAttribArray(2);
    }

    createRenderTarget(width, height, format = 'rgba8888') {
      const gl = this.gl; const channels = format === 'r8' ? [gl.R8, gl.RED] : format === 'rg88' ? [gl.RG8, gl.RG] : [gl.RGBA8, gl.RGBA]; const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, channels[0], width, height, 0, channels[1], gl.UNSIGNED_BYTE, null);
      const framebuffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0); const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (status !== gl.FRAMEBUFFER_COMPLETE) { gl.deleteFramebuffer(framebuffer); gl.deleteTexture(texture); throw new Error(`Scene effect framebuffer is incomplete: 0x${status.toString(16)}`); }
      try { this.trackTexture(texture, width * height * (format === 'r8' ? 1 : format === 'rg88' ? 2 : 4), `render-target-${format}`); } catch (error) { try { gl.deleteFramebuffer(framebuffer); } catch {} throw error; }
      const target = { texture, framebuffer, width, height, format }; this.renderTargets.add(target); return target;
    }

    deleteRenderTarget(target) { if (!target) return; try { this.gl.deleteFramebuffer(target.framebuffer); this.releaseTexture(target.texture); } catch {} this.renderTargets.delete(target); }

    ensureRenderTargets(layer, width, height) {
      if (layer.targets && layer.targets[0].width === width && layer.targets[0].height === height) return;
      if (layer.targets) for (const target of layer.targets) this.deleteRenderTarget(target);
      layer.targets = [this.createRenderTarget(width, height), this.createRenderTarget(width, height)];
    }

    ensureNamedTarget(layer, effect, name, canvasWidth, canvasHeight) {
      const definition = effect.fboDefinitions.find((item) => item.name === name); if (!definition) throw new Error(`effect ${effect.label} did not declare render target ${name}`);
      if (!layer.namedTargets) layer.namedTargets = new Map(); const key = `${effect.namespace}:${name}`; const canvasSignature = `${canvasWidth}x${canvasHeight}`;
      let width; let height;
      if (Number(definition.width) > 0 && Number(definition.height) > 0) { width = Math.max(1, Math.round(Number(definition.width))); height = Math.max(1, Math.round(Number(definition.height))); }
      else if (Number(definition.scale) > 0) { width = Math.max(1, Math.round(canvasWidth / Number(definition.scale))); height = Math.max(1, Math.round(canvasHeight / Number(definition.scale))); }
      else if (Number(definition.fit) > 0) { const fit = Number(definition.fit); if (canvasWidth >= canvasHeight) { width = fit; height = Math.max(1, Math.round(fit * canvasHeight / canvasWidth)); } else { height = fit; width = Math.max(1, Math.round(fit * canvasWidth / canvasHeight)); } }
      else { width = canvasWidth; height = canvasHeight; }
      const format = String(definition.format || 'rgba8888'); const signature = `${canvasSignature}:${width}x${height}:${format}`; const existing = layer.namedTargets.get(key);
      if (existing?.layerSignature === signature) return existing;
      if (existing) this.deleteRenderTarget(existing); const target = this.createRenderTarget(width, height, format); target.layerSignature = signature; layer.namedTargets.set(key, target); return target;
    }

    boundTexture(effect, slot, previous, layer) {
      const source = effect.samplers.get(slot); if (!source) throw new Error(`effect ${effect.label}/${effect.shaderName} has no texture for g_Texture${slot}`);
      if (source.kind === 'previous') return previous;
      if (source.kind === 'fbo') { const target = layer.namedTargets?.get(`${source.namespace}:${source.name}`); if (!target) throw new Error(`effect ${effect.label} render target ${source.name} is not allocated`); return target; }
      return source.texture;
    }

    constantValue(effect, definition, name) {
      const constants = effect.constants || {}; const metadata = definition?.metadata || {}; const candidates = [metadata.material, name, name.toLowerCase(), name.replace(/^g_/, '').toLowerCase()].filter(Boolean);
      for (const key of candidates) { if (!Object.hasOwn(constants, key)) continue; const value = constants[key]; return value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, 'value') ? value.value : value; }
      return metadata.default;
    }

    setNumericUniform(location, type, value) {
      const gl = this.gl; const raw = Array.isArray(value) ? value : typeof value === 'number' ? [value] : String(value ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number); const n = raw.map((item) => Number.isFinite(Number(item)) ? Number(item) : 0);
      if (type === 'float') gl.uniform1f(location, n[0] || 0); else if (type === 'int') gl.uniform1i(location, Math.trunc(n[0] || 0)); else if (type === 'bool') gl.uniform1i(location, n[0] ? 1 : 0);
      else if (type === 'vec2') gl.uniform2f(location, n[0] || 0, n[1] || 0); else if (type === 'vec3') gl.uniform3f(location, n[0] || 0, n[1] || 0, n[2] || 0); else if (type === 'vec4') gl.uniform4f(location, n[0] || 0, n[1] || 0, n[2] || 0, n[3] || 0);
    }

    setEffectUniforms(effect, previous, width, height, time, layer, frameDelta = this.frameDelta) {
      const gl = this.gl;
      const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const pointer = this.pointer || { x: 0.5, y: 0.5, lastX: 0.5, lastY: 0.5, held: false, pressed: false };
      for (const [name, location] of effect.program.uniforms) {
        const definition = effect.uniforms[name]; const textureMatch = /^g_Texture(\d+)$/.exec(name);
        if (textureMatch) { const slot = Number(textureMatch[1]); const bound = this.boundTexture(effect, slot, previous, layer); gl.activeTexture(gl.TEXTURE0 + slot); gl.bindTexture(gl.TEXTURE_2D, bound.texture); gl.uniform1i(location, slot); continue; }
        const resolutionMatch = /^g_Texture(\d+)Resolution$/.exec(name);
        if (resolutionMatch) { const slot = Number(resolutionMatch[1]); const source = effect.samplers.has(slot) ? this.boundTexture(effect, slot, previous, layer) : { width: 1, height: 1 }; const w = source?.width || width; const h = source?.height || height; gl.uniform4f(location, w, h, 1 / Math.max(1, w), 1 / Math.max(1, h)); continue; }
        const texelMatch = /^g_Texture(\d+)Texel$/.exec(name);
        if (texelMatch) { const slot = Number(texelMatch[1]); const source = effect.samplers.has(slot) ? this.boundTexture(effect, slot, previous, layer) : { width: 1, height: 1 }; const w = source?.width || width; const h = source?.height || height; gl.uniform4f(location, 1 / Math.max(1, w), 1 / Math.max(1, h), w, h); continue; }
        if (name === 'g_Time') { gl.uniform1f(location, time); continue; }
        if (name === 'g_Frametime') { gl.uniform1f(location, Math.max(0, Math.min(0.1, frameDelta || 0))); continue; }
        if (name === 'g_PointerPosition') { gl.uniform2f(location, pointer.x, pointer.y); continue; }
        if (name === 'g_PointerPositionLast') { gl.uniform2f(location, pointer.lastX, pointer.lastY); continue; }
        if (name === 'g_PointerState') { gl.uniform4f(location, pointer.held ? 1 : 0, pointer.held ? 1 : 0, pointer.pressed ? 1 : 0, 0); continue; }
        if (['g_ModelViewProjectionMatrix', 'g_EffectTextureProjectionMatrixInverse', 'g_EffectTextureProjectionMatrix'].includes(name)) { gl.uniformMatrix4fv(location, false, identity); continue; }
        if (name === 'g_TexelSize') { gl.uniform2f(location, 1 / Math.max(1, width), 1 / Math.max(1, height)); continue; }
        if (name === 'g_TexelSizeHalf') { gl.uniform2f(location, 0.5 / Math.max(1, width), 0.5 / Math.max(1, height)); continue; }
        if (name === 'g_Screen') { gl.uniform3f(location, width, height, width / Math.max(1, height)); continue; }
        if (name === 'g_Alpha') { gl.uniform1f(location, 1); continue; }
        if (name === 'g_Color') { gl.uniform3f(location, 1, 1, 1); continue; }
        if (name === 'g_Color4') { gl.uniform4f(location, 1, 1, 1, 1); continue; }
        if (!definition) throw new Error(`effect ${effect.label} uses unrecognized uniform ${name}`);
        const value = this.constantValue(effect, definition, name); if (value === undefined) throw new Error(`effect ${effect.label} uniform ${name} has no value`);
        this.setNumericUniform(location, definition.type, value);
      }
    }

    drawShapeLayer(layer, time) {
      const gl = this.gl; const width = this.canvas.width; const height = this.canvas.height;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false);
      if (!this.vertexBuffer) this.vertexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(layer.vertices), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.enable(gl.BLEND);
      for (const effect of layer.effects) {
        for (const target of effect.fboDefinitions) this.ensureNamedTarget(layer, effect, target.name, width, height);
        gl.useProgram(effect.program.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
        // Light-shaft shaders already multiply emitted light by coverage, so
        // their RGB is premultiplied.  ONE preserves authored intensity while
        // still compositing over the layers underneath.
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.setEffectUniforms(effect, null, width, height, time, layer); gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      return layer.effects.length;
    }

    drawEffectChainLayer(layer, time) {
      const gl = this.gl; const width = this.canvas.width; const height = this.canvas.height; this.ensureRenderTargets(layer, width, height); const [first, second] = layer.targets;
      gl.bindFramebuffer(gl.FRAMEBUFFER, first.framebuffer); gl.viewport(0, 0, width, height); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      if (!this.vertexBuffer) this.vertexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      const tint = this.vec(layer.object.color, [1, 1, 1]); const alpha = (Number.isFinite(Number(layer.object.alpha)) ? Number(layer.object.alpha) : 1) * (Number.isFinite(Number(layer.object.brightness)) ? Number(layer.object.brightness) : 1);
      for (let passIndex = 0; passIndex < layer.passes.length; passIndex += 1) {
        const item = layer.passes[passIndex]; gl.useProgram(item.program.program); const vertices = new Float32Array(item.vertices.length); for (let index = 0; index < item.vertices.length; index += 4) { vertices[index] = item.vertices[index]; vertices[index + 1] = -item.vertices[index + 1]; vertices[index + 2] = item.vertices[index + 2]; vertices[index + 3] = item.vertices[index + 3]; }
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW); if (item.texture.animated) this.updateAnimatedFrame(item.texture, time); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, item.texture.texture); gl.uniform1i(item.program.uTexture, 0); gl.uniform4f(item.program.uColor, tint[0] ?? 1, tint[1] ?? 1, tint[2] ?? 1, 1); gl.uniform1f(item.program.uAlpha, alpha); gl.uniform1f(item.program.uFeather, this.ambientTargets ? 0.055 : 0);
        if (passIndex > 0) { const blending = item.pass.blending; gl.enable(gl.BLEND); if (blending === 'additive') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
      const effectVertices = new Float32Array([-1, -1, 0, 0, 0, 1, -1, 0, 1, 0, -1, 1, 0, 0, 1, -1, 1, 0, 0, 1, 1, 1, 0, 1, 1, 1, -1, 0, 1, 0]);
      if (!this.effectBuffer) this.effectBuffer = gl.createBuffer(); let previous = first;
      const persistentPointer = layer.effects.some((effect) => effect.label === 'cursorripple' && effect.output);
      let pointerTick = true; let pointerDelta = this.frameDelta;
      if (persistentPointer) {
        if (layer.pointerSampledAt === undefined) { layer.pointerSampledAt = time; pointerDelta = 0; }
        else {
          const elapsed = Math.max(0, time - layer.pointerSampledAt);
          const steps = Math.floor((elapsed + 0.0001) / POINTER_SAMPLE_SECONDS);
          if (steps > 0) { layer.pointerSampledAt += steps * POINTER_SAMPLE_SECONDS; pointerDelta = Math.min(0.1, steps * POINTER_SAMPLE_SECONDS); }
          else pointerTick = false;
        }
      }
      if (persistentPointer) { layer.pointerRenderFrames = (layer.pointerRenderFrames || 0) + 1; if (pointerTick) layer.pointerTicks = (layer.pointerTicks || 0) + 1; }
      for (const effect of layer.effects) {
        const simulationPass = effect.label === 'cursorripple' && Boolean(effect.output);
        if (simulationPass && !pointerTick) continue;
        for (const target of effect.fboDefinitions) this.ensureNamedTarget(layer, effect, target.name, width, height);
        const destination = effect.output ? layer.namedTargets.get(`${effect.namespace}:${effect.output}`) : (previous === first ? second : first); gl.bindFramebuffer(gl.FRAMEBUFFER, destination.framebuffer); gl.viewport(0, 0, destination.width, destination.height); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(effect.program.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.effectBuffer); gl.bufferData(gl.ARRAY_BUFFER, effectVertices, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
        this.setEffectUniforms(effect, previous, width, height, time, layer, simulationPass ? pointerDelta : this.frameDelta); gl.drawArrays(gl.TRIANGLES, 0, 6); if (!effect.output) previous = destination;
      }
      if (persistentPointer && pointerTick) this.pointerConsumed = true;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); if (!this.presentProgram) this.presentProgram = this.buildBaseProgram('present'); const present = this.presentProgram; gl.useProgram(present.program); if (!this.screenBuffer) { this.screenBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.screenBuffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, -1, 1, 0, 0, 1, -1, 1, 1, 1, 1, 1, 0]), gl.STATIC_DRAW); } gl.bindBuffer(gl.ARRAY_BUFFER, this.screenBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, previous.texture); gl.uniform1i(present.uTexture, 0); gl.uniform4f(present.uColor, 1, 1, 1, 1); gl.uniform1f(present.uAlpha, 1); gl.enable(gl.BLEND); if (layer.passes[0].pass.blending === 'additive') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    drawPostprocessLayer(layer, time) {
      const gl = this.gl; const width = this.canvas.width; const height = this.canvas.height; this.ensureRenderTargets(layer, width, height); const [first, second] = layer.targets;
      if (!layer.snapshot || layer.snapshot.width !== width || layer.snapshot.height !== height) { this.deleteRenderTarget(layer.snapshot); layer.snapshot = this.createRenderTarget(width, height); }
      // Resolve the visible backbuffer into an engine-oriented texture.  A
      // flipped blit keeps logical v=0 at screen top, matching source textures.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, layer.snapshot.framebuffer); gl.readBuffer(gl.BACK); gl.drawBuffers([gl.COLOR_ATTACHMENT0]); gl.blitFramebuffer(0, 0, width, height, 0, height, width, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const effectVertices = new Float32Array([-1, -1, 0, 0, 0, 1, -1, 0, 1, 0, -1, 1, 0, 0, 1, -1, 1, 0, 0, 1, 1, 1, 0, 1, 1, 1, -1, 0, 1, 0]);
      if (!this.effectBuffer) this.effectBuffer = gl.createBuffer(); let previous = layer.snapshot;
      for (const effect of layer.effects) {
        for (const target of effect.fboDefinitions) this.ensureNamedTarget(layer, effect, target.name, width, height);
        const destination = effect.output ? layer.namedTargets.get(`${effect.namespace}:${effect.output}`) : (previous === first ? second : first); gl.bindFramebuffer(gl.FRAMEBUFFER, destination.framebuffer); gl.viewport(0, 0, destination.width, destination.height); gl.disable(gl.BLEND); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.useProgram(effect.program.program); gl.bindBuffer(gl.ARRAY_BUFFER, this.effectBuffer); gl.bufferData(gl.ARRAY_BUFFER, effectVertices, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
        this.setEffectUniforms(effect, previous, width, height, time, layer); gl.drawArrays(gl.TRIANGLES, 0, 6); if (!effect.output) previous = destination;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height); if (!this.presentProgram) this.presentProgram = this.buildBaseProgram('present'); const present = this.presentProgram; gl.useProgram(present.program); if (!this.screenBuffer) { this.screenBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.screenBuffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, -1, 1, 0, 0, 1, -1, 1, 1, 1, 1, 1, 0]), gl.STATIC_DRAW); } gl.bindBuffer(gl.ARRAY_BUFFER, this.screenBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, previous.texture); gl.uniform1i(present.uTexture, 0); gl.uniform4f(present.uColor, 1, 1, 1, 1); gl.uniform1f(present.uAlpha, 1); gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2); const w = Math.max(1, Math.round((this.canvas.clientWidth || window.innerWidth) * dpr)); const h = Math.max(1, Math.round((this.canvas.clientHeight || window.innerHeight) * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; for (const layer of this.layers) { if (layer.type === 'shape') layer.vertices = this.worldVertices(layer.object, layer.width, layer.height); else if (Array.isArray(layer.passes)) for (const item of layer.passes) if (item.width && item.height) item.vertices = this.worldVertices(layer.object, item.width, item.height); } }
      if (this.gl) this.gl.viewport(0, 0, w, h);
    }

    clearColor() { const c = this.vec(this.general.clearcolor, [0, 0, 0]); return [c[0] || 0, c[1] || 0, c[2] || 0, 1]; }

    draw(time) {
      const gl = this.gl; if (!gl) return;
      this.frameDelta = this.lastDrawnAt === null ? 0 : Math.max(0, Math.min(0.1, time - this.lastDrawnAt)); this.lastDrawnAt = time;
      this.pointerConsumed = false;
      const persistentPointer = this.layers.some((layer) => !layer.postprocess && layer.effects?.some((effect) => effect.label === 'cursorripple' && effect.output));
      this.resize(); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      for (const video of this.videos) { if (video.video.readyState >= 2) { gl.bindTexture(gl.TEXTURE_2D, video.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video.video); } }
      const bg = this.clearColor(); gl.clearColor(bg[0], bg[1], bg[2], 1); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.clear(gl.COLOR_BUFFER_BIT);
      const ambient = this.ensureAmbientBackdrop(this.canvas.width, this.canvas.height); if (ambient) this.drawAmbientBackdrop(ambient, this.canvas.width, this.canvas.height);
      let completed = 0; const issues = [...(this.prepareIssues || [])];
      for (const layer of this.layers) {
        if (layer.postprocess) { this.drawPostprocessLayer(layer, time); completed += 1 + layer.effects.length; continue; }
        if (layer.type === 'text') { this.drawTextLayer(layer, time * 1000 + this.started); completed += 1; continue; }
        if (layer.type === 'shape') { this.drawShapeLayer(layer, time); completed += 1 + layer.effects.length; continue; }
        if (layer.effects?.length) { this.drawEffectChainLayer(layer, time); completed += 1 + layer.effects.length; continue; }
        const a = this.vec(layer.object.color, [1, 1, 1]); const alpha = (Number.isFinite(Number(layer.object.alpha)) ? Number(layer.object.alpha) : 1) * (Number.isFinite(Number(layer.object.brightness)) ? Number(layer.object.brightness) : 1);
        for (const item of layer.passes) {
          const { pass, program, texture, vertices } = item;
          gl.useProgram(program.program); if (!this.vertexBuffer) this.vertexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
          if (texture.animated) this.updateAnimatedFrame(texture, time); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture.texture); gl.uniform1i(program.uTexture, 0); gl.uniform4f(program.uColor, a[0] ?? 1, a[1] ?? 1, a[2] ?? 1, 1); gl.uniform1f(program.uAlpha, alpha); gl.uniform1f(program.uFeather, this.ambientTargets ? 0.055 : 0);
          if (pass.blending === 'additive') { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); } else if (pass.blending === 'normal' || pass.blending === 'translucent' || pass.blending == null) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
          gl.drawArrays(gl.TRIANGLES, 0, 6); completed += 1;
        }
      }
      for (const layer of this.particleLayers) {
        const dt = Math.max(0, Math.min(0.1, time - layer.lastTime)); layer.lastTime = time;
        if (dt > 0) { this.emitParticles(layer, dt); this.stepParticles(layer, dt); }
        if (layer.renderer === 'ropetrail') this.drawRopeTrailLayer(layer); else this.drawParticleLayer(layer, time); completed += layer.particles.length;
      }
      for (const item of this.unsupportedRenderers || []) issues.push(`${item.object}: unsupported particle renderer ${item.systems.join('/')}`);
      this.totalFrames = completed; this.lastLayers = completed; this.issues = issues;
      if (!persistentPointer || this.pointerConsumed) { this.pointer.lastX = this.pointer.x; this.pointer.lastY = this.pointer.y; this.pointer.pressed = false; }
    }

    frame(now) {
      if (!this.alive || this.paused || this.overBudget || this.destroyed) return;
      if (document.hidden) {
        // Chromium stops rAF timers for occluded renderers. Keep a pending
        // callback so the same player resumes automatically when visible.
        this.lastFrame = now; this.lastDrawnAt = null; this.resetPointerSampling(); this.raf = requestAnimationFrame((time) => this.frame(time)); return;
      }
      // rAF follows the display (often 240 Hz). Draw on the first vsync at or
      // after the 60 Hz deadline so the authored scene clock remains smooth
      // while presentation stays inside the stability budget.
      if (this.nextFrameAt > 0 && now + 0.25 < this.nextFrameAt) { this.framesSkipped += 1; this.raf = requestAnimationFrame((callbackTime) => this.frame(callbackTime)); return; }
      let delta = now - this.lastFrame; if (delta > 250) { this.started += delta; const resumedAt = (now - this.started) / 1000; for (const layer of this.particleLayers) layer.lastTime = resumedAt; this.lastDrawnAt = null; this.resetPointerSampling(); delta = 0; }
      this.lastFrame = now; if (this.lastDrawAt > 0 && delta > 1.5 * this.expectedFrameMs()) this.droppedFrames += 1;
      const time = (now - this.started) / 1000; const cpuStarted = performance.now();
      try { this.draw(time); } catch (error) { this.lastError = String(error?.message || error); this.overBudget = true; this.issues = [...(this.issues || []), this.lastError]; return; }
      const cpuMs = Math.max(0, performance.now() - cpuStarted); this.cpuFrameMs = this.cpuFrameMs ? this.cpuFrameMs * 0.8 + cpuMs * 0.2 : cpuMs; this.maxCpuFrameMs = Math.max(this.maxCpuFrameMs, cpuMs);
      if (cpuMs > this.limits.frameBudgetMs) { this.slowFrames += 1; this.slowStreak += 1; } else this.slowStreak = 0;
      if (this.slowStreak >= this.limits.maxSlowFrames) {
        this.overBudget = true; this.lastError = `Frame CPU budget exceeded: ${cpuMs.toFixed(2)} ms > ${this.limits.frameBudgetMs.toFixed(2)} ms for ${this.slowStreak} frames`;
        this.issues = [...(this.issues || []), this.lastError]; return;
      }
      this.lastDrawAt = now; this.nextFrameAt = now + this.frameIntervalMs; this.drawnFrames = (this.drawnFrames || 0) + 1; this.totalDrawFrames += 1;
      if (now - this.tickAt >= 1000) { this.measuredFps = Math.round((this.drawnFrames || 0) * 10000 / (now - this.tickAt)) / 10; this.tickAt = now; this.drawnFrames = 0; }
      this.raf = requestAnimationFrame((callbackTime) => this.frame(callbackTime));
    }

    expectedFrameMs() { return this.frameIntervalMs; }
    pause() { this.paused = true; this.pauseStarted = performance.now(); this.lastDrawnAt = null; this.resetPointerSampling(); cancelAnimationFrame(this.raf); return this.status(); }
    resume() { if (!this.alive || !this.paused || this.destroyed) return this.status(); const now = performance.now(); this.started += now - (this.pauseStarted || now); for (const layer of this.particleLayers) layer.lastTime = 0; this.paused = false; this.lastFrame = now; this.nextFrameAt = 0; this.lastDrawAt = 0; this.lastDrawnAt = null; this.slowStreak = 0; this.overBudget = false; this.resetPointerSampling(); this.tickAt = now; this.drawnFrames = 0; this.raf = requestAnimationFrame((time) => this.frame(time)); return this.status(); }
    status() { return { version: '0.12.0', id: this.options.id || null, type: 'scene', mode: 'native-webgl2', fit: this.options.fit || 'cover', ambientBackdrop: Boolean(this.ambientTargets), paused: this.paused, hidden: document.hidden, width: this.canvas.width, height: this.canvas.height, readyState: this.readyState, measuredFps: this.measuredFps, drawnFrames: this.drawnFrames || 0, totalDrawFrames: this.totalDrawFrames, droppedFrames: this.droppedFrames, objects: this.scene?.objects?.length || 0, renderedLayers: this.lastLayers || 0, shapeLayers: this.layers.filter((layer) => layer.type === 'shape').length, textLayers: this.layers.filter((layer) => layer.type === 'text').length, textUpdates: this.textUpdates, textKinds: this.layers.filter((layer) => layer.type === 'text').map((layer) => layer.profile), particleFade: this.particleFadeStatus(), ropeTrails: this.particleLayers.filter((layer) => layer.renderer === 'ropetrail').length, ropeTrailParticles: this.particleLayers.filter((layer) => layer.renderer === 'ropetrail').reduce((sum, layer) => sum + layer.particles.length, 0), ropeTrailPoints: this.particleLayers.filter((layer) => layer.renderer === 'ropetrail').reduce((sum, layer) => sum + layer.particles.reduce((count, particle) => count + (particle.trail?.length || 0), 0), 0), ropeTrailSegments: this.particleLayers.filter((layer) => layer.renderer === 'ropetrail').reduce((sum, layer) => sum + (layer.renderedSegments || 0), 0), parentedLayers: [...this.transformCache.keys()].filter((object) => object.parent !== undefined && object.parent !== null).length, effects: { ...this.effectStats }, pointer: { x: this.pointer.x, y: this.pointer.y, held: this.pointer.held }, backend: 'livewall-scene-gl', quality: 'native-realtime', memory: this.memoryStatus(), governance: this.governanceStatus(), overBudget: this.overBudget, issues: this.issues || [], lastError: this.lastError }; }
    destroy() {
      if (this.destroyed) return; this.destroyed = true; this.alive = false; this.paused = true; this.detachPointer(); cancelAnimationFrame(this.raf);
      for (const item of this.videos) { try { item.video.pause(); } catch {} try { URL.revokeObjectURL(item.url); } catch {} }
      for (const p of this.programs.values()) Promise.resolve(p).then((x) => x?.program && this.gl?.deleteProgram(x.program)).catch(() => {});
      for (const program of this.effectPrograms) { try { this.gl?.deleteProgram(program.program); } catch {} }
      for (const target of [...this.renderTargets]) this.deleteRenderTarget(target);
      for (const t of this.textures.values()) Promise.resolve(t).then((x) => { if (x?.texture) this.releaseTexture(x.texture); }).catch(() => {});
      try { for (const face of this.fontFaces) document.fonts?.delete?.(face); } catch {} this.fontFaces = []; this.fonts.clear();
      try {
        if (this.presentProgram) this.gl?.deleteProgram(this.presentProgram.program); if (this.ambientProgram) this.gl?.deleteProgram(this.ambientProgram.program);
        if (this.vertexBuffer) this.gl?.deleteBuffer(this.vertexBuffer); if (this.particleBuffer) this.gl?.deleteBuffer(this.particleBuffer);
        if (this.effectBuffer) this.gl?.deleteBuffer(this.effectBuffer); if (this.ambientBuffer) this.gl?.deleteBuffer(this.ambientBuffer); if (this.ambientQuadBuffer) this.gl?.deleteBuffer(this.ambientQuadBuffer); if (this.screenBuffer) this.gl?.deleteBuffer(this.screenBuffer);
      } catch {}
      for (const texture of [...this.gpuAllocations.keys()]) this.releaseTexture(texture);
      this.ambientTargets = null; this.ambientSignature = null; this.ambientProgram = null; this.videos.clear(); this.textures.clear(); this.programs.clear(); this.effectPrograms.clear(); this.layers = []; this.particleLayers = []; this.gpuPressure = 'normal';
      try { this.onDestroy?.(); } catch {}
    }
  }

  const previous = window[KEY]; if (previous?.runtime) { try { previous.destroy?.(); } catch {} }
  const runtime = new SceneRuntime();
  window[KEY] = { runtime, SceneRuntime, parsePackage, parseTexture, lz4, build: '0.12.0-fade.1', destroy() { for (const player of runtime.players.values()) player.destroy(); runtime.players.clear(); runtime.library.clear(); runtime.uploads.clear(); runtime.libraryBytes = 0; if (window[KEY]?.runtime === runtime) delete window[KEY]; } };
  return { version: '0.12.0', installed: true, build: '0.12.0-fade.1' };
}
