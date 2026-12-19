// Wallpaper Engine particle operators use lifetime fractions, not seconds.
// Public documentation for Alpha fade:
// - fadeintime: fraction of lifetime until fade-in completes
// - fadeouttime: fraction of lifetime at which fade-out starts, ending at death
// Editor defaults for omitted fields are 0.1 and 0.9 respectively.
export function createSceneParticleMath() {
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const fraction = (value, fallback) => { if (value === undefined || value === null) return fallback; const number = Number(value); return Number.isFinite(number) ? clamp(number) : fallback; };
  function alphaFade(age, life, operator) {
    const duration = Math.max(0.0001, Number(life) || 0); const u = clamp((Number(age) || 0) / duration);
    if (!operator) return u >= 1 ? 0 : 1;
    let alpha = 1; const fadeIn = fraction(operator.fadeintime, 0.1); const fadeOutStart = fraction(operator.fadeouttime, 0.9);
    if (fadeIn > 0) alpha *= clamp(u / fadeIn);
    if (u >= 1) return 0;
    if (fadeOutStart < 1) alpha *= clamp((1 - u) / (1 - fadeOutStart));
    return clamp(alpha);
  }
  return { alphaFade };
}
