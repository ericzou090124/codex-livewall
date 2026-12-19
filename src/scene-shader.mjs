/**
 * Small, self-contained translator for the shader dialect embedded in Scene
 * packages.  It is serialized into the Codex renderer, so this factory must
 * not reference imports or module-scope values.
 *
 * The translator deliberately implements a narrow, inspectable language.  A
 * shader that survives preprocessing still has to be accepted by the Scene
 * capability policy before the scheduler may call the wallpaper native.
 */
export function sceneShaderCompiler() {
  const BUILTIN_INCLUDES = new Set(['common.h', 'common_perspective.h', 'common_blending.h', 'common_blur.h', 'common_composite.h', 'common_fragment.h']);

  // Compatibility vocabulary used by author shaders.  These are original
  // implementations derived from the operations' documented meanings.
  const HELPERS = `
const float LW_PI = 3.14159265358979323846;
#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif
#define M_PI_HALF 1.57079632679
#define M_PI_2 6.28318530718
#define SQRT_2 1.41421356237
#define texSample2D(s, c) texture((s), (c))
#define texSample2DLod(s, c, l) textureLod((s), (c), (l))
#define CAST2(x) vec2(x)
#define CAST3(x) vec3(x)
#define CAST4(x) vec4(x)
#define saturate(x) clamp((x), 0.0, 1.0)
#define frac(x) ((x) - floor(x))
#define LW_TAP(uv, dir, o, w) (texture(g_Texture0, (uv) + (dir) * (o)) * (w))
#define blur3a(uv, dir) (LW_TAP(uv, dir, -1.0, 0.25) + LW_TAP(uv, dir, 0.0, 0.5) + LW_TAP(uv, dir, 1.0, 0.25))
#define blur7a(uv, dir) (LW_TAP(uv, dir, -3.0, 0.071303) + LW_TAP(uv, dir, -2.0, 0.131514) + LW_TAP(uv, dir, -1.0, 0.189879) + LW_TAP(uv, dir, 0.0, 0.214607) + LW_TAP(uv, dir, 1.0, 0.189879) + LW_TAP(uv, dir, 2.0, 0.131514) + LW_TAP(uv, dir, 3.0, 0.071303))
#define blur13a(uv, dir) (LW_TAP(uv, dir, -6.0, 0.006299) + LW_TAP(uv, dir, -5.0, 0.017298) + LW_TAP(uv, dir, -4.0, 0.039533) + LW_TAP(uv, dir, -3.0, 0.075189) + LW_TAP(uv, dir, -2.0, 0.119007) + LW_TAP(uv, dir, -1.0, 0.156756) + LW_TAP(uv, dir, 0.0, 0.171834) + LW_TAP(uv, dir, 1.0, 0.156756) + LW_TAP(uv, dir, 2.0, 0.119007) + LW_TAP(uv, dir, 3.0, 0.075189) + LW_TAP(uv, dir, 4.0, 0.039533) + LW_TAP(uv, dir, 5.0, 0.017298) + LW_TAP(uv, dir, 6.0, 0.006299))
#define blurRadial3a(uv, center, scale) (blur3a((uv), ((uv) - (center)) * (scale) * 0.003))
#define blurRadial7a(uv, center, scale) (blur7a((uv), ((uv) - (center)) * (scale) * 0.003))
#define blurRadial13a(uv, center, scale) (blur13a((uv), ((uv) - (center)) * (scale) * 0.003))
vec2 rotateVec2(vec2 v, float angle) {
  float c = cos(angle); float s = sin(angle);
  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);
}
vec4 mul(vec4 v, mat4 m) { return transpose(m) * v; }
vec3 mul(vec3 v, mat3 m) { return transpose(m) * v; }
vec2 mul(vec2 v, mat2 m) { return transpose(m) * v; }
mat4 mul(mat4 a, mat4 b) { return b * a; }
mat3 mul(mat3 a, mat3 b) { return b * a; }
mat2 mul(mat2 a, mat2 b) { return b * a; }
mat3 squareToQuad(vec2 p0, vec2 p1, vec2 p2, vec2 p3) {
  float dx1 = p1.x - p2.x; float dx2 = p3.x - p2.x;
  float dx3 = p0.x - p1.x + p2.x - p3.x;
  float dy1 = p1.y - p2.y; float dy2 = p3.y - p2.y;
  float dy3 = p0.y - p1.y + p2.y - p3.y;
  float a; float b; float c; float d; float e; float f; float g; float h;
  if (abs(dx3) < 0.000001 && abs(dy3) < 0.000001) {
    a = p1.x - p0.x; b = p3.x - p0.x; c = p0.x;
    d = p1.y - p0.y; e = p3.y - p0.y; f = p0.y; g = 0.0; h = 0.0;
  } else {
    float den = dx1 * dy2 - dx2 * dy1;
    if (abs(den) < 0.0000001) return mat3(1.0);
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
    a = p1.x - p0.x + g * p1.x; b = p3.x - p0.x + h * p3.x; c = p0.x;
    d = p1.y - p0.y + g * p1.y; e = p3.y - p0.y + h * p3.y; f = p0.y;
  }
  // Transposed storage compensates for mul(rowVector, matrix).
  return mat3(a, b, c, d, e, f, g, h, 1.0);
}
vec3 ApplyBlending(int mode, vec3 destination, vec3 source, float blend) {
  if (mode == 0 || mode == 31) return mix(destination, source, blend);
  if (mode == 9 || mode == 32) return min(destination + source * blend, vec3(1.0));
  if (mode == 11) {
    vec3 low = 2.0 * destination * source;
    vec3 high = vec3(1.0) - 2.0 * (vec3(1.0) - destination) * (vec3(1.0) - source);
    vec3 overlaid = mix(low, high, step(vec3(0.5), destination));
    return mix(destination, overlaid, blend);
  }
  return mix(destination, source, blend);
}
// Original implementation of the stock composite helper contract used by the
// verified Blur configuration. The upstream header is not embedded in Scene
// packages, so its helpers must exist independently in the renderer.
vec2 ApplyCompositeOffset(vec2 uv, vec2 resolution) {
  // The verified Blur configuration has a zero composite offset. Keep the
  // resolution dependency explicit so shaders using this contract link.
  return uv + vec2(0.0) * resolution;
}
vec4 ApplyComposite(vec4 original, vec4 blurred) {
#ifdef COMPOSITE
#if COMPOSITE == 2 && BLENDMODE == 26 && COMPOSITEMONO == 0 && BLURALPHA == 1
  // "Under": place the full-opacity white-tinted blurred copy below the
  // unblurred source. Compute coverage in premultiplied space, then return
  // straight-alpha RGBA like the surrounding effect chain.
  float coverage = original.a + blurred.a * (1.0 - original.a);
  vec3 premultiplied = original.rgb * original.a + blurred.rgb * blurred.a * (1.0 - original.a);
  return vec4(premultiplied / max(coverage, 0.000001), coverage);
#else
  // Other Blur composite modes remain outside the admitted capability set.
  return original;
#endif
#else
  return original;
#endif
}
`;

  function annotation(line) {
    const marker = line.indexOf('//');
    if (marker < 0) return null;
    const body = line.slice(marker + 2).trim();
    const start = body.indexOf('{');
    if (start < 0) return null;
    try { return JSON.parse(body.slice(start)); } catch { return null; }
  }

  function inspectPair(vertexSource, fragmentSource) {
    const combos = {};
    const uniforms = {};
    for (const source of [vertexSource, fragmentSource]) {
      for (const raw of String(source || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const combo = /\[COMBO(?:_OFF)?\]/.exec(raw);
        if (combo) {
          const data = annotation(raw);
          if (data?.combo) {
            const off = raw.includes('[COMBO_OFF]');
            const fallback = off ? 0 : Number(data.default ?? 0);
            combos[data.combo] = { default: Number.isFinite(fallback) ? fallback : 0, metadata: data, off };
          }
        }
        const uniform = /^\s*uniform\s+([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*;/.exec(raw);
        if (!uniform) continue;
        const [, type, name] = uniform;
        const data = annotation(raw) || {};
        const previous = uniforms[name] || {};
        uniforms[name] = { type, name, metadata: { ...(previous.metadata || {}), ...data } };
      }
    }
    return { combos, uniforms };
  }

  function numeric(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (/^[-+]?0x[0-9a-f]+$/i.test(trimmed)) return Number(trimmed);
      const parsed = Number(trimmed); return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  function evaluateCondition(expression, environment, lineNumber) {
    let value = expression.replace(/\bdefined\s*\(\s*([A-Za-z_]\w*)\s*\)|\bdefined\s+([A-Za-z_]\w*)/g, (_all, a, b) => String(Object.hasOwn(environment, a || b) ? 1 : 0));
    value = value.replace(/\b[A-Za-z_]\w*\b/g, (name) => {
      // The C preprocessor treats identifiers absent from the combo
      // environment as zero (for example an omitted VERTICAL option).
      if (!Object.hasOwn(environment, name)) return '0';
      return String(Math.trunc(numeric(environment[name])));
    });
    // A tiny recursive-descent parser avoids eval and dynamic functions in the Codex
    // renderer, whose CSP intentionally rejects dynamic code generation.
    const tokens = []; let cursor = 0;
    while (cursor < value.length) {
      if (/\s/.test(value[cursor])) { cursor += 1; continue; }
      const rest = value.slice(cursor); const numericToken = /^(?:0[xX][0-9a-fA-F]+|\d+)/.exec(rest); if (numericToken) { tokens.push({ kind: 'number', value: Number(numericToken[0]) }); cursor += numericToken[0].length; continue; }
      const operator = /^(?:\|\||&&|==|!=|<=|>=|<<|>>|[!~+\-*/%<>&|^()])/.exec(rest); if (!operator) throw new Error(`Unsupported shader conditional at line ${lineNumber}: ${expression}`); tokens.push({ kind: 'operator', value: operator[0] }); cursor += operator[0].length;
    }
    let index = 0; const peek = (operator) => tokens[index]?.kind === 'operator' && tokens[index].value === operator; const take = (operator) => { if (peek(operator)) { index += 1; return true; } return false; };
    const primary = () => { const token = tokens[index++]; if (!token) throw new Error(`Incomplete shader conditional at line ${lineNumber}`); if (token.kind === 'number') return token.value; if (token.value === '(') { const inner = orExpression(); if (!take(')')) throw new Error(`Unclosed shader conditional at line ${lineNumber}`); return inner; } throw new Error(`Invalid shader conditional at line ${lineNumber}: ${expression}`); };
    const unary = () => { if (take('!')) return unary() ? 0 : 1; if (take('~')) return ~unary(); if (take('+')) return +unary(); if (take('-')) return -unary(); return primary(); };
    const binary = (lower, operators) => () => { let left = lower(); for (;;) { let matched = null; for (const operator of operators) if (take(operator)) { matched = operator; break; } if (!matched) return left; const right = lower(); if (matched === '*') left *= right; else if (matched === '/') left = Math.trunc(left / (right || 1)); else if (matched === '%') left %= right || 1; else if (matched === '+') left += right; else if (matched === '-') left -= right; else if (matched === '<<') left <<= right; else if (matched === '>>') left >>= right; else if (matched === '<') left = left < right ? 1 : 0; else if (matched === '<=') left = left <= right ? 1 : 0; else if (matched === '>') left = left > right ? 1 : 0; else if (matched === '>=') left = left >= right ? 1 : 0; else if (matched === '==') left = left === right ? 1 : 0; else if (matched === '!=') left = left !== right ? 1 : 0; else if (matched === '&') left &= right; else if (matched === '^') left ^= right; else if (matched === '|') left |= right; else if (matched === '&&') left = left && right ? 1 : 0; else if (matched === '||') left = left || right ? 1 : 0; } };
    const multiplicative = binary(unary, ['*', '/', '%']); const additive = binary(multiplicative, ['+', '-']); const shift = binary(additive, ['<<', '>>']); const relational = binary(shift, ['<', '<=', '>', '>=']); const equality = binary(relational, ['==', '!=']); const bitAnd = binary(equality, ['&']); const bitXor = binary(bitAnd, ['^']); const bitOr = binary(bitXor, ['|']); const andExpression = binary(bitOr, ['&&']); const orExpression = binary(andExpression, ['||']);
    const result = orExpression(); if (index !== tokens.length) throw new Error(`Invalid shader conditional at line ${lineNumber}: ${expression}`); return Boolean(result);
  }

  function expandIncludes(source, resolveInclude, stack = []) {
    return String(source || '').replace(/^[\t ]*#\s*include\s+[<"]([^>"]+)[>"][^\r\n]*(?:\r?\n|$)/gm, (_line, name) => {
      if (BUILTIN_INCLUDES.has(name)) return '';
      if (stack.includes(name) || stack.length > 8) throw new Error(`Recursive or overly deep shader include: ${name}`);
      const included = resolveInclude ? resolveInclude(name) : null;
      if (included == null) throw new Error(`Unsupported shader include: ${name}`);
      return `${expandIncludes(included, resolveInclude, [...stack, name])}\n`;
    });
  }

  function preprocess(source, environment, resolveInclude, stageName) {
    const expanded = expandIncludes(source, resolveInclude);
    // Texture-format combos are implicit shader annotations rather than
    // [COMBO] declarations.  Keep their symbolic names distinct so branches
    // such as `TEX2FORMAT == FORMAT_R8` are evaluated rather than collapsing
    // every unknown identifier to zero.
    const environmentCopy = { FORMAT_R8: 1, FORMAT_RG88: 2, FORMAT_RGB: 3, FORMAT_RGBA: 4, ...environment };
    const output = [];
    const stack = [];
    const active = () => stack.every((entry) => entry.active);
    const lines = expanded.replace(/\r\n?/g, '\n').split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const directive = /^\s*#\s*([A-Za-z]+)\b(.*)$/.exec(line);
      if (!directive) { if (active()) output.push(line); continue; }
      const [, command, restRaw] = directive;
      const rest = restRaw.trim();
      if (command === 'if') {
        const parent = active(); let condition = false;
        if (parent) condition = evaluateCondition(rest, environmentCopy, index + 1);
        stack.push({ parent, taken: condition, active: parent && condition });
      } else if (command === 'ifdef' || command === 'ifndef') {
        const parent = active(); const present = Object.hasOwn(environmentCopy, rest.split(/\s+/)[0]);
        const condition = command === 'ifdef' ? present : !present;
        stack.push({ parent, taken: condition, active: parent && condition });
      } else if (command === 'elif') {
        const entry = stack[stack.length - 1]; if (!entry) throw new Error(`Unexpected #elif in ${stageName} shader line ${index + 1}`);
        if (!entry.parent || entry.taken) entry.active = false;
        else { const condition = evaluateCondition(rest, environmentCopy, index + 1); entry.active = condition; entry.taken = condition; }
      } else if (command === 'else') {
        const entry = stack[stack.length - 1]; if (!entry) throw new Error(`Unexpected #else in ${stageName} shader line ${index + 1}`);
        entry.active = entry.parent && !entry.taken; entry.taken = true;
      } else if (command === 'endif') {
        if (!stack.pop()) throw new Error(`Unexpected #endif in ${stageName} shader line ${index + 1}`);
      } else if (command === 'define') {
        if (!active()) continue;
        const match = /^([A-Za-z_]\w*)(\([^)]*\))?\s*(.*)$/.exec(rest);
        if (match && !match[2]) environmentCopy[match[1]] = match[3].trim() || '1';
        output.push(line);
      } else if (command === 'undef') {
        if (!active()) continue; delete environmentCopy[rest.split(/\s+/)[0]]; output.push(line);
      } else if (command === 'error') {
        if (active()) throw new Error(`Shader rejected by #error: ${rest}`);
      } else if (['version', 'pragma', 'line', 'extension'].includes(command)) {
        // Version and precision declarations are supplied by the translator.
      } else if (active()) throw new Error(`Unsupported shader directive #${command} in ${stageName} shader`);
    }
    if (stack.length) throw new Error(`Unterminated conditional in ${stageName} shader`);
    return output.join('\n');
  }

  function transform(stage, source, combos) {
    let body = source.replace(/\btexture2D\s*\(/g, 'texture(').replace(/\batan2\s*\(/g, 'atan(');
    // Author shaders rely on implicit integer-to-float promotion.  GLSL ES
    // 3.00 does not, so make bare decimal literals floating point in code.
    const saved = []; const stash = (text) => { saved.push(text); return `__LW_KEEP_${saved.length - 1}__`; }; const intNames = new Set();
    for (const match of body.matchAll(/\b(?:const\s+)?int\s+([A-Za-z_]\w*)\s*=/g)) intNames.add(match[1]);
    body = body.replace(/\[([^\]\n]+)\]/g, (_whole, inner) => `[${stash(inner)}]`).replace(/\bfor\s*\(([^)\n]*)\)/g, (_whole, header) => `for (${stash(header)})`).replace(/\b(?:const\s+)?int\s+[A-Za-z_]\w*\s*=\s*[^;\n]+/g, (declaration) => stash(declaration));
    for (const name of intNames) body = body.replace(new RegExp(`\\b${name}\\b`, 'g'), `float(${name})`);
    body = body.split('\n').map((line) => line.trimStart().startsWith('#') ? line : line.replace(/(?<![\w.])(\d+)(?![\w.])/g, '$1.0')).join('\n');
    for (let index = 0; index < saved.length; index += 1) body = body.split(`__LW_KEEP_${index}__`).join(saved[index]);
    body = body.replace(/\bsample\b/g, 'livewall_sample');
    const defines = Object.entries(combos || {}).map(([name, value]) => `#define ${name} ${Math.trunc(numeric(value))}`).join('\n');
    if (stage === 'vertex') {
      body = body.replace(/\battribute\b/g, 'in').replace(/\bvarying\b/g, 'out');
      return `#version 300 es\n${defines}\nprecision highp float;\nprecision highp int;\n${HELPERS}\n${body.replace(/^\s*#version[^\n]*\n?/gm, '')}\n`;
    }
    body = body.replace(/\bvarying\b/g, 'in').replace(/\bgl_FragColor\b/g, 'livewall_FragColor');
    return `#version 300 es\n${defines}\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n${HELPERS}\nout vec4 livewall_FragColor;\n${body.replace(/^\s*#version[^\n]*\n?/gm, '')}\n`;
  }

  function compilePair(vertexSource, fragmentSource, options = {}) {
    const inspected = inspectPair(vertexSource, fragmentSource);
    const combos = {};
    for (const [name, definition] of Object.entries(inspected.combos)) combos[name] = numeric(definition.default);
    for (const [name, value] of Object.entries(options.combos || {})) combos[name] = numeric(value);
    try {
      const vertex = transform('vertex', preprocess(vertexSource, combos, options.resolveInclude, 'vertex'), combos);
      const fragment = transform('fragment', preprocess(fragmentSource, combos, options.resolveInclude, 'fragment'), combos);
      return { ok: true, vertex, fragment, combos, uniforms: inspected.uniforms };
    } catch (error) {
      return { ok: false, error: String(error?.message || error), combos, uniforms: inspected.uniforms };
    }
  }

  function resolveCombos(vertexSource, fragmentSource, materialPass = {}, instancePass = {}) {
    const inspected = inspectPair(vertexSource, fragmentSource);
    const combos = {};
    for (const [name, definition] of Object.entries(inspected.combos)) combos[name] = numeric(definition.default);
    Object.assign(combos, materialPass.combos || {}, instancePass.combos || {});
    const instanceTextures = Array.isArray(instancePass.textures) ? instancePass.textures : [];
    const materialTextures = Array.isArray(materialPass.textures) ? materialPass.textures : [];
    for (const uniform of Object.values(inspected.uniforms)) {
      const metadata = uniform.metadata || {};
      // Procedural gradient maps and embedded colour textures are RGBA.
      // Selecting the RGBA branch preserves their RGB channels; R/G-only
      // packed textures can still be handled explicitly by future material
      // metadata without changing this default.
      if (metadata.formatcombo && combos.TEX2FORMAT === undefined) combos.TEX2FORMAT = 4;
      if (!metadata.combo || uniform.type !== 'sampler2D' || combos[metadata.combo] !== undefined) continue;
      // Texture-bound combo values describe whether the optional slot exists.
      // The stock-engine default named by the annotation counts as present.
      const slot = Number(/^g_Texture(\d+)$/.exec(uniform.name)?.[1]);
      if (!Number.isInteger(slot) || slot === 0) continue;
      const provided = instanceTextures[slot] ?? materialTextures[slot] ?? metadata.default;
      const present = provided !== null && provided !== undefined && provided !== '';
      combos[metadata.combo] = present ? 1 : 0;
    }
    return combos;
  }

  return { inspectPair, resolveCombos, compilePair, builtinIncludes: [...BUILTIN_INCLUDES] };
}
