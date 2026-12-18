/**
 * Original WebGL2 Wallpaper Engine scene runtime.
 *
 * The browser-side function is serialized by the controller. It intentionally
 * has no imports: all resources arrive as immutable bytes and are decoded in
 * the Codex renderer, where Chromium provides the GPU and image codecs.
 */
export function installSceneRuntime() {
  const KEY = '__CODEX_LIVEWALL_SCENE__';
  const GL = WebGL2RenderingContext;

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
      for (let i = 0; i < length; i += 1) out[d + i] = out[d - offset + i];
      d += length;
    }
    if (d !== outputLength) throw new Error(`LZ4 size mismatch: ${d} != ${outputLength}`);
    return out;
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
    if (!video && compression === 1) {
      pixels = lz4(packed, unpackedSize);
    }
    return { format, flags, declaredWidth, declaredHeight, width, height, freeImage, rawVersion, layout, video, compression, pixels };
  }

  class SceneRuntime {
    constructor() {
      this.library = new Map();
      this.players = new Map();
      this.uploads = new Map();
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
      this.library.set(key, { ...parsed, options });
      return { id: key, version: parsed.version, entries: parsed.entries.size, bytes: total };
    }

    discard(id) { return this.library.delete(String(id)); }

    async mount(id, canvas, options = {}) {
      const key = String(id); const pkg = this.library.get(key);
      if (!pkg) throw new Error(`Scene package ${id} is not loaded`);
      const player = new ScenePlayer(pkg, canvas, options);
      await player.init();
      this.players.get(key)?.destroy(); this.players.set(key, player);
      return player.status();
    }

    player(id) { return this.players.get(String(id)) || null; }
  }

  class ScenePlayer {
    constructor(pkg, canvas, options) {
      this.pkg = pkg; this.canvas = canvas; this.options = options;
      this.gl = null; this.alive = false; this.paused = false; this.raf = 0;
      this.started = 0; this.lastFrame = 0; this.measuredFps = 0; this.tickAt = 0; this.tickFrames = 0;
      this.totalFrames = 0; this.droppedFrames = 0; this.lastError = null; this.readyState = 0;
      this.textures = new Map(); this.programs = new Map(); this.layers = []; this.particleLayers = []; this.videos = new Set();
      this.width = 0; this.height = 0; this.lastReport = null;
    }

    entry(name) { return this.pkg.entries.get(name) || null; }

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
      await this.prepareLayers();
      this.resize();
      this.alive = true; this.paused = Boolean(this.options.startPaused); this.started = performance.now(); this.lastFrame = this.started; this.tickAt = this.started;
      this.draw(0);
      this.readyState = 4;
      if (!this.paused) this.raf = requestAnimationFrame((now) => this.frame(now));
      return this.status();
    }

    async prepareLayers() {
      const objects = Array.isArray(this.scene.objects) ? this.scene.objects : [];
      for (let index = 0; index < objects.length; index += 1) {
        const object = objects[index];
        if (object.visible === false) continue;
        if (object.image) {
          try { await this.prepareImageLayer(object, index); }
          catch (error) { this.options.onLayerError?.(String(error?.message || error), object.name || index); }
        } else if (object.particle) {
          try { await this.prepareParticleLayer(object, index); }
          catch (error) { this.options.onLayerError?.(String(error?.message || error), object.name || index); }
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
      const fs = this.compile(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float; uniform sampler2D uTexture; uniform vec4 uColor; uniform float uAlpha; in vec2 vUv; out vec4 color; void main(){vec4 c=texture(uTexture,vUv); color=vec4(c.rgb*uColor.rgb*uColor.a,c.a*uColor.a*uAlpha); if(color.a<0.0005)discard;}`);
      const program = gl.createProgram(); gl.attachShader(program, vs); gl.attachShader(program, fs); gl.bindAttribLocation(program, 0, 'aPos'); gl.bindAttribLocation(program, 1, 'aUv'); gl.linkProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`WebGL program link failed: ${gl.getProgramInfoLog(program)}`);
      return { program, uTexture: gl.getUniformLocation(program, 'uTexture'), uColor: gl.getUniformLocation(program, 'uColor'), uAlpha: gl.getUniformLocation(program, 'uAlpha'), kind };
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
      return { texture, width, height, procedural: true, role: lower };
    }

    async uploadTexture(bytes, name) {
      const gl = this.gl; const info = parseTexture(bytes); const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const clamp = (info.flags & 2) !== 0; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, clamp ? gl.CLAMP_TO_EDGE : gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (info.video) {
        const blob = new Blob([info.pixels], { type: 'video/mp4' }); const url = URL.createObjectURL(blob); const video = document.createElement('video'); video.muted = true; video.loop = true; video.playsInline = true; video.preload = 'auto'; video.src = url;
        await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Video texture did not become ready')), 20000); video.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(); }, { once: true }); video.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Video texture decode failed')); }, { once: true }); });
        await video.play(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        const item = { texture, width: info.width, height: info.height, info, video, url }; this.videos.add(item); return item;
      }
      if ((info.freeImage === 2 || info.freeImage === 13) && info.format === 0) {
        const mime = info.freeImage === 13 ? 'image/png' : 'image/jpeg'; const blob = new Blob([info.pixels], { type: mime }); let bitmap;
        try { bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch { bitmap = await createImageBitmap(blob); }
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap); const width = bitmap.width; const height = bitmap.height; bitmap.close(); return { texture, width, height, info };
      }
      const { format, width, height, pixels } = info;
      if (format === 0) { if (pixels.length < width * height * 4) throw new Error(`RGBA texture is short: ${name}`); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels.subarray(0, width * height * 4)); return { texture, width, height, info }; }
      if (format === 8) { if (pixels.length < width * height * 2) throw new Error(`RG texture is short: ${name}`); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, width, height, 0, gl.RG, gl.UNSIGNED_BYTE, pixels.subarray(0, width * height * 2)); return { texture, width, height, info }; }
      if (format === 9) { if (pixels.length < width * height) throw new Error(`R8 texture is short: ${name}`); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, pixels.subarray(0, width * height)); return { texture, width, height, info }; }
      if ((format === 4 || format === 6 || format === 7) && this.ext.dxt) {
        const block = format === 7 ? 8 : 16; const expected = Math.ceil(width / 4) * Math.ceil(height / 4) * block; if (pixels.length < expected) throw new Error(`Compressed texture is short: ${name}`);
        const internal = format === 4 ? 0x83F3 : format === 6 ? 0x83F2 : 0x83F1; gl.compressedTexImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, pixels.subarray(0, expected)); return { texture, width, height, info };
      }
      gl.deleteTexture(texture); throw new Error(`Texture format ${format} is unsupported for ${name}`);
    }

    vec(value, fallback) {
      if (Array.isArray(value)) return value.map(Number);
      if (typeof value === 'string') { const parts = value.trim().split(/\s+/).map(Number); if (parts.length && parts.every(Number.isFinite)) return parts; }
      return fallback;
    }

    worldVertices(object, width, height) {
      const origin = this.vec(object.origin, [0, 0, 0]); const scale = this.vec(object.scale, [1, 1, 1]); const angles = this.vec(object.angles, [0, 0, 0]);
      const w = width * Math.abs(scale[0] || 1); const h = height * Math.abs(scale[1] || 1); const hw = w / 2; const hh = h / 2;
      const rz = (angles[2] || 0) * Math.PI / 180; const c = Math.cos(rz); const s = Math.sin(rz);
      // Scene space uses a bottom-left origin with +Y upward, matching the
      // orthographic editor coordinates and gravity direction.
      const points = [[-hw, -hh, 0, 1], [hw, -hh, 1, 1], [-hw, hh, 0, 0], [-hw, hh, 0, 0], [hw, -hh, 1, 1], [hw, hh, 1, 0]];
      const ortho = this.general.orthogonalprojection || {}; const worldW = Number(ortho.width) || this.canvas.width; const worldH = Number(ortho.height) || this.canvas.height;
      const fitScale = this.options.fit === 'contain' ? Math.min(this.canvas.width / worldW, this.canvas.height / worldH) : Math.max(this.canvas.width / worldW, this.canvas.height / worldH);
      const out = [];
      for (const [px, py, u, v] of points) {
        const wx = (origin[0] || 0) + px * c - py * s; const wy = (origin[1] || 0) + px * s + py * c;
        const sx = (wx - worldW / 2) * fitScale + this.canvas.width / 2; const sy = (worldH / 2 - wy) * fitScale + this.canvas.height / 2;
        out.push(sx / this.canvas.width * 2 - 1, 1 - sy / this.canvas.height * 2, u, v);
      }
      return out;
    }

    async prepareImageLayer(object, index) {
      if (typeof object.image !== 'string') throw new Error('Image layer has no model reference');
      const model = this.materialFor(object.image); const materialName = model.material; if (!materialName) throw new Error(`Model has no material: ${object.image}`);
      const material = this.materialFor(materialName); const passes = Array.isArray(material.passes) ? material.passes : []; const prepared = [];
      for (const pass of passes) {
        if (pass.target || pass.source) continue;
        const program = await this.shaderFor(pass.shader || 'genericimage2');
        const textureName = Array.isArray(pass.textures) ? pass.textures[0] : null; if (!textureName) continue;
        const texture = await this.texture(textureName); const size = this.vec(object.size, []); const width = size[0] || (model.autosize ? texture.width : texture.width); const height = size[1] || (model.autosize ? texture.height : texture.height);
        prepared.push({ pass, program, texture, vertices: this.worldVertices(object, width, height) });
      }
      if (prepared.length) this.layers.push({ type: 'image', object, index, passes: prepared });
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
      const layer = {
        type: 'particle', object, index, definition, pass, texture, program, particles: [], accumulator: 0,
        rng: this.seedFor((Number(object.id) || 1) * 2654435761 + index * 97), lastTime: 0, simTime: 0,
        maxCount: Math.max(0, Math.min(20000, Math.trunc(this.number(definition.maxcount, 0)))),
        initializers: new Map(), operators: new Map(), emitters: [], unsupportedRenderers: renderers.filter((name) => name !== 'sprite'),
      };
      for (const item of definition.initializer || []) layer.initializers.set(item.name, item);
      for (const item of definition.operator || []) layer.operators.set(item.name, item);
      for (const item of definition.emitter || []) layer.emitters.push({ ...item, accumulator: 0, rate: Math.max(0, this.number(item.rate, 0)) });
      if (!withSprite) {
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
        particles[write] = p; write += 1;
      }
      particles.length = write; layer.simTime += dt;
    }

    particleAlpha(layer, p) {
      let alpha = p.alpha; const ops = layer.operators;
      const fade = ops.get('alphafade'); if (fade) { const fadeIn = this.number(fade.fadeintime, 0); const fadeOut = this.number(fade.fadeouttime, 0); if (fadeIn > 0) alpha *= Math.min(1, p.age / Math.max(0.0001, fadeIn)); if (fadeOut > 0) alpha *= Math.min(1, Math.max(0, p.life - p.age) / Math.max(0.0001, fadeOut)); }
      const oscillate = ops.get('oscillatealpha'); if (oscillate) { const frequency = this.randomBetween(() => p.scaleOsc, this.number(oscillate.frequencymin, 0.5), this.number(oscillate.frequencymax, oscillate.frequencymin ?? 1.2)); const wave = 0.5 + 0.5 * Math.sin(layer.simTime * Math.PI * 2 * frequency + p.frequencyAlpha); alpha *= this.randomBetween(() => wave, this.number(oscillate.scalemin, 0.7), this.number(oscillate.scalemax, 1)); }
      return Math.max(0, Math.min(1, alpha));
    }

    particleSize(layer, p) {
      let factor = 1; const ops = layer.operators; const change = ops.get('sizechange'); if (change) { const u = Math.min(1, Math.max(0, p.age / p.life)); factor *= 1 + this.number(change.startvalue, 0) + (this.number(change.endvalue, 0) - this.number(change.startvalue, 0)) * u; }
      const osc = ops.get('oscillatesize'); if (osc) { const frequency = this.randomBetween(() => p.scaleSize, this.number(osc.frequencymin, 0.5), this.number(osc.frequencymax, osc.frequencymin ?? 1)); const mix = 0.5 + 0.5 * Math.sin(layer.simTime * Math.PI * 2 * frequency + p.frequencySize); factor *= this.number(osc.scalemin, 1) * (1 - mix) + this.number(osc.scalemax, 1) * mix; }
      return p.size * factor;
    }

    particleColor(layer, p) {
      let r = p.r; let g = p.g; let b = p.b; const change = layer.operators.get('colorchange');
      if (change) { const target = this.vec(change.endvalue, [r * 255, g * 255, b * 255]); const start = this.number(change.starttime, 0); const u = Math.min(1, Math.max(0, (p.age / p.life - start) / Math.max(0.001, 1 - start))); r += (target[0] / 255 - r) * u; g += (target[1] / 255 - g) * u; b += (target[2] / 255 - b) * u; }
      return [r, g, b];
    }

    drawParticleLayer(layer, time) {
      const gl = this.gl; const object = layer.object; const origin = this.vec(object.origin, [0, 0, 0]); const objectScale = this.vec(object.scale, [1, 1, 1]); const objectAngles = this.vec(object.angles, [0, 0, 0]);
      const override = object.instanceoverride || {}; const tint = this.vec(override.color || override.colorn || object.color, [1, 1, 1]); const opacity = this.number(override.alpha ?? object.alpha, 1); const rz = (objectAngles[2] || 0) * Math.PI / 180; const cos = Math.cos(rz); const sin = Math.sin(rz);
      const ortho = this.general.orthogonalprojection || {}; const worldW = Number(ortho.width) || this.canvas.width; const worldH = Number(ortho.height) || this.canvas.height; const fit = this.options.fit === 'contain' ? Math.min(this.canvas.width / worldW, this.canvas.height / worldH) : Math.max(this.canvas.width / worldW, this.canvas.height / worldH);
      const data = new Float32Array(layer.particles.length * 48); let offset = 0; const oscillatePosition = layer.operators.get('oscillateposition');
      const project = (worldX, worldY) => { const sx = (worldX - worldW / 2) * fit + this.canvas.width / 2; const sy = (worldH / 2 - worldY) * fit + this.canvas.height / 2; return [sx / this.canvas.width * 2 - 1, 1 - sy / this.canvas.height * 2]; };
      for (const p of layer.particles) {
        let localX = p.x; let localY = p.y;
        if (oscillatePosition) { const f = this.randomBetween(() => p.scaleOsc, this.number(oscillatePosition.frequencymin, 0.3), this.number(oscillatePosition.frequencymax, oscillatePosition.frequencymin ?? 0.8)); const amplitude = this.randomBetween(() => p.scalePos, this.number(oscillatePosition.scalemin, 0), this.number(oscillatePosition.scalemax, oscillatePosition.scalemin ?? 10)); localX += Math.sin(layer.simTime * Math.PI * 2 * f + p.phase) * amplitude; localY += Math.cos(layer.simTime * Math.PI * 2 * f + p.phase2) * amplitude; }
        const sxLocal = localX * (objectScale[0] || 1); const syLocal = localY * (objectScale[1] || 1); const wx = (origin[0] || 0) + sxLocal * cos - syLocal * sin; const wy = (origin[1] || 0) + sxLocal * sin + syLocal * cos; const center = project(wx, wy);
        const size = this.particleSize(layer, p); const rx = size * Math.abs(objectScale[0] || 1) * fit * 0.5; const ry = size * Math.abs(objectScale[1] || 1) * fit * 0.5; const aspect = layer.texture.width && layer.texture.height ? layer.texture.width / layer.texture.height : 1; const halfW = rx * (aspect > 1 ? aspect : 1) / (this.canvas.width / 2); const halfH = ry * (aspect < 1 ? 1 / aspect : 1) / (this.canvas.height / 2);
        const angle = p.rotation; const c = Math.cos(angle); const s = Math.sin(angle); const color = this.particleColor(layer, p); const alpha = this.particleAlpha(layer, p) * opacity; const cr = color[0] * (tint[0] ?? 1); const cg = color[1] * (tint[1] ?? 1); const cb = color[2] * (tint[2] ?? 1);
        const corner = (dx, dy, u, v) => { const px = center[0] + dx * c * halfW - dy * s * halfH; const py = center[1] + dx * s * halfW + dy * c * halfH; data.set([px, py, u, v, cr, cg, cb, alpha], offset); offset += 8; };
        corner(-1, -1, 0, 1); corner(1, -1, 1, 1); corner(-1, 1, 0, 0); corner(-1, 1, 0, 0); corner(1, -1, 1, 1); corner(1, 1, 1, 0);
      }
      if (!offset) return; gl.useProgram(layer.program.program); if (!this.particleBuffer) this.particleBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer); gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, offset), gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 32, 8); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, layer.texture.texture); gl.uniform1i(layer.program.uTexture, 0); gl.enable(gl.BLEND); if (layer.pass.blending === 'additive') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); else gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES, 0, offset / 8); gl.disableVertexAttribArray(2);
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2); const w = Math.max(1, Math.round((this.canvas.clientWidth || window.innerWidth) * dpr)); const h = Math.max(1, Math.round((this.canvas.clientHeight || window.innerHeight) * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
      if (this.gl) this.gl.viewport(0, 0, w, h);
    }

    clearColor() { const c = this.vec(this.general.clearcolor, [0, 0, 0]); return [c[0] || 0, c[1] || 0, c[2] || 0, 1]; }

    draw(time) {
      const gl = this.gl; if (!gl) return; this.resize();
      for (const video of this.videos) { if (video.video.readyState >= 2) { gl.bindTexture(gl.TEXTURE_2D, video.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video.video); } }
      const bg = this.clearColor(); gl.clearColor(bg[0], bg[1], bg[2], 1); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.clear(gl.COLOR_BUFFER_BIT);
      let completed = 0; const issues = [];
      for (const layer of this.layers) {
        const a = this.vec(layer.object.color, [1, 1, 1]); const alpha = (Number.isFinite(Number(layer.object.alpha)) ? Number(layer.object.alpha) : 1) * (Number.isFinite(Number(layer.object.brightness)) ? Number(layer.object.brightness) : 1);
        for (const item of layer.passes) {
          const { pass, program, texture, vertices } = item;
          gl.useProgram(program.program); if (!this.vertexBuffer) this.vertexBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture.texture); gl.uniform1i(program.uTexture, 0); gl.uniform4f(program.uColor, a[0] ?? 1, a[1] ?? 1, a[2] ?? 1, 1); gl.uniform1f(program.uAlpha, alpha);
          if (pass.blending === 'additive') { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); } else if (pass.blending === 'normal' || pass.blending === 'translucent' || pass.blending == null) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
          gl.drawArrays(gl.TRIANGLES, 0, 6); completed += 1;
        }
        if (layer.object.effects?.length) issues.push(`${layer.object.name || layer.index}: effects not yet translated (${layer.object.effects.length})`);
      }
      for (const layer of this.particleLayers) {
        const dt = Math.max(0, Math.min(0.1, time - layer.lastTime)); layer.lastTime = time;
        if (dt > 0) { this.emitParticles(layer, dt); this.stepParticles(layer, dt); }
        this.drawParticleLayer(layer, time); completed += layer.particles.length;
      }
      for (const item of this.unsupportedRenderers || []) issues.push(`${item.object}: unsupported particle renderer ${item.systems.join('/')}`);
      this.totalFrames = completed; this.lastLayers = completed; this.issues = issues;
    }

    frame(now) {
      if (!this.alive || this.paused) return;
      if (document.hidden) {
        // Chromium stops rAF timers for occluded renderers. Keep a pending
        // callback so the same player resumes automatically when visible.
        this.lastFrame = now; this.raf = requestAnimationFrame((time) => this.frame(time)); return;
      }
      let delta = now - this.lastFrame; if (delta > 250) { this.started += delta; const resumedAt = (now - this.started) / 1000; for (const layer of this.particleLayers) layer.lastTime = resumedAt; delta = 0; }
      this.lastFrame = now; if (delta > 1.5 * this.expectedFrameMs() && delta > 0) this.droppedFrames += 1;
      const time = (now - this.started) / 1000; this.draw(time); this.drawnFrames = (this.drawnFrames || 0) + 1;
      if (now - this.tickAt >= 1000) { this.measuredFps = Math.round((this.drawnFrames || 0) * 10000 / (now - this.tickAt)) / 10; this.tickAt = now; this.drawnFrames = 0; }
      this.raf = requestAnimationFrame((callbackTime) => this.frame(callbackTime));
    }

    expectedFrameMs() { return 1000 / Math.max(1, Number(this.options.refreshRate) || 60); }
    pause() { this.paused = true; this.pauseStarted = performance.now(); cancelAnimationFrame(this.raf); return this.status(); }
    resume() { if (!this.alive || !this.paused) return this.status(); const now = performance.now(); this.started += now - (this.pauseStarted || now); for (const layer of this.particleLayers) layer.lastTime = 0; this.paused = false; this.lastFrame = now; this.tickAt = now; this.drawnFrames = 0; this.raf = requestAnimationFrame((time) => this.frame(time)); return this.status(); }
    status() { return { version: '0.3.0', id: this.options.id || null, type: 'scene', mode: 'native-webgl2', paused: this.paused, hidden: document.hidden, width: this.canvas.width, height: this.canvas.height, readyState: this.readyState, measuredFps: this.measuredFps, drawnFrames: this.drawnFrames || 0, droppedFrames: this.droppedFrames, objects: this.scene?.objects?.length || 0, renderedLayers: this.lastLayers || 0, backend: 'livewall-scene-gl', quality: 'native-realtime', issues: this.issues || [], lastError: this.lastError }; }
    destroy() { this.alive = false; cancelAnimationFrame(this.raf); for (const item of this.videos) { try { item.video.pause(); } catch {} URL.revokeObjectURL(item.url); } for (const p of this.programs.values()) Promise.resolve(p).then((x) => x?.program && this.gl?.deleteProgram(x.program)).catch(() => {}); for (const t of this.textures.values()) Promise.resolve(t).then((x) => x?.texture && this.gl?.deleteTexture(x.texture)).catch(() => {}); this.videos.clear(); this.textures.clear(); this.programs.clear(); this.layers = []; this.particleLayers = []; }
  }

  const previous = window[KEY]; if (previous?.runtime) { try { previous.destroy?.(); } catch {} }
  const runtime = new SceneRuntime();
  window[KEY] = { runtime, SceneRuntime, parsePackage, parseTexture, lz4, destroy() { for (const player of runtime.players.values()) player.destroy(); runtime.players.clear(); runtime.library.clear(); runtime.uploads.clear(); if (window[KEY]?.runtime === runtime) delete window[KEY]; } };
  return { version: '0.3.0', installed: true };
}
