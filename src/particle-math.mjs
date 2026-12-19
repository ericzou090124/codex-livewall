// Wallpaper Engine particle operators use lifetime fractions, not seconds.
// Public documentation for Alpha fade:
// - fadeintime: fraction of lifetime until fade-in completes
// - fadeouttime: fraction of lifetime at which fade-out starts, ending at death
// Omitted fields use the engine defaults 0.5/0.5 (as used by stock presets
// such as magic_sparkle, which only stores fadeintime).
export function createSceneParticleMath() {
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const fraction = (value, fallback) => { if (value === undefined || value === null) return fallback; const number = Number(value); return Number.isFinite(number) ? clamp(number) : fallback; };
  function alphaFade(age, life, operator) {
    const duration = Math.max(0.0001, Number(life) || 0); const u = clamp((Number(age) || 0) / duration);
    if (!operator) return u >= 1 ? 0 : 1;
    let alpha = 1; const fadeIn = fraction(operator.fadeintime, 0.5); const fadeOutStart = fraction(operator.fadeouttime, 0.5);
    if (fadeIn > 0) alpha *= clamp(u / fadeIn);
    if (u >= 1) return 0;
    if (fadeOutStart < 1) alpha *= clamp((1 - u) / (1 - fadeOutStart));
    return clamp(alpha);
  }
  // Size/color change operators are clamped ramps over lifetime fractions.
  // Before starttime the start value applies; after endtime the end value
  // applies. Presets may repeat sizechange (for example grow then shrink).
  function ramp(fraction, start, end, from, to) {
    const f = clamp(Number(fraction) || 0); const t0 = clamp(start === undefined || start === null ? 0 : Number(start) || 0); const t1 = clamp(end === undefined || end === null ? 1 : Number.isFinite(Number(end)) ? Number(end) : 1);
    const a = Number.isFinite(Number(from)) ? Number(from) : 1; const b = Number.isFinite(Number(to)) ? Number(to) : 0;
    const u = clamp((f - t0) / Math.max(0.0001, t1 - t0)); return a + (b - a) * u;
  }
  return { alphaFade, ramp };
}
