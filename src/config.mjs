import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 4,
  enabled: true,
  cdpPort: 9337,
  controlPort: 47878,
  rotationSeconds: 300,
  order: 'random',
  playlist: [],
  crossfadeMs: 1200,
  loopCrossfadeSeconds: 1.2,
  fit: 'cover',
  overlayOpacity: 0.24,
  glassScrim: 0.24,
  maxVideoMB: 512,
  prefetchMaxMB: 512,
  warmAllVideos: true,
  cacheBudgetMB: 512,
  deliveryPaceMs: 5,
  scanSeconds: 12,
  appearance: 'livewall',
  webInteractive: false,
});

const NUMERIC_RANGES = {
  cdpPort: [1024, 65535], controlPort: [1024, 65535], rotationSeconds: [5, 86400],
  crossfadeMs: [250, 5000], loopCrossfadeSeconds: [0.4, 4], overlayOpacity: [0.05, 0.65], glassScrim: [0.2, 1],
  maxVideoMB: [32, 1024], prefetchMaxMB: [16, 1024], cacheBudgetMB: [256, 8192], deliveryPaceMs: [0, 30], scanSeconds: [3, 300],
};

export function normalizeConfig(input = {}, base = DEFAULT_CONFIG) {
  const value = { ...base };
  const sourceVersion = Object.hasOwn(input, 'schemaVersion') ? Number(input.schemaVersion) || 0 : Number(base.schemaVersion) || DEFAULT_CONFIG.schemaVersion;
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (Object.hasOwn(input, key)) value[key] = input[key];
  }
  // Every wallpaper type fills the Codex window by default.  Versions 1–2
  // persisted the old contain/ambient default; migrate them to cover while
  // keeping contain available as an explicit choice once on schema 3.
  if (sourceVersion < 3) value.fit = 'cover';
  // Schema 4 is the stability-first resource policy.  Schema 3 shipped with
  // an implicit 2 GiB cache which could hold the entire local video library;
  // migrate that legacy default to the bounded 512 MiB pool.  Later explicit
  // edits on schema 4 remain untouched.
  if (sourceVersion < 4 && Number(input.cacheBudgetMB) === 2048) value.cacheBudgetMB = 512;
  value.schemaVersion = 4;
  value.enabled = value.enabled !== false;
  value.warmAllVideos = value.warmAllVideos !== false;
  value.webInteractive = value.webInteractive === true;
  for (const [key, [min, max]] of Object.entries(NUMERIC_RANGES)) {
    const number = Number(value[key]);
    if (!Number.isFinite(number)) throw new TypeError(`${key} must be a number`);
    value[key] = Math.min(max, Math.max(min, ['loopCrossfadeSeconds', 'overlayOpacity', 'glassScrim'].includes(key) ? number : Math.round(number)));
  }
  if (!['random', 'sequential'].includes(value.order)) throw new TypeError('order must be random or sequential');
  if (!['cover', 'contain'].includes(value.fit)) throw new TypeError('fit must be cover or contain');
  if (['auto', 'glass'].includes(value.appearance)) value.appearance = 'livewall';
  if (!['livewall', 'standalone'].includes(value.appearance)) throw new TypeError('appearance must be livewall or standalone');
  if (!Array.isArray(value.playlist)) throw new TypeError('playlist must be an array');
  value.playlist = [...new Set(value.playlist.map(String).filter((id) => /^\d+$/.test(id)))];
  return value;
}

export class ConfigStore {
  constructor(file) {
    this.file = file;
    this.value = { ...DEFAULT_CONFIG };
    this.mtimeMs = -1;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.reload(true);
  }

  reload(writeDefaults = false) {
    let changed = false;
    try {
      const stat = fs.statSync(this.file);
      if (stat.mtimeMs === this.mtimeMs) return this.value;
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, ''));
      this.value = normalizeConfig(raw);
      if (Number(raw.schemaVersion || 0) < 4) changed = true;
      this.mtimeMs = stat.mtimeMs;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      this.value = { ...DEFAULT_CONFIG };
      changed = true;
    }
    if (changed || writeDefaults) this.save(this.value);
    return this.value;
  }

  update(patch) {
    const next = normalizeConfig(patch, this.reload());
    this.save(next);
    return this.value;
  }

  save(value) {
    const normalized = normalizeConfig(value);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, this.file);
    this.value = normalized;
    this.mtimeMs = fs.statSync(this.file).mtimeMs;
  }
}
