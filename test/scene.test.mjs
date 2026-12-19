import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectScenePackage, readPackageEntry, readPackageIndex, closePackage } from '../src/scene-package.mjs';

function pkg(files, magic = 'PKGV0012') {
  const names = Object.keys(files); const encoded = names.map((name) => Buffer.from(name));
  const headerSize = 4 + magic.length + 4 + encoded.reduce((sum, name) => sum + 4 + name.length + 8, 0);
  const data = Buffer.concat(names.map((name) => Buffer.from(typeof files[name] === 'string' ? files[name] : JSON.stringify(files[name]))));
  let cursor = 0; const header = []; const magicBytes = Buffer.from(magic); const high = Buffer.alloc(4); high.writeUInt32LE(magicBytes.length); header.push(high, magicBytes); const count = Buffer.alloc(4); count.writeUInt32LE(names.length); header.push(count);
  for (const name of encoded) { const key = name.toString(); const length = Buffer.alloc(4); length.writeUInt32LE(name.length); const offset = Buffer.alloc(4); offset.writeUInt32LE(cursor); const size = Buffer.alloc(4); size.writeUInt32LE(Buffer.byteLength(typeof files[key] === 'string' ? files[key] : JSON.stringify(files[key]))); header.push(length, name, offset, size); cursor += size.readUInt32LE(); }
  return Buffer.concat([...header, data]);
}

function inspect(value) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-scene-')); const file = path.join(dir, 'scene.pkg'); fs.writeFileSync(file, value);
  try { return inspectScenePackage(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const baseScene = (object = {}) => ({ general: {}, objects: [{ id: 1, image: 'models/a.json', origin: '50 50 0', size: '100 100', ...object }] });
const baseFiles = (object) => ({
  'scene.json': baseScene(object),
  'models/a.json': { autosize: true, material: 'materials/a.json' },
  'materials/a.json': { passes: [{ shader: 'genericimage2', textures: ['a'], blending: 'translucent' }] },
});

test('PKGV index reads every embedded entry without relying on external packages', () => {
  const bytes = pkg({ 'scene.json': { objects: [] }, 'materials/纹理.tex': 'binary', 'shaders/custom.frag': 'void main(){}' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-pkg-')); const file = path.join(dir, 'scene.pkg'); fs.writeFileSync(file, bytes); const index = readPackageIndex(file);
  try { assert.equal(index.magic, 'PKGV0012'); assert.equal(index.index.size, 3); assert.equal(readPackageEntry(index, 'materials/纹理.tex').toString(), 'binary'); assert.match(readPackageEntry(index, 'shaders/custom.frag').toString(), /main/); }
  finally { closePackage(index); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Scene classifier marks only complete base-layer packages native', () => {
  const native = inspect(pkg(baseFiles())); assert.equal(native.support, 'native'); assert.equal(native.playable, true); assert.equal(native.features.images, 1); assert.deepEqual(native.blockers, []);
  const effects = inspect(pkg(baseFiles({ effects: [{ file: 'effects/blur/effect.json' }] }))); assert.equal(effects.support, 'experimental'); assert.equal(effects.playable, false); assert.match(effects.blockers.join(' '), /effect reference/);
  const animated = inspect(pkg(baseFiles({ animationlayers: [{ animation: 1 }] }))); assert.equal(animated.support, 'experimental'); assert.match(animated.blockers.join(' '), /animated model/);
});

test('Scene classifier records unsupported renderers and corrupt packages as non-native', () => {
  const ropeFiles = baseFiles({ image: null, particle: 'particles/rope.json' }); ropeFiles['particles/rope.json'] = { renderer: [{ name: 'rope' }], material: 'materials/p.json' }; ropeFiles['materials/p.json'] = { passes: [{ shader: 'genericparticle', textures: ['particle/rope'] }] };
  const rope = inspect(pkg(ropeFiles)); assert.equal(rope.support, 'experimental'); assert.match(rope.blockers.join(' '), /particle renderer rope/);
  const bad = inspect(Buffer.from('not a package')); assert.equal(bad.support, 'unsupported'); assert.equal(bad.playable, false); assert.match(bad.blockers[0], /unsupported size|signature/);
});

test('Scene classifier enforces particle capacity and the verified ropetrail subset', () => {
  const ropeFiles = baseFiles({ image: null, particle: 'particles/rope.json' });
  ropeFiles['particles/rope.json'] = { renderer: [{ name: 'ropetrail', length: 1.5 }], maxcount: 16, starttime: 2, material: 'materials/p.json', initializer: [{ name: 'lifetimerandom' }, { name: 'sizerandom' }], operator: [{ name: 'movement' }, { name: 'alphafade' }], emitter: [{ name: 'boxrandom', rate: 2 }] };
  ropeFiles['materials/p.json'] = { passes: [{ shader: 'genericparticle', textures: ['particle/halo'] }] };
  const rope = inspect(pkg(ropeFiles)); assert.equal(rope.support, 'native', rope.blockers.join('; ')); assert.equal(rope.features.ropeTrails, 1);
  const unsupported = structuredClone(ropeFiles); unsupported['particles/rope.json'].operator.push({ name: 'turbulence' }); const blockedRope = inspect(pkg(unsupported)); assert.equal(blockedRope.support, 'experimental'); assert.match(blockedRope.blockers.join(' '), /particle renderer ropetrail/);
  const within = structuredClone(ropeFiles); within['particles/rope.json'].renderer = [{ name: 'sprite' }]; within['particles/rope.json'].maxcount = 4200; const admitted = inspect(pkg(within)); assert.equal(admitted.support, 'native', admitted.blockers.join('; ')); assert.equal(admitted.features.particleCapacity, 4200);
  const capacity = structuredClone(within); capacity['particles/rope.json'].maxcount = 4225; const heavy = inspect(pkg(capacity)); assert.equal(heavy.support, 'experimental'); assert.equal(heavy.features.particleCapacity, 4225); assert.match(heavy.blockers.join(' '), /exceeds the 4224 stability budget/);
});

function verifiedEffectFiles() {
  const files = baseFiles({ effects: [{ file: 'effects/opacity/effect.json', visible: true, passes: [{ constantshadervalues: { alpha: 1 }, textures: [null, 'mask'] }] }] });
  files['effects/opacity/effect.json'] = { replacementkey: 'opacity', passes: [{ material: 'materials/effects/opacity.json' }] };
  files['materials/effects/opacity.json'] = { passes: [{ shader: 'effects/opacity', textures: [] }] };
  files['shaders/effects/opacity.vert'] = 'uniform mat4 g_ModelViewProjectionMatrix; attribute vec3 a_Position; attribute vec2 a_TexCoord; varying vec2 vUv; void main(){vUv=a_TexCoord;gl_Position=mul(vec4(a_Position,1.0),g_ModelViewProjectionMatrix);}';
  files['shaders/effects/opacity.frag'] = 'uniform sampler2D g_Texture0; uniform sampler2D g_Texture1; varying vec2 vUv; void main(){vec4 c=texture(g_Texture0,vUv); c.a*=texture(g_Texture1,vUv).r; gl_FragColor=c;}';
  return files;
}

test('Scene classifier admits only compiled effects with verified pass graphs', () => {
  const native = inspect(pkg(verifiedEffectFiles())); assert.equal(native.support, 'native'); assert.equal(native.playable, true); assert.equal(native.features.effects, 1); assert.equal(native.features.verifiedEffectPasses, 1); assert.deepEqual(native.blockers, []);
  const unknown = verifiedEffectFiles(); unknown['effects/opacity/effect.json'].replacementkey = 'xray'; const experimental = inspect(pkg(unknown)); assert.equal(experimental.support, 'experimental'); assert.match(experimental.blockers.join(' '), /xray shader family is not yet verified/);
  const target = verifiedEffectFiles(); target['effects/opacity/effect.json'].fbos = [{ name: '_rt_Test' }]; target['effects/opacity/effect.json'].passes[0].target = '_rt_Test'; const fbo = inspect(pkg(target)); assert.equal(fbo.support, 'experimental'); assert.match(fbo.blockers.join(' '), /verified implementation/);
});

function verifiedBlurFiles() {
  const files = baseFiles({ effects: [{ file: 'effects/blur/effect.json', visible: true, passes: [{}, { combos: { KERNEL: 2 } }, { combos: { KERNEL: 2, VERTICAL: 1 } }, { combos: { COMPOSITE: 2, BLENDMODE: 26 }, constantshadervalues: { compositealpha: 1, compositecolor: '1 1 1', compositeoffset: '0 0' } }] }] });
  files['effects/blur/effect.json'] = { replacementkey: 'blur', fbos: [{ name: '_rt_QuarterCompoBuffer1', scale: 4, format: 'rgba_backbuffer' }, { name: '_rt_QuarterCompoBuffer2', scale: 4, format: 'rgba_backbuffer' }], passes: [
    { material: 'materials/effects/blur_downsample4.json', target: '_rt_QuarterCompoBuffer1', bind: [{ name: 'previous', index: 0 }] },
    { material: 'materials/effects/blur_gaussian_x.json', target: '_rt_QuarterCompoBuffer2', bind: [{ name: '_rt_QuarterCompoBuffer1', index: 0 }] },
    { material: 'materials/effects/blur_gaussian_y.json', target: '_rt_QuarterCompoBuffer1', bind: [{ name: '_rt_QuarterCompoBuffer2', index: 0 }] },
    { material: 'materials/effects/blur_combine.json', bind: [{ name: '_rt_QuarterCompoBuffer1', index: 0 }, { name: 'previous', index: 2 }] },
  ] };
  for (const name of ['blur_downsample4', 'blur_gaussian_x', 'blur_gaussian_y', 'blur_combine']) files[`materials/effects/${name}.json`] = { passes: [{ shader: `effects/${name.replace('_x', '').replace('_y', '')}`, combos: name === 'blur_gaussian_y' ? { VERTICAL: 1 } : undefined }] };
  const vertex = 'attribute vec3 a_Position; attribute vec2 a_TexCoord; varying vec2 v_TexCoord; void main(){v_TexCoord=a_TexCoord;gl_Position=vec4(a_Position,1.0);}';
  files['shaders/effects/blur_downsample4.vert'] = vertex; files['shaders/effects/blur_downsample4.frag'] = 'uniform sampler2D g_Texture0; varying vec2 v_TexCoord; void main(){gl_FragColor=texture(g_Texture0,v_TexCoord);}';
  files['shaders/effects/blur_gaussian.vert'] = '// [COMBO] {"combo":"KERNEL","default":0}\n' + vertex; files['shaders/effects/blur_gaussian.frag'] = '#include "common_blur.h"\nuniform sampler2D g_Texture0; varying vec2 v_TexCoord; void main(){gl_FragColor=texture(g_Texture0,v_TexCoord);}';
  files['shaders/effects/blur_combine.vert'] = vertex; files['shaders/effects/blur_combine.frag'] = '// [COMBO] {"combo":"COMPOSITE","default":2}\n// [COMBO] {"combo":"BLENDMODE","default":26}\n// [COMBO] {"combo":"COMPOSITEMONO","default":0}\n// [COMBO] {"combo":"BLURALPHA","default":1}\n#include "common_composite.h"\nuniform sampler2D g_Texture0;\nuniform sampler2D g_Texture1; // {"combo":"MASK","mode":"opacitymask"}\nuniform sampler2D g_Texture2; varying vec2 v_TexCoord; void main(){gl_FragColor=ApplyComposite(texture(g_Texture2,v_TexCoord),texture(g_Texture0,v_TexCoord));}';
  return files;
}

test('Scene classifier admits only the verified under-composited quarter-resolution blur graph', () => {
  const files = verifiedBlurFiles(); const native = inspect(pkg(files)); assert.equal(native.support, 'native', native.blockers.join('; ')); assert.equal(native.features.verifiedEffectPasses, 4); assert.equal(native.features.verifiedFramebuffers, 2);
  const tinted = structuredClone(files); tinted['scene.json'].objects[0].effects[0].passes[3].constantshadervalues.compositealpha = 0.5; const alpha = inspect(pkg(tinted)); assert.equal(alpha.support, 'experimental'); assert.match(alpha.blockers.join(' '), /blur uses an unverified shader configuration/);
  const wrongBind = structuredClone(files); wrongBind['effects/blur/effect.json'].passes[2].bind[0].name = 'previous'; const bind = inspect(pkg(wrongBind)); assert.equal(bind.support, 'experimental'); assert.match(bind.blockers.join(' '), /effect pass graph/);
});

test('Scene classifier admits direction-masked shake when the opacity texture is bound', () => {
  const files = baseFiles({ effects: [{ file: 'effects/shake/effect.json', visible: true, passes: [{ combos: { DIRECTION: 1 }, textures: [null, 'masks/direction.tex', null, 'masks/opacity.tex'] }] }] });
  files['effects/shake/effect.json'] = { replacementkey: 'shake', passes: [{ material: 'materials/effects/shake.json' }] };
  files['materials/effects/shake.json'] = { passes: [{ shader: 'effects/shake' }] };
  files['shaders/effects/shake.vert'] = '// [COMBO] {"combo":"AUDIOPROCESSING","default":0}\nattribute vec3 a_Position; void main(){gl_Position=vec4(a_Position,1.0);}';
  files['shaders/effects/shake.frag'] = '// [COMBO] {"combo":"NOISE","default":0}\n// [COMBO] {"combo":"DIRECTION","default":0}\nuniform sampler2D g_Texture0;\nuniform sampler2D g_Texture1; // {"mode":"flowmask","default":"util/noflow"}\nuniform sampler2D g_Texture2; // {"mode":"opacitymask","default":"util/black","combo":"TIMEOFFSET"}\nuniform sampler2D g_Texture3; // {"mode":"opacitymask","combo":"MASK"}\nvoid main(){gl_FragColor=texture(g_Texture0,vec2(0.5));}';
  const masked = inspect(pkg(files)); assert.equal(masked.support, 'native', masked.blockers.join('; '));
  const missingMask = structuredClone(files); missingMask['scene.json'].objects[0].effects[0].passes[0].textures[3] = null; const unmasked = inspect(pkg(missingMask)); assert.equal(unmasked.support, 'native', unmasked.blockers.join('; '));
});

function verifiedCursorFiles() {
  const files = baseFiles({ effects: [{ file: 'effects/cursorripple/effect.json', visible: true, passes: [{}, {}, {}] }] });
  files['effects/cursorripple/effect.json'] = {
    replacementkey: 'cursorripple',
    fbos: [{ name: '_rt_EightBuffer1', fit: 512, format: 'rgba8888' }, { name: '_rt_EightBuffer2', fit: 512, format: 'rgba8888' }],
    passes: [
      { material: 'materials/effects/apply.json', target: '_rt_EightBuffer1', bind: [{ name: '_rt_EightBuffer2', index: 0 }] },
      { material: 'materials/effects/simulate.json', target: '_rt_EightBuffer2', bind: [{ name: '_rt_EightBuffer1', index: 0 }] },
      { material: 'materials/effects/combine.json', bind: [{ name: '_rt_EightBuffer2', index: 0 }, { name: 'previous', index: 1 }] },
    ],
  };
  for (const name of ['apply', 'simulate', 'combine']) files[`materials/effects/${name}.json`] = { passes: [{ shader: `effects/${name}` }] };
  files['shaders/effects/apply.vert'] = '// [COMBO] {"combo":"PERSPECTIVE","default":1}\nattribute vec3 a_Position; void main(){gl_Position=vec4(a_Position,1.0);}';
  files['shaders/effects/apply.frag'] = 'uniform float g_Frametime; uniform vec4 g_PointerState; uniform sampler2D g_Texture0; void main(){gl_FragColor=texture(g_Texture0,vec2(0.5));}';
  files['shaders/effects/simulate.vert'] = '// [COMBO] {"combo":"PERSPECTIVE","default":1}\nattribute vec3 a_Position; void main(){gl_Position=vec4(a_Position,1.0);}';
  files['shaders/effects/simulate.frag'] = '// [COMBO] {"combo":"REFLECTION","default":1}\nuniform sampler2D g_Texture0;\nuniform sampler2D g_Texture1; // {"combo":"MASK","mode":"opacitymask"}\nuniform float g_Frametime; void main(){gl_FragColor=texture(g_Texture0,vec2(0.5));}';
  files['shaders/effects/combine.vert'] = '// [COMBO] {"combo":"PERSPECTIVE","default":1}\nattribute vec3 a_Position; void main(){gl_Position=vec4(a_Position,1.0);}';
  files['shaders/effects/combine.frag'] = '// [COMBO] {"combo":"SHADING","default":0}\nuniform sampler2D g_Texture0; uniform sampler2D g_Texture1; void main(){gl_FragColor=texture(g_Texture1,vec2(0.5));}';
  return files;
}

test('Scene classifier admits only the verified persistent cursorripple graph', () => {
  const native = inspect(pkg(verifiedCursorFiles())); assert.equal(native.support, 'native', native.blockers.join(' ; ')); assert.equal(native.playable, true); assert.equal(native.features.verifiedEffectPasses, 3); assert.equal(native.features.verifiedFramebuffers, 2); assert.deepEqual(native.blockers, []);
  const noMask = verifiedCursorFiles(); noMask['scene.json'].objects[0].effects[0].passes[1] = { combos: { MASK: 1 } }; const masked = inspect(pkg(noMask)); assert.equal(masked.support, 'experimental'); assert.match(masked.blockers.join(' '), /cursorripple uses an unverified shader configuration/);
  const wrongBind = verifiedCursorFiles(); wrongBind['effects/cursorripple/effect.json'].passes[2].bind.pop(); const bind = inspect(pkg(wrongBind)); assert.equal(bind.support, 'experimental'); assert.match(bind.blockers.join(' '), /cursorripple effect pass graph/);
  const small = verifiedCursorFiles(); small['effects/cursorripple/effect.json'].fbos[0].fit = 256; const resized = inspect(pkg(small)); assert.equal(resized.support, 'experimental'); assert.match(resized.blockers.join(' '), /cursorripple effect pass graph/);
});

function verifiedShapeLightFiles() {
  return {
    'scene.json': { general: { orthogonalprojection: { width: 1900, height: 1080 } }, objects: [{ id: 7, name: 'beam', shape: 'quad', effects: [{ file: 'effects/lightshafts/effect.json', visible: true, passes: [{ combos: { DIRECTDRAW: 1, RAYMODE: 2, RENDERING: 1, RAYCORNER: 1 } }] }] }] },
    'effects/lightshafts/effect.json': { replacementkey: 'lightshafts', passes: [{ material: 'materials/effects/lightshafts.json' }] },
    'materials/effects/lightshafts.json': { passes: [{ shader: 'effects/lightshafts' }] },
    'shaders/effects/lightshafts.vert': '// [COMBO] {"combo":"RAYMODE","default":0}\n// [COMBO] {"combo":"RENDERING","default":0}\n// [COMBO] {"combo":"RAYCORNER","default":0}\nattribute vec3 a_Position; void main(){gl_Position=vec4(a_Position,1.0);}',
    'shaders/effects/lightshafts.frag': '// [COMBO] {"combo":"BLENDMODE","default":31}\n// [COMBO] {"combo":"WRITEALPHA","default":0}\n// [COMBO] {"combo":"MASK","default":0}\nuniform sampler2D g_Texture1; // {"default":"util/noise"}\nvoid main(){gl_FragColor=vec4(1.0);}',
  };
}

test('Scene classifier admits direct-draw quad light shafts, parent-safe visibility defaults, and rejects other shapes', () => {
  const native = inspect(pkg(verifiedShapeLightFiles())); assert.equal(native.support, 'native', native.blockers.join(' ; ')); assert.equal(native.playable, true); assert.equal(native.features.shapes, 1); assert.equal(native.features.other, 0); assert.equal(native.features.verifiedEffectPasses, 1);
  const linear = verifiedShapeLightFiles(); linear['scene.json'].objects[0].effects[0].passes[0].combos = { DIRECTDRAW: 1, RENDERING: 1 }; const linearResult = inspect(pkg(linear)); assert.equal(linearResult.support, 'native', linearResult.blockers.join(' ; '));
  const badCorner = verifiedShapeLightFiles(); badCorner['scene.json'].objects[0].effects[0].passes[0].combos.RAYCORNER = 0; const rejected = inspect(pkg(badCorner)); assert.equal(rejected.playable, false); assert.match(rejected.blockers.join(' '), /lightshafts uses an unverified shader configuration/);
  const hidden = verifiedShapeLightFiles(); hidden['scene.json'].objects.push({ id: 9, text: 'disabled by default', visible: { user: 'show', value: false } }); assert.equal(inspect(pkg(hidden)).support, 'native');
  const shown = verifiedShapeLightFiles(); shown['scene.json'].objects.push({ id: 9, text: 'enabled by default', visible: { user: 'show', value: true } }); assert.match(inspect(pkg(shown)).blockers.join(' '), /1 text layer/);
  const unsupported = verifiedShapeLightFiles(); unsupported['scene.json'].objects[0].shape = 'sphere'; assert.equal(inspect(pkg(unsupported)).support, 'unsupported');
});
