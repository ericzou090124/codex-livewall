import fs from 'node:fs';
import { sceneShaderCompiler } from './scene-shader.mjs';
import { createSceneTextRuntime } from './scene-text.mjs';

const utf8 = new TextDecoder('utf-8');
const shaderCompiler = sceneShaderCompiler();
const sceneText = createSceneTextRuntime();
const PARTICLE_CAPACITY_BUDGET = 4224;

// Family names whose shader semantics have been independently implemented and
// exercised on device.  Matching a name is only the first gate; the exact
// shader source and combo configuration must also pass the checks below.
const VERIFIED_EFFECT_FAMILIES = new Set(['waterripple', 'foliagesway', 'clouds', 'opacity', 'waterwaves', 'pulse', 'shine', 'tint', 'shake', 'iris', 'swing', 'twirl', 'localcontrast', 'godrays', 'glitter', 'lightshafts', 'cursorripple', 'blur']);

function verifiedEffectCombos(family, combos, context = {}) {
  if (family === 'waterripple') return Number(combos.PERSPECTIVE) === 0 && Number(combos.SPECULAR) === 0;
  if (family === 'foliagesway') return Number(combos.MODE) === 0;
  if (family === 'clouds') return [0, 1].includes(Number(combos.PERSPECTIVE)) && Number(combos.SHADING) === 0 && Number(combos.WRITEALPHA) === 0 && Number(combos.BLENDMODE) === 0;
  if (family === 'opacity') return true;
  if (family === 'waterwaves') return Number(combos.PERSPECTIVE) === 0 && Number(combos.DUALWAVES) === 0;
  if (family === 'pulse') return Number(combos.AUDIOPROCESSING) === 0 && Number(combos.BLENDMODE) === 9 && Number(combos.PULSEALPHA) === 0 && Number(combos.PULSECOLOR) === 1;
  if (family === 'tint') return Number(combos.BLENDMODE) === 0;
  if (family === 'shake') {
    const mask = Number(combos.MASK) || 0; const maskBound = typeof context.instance?.textures?.[3] === 'string' && context.instance.textures[3].length > 0;
    return Number(combos.AUDIOPROCESSING) === 0 && Number(combos.NOISE) === 0 && [0, 1].includes(Number(combos.DIRECTION)) && Number(combos.TIMEOFFSET) === 1 && (mask === 0 || (mask === 1 && maskBound));
  }
  if (family === 'iris') return Number(combos.BACKGROUND) === 0;
  if (family === 'swing') return Number(combos.DOUBLESIDED) === 0 && Number(combos.NOISE) === 0;
  if (family === 'twirl') return Number(combos.ELLIPTICAL) === 1 && Number(combos.NOISE) === 0 && Number(combos.REPEAT) === 1 && Number(combos.INNER) === 0;
  if (family === 'localcontrast') return Object.keys(combos).length === 0 || Object.hasOwn(combos, 'KERNEL') || (Object.hasOwn(combos, 'GREYSCALE') && Number(combos.GREYSCALE) === 0);
  if (family === 'glitter') return Object.keys(combos).length === 0 || (Number(combos.BLENDMODE) === 32 && Number(combos.MASK) === 1);
  if (family === 'godrays') {
    if (Object.hasOwn(combos, 'EDGES') || Object.hasOwn(combos, 'CASTER')) return Number(combos.CASTER) === 0 && Number(combos.SAMPLES) === 0;
    if (Object.hasOwn(combos, 'KERNEL')) return [0, 1].includes(Number(combos.KERNEL));
    if (Object.hasOwn(combos, 'BLENDMODE') && Object.hasOwn(combos, 'COPYBG')) return [9, 11].includes(Number(combos.BLENDMODE)) && Number(combos.COPYBG) === 0;
    return Number(combos.NOISE) === 1;
  }
  if (family === 'shine') {
    if (Object.hasOwn(combos, 'EDGES')) return Number(combos.EDGES) === 4 && Number(combos.SAMPLES) === 1;
    if (Object.hasOwn(combos, 'KERNEL')) return Number(combos.KERNEL) === 0;
    if (Object.hasOwn(combos, 'BLENDMODE') && Object.hasOwn(combos, 'COPYBG')) return Number(combos.BLENDMODE) === 9 && Number(combos.COPYBG) === 0;
    return Number(combos.NOISE) === 1;
  }
  if (family === 'lightshafts') {
    const base = Number(combos.BLENDMODE) === 31 && Number(combos.WRITEALPHA) === 0 && Number(combos.MASK) === 0;
    if (!base) return false;
    const rayMode = Number(combos.RAYMODE) || 0; const rendering = Number(combos.RENDERING) || 0; const corner = Number(combos.RAYCORNER) || 0;
    if (Number(combos.DIRECTDRAW) === 1) {
      // Standalone shape beams bypass an input texture.  Admit the two ray
      // geometries that have device fixtures: linear (edge-to-edge) and the
      // verified top-right corner fan used by the 3674480971 scene.
      if (rayMode === 0) return rendering === 0 || rendering === 1;
      return rayMode === 2 && corner === 1 && (rendering === 0 || rendering === 1);
    }
    return rayMode === 0 && [0, 1].includes(rendering) && corner === 0;
  }
  if (family === 'cursorripple') {
    const keys = Object.keys(combos).sort().join(',');
    if (keys === 'PERSPECTIVE') return Number(combos.PERSPECTIVE) === 1;
    if (keys === 'MASK,PERSPECTIVE,REFLECTION') return Number(combos.PERSPECTIVE) === 1 && Number(combos.REFLECTION) === 1 && Number(combos.MASK) === 0;
    if (keys === 'PERSPECTIVE,SHADING') return Number(combos.PERSPECTIVE) === 1 && Number(combos.SHADING) === 0;
    return false;
  }
  if (family === 'blur') {
    if (context.shader === 'effects/blur_downsample4') return Object.keys(combos).length === 0;
    if (context.shader === 'effects/blur_gaussian') return Number(combos.KERNEL) === 2 && (combos.VERTICAL === undefined || [0, 1].includes(Number(combos.VERTICAL)));
    if (context.shader === 'effects/blur_combine') {
      if (Object.keys(combos).sort().join(',') !== 'BLENDMODE,BLURALPHA,COMPOSITE,COMPOSITEMONO,MASK') return false;
      if (Number(combos.COMPOSITE) !== 2 || Number(combos.BLENDMODE) !== 26 || Number(combos.COMPOSITEMONO) !== 0 || Number(combos.BLURALPHA) !== 1 || Number(combos.MASK) !== 0) return false;
      const values = context.instance?.constantshadervalues || {};
      const vector = (value) => Array.isArray(value) ? value : String(value ?? '').trim().split(/[\s,]+/).filter(Boolean);
      const alpha = Number(values.compositealpha); const color = vector(values.compositecolor).map(Number); const offset = vector(values.compositeoffset).map(Number);
      return alpha === 1 && color.length === 3 && color.every((item) => item === 1) && offset.length === 2 && offset.every((item) => item === 0);
    }
    return false;
  }
  return false;
}

function verifiedEffectStructure(family, definition) {
  const passes = Array.isArray(definition.passes) ? definition.passes : []; const targets = passes.map((pass) => pass.target || null); const fbos = Array.isArray(definition.fbos) ? definition.fbos : [];
  const single = ['waterripple', 'foliagesway', 'clouds', 'opacity', 'waterwaves', 'pulse', 'tint', 'shake', 'iris', 'swing', 'twirl', 'lightshafts'];
  if (single.includes(family)) return passes.length === 1 && !fbos.length && passes.every((pass) => !pass.target && !pass.source && !(pass.bind || []).length);
  const names = (wanted, count = wanted.length) => fbos.length === count && wanted.every((name) => fbos.some((item) => item.name === name));
  if (family === 'localcontrast') return names(['_rt_QuarterCompoBuffer1', '_rt_QuarterCompoBuffer2']) && targets.join('|') === '_rt_QuarterCompoBuffer1|_rt_QuarterCompoBuffer2|_rt_QuarterCompoBuffer1|';
  if (family === 'godrays') return names(['_rt_HalfCompoBuffer1', '_rt_HalfCompoBuffer2']) && targets.join('|') === '_rt_HalfCompoBuffer1|_rt_HalfCompoBuffer2|_rt_HalfCompoBuffer1|_rt_HalfCompoBuffer2|';
  if (family === 'shine') return names(['_rt_HalfCompoBuffer1', '_rt_HalfCompoBuffer2']) && targets.join('|') === '_rt_HalfCompoBuffer1|_rt_HalfCompoBuffer2|_rt_HalfCompoBuffer1|_rt_HalfCompoBuffer2|';
  if (family === 'glitter') return names(['_rt_GlitterTiles']) && fbos[0].format === 'r8' && Number(fbos[0].width) === 256 && Number(fbos[0].height) === 256 && targets.join('|') === '_rt_GlitterTiles|';
  if (family === 'cursorripple') {
    const bindings = passes.map((pass) => (pass.bind || []).map((binding) => `${binding.index}:${binding.name}`).join(',')).join('|');
    return names(['_rt_EightBuffer1', '_rt_EightBuffer2']) && fbos.every((item) => item.format === 'rgba8888' && Number(item.fit) === 512 && !item.width && !item.height)
      && targets.join('|') === '_rt_EightBuffer1|_rt_EightBuffer2|'
      && bindings === '0:_rt_EightBuffer2|0:_rt_EightBuffer1|0:_rt_EightBuffer2,1:previous';
  }
  if (family === 'blur') {
    const bindings = passes.map((pass) => (pass.bind || []).map((binding) => `${binding.index}:${binding.name}`).join(',')).join('|');
    return names(['_rt_QuarterCompoBuffer1', '_rt_QuarterCompoBuffer2']) && fbos.every((item) => item.format === 'rgba_backbuffer' && Number(item.scale) === 4)
      && targets.join('|') === '_rt_QuarterCompoBuffer1|_rt_QuarterCompoBuffer2|_rt_QuarterCompoBuffer1|'
      && bindings === '0:previous|0:_rt_QuarterCompoBuffer1|0:_rt_QuarterCompoBuffer2|0:_rt_QuarterCompoBuffer1,2:previous';
  }
  return false;
}

function decodeJson(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return JSON.parse(new TextDecoder('utf-16-le').decode(bytes.subarray(2)));
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return JSON.parse(new TextDecoder('utf-16-be').decode(bytes.subarray(2)));
  return JSON.parse(utf8.decode(bytes).replace(/^\uFEFF/, ''));
}

export function readPackageIndex(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size; if (size < 16 || size > 2 * 1024 * 1024 * 1024) throw new Error('Scene package has an unsupported size');
    let header = Buffer.alloc(Math.min(size, 262144)); fs.readSync(fd, header, 0, header.length, 0);
    const u32 = (offset) => header.readUInt32LE(offset);
    const magicLength = u32(0); if (magicLength < 4 || magicLength > 16) throw new Error('Invalid scene.pkg signature');
    const magic = header.toString('ascii', 4, 4 + magicLength); if (!magic.startsWith('PKGV')) throw new Error('Unsupported scene.pkg version');
    const count = u32(4 + magicLength); if (count > 200000) throw new Error('Invalid scene.pkg entry count');
    let cursor = 8 + magicLength; const raw = [];
    for (let i = 0; i < count; i += 1) {
      if (cursor + 12 > header.length) throw new Error('Scene package header is too large');
      const length = u32(cursor); cursor += 4; if (cursor + length + 8 > header.length) throw new Error('Truncated scene.pkg entry table');
      const name = utf8.decode(header.subarray(cursor, cursor + length)); cursor += length; const offset = u32(cursor); const entrySize = u32(cursor + 4); cursor += 8;
      raw.push([name, offset, entrySize]);
    }
    const dataStart = cursor; const index = new Map();
    for (const [name, offset, entrySize] of raw) { if (dataStart + offset + entrySize > size) throw new Error(`Invalid scene.pkg entry bounds: ${name}`); index.set(name, { offset: dataStart + offset, size: entrySize }); }
    return { fd, size, magic, version: Number(magic.slice(4)) || 0, dataStart, index };
  } catch (error) { fs.closeSync(fd); throw error; }
}

export function readPackageEntry(pkg, name) {
  const entry = pkg.index.get(name); if (!entry) return null; const bytes = Buffer.allocUnsafe(entry.size);
  const read = fs.readSync(pkg.fd, bytes, 0, entry.size, entry.offset); if (read !== entry.size) throw new Error(`Could not read ${name} from scene.pkg`); return bytes;
}

export function closePackage(pkg) { try { fs.closeSync(pkg.fd); } catch {} }

function jsonEntry(pkg, name) { const bytes = readPackageEntry(pkg, name); return bytes ? decodeJson(bytes) : null; }

function visibleByDefault(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value.value !== false && value.value !== 0;
  return value !== false && value !== 0;
}

function inspectTextObject(pkg, object) {
  const issues = []; const text = object.text && typeof object.text === 'object' ? object.text : {}; const profile = sceneText.analyze(text.script);
  if (!profile) issues.push('SceneScript is outside the verified clock/calendar subset');
  if (typeof object.font !== 'string' || !pkg.index.has(object.font)) issues.push('embedded font is missing');
  if (object.opaquebackground === true) issues.push('opaque text background is not verified');
  if (object.limitrows === true || object.limitwidth === true || object.limituseellipsis === true || object.blockalign === true) issues.push('advanced row/width/block layout is not verified');
  const size = String(object.size || '').trim().split(/\s+/).map(Number);
  if (!(size[0] > 0 && size[1] > 0 && size[0] <= 4096 && size[1] <= 4096)) issues.push('text canvas size is outside 1..4096');
  const effects = (Array.isArray(object.effects) ? object.effects : []).filter((effect) => effect && visibleByDefault(effect.visible));
  if (effects.length > 1) issues.push('more than one text effect is not verified');
  for (const effect of effects) {
    let definition = null; try { definition = jsonEntry(pkg, String(effect.file || '')); } catch {}
    const passes = Array.isArray(definition?.passes) ? definition.passes : []; const fbos = Array.isArray(definition?.fbos) ? definition.fbos : [];
    const targets = passes.map((pass) => pass.target || '').join('|'); const binds = (passes[1]?.bind || []).map((binding) => `${binding.index}:${binding.name}`).join(',');
    const instance = Array.isArray(effect.passes) ? effect.passes : []; const scales = instance.map((pass) => Number(String(pass?.constantshadervalues?.scale || '').trim().split(/\s+/)[0]));
    const valid = definition?.replacementkey === 'blur_precise' && passes.length === 2 && fbos.length === 1 && fbos[0].name === '_rt_FullCompoBuffer1' && fbos[0].format === 'rgba_backbuffer' && targets === '_rt_FullCompoBuffer1|' && binds === '0:_rt_FullCompoBuffer1,1:previous' && instance.length === 2 && scales.every((value) => Number.isFinite(value) && value >= 0.01 && value <= 2);
    if (!valid) issues.push('text effect is outside the verified blur_precise configuration');
  }
  return { ok: issues.length === 0, issues, profile, effects: effects.length };
}

/** Static capability classification. It never claims support for a pass that
 * the independent renderer has not implemented; UI and scheduler use this. */
export function inspectScenePackage(file) {
  let pkg;
  try {
    pkg = readPackageIndex(file); const scene = jsonEntry(pkg, 'scene.json'); if (!scene) throw new Error('scene.json is missing');
    const objects = Array.isArray(scene.objects) ? scene.objects : []; const renderers = new Set(); const materials = new Set(); const blockers = []; let imageObjects = 0; let particleObjects = 0; let shapeObjects = 0; let textObjects = 0; let otherObjects = 0; let effectReferences = 0; let verifiedEffectPasses = 0; let verifiedFramebuffers = 0; let animatedModels = 0; let audioObjects = 0;
    const unsupportedShaders = new Set(); const unsupportedRendererNames = new Set(); let nativeTexts = 0; let scriptedVisibility = 0; let ropeTrails = 0; let particleCapacity = 0;
    const failEffect = (label, reason) => blockers.push(`effect reference ${label}: ${reason}`);
    const checkEffects = (effects) => {
      for (const effect of effects) {
        const label = String(effect?.file || '<unknown>');
        let definition;
        try { definition = jsonEntry(pkg, label); } catch { failEffect(label, 'definition is unreadable'); continue; }
        if (!definition) { failEffect(label, 'definition is missing'); continue; }
        const family = String(definition.replacementkey || '');
        if (!VERIFIED_EFFECT_FAMILIES.has(family)) { failEffect(label, `${family || 'unnamed'} shader family is not yet verified`); continue; }
        if (!verifiedEffectStructure(family, definition)) { failEffect(label, `${family} effect pass graph does not match a verified implementation`); continue; }
        const declared = Array.isArray(definition.passes) ? definition.passes : [];
        if (!declared.length) { failEffect(label, 'has no passes'); continue; }
        const fboDefinitions = Array.isArray(definition.fbos) ? definition.fbos : []; const fboNames = new Set(fboDefinitions.map((item) => String(item.name || '')));
        if (fboDefinitions.some((item) => !item.name || !['rgba_backbuffer', 'rgba8888', 'rgba', 'r8', 'rg88'].includes(String(item.format || 'rgba8888'))) || fboNames.size !== fboDefinitions.length) { failEffect(label, 'has an unsupported render-target definition'); continue; }
        if (declared.some((pass) => pass.source || (pass.target && !fboNames.has(String(pass.target))) || (pass.bind || []).some((binding) => String(binding.name) !== 'previous' && !fboNames.has(String(binding.name))))) { failEffect(label, 'has an unresolved render-target binding'); continue; }
        verifiedFramebuffers += fboDefinitions.length;
        let familyFailed = false;
        for (let passIndex = 0; passIndex < declared.length && !familyFailed; passIndex += 1) {
          const effectPass = declared[passIndex]; let material;
          try { material = jsonEntry(pkg, effectPass.material); } catch { material = null; }
          if (!material) { failEffect(label, 'material is missing or unreadable'); familyFailed = true; break; }
          const materialPasses = Array.isArray(material.passes) ? material.passes : [];
          if (!materialPasses.length) { failEffect(label, 'material has no pass'); familyFailed = true; break; }
          const instance = Array.isArray(effect.passes) ? (effect.passes[passIndex] || effect.passes[0] || {}) : {};
          for (const materialPass of materialPasses) {
            if (materialPass.target || materialPass.source) { failEffect(label, 'material pass targets another surface'); familyFailed = true; break; }
            const shaderName = String(materialPass.shader || ''); const vertexBytes = shaderName ? readPackageEntry(pkg, `shaders/${shaderName}.vert`) : null; const fragmentBytes = shaderName ? readPackageEntry(pkg, `shaders/${shaderName}.frag`) : null;
            if (!vertexBytes || !fragmentBytes) { failEffect(label, `shader ${shaderName || '<missing>'} is incomplete`); familyFailed = true; break; }
            const vertexSource = utf8.decode(vertexBytes); const fragmentSource = utf8.decode(fragmentBytes);
            const resolveInclude = (name) => { const direct = readPackageEntry(pkg, name); if (direct) return utf8.decode(direct); const relative = `shaders/${name}`; const nested = readPackageEntry(pkg, relative); return nested ? utf8.decode(nested) : null; };
            const combos = shaderCompiler.resolveCombos(vertexSource, fragmentSource, materialPass, instance); const compiled = shaderCompiler.compilePair(vertexSource, fragmentSource, { combos, resolveInclude });
            if (!compiled.ok) { failEffect(label, `${shaderName}: ${compiled.error}`); familyFailed = true; break; }
            if (!verifiedEffectCombos(family, compiled.combos, { shader: shaderName, instance })) { failEffect(label, `${family} uses an unverified shader configuration (${JSON.stringify(compiled.combos)})`); familyFailed = true; break; }
            verifiedEffectPasses += 1;
          }
        }
      }
    };
    for (const object of objects) {
      if (!visibleByDefault(object.visible)) continue;
      if (object.visible && typeof object.visible === 'object' && String(object.visible.script || '').trim()) scriptedVisibility += 1;
      const effects = (Array.isArray(object.effects) ? object.effects : []).filter((effect) => effect && visibleByDefault(effect.visible));
      if (effects.length) effectReferences += effects.length;
      if (Array.isArray(object.animationlayers) && object.animationlayers.length) animatedModels += 1;
      if (object.sound || object.volume !== undefined || object.startsilent !== undefined) audioObjects += 1;
      // LiveWall is intentionally silent (D-STABILITY-1).  A sound-only
      // object has no visual contribution, so its audio bytes are ignored
      // rather than treated as an unimplemented visual layer.
      if ((object.sound || object.volume !== undefined || object.startsilent !== undefined) && !object.image && !object.particle && object.shape === undefined && !Object.hasOwn(object, 'text')) continue;
      if (object.image) {
        imageObjects += 1;
        try { if (/^models[\\/]util[\\/]fullscreenlayer\.json$/i.test(object.image)) { if (effects.length) checkEffects(effects); } else { const model = jsonEntry(pkg, object.image); if (model?.material) materials.add(model.material); if (effects.length) { const material = model?.material ? jsonEntry(pkg, model.material) : null; const basePasses = (material?.passes || []).filter((pass) => !pass.target && !pass.source); if (basePasses.length < 1 || basePasses.length > 4) blockers.push(`effect chain ${effects.length} reference(s) requires 1..4 base material passes; found ${basePasses.length}`); else checkEffects(effects); } } }
        catch { blockers.push('unreadable image model'); }
      } else if (object.particle) {
        if (effects.length) for (const effect of effects) failEffect(String(effect.file || '<unknown>'), 'layer effects are only supported on image layers');
        particleObjects += 1;
        try {
          const system = jsonEntry(pkg, object.particle); const rendererSpecs = Array.isArray(system?.renderer) ? system.renderer : []; for (const renderer of rendererSpecs) if (renderer?.name) renderers.add(renderer.name); particleCapacity += Math.max(0, Math.trunc(Number(system?.maxcount) || 0));
          const material = system?.material ? jsonEntry(pkg, system.material) : null; if (!material) blockers.push('particle material is missing');
          for (const pass of material?.passes || []) { const shader = String(pass.shader || 'genericparticle'); if (shader !== 'genericparticle') unsupportedShaders.add(shader); }
          if (!Array.isArray(material?.passes) || !material.passes.some((pass) => Array.isArray(pass.textures) && pass.textures.length)) blockers.push('particle material has no texture pass');
          const ropeSpec = rendererSpecs.length === 1 && rendererSpecs[0]?.name === 'ropetrail' ? rendererSpecs[0] : null; const ropeLength = Number(ropeSpec?.length); const initNames = new Set((system?.initializer || []).map((item) => item.name)); const operatorNames = new Set((system?.operator || []).map((item) => item.name)); const emitterNames = new Set((system?.emitter || []).map((item) => item.name));
          const verifiedRope = Boolean(ropeSpec) && (material?.passes || []).some((pass) => (pass.shader || 'genericparticle') === 'genericparticle' && Array.isArray(pass.textures) && pass.textures.length) && Number.isFinite(ropeLength) && ropeLength >= 0.05 && ropeLength <= 5 && Number(system.maxcount) >= 1 && Number(system.maxcount) <= 32 && Number(system.starttime || 0) <= 12 && [...initNames].every((name) => ['lifetimerandom', 'sizerandom', 'velocityrandom', 'colorrandom'].includes(name)) && [...operatorNames].every((name) => ['movement', 'alphafade'].includes(name)) && [...emitterNames].every((name) => ['boxrandom', 'sphererandom'].includes(name));
          if (verifiedRope) ropeTrails += 1; for (const name of rendererSpecs.map((renderer) => renderer?.name).filter(Boolean)) if (name !== 'sprite' && !(verifiedRope && name === 'ropetrail')) unsupportedRendererNames.add(name);
        }
        catch { blockers.push('unreadable particle system'); }
      } else if (object.shape !== undefined) {
        // A shape is a procedural primitive, not an image substitute.  Only a
        // full-projection quad backed by a verified direct-draw effect has a
        // real producer in the independent renderer.
        if (object.shape === 'quad' && effects.length) { shapeObjects += 1; checkEffects(effects); }
        else blockers.push(`shape ${String(object.shape || '<missing>')} has no verified direct-draw effect`);
      } else if (Object.hasOwn(object, 'text')) {
        textObjects += 1; const inspected = inspectTextObject(pkg, object);
        if (inspected.ok) nativeTexts += 1; else for (const issue of inspected.issues) blockers.push(`text layer ${object.name || object.id || textObjects}: ${issue}`);
      }
      else otherObjects += 1;
    }
    for (const name of materials) {
      try { const material = jsonEntry(pkg, name); for (const pass of material?.passes || []) { const shader = String(pass.shader || 'genericimage2'); if (!/^genericimage[234]$/.test(shader) && !/^genericparticle$/.test(shader)) unsupportedShaders.add(shader); } }
      catch { blockers.push('unreadable material'); }
    }
    if (textObjects && nativeTexts !== textObjects) blockers.push(`${textObjects - nativeTexts} text layer(s) outside verified subset`);
    if (scriptedVisibility) blockers.push(`${scriptedVisibility} scripted visibility layer(s)`);
    if (otherObjects) blockers.push(`${otherObjects} layer(s) outside image/particle`);
    if (animatedModels) blockers.push(`${animatedModels} animated model layer(s)`);
    if (unsupportedRendererNames.size) blockers.push(`particle renderer ${[...unsupportedRendererNames].join('/')}`);
    if (particleCapacity > PARTICLE_CAPACITY_BUDGET) blockers.push(`particle capacity ${particleCapacity} exceeds the ${PARTICLE_CAPACITY_BUDGET} stability budget`);
    if (unsupportedShaders.size) blockers.push(`shader ${[...unsupportedShaders].join(',')}`);
    if (!objects.length) blockers.push('no scene objects');
    const uniqueBlockers = [...new Set(blockers)];
    const support = uniqueBlockers.length ? ((imageObjects || particleObjects) ? 'experimental' : 'unsupported') : 'native';
    return { support, playable: support === 'native', quality: support === 'native' ? 'native-realtime' : support === 'experimental' ? 'base-layers-only' : 'none', blockers: uniqueBlockers, features: { packageVersion: pkg.version, entries: pkg.index.size, objects: objects.length, images: imageObjects, particles: particleObjects, particleCapacity, shapes: shapeObjects, texts: textObjects, nativeTexts, ropeTrails, other: otherObjects, effects: effectReferences, verifiedEffectPasses, verifiedFramebuffers, renderers: [...renderers], materials: materials.size, unsupportedShaders: [...unsupportedShaders], mutedAudioObjects: audioObjects } };
  } catch (error) { return { support: 'unsupported', playable: false, quality: 'none', blockers: [String(error?.message || error)], features: {} }; }
  finally { if (pkg) closePackage(pkg); }
}
