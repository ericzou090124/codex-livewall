import fs from 'node:fs';
import path from 'node:path';

export const WEB_ASSET_ORIGIN = 'https://livewall.local/asset/';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm',
};

export function webMime(file) { return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'; }

function inside(root, relative) {
  if (!relative || relative.includes('\0')) return null;
  let decoded; try { decoded = decodeURIComponent(relative.split(/[?#]/, 1)[0]); } catch { return null; }
  const target = path.resolve(root, decoded.replace(/^\/+/, '').replaceAll('/', path.sep));
  const base = path.resolve(root);
  return target.startsWith(base + path.sep) ? target : null;
}

function virtualUrl(relative) {
  return WEB_ASSET_ORIGIN + relative.replaceAll('\\', '/').split('/').map(encodeURIComponent).join('/');
}

function dataUri(file) {
  return `data:${webMime(file)};base64,${fs.readFileSync(file).toString('base64')}`;
}

function rewriteCss(css, cssFile, projectDir) {
  const cssDir = path.dirname(cssFile);
  return css.replace(/url\(\s*(['"]?)([^'"\)]+)\1\s*\)/gi, (whole, quote, reference) => {
    const value = String(reference).trim();
    if (/^(data:|blob:|https?:|#)/i.test(value)) return whole;
    const clean = value.split(/[?#]/, 1)[0];
    const absolute = path.resolve(cssDir, clean);
    if (!absolute.startsWith(path.resolve(projectDir) + path.sep)) return whole;
    let stat; try { stat = fs.statSync(absolute); } catch { return whole; }
    if (!stat.isFile()) return whole;
    if (/\.(woff2?|ttf|otf)$/i.test(absolute)) return `url("${dataUri(absolute)}")`;
    const relative = path.relative(projectDir, absolute).replaceAll('\\', '/');
    return `url("${virtualUrl(relative)}")`;
  });
}

function rewriteScript(code, projectDir) {
  let output = code;
  const directories = fs.readdirSync(projectDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  for (const directory of directories) {
    if (!/^[A-Za-z0-9_. -]+$/.test(directory)) continue;
    for (const quote of ['"', "'", '`']) {
      output = output.split(`${quote}./${directory}/`).join(`${quote}${WEB_ASSET_ORIGIN}${directory}/`);
      output = output.split(`${quote}${directory}/`).join(`${quote}${WEB_ASSET_ORIGIN}${directory}/`);
    }
  }
  return output;
}

export function readWebAsset(projectDir, relative) {
  const file = inside(projectDir, relative);
  if (!file) return null;
  let stat; try { stat = fs.statSync(file); } catch { return null; }
  if (!stat.isFile() || stat.size > 1024 * 1024 * 1024) return null;
  return { file, size: stat.size, mime: webMime(file) };
}

export function prepareWebPackage(item) {
  const entry = item.sourcePath; const projectDir = path.dirname(entry);
  let html = fs.readFileSync(entry, 'utf8').replace(/^\uFEFF/, '');
  const scripts = []; let sourceBytes = Buffer.byteLength(html);
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  html = html.replace(scriptPattern, (whole, attributes, inline) => {
    const src = /\bsrc\s*=\s*(['"])(.*?)\1/i.exec(attributes)?.[2];
    if (src && !/^(https?:|data:|blob:|\/\/)/i.test(src)) {
      const file = inside(projectDir, src); if (file) {
        try { const code = rewriteScript(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), projectDir); scripts.push({ label: src, code, mode: /\bmodule\b/i.test(attributes) ? 'module' : 'classic' }); sourceBytes += Buffer.byteLength(code); return `<!-- LiveWall executes local script ${src.replace(/--/g, '')} -->`; } catch {}
      }
    }
    if (inline.trim()) {
      if (/type\s*=\s*(['"])(application\/json|importmap)\1/i.test(attributes)) return whole;
      const code = rewriteScript(inline, projectDir); scripts.push({ label: `inline-${scripts.length + 1}`, code, mode: /\bmodule\b/i.test(attributes) ? 'module' : 'classic' }); sourceBytes += Buffer.byteLength(code); return `<!-- LiveWall executes inline script ${scripts.length} -->`;
    }
    return '';
  });
  html = html.replace(/<link\b([^>]*)>/gi, (whole, attributes) => {
    if (!/rel\s*=\s*(['"])[^'"]*stylesheet[^'"]*\1/i.test(attributes)) return whole;
    const href = /href\s*=\s*(['"])(.*?)\1/i.exec(attributes)?.[2]; if (!href || /^(https?:|data:|blob:|\/\/)/i.test(href)) return whole;
    const file = inside(projectDir, href); if (!file) return whole;
    try { const css = rewriteCss(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), file, projectDir); sourceBytes += Buffer.byteLength(css); return `<style data-livewall-source="${href.replace(/"/g, '&quot;')}">${css.replace(/<\/style/gi, '<\\/style')}</style>`; } catch { return whole; }
  });
  html = rewriteCss(html, entry, projectDir);
  html = html.replace(/\b(src|poster|data-src)\s*=\s*(['"])(.*?)\2/gi, (whole, name, quote, value) => {
    if (/^(https?:|data:|blob:|about:|javascript:|#|\/\/)/i.test(value)) return whole;
    const file = inside(projectDir, value); if (!file) return whole;
    return `${name}=${quote}${virtualUrl(path.relative(projectDir, file).replaceAll('\\', '/'))}${quote}`;
  });
  html = html.replace(/\bsrcset\s*=\s*(['"])(.*?)\1/gi, (whole, quote, value) => {
    const rewritten = value.split(',').map((part) => {
      const bits = part.trim().split(/\s+/); const file = inside(projectDir, bits[0]); if (!file) return part.trim();
      bits[0] = virtualUrl(path.relative(projectDir, file).replaceAll('\\', '/')); return bits.join(' ');
    }).join(', '); return `srcset=${quote}${rewritten}${quote}`;
  });
  const prelude = `(() => {
    try { void window.localStorage } catch (error) {
      const values = new Map(); const storage = { get length(){return values.size}, clear(){values.clear()}, getItem(key){key=String(key);return values.has(key)?values.get(key):null}, setItem(key,value){values.set(String(key),String(value))}, removeItem(key){values.delete(String(key))}, key(index){return [...values.keys()][index]??null} };
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
    }
    try { void window.sessionStorage } catch (error) {
      const values = new Map(); const storage = { get length(){return values.size}, clear(){values.clear()}, getItem(key){key=String(key);return values.has(key)?values.get(key):null}, setItem(key,value){values.set(String(key),String(value))}, removeItem(key){values.delete(String(key))}, key(index){return [...values.keys()][index]??null} };
      Object.defineProperty(window, 'sessionStorage', { value: storage, configurable: true });
    }
    // Web Audio can drive a visualizer without producing audible output. Route
    // every connection to the real destination through a zero-gain sink so an
    // analyser still receives the author's signal while speakers stay silent.
    try {
      const proto = window.AudioNode && window.AudioNode.prototype;
      if (proto && proto.connect && !window.__LIVEWALL_SILENT_AUDIO_PATCH__) {
        const connect = proto.connect;
        Object.defineProperty(window, '__LIVEWALL_SILENT_AUDIO_PATCH__', { value: true });
        proto.connect = function(destination, ...args) {
          try {
            const context = this.context;
            if (context && destination === context.destination) {
              if (!context.__livewallSilentSink) {
                const sink = context.createGain(); sink.gain.value = 0;
                connect.call(sink, context.destination);
                context.__livewallSilentSink = sink;
              }
              return connect.call(this, context.__livewallSilentSink, ...args);
            }
          } catch {}
          return connect.call(this, destination, ...args);
        };
      }
      const audio = window.AudioContext || window.webkitAudioContext;
      if (audio && audio.prototype.createMediaElementSource && !audio.prototype.__livewallSilentSourcePatch) {
        const createSource = audio.prototype.createMediaElementSource;
        audio.prototype.createMediaElementSource = function(media) {
          const source = createSource.call(this, media);
          try { media.__livewallAudioRouted = true; } catch {}
          return source;
        };
        Object.defineProperty(audio.prototype, '__livewallSilentSourcePatch', { value: true });
      }
    } catch {}
    const metrics = { frames: 0, total: 0, fps: 0, last: performance.now(), time: 0 };
    const api = window.__LIVEWALL_WEB__ = { mode: 'isolated-chromium', assetOrigin: ${JSON.stringify(WEB_ASSET_ORIGIN)}, quality: 'native-web', paused: false, metrics, silentAudioRouting: true };
    api.getStatus = () => ({ readyState: document.readyState, title: document.title, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, metrics: { ...metrics }, paused: api.paused, canvases: [...document.querySelectorAll('canvas')].map((canvas) => ({ width: canvas.width, height: canvas.height })), videos: [...document.querySelectorAll('video')].map((video) => ({ readyState: video.readyState, paused: video.paused, width: video.videoWidth, height: video.videoHeight })) });
    api.mediaRouting = () => [...document.querySelectorAll('video,audio')].map((media) => ({ tag: media.tagName, routedToAnalyser: Boolean(media.__livewallAudioRouted), muted: media.muted, paused: media.paused }));
    const frame = (now) => { if (!api.paused) { metrics.total += 1; metrics.frames += 1; if (now - metrics.last >= 1000) { metrics.fps = Math.round(metrics.frames * 10000 / (now - metrics.last)) / 10; metrics.frames = 0; metrics.last = now; metrics.time = now / 1000; } } else { metrics.frames = 0; metrics.last = now; } requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  })();`;
  return { html, scripts, prelude, projectDir, sourceBytes, entry };
}
