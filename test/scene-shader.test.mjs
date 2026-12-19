import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneShaderCompiler } from '../src/scene-shader.mjs';

const compiler = sceneShaderCompiler();

const vertex = `
// [COMBO] {"combo":"MODE","default":0}
uniform mat4 g_ModelViewProjectionMatrix;
uniform sampler2D g_Texture0;
uniform sampler2D g_Texture1; // {"combo":"MASK","mode":"opacitymask"}
attribute vec3 a_Position;
attribute vec2 a_TexCoord;
varying vec4 v_TexCoord;
void main() {
  gl_Position = mul(vec4(a_Position, 1.0), g_ModelViewProjectionMatrix);
  v_TexCoord = a_TexCoord.xyxy;
#if MODE == 1
  v_TexCoord.xy *= 99;
#else
  v_TexCoord.zw *= 2;
#endif
}
`;

const fragment = `
#include "common.h"
varying vec4 v_TexCoord;
uniform sampler2D g_Texture0;
#if MASK
float mask = 1.0;
#else
float mask = 0.5;
#endif
void main() {
  vec3 x = texture(g_Texture0, v_TexCoord.xy).rgb * 2 - 1;
  gl_FragColor = vec4(saturate(x), mask);
}
`;

test('Scene shader translator resolves combos and emits GLSL ES 3.00 stages without eval', () => {
  const combos = compiler.resolveCombos(vertex, fragment, { textures: [null, 'mask'] }, { combos: { MODE: 0 } });
  assert.equal(combos.MODE, 0); assert.equal(combos.MASK, 1);
  const result = compiler.compilePair(vertex, fragment, { combos }); assert.equal(result.ok, true, result.error);
  assert.match(result.vertex, /#version 300 es/); assert.match(result.vertex, /#define MODE 0/); assert.match(result.vertex, /#define MASK 1/);
  assert.match(result.vertex, /in vec3 a_Position/); assert.match(result.vertex, /out vec4 v_TexCoord/); assert.doesNotMatch(result.vertex, /99\.0/); assert.match(result.vertex, /\*= 2\.0/);
  assert.match(result.fragment, /in vec4 v_TexCoord/); assert.match(result.fragment, /out vec4 livewall_FragColor/); assert.match(result.fragment, /livewall_FragColor = vec4/); assert.doesNotMatch(result.fragment, /gl_FragColor/); assert.doesNotMatch(result.fragment, /texSample2D\(g_Texture0/);
  assert.match(result.fragment, /\* 2\.0 - 1\.0/); assert.doesNotMatch(result.fragment, /\beval\b|\bFunction\b/);
});

test('Scene shader translator follows C preprocessor zero defaults and rejects malformed conditionals', () => {
  const unresolved = compiler.resolveCombos(vertex, fragment, {}, {}); assert.equal(unresolved.MASK, 0);
  const missing = compiler.compilePair(vertex.replace('#if MODE == 1', '#if MISSING == 1'), fragment, { combos: { MODE: 0, MASK: 1 } });
  assert.equal(missing.ok, true, missing.error); assert.doesNotMatch(missing.vertex, /99\.0/); assert.match(missing.vertex, /\*= 2\.0/);
  const unbalanced = compiler.compilePair(vertex.replace('#endif', ''), fragment, { combos: { MODE: 0, MASK: 1 } });
  assert.equal(unbalanced.ok, false); assert.match(unbalanced.error, /Unterminated conditional/);
  assert.doesNotMatch(sceneShaderCompiler.toString(), /new Function\b|Function\s*\(/);
});

test('Scene shader translator keeps integer array and loop grammar while promoting float literals', () => {
  const source = `attribute vec3 a_Position; attribute vec2 a_TexCoord; varying vec2 v_TexCoord[4];
void main(){ v_TexCoord[0]=a_TexCoord; const int taps=4; float total=0.0; for(int i=0;i<taps;++i){ total += 1; } gl_Position=vec4(a_Position+vec3(total),1.0); }`;
  const compiled = compiler.compilePair(source, 'void main(){}', { combos: {} }); assert.equal(compiled.ok, true, compiled.error);
  assert.match(compiled.vertex, /v_TexCoord\[4\]/); assert.match(compiled.vertex, /const int taps=4;/); assert.match(compiled.vertex, /for \(int i=0;i<taps;\+\+i\)/); assert.match(compiled.vertex, /v_TexCoord\[0\]/); assert.match(compiled.vertex, /total \+= 1\.0/);
});

test('Scene shader translator maps HLSL atan2 and resolves RGBA format combos without eval', () => {
  const source = `// [COMBO] {"combo":"RAYMODE","default":2}
attribute vec3 a_Position; void main(){ float a = atan2(a_Position.y, a_Position.x); gl_Position = vec4(a); }`;
  const fragment = `// [COMBO] {"combo":"RENDERING","default":1}
uniform sampler2D g_Texture2; // {"formatcombo":true,"default":"gradient/example"}
void main(){
#if TEX2FORMAT == FORMAT_R8 || TEX2FORMAT == FORMAT_RG88
  vec3 c = texture(g_Texture2, vec2(0.5)).rrr;
#else
  vec3 c = texture(g_Texture2, vec2(0.5)).rgb;
#endif
  gl_FragColor = vec4(c, 1.0);
}`;
  const combos = compiler.resolveCombos(source, fragment, { textures: [null, null, 'gradient/example'] }, {});
  assert.equal(combos.TEX2FORMAT, 4);
  const result = compiler.compilePair(source, fragment, { combos }); assert.equal(result.ok, true, result.error);
  assert.match(result.vertex, /float a = atan\(a_Position\.y, a_Position\.x\)/); assert.doesNotMatch(result.vertex, /atan2/);
  assert.match(result.fragment, /\.rgb;/); assert.doesNotMatch(result.fragment, /TEX2FORMAT == FORMAT_R8/);
});

test('Scene shader translator supplies bounded composite and overlay helpers without external headers', () => {
  const source = `
// [COMBO] {"combo":"COMPOSITE","default":2}
// [COMBO] {"combo":"BLENDMODE","default":26}
// [COMBO] {"combo":"COMPOSITEMONO","default":0}
// [COMBO] {"combo":"BLURALPHA","default":1}
#include "common_composite.h"
uniform sampler2D g_Texture0;
uniform sampler2D g_Texture1; // {"combo":"MASK","mode":"opacitymask"}
uniform sampler2D g_Texture2;
varying vec4 v_TexCoord;
void main(){
  vec4 blurred = texture(g_Texture0, ApplyCompositeOffset(v_TexCoord.xy, vec2(4.0)));
  vec4 result = ApplyComposite(texture(g_Texture2, v_TexCoord.xy), blurred);
  gl_FragColor = vec4(ApplyBlending(BLENDMODE, result.rgb, blurred.rgb, blurred.a), result.a);
}`;
  const combos = { COMPOSITE: 2, BLENDMODE: 26, COMPOSITEMONO: 0, BLURALPHA: 1, MASK: 0 };
  const result = compiler.compilePair('attribute vec3 a_Position; attribute vec2 a_TexCoord; varying vec4 v_TexCoord; void main(){v_TexCoord=a_TexCoord.xyxy;gl_Position=vec4(a_Position,1.0);}', source, { combos });
  assert.equal(result.ok, true, result.error);
  assert.match(result.fragment, /vec2 ApplyCompositeOffset\(/); assert.match(result.fragment, /vec4 ApplyComposite\(/); assert.match(result.fragment, /float coverage = original\.a/);
  assert.match(result.fragment, /vec3 overlaid = mix\(low, high, step\(vec3\(0\.5\), destination\)\)/); assert.doesNotMatch(result.fragment, /Unsupported shader include/);
});
