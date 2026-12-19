// Shared resource policy for Codex LiveWall.  This module deliberately has no
// Electron/Node dependencies so the limits and decisions are unit-testable.

export const MIB = 1024 * 1024;

export const RESOURCE_LIMITS = Object.freeze({
  targetFps: 60,
  frameBudgetMs: 1000 / 60,
  cacheBudgetBytes: 512 * MIB,
  // Background warming is opportunistic.  Large files remain natively
  // playable on demand, but a single 300–430 MiB transfer must not occupy the
  // single scheduler tick for tens of seconds while the user asks to switch.
  backgroundPrefetchBytes: 128 * MIB,
  gpuSoftBytes: 384 * MIB,
  gpuHardBytes: 512 * MIB,
});

/**
 * LRU budget planner used by the controller before and after warming a
 * wallpaper.  Protected entries (active or imminent rotation) are never
 * selected as victims.  Active entries may exceed the steady-state budget;
 * the planner reports that condition instead of evicting the visible item.
 */
export class CacheGovernor {
  constructor({ budgetBytes = RESOURCE_LIMITS.cacheBudgetBytes, softBytes = budgetBytes } = {}) {
    this.budgetBytes = Math.max(1, Number(budgetBytes) || RESOURCE_LIMITS.cacheBudgetBytes);
    this.softBytes = Math.max(1, Math.min(this.budgetBytes, Number(softBytes) || this.budgetBytes));
    this.evictions = 0;
  }

  configure({ budgetBytes = this.budgetBytes, softBytes = budgetBytes } = {}) {
    this.budgetBytes = Math.max(1, Number(budgetBytes) || RESOURCE_LIMITS.cacheBudgetBytes);
    this.softBytes = Math.max(1, Math.min(this.budgetBytes, Number(softBytes) || this.budgetBytes));
    return this;
  }

  plan(entries, { protectedIds = [], incomingBytes = 0 } = {}) {
    const keep = new Set([...protectedIds].filter(Boolean).map(String));
    const rows = entries.map((entry) => ({
      id: String(entry.id), bytes: Math.max(0, Number(entry.bytes) || 0), type: entry.type || 'unknown',
      lastUsed: Math.max(0, Number(entry.lastUsed ?? entry.updatedAt) || 0), protected: keep.has(String(entry.id)),
    }));
    const totalBytes = rows.reduce((sum, entry) => sum + entry.bytes, 0);
    const target = Math.max(0, this.budgetBytes - Math.max(0, Number(incomingBytes) || 0));
    const victims = [];
    let retainedBytes = totalBytes;
    if (retainedBytes > target) {
      const candidates = rows.filter((entry) => !entry.protected).sort((a, b) => a.lastUsed - b.lastUsed || b.bytes - a.bytes || a.id.localeCompare(b.id));
      for (const entry of candidates) {
        if (retainedBytes <= target) break;
        victims.push(entry); retainedBytes -= entry.bytes;
      }
    }
    const protectedBytes = rows.filter((entry) => entry.protected && !victims.includes(entry)).reduce((sum, entry) => sum + entry.bytes, 0);
    return {
      totalBytes, incomingBytes: Math.max(0, Number(incomingBytes) || 0), targetBytes: target,
      retainedBytes: retainedBytes + Math.max(0, Number(incomingBytes) || 0), freedBytes: totalBytes - retainedBytes,
      protectedBytes, victims, fits: retainedBytes <= target,
      pressure: totalBytes + Math.max(0, Number(incomingBytes) || 0) > this.budgetBytes ? (protectedBytes > target ? 'hard' : 'evict') : totalBytes >= this.softBytes ? 'soft' : 'normal',
    };
  }

  noteEviction(count = 1) { this.evictions += Math.max(0, Number(count) || 0); return this.evictions; }

  snapshot(entries, options = {}) {
    const plan = this.plan(entries, options);
    return { ...plan, softBytes: this.softBytes, budgetBytes: this.budgetBytes, evictions: this.evictions };
  }
}

/**
 * Per-wallpaper failure circuit.  A first failure opens a short cooldown;
 * repeats during the observation window escalate to five and then thirty
 * minutes.  A successful switch closes the circuit again.
 */
export class CircuitBreaker {
  constructor({ cooldownsMs = [60_000, 300_000, 1_800_000], resetAfterMs = 25 * 1_800_000 } = {}) {
    this.cooldownsMs = cooldownsMs.map((value) => Math.max(1, Number(value) || 1));
    this.resetAfterMs = resetAfterMs;
    this.records = new Map();
  }

  open(id, reason = '', now = Date.now()) {
    const key = String(id); const previous = this.records.get(key);
    const count = previous && now - previous.failedAt <= this.resetAfterMs ? previous.count + 1 : 1;
    const cooldownMs = this.cooldownsMs[Math.min(count - 1, this.cooldownsMs.length - 1)];
    const record = { id: key, count, cooldownMs, failedAt: now, openUntil: now + cooldownMs, reason: String(reason).slice(0, 500), state: 'open' };
    this.records.set(key, record); return { ...record };
  }

  succeed(id) { this.records.delete(String(id)); }

  state(id, now = Date.now()) {
    const key = String(id); const record = this.records.get(key);
    if (!record) return null;
    const open = record.openUntil > now;
    return { ...record, state: open ? 'open' : 'half-open', remainingMs: Math.max(0, record.openUntil - now) };
  }

  isOpen(id, now = Date.now()) { return (this.state(id, now)?.openUntil || 0) > now; }

  available(now = Date.now()) { return [...this.records.values()].filter((record) => record.openUntil <= now).map((record) => record.id); }

  prune(now = Date.now()) {
    for (const [id, record] of this.records) if (record.openUntil <= now && now - record.failedAt > this.resetAfterMs) this.records.delete(id);
  }

  snapshot(now = Date.now()) {
    const rows = [...this.records.values()].map((record) => ({ ...record, state: record.openUntil > now ? 'open' : 'half-open', remainingMs: Math.max(0, record.openUntil - now) }));
    return { open: rows.filter((row) => row.state === 'open').length, rows };
  }
}

