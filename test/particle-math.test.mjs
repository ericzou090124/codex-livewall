import test from 'node:test';
import assert from 'node:assert/strict';
import { createSceneParticleMath } from '../src/particle-math.mjs';

const { alphaFade, ramp } = createSceneParticleMath();
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('alpha fade uses lifetime fractions documented by Wallpaper Engine', () => {
  const op = { fadeintime: 0.2, fadeouttime: 0.7 }; // lifetime 5s: fade in 1s, fade-out starts at 3.5s
  assert.equal(alphaFade(0, 5, op), 0); assert.equal(alphaFade(0.5, 5, op), 0.5); assert.equal(alphaFade(1, 5, op), 1); assert.equal(alphaFade(3.5, 5, op), 1);
  assert.ok(Math.abs(alphaFade(4, 5, op) - (1 - 0.8) / (1 - 0.7)) < 1e-12); assert.equal(alphaFade(5, 5, op), 0);
});

test('missing alpha-fade fields use the engine 50/50 defaults', () => {
  const op = {}; assert.equal(alphaFade(0, 10, op), 0); close(alphaFade(2.5, 10, op), 0.5); assert.equal(alphaFade(5, 10, op), 1); close(alphaFade(7.5, 10, op), 0.5); assert.equal(alphaFade(10, 10, op), 0);
  const explicitDefaults = { fadeintime: 0.5, fadeouttime: 0.5 }; close(alphaFade(1, 10, op), alphaFade(1, 10, explicitDefaults)); close(alphaFade(7.5, 10, op), alphaFade(7.5, 10, explicitDefaults));
});

test('stock magic_sparkle fade-in and omitted fade-out stay continuous over its short lifetime', () => {
  const op = { fadeintime: 0.1 }; const life = 0.35;
  assert.equal(alphaFade(0, life, op), 0); close(alphaFade(life * 0.05, life, op), 0.5); close(alphaFade(life * 0.1, life, op), 1);
  assert.ok(alphaFade(life * 0.6, life, op) < 0.81); assert.ok(alphaFade(life * 0.9, life, op) < 0.21); assert.equal(alphaFade(life, life, op), 0);
});

test('omitted fade-out starts halfway through a light-shaft lifetime', () => {
  for (const life of [8, 20]) { const op = { fadeintime: 0.1 }; close(alphaFade(0.1, life, op), 0.1 / (life * 0.1)); close(alphaFade(life * 0.1, life, op), 1); close(alphaFade(life * 0.5, life, op), 1); close(alphaFade(life * 0.9, life, op), 0.2); close(alphaFade(life * 0.95, life, op), 0.1); assert.equal(alphaFade(life, life, op), 0); }
});

test('zero fade-in, no fade-out and invalid fractions remain bounded', () => {
  assert.equal(alphaFade(0, 4, { fadeintime: 0, fadeouttime: 1 }), 1); assert.equal(alphaFade(3.99, 4, { fadeintime: 0, fadeouttime: 1 }), 1); assert.equal(alphaFade(4, 4, { fadeintime: 0, fadeouttime: 1 }), 0); assert.equal(alphaFade(1, 4, { fadeintime: -2, fadeouttime: 3 }), 1); assert.equal(alphaFade(2, 4, { fadeintime: 'bad', fadeouttime: 'bad' }), 1); assert.equal(alphaFade(0, 0, {}), 0);
});

test('stock magic_sparkle size ramps from zero to twice base size instead of growing from 1x to 3x', () => {
  close(ramp(0, undefined, undefined, 0, 2), 0); close(ramp(0.25, 0, 1, 0, 2), 0.5); close(ramp(0.5, undefined, undefined, 0, 2), 1); close(ramp(1, 0, 1, 0, 2), 2); close(ramp(1.1, 0, 1, 0, 2), 2);
});

test('repeated sizechange operators multiply: stock torch grows first then shrinks', () => {
  const size = (f) => ramp(f, 0, 0.2, 0, 1) * ramp(f, 0.2, 1, 1, 0.5);
  close(size(0), 0); close(size(0.1), 0.5); close(size(0.2), 1); close(size(0.6), 0.75); close(size(0.999), 0.500625); close(size(1), 0.5);
});

test('stock ember size stays full until 70 percent then ramps to zero using omitted defaults', () => {
  assert.equal(ramp(0, 0.7, 1, 1, 0), 1); assert.equal(ramp(0.7, 0.7, 1, 1, 0), 1); close(ramp(0.85, 0.7, 1, 1, 0), 0.5); assert.equal(ramp(1, 0.7, 1, 1, 0), 0);
});

test('stock torch colour ramp reaches red at endtime and stays there', () => {
  const tint = (f) => [0, 1, 2].map((i) => ramp(f, 0, 0.8, [1, 0.7490196078431373, 0][i], [1, 0, 0][i]));
  assert.deepEqual(tint(0), [1, 0.7490196078431373, 0]); close(tint(0.4)[1], 0.37450980392156865); assert.deepEqual(tint(0.8), [1, 0, 0]); assert.deepEqual(tint(1), [1, 0, 0]);
});
