import test from 'node:test';
import assert from 'node:assert/strict';
import { createSceneParticleMath } from '../src/particle-math.mjs';

const { alphaFade } = createSceneParticleMath();
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('alpha fade uses lifetime fractions documented by Wallpaper Engine', () => {
  const op = { fadeintime: 0.2, fadeouttime: 0.7 }; // lifetime 5s: fade in 1s, fade-out starts at 3.5s
  assert.equal(alphaFade(0, 5, op), 0); assert.equal(alphaFade(0.5, 5, op), 0.5); assert.equal(alphaFade(1, 5, op), 1); assert.equal(alphaFade(3.5, 5, op), 1);
  assert.ok(Math.abs(alphaFade(4, 5, op) - (1 - 0.8) / (1 - 0.7)) < 1e-12); assert.equal(alphaFade(5, 5, op), 0);
});

test('missing alpha-fade fields use 10 percent fade-in and fade-out starting at 90 percent', () => {
  const op = {}; assert.equal(alphaFade(0, 10, op), 0); close(alphaFade(0.5, 10, op), 0.5); assert.equal(alphaFade(1, 10, op), 1); assert.equal(alphaFade(9, 10, op), 1); close(alphaFade(9.5, 10, op), 0.5); assert.equal(alphaFade(10, 10, op), 0);
  const explicitDefaults = { fadeintime: 0.1, fadeouttime: 0.9 }; close(alphaFade(0.5, 10, op), alphaFade(0.5, 10, explicitDefaults)); close(alphaFade(9.5, 10, op), alphaFade(9.5, 10, explicitDefaults));
});

test('light-shaft preset parameters now fade over seconds rather than 0.1 seconds plus an abrupt death', () => {
  for (const life of [8, 20]) { const op = { fadeintime: 0.1 }; close(alphaFade(0.1, life, op), 0.1 / (life * 0.1)); close(alphaFade(life * 0.1, life, op), 1); close(alphaFade(life * 0.9, life, op), 1); close(alphaFade(life * 0.95, life, op), 0.5); assert.equal(alphaFade(life, life, op), 0); }
});

test('zero fade-in, no fade-out and invalid fractions remain bounded', () => {
  assert.equal(alphaFade(0, 4, { fadeintime: 0, fadeouttime: 1 }), 1); assert.equal(alphaFade(3.99, 4, { fadeintime: 0, fadeouttime: 1 }), 1); assert.equal(alphaFade(4, 4, { fadeintime: 0, fadeouttime: 1 }), 0); assert.equal(alphaFade(1, 4, { fadeintime: -2, fadeouttime: 3 }), 1); assert.equal(alphaFade(2, 4, { fadeintime: 'bad', fadeouttime: 'bad' }), 1); assert.equal(alphaFade(0, 0, {}), 0);
});
