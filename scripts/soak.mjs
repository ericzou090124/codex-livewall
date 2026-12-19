#!/usr/bin/env node
// Bounded live soak sampler.  Reads only the loopback controller API and
// writes an append-only JSONL series plus a final machine-readable summary.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(`--${name}`); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const port = Number(option('port', '47878')); const minutes = Math.max(0.1, Number(option('minutes', '30'))); const intervalMs = Math.max(1000, Number(option('interval', '10')) * 1000);
const output = path.resolve(option('output', 'soak.jsonl')); fs.mkdirSync(path.dirname(output), { recursive: true });
const deadline = Date.now() + minutes * 60_000; let samples = 0; let failures = 0; let maxCacheBytes = 0; let maxGpuBytes = 0; let maxCpuMs = 0; let minFps = Infinity; const ids = new Set(); const types = new Set(); const reasons = new Set(); let peakFallbacks = 0; let peakCircuitOpenings = 0; let lastTick = null; let frozenTicks = 0; const issues = [];
const startedAt = new Date().toISOString();
while (Date.now() < deadline) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(Math.min(5000, intervalMs)) }); if (!response.ok) throw new Error(`HTTP ${response.status}`); const s = await response.json();
    const row = { at: new Date().toISOString(), version: s.version, pid: s.pid, tickAt: s.tickAt, activeId: s.runtime?.activeId || null, type: s.runtime?.type || null, fps: s.runtime?.measuredFps || 0, cpuFrameMs: s.runtime?.governance?.cpuFrameMs || 0, maxCpuFrameMs: s.runtime?.governance?.maxCpuFrameMs || 0, gpuEstimatedBytes: s.runtime?.memory?.gpuEstimatedBytes || 0, gpuPeakBytes: s.runtime?.memory?.gpuPeakBytes || 0, gpuPressure: s.runtime?.memory?.gpuPressure || null, overBudget: Boolean(s.runtime?.overBudget), cacheBytes: s.governance?.cache?.totalBytes || 0, cacheBudgetBytes: s.governance?.cache?.budgetBytes || 0, pressure: s.governance?.cache?.pressure || null, evictions: s.governance?.stats?.cacheEvictions || 0, fallbacks: s.governance?.stats?.fallbacks || 0, circuitOpenings: s.governance?.stats?.circuitOpenings || 0, circuitOpen: s.governance?.circuit?.open || 0, lastError: s.runtime?.lastError || s.connectionError || null, issues: s.runtime?.issues || [] };
    fs.appendFileSync(output, `${JSON.stringify(row)}\n`); samples += 1; if (row.activeId) ids.add(row.activeId); if (row.type) types.add(row.type); if (s.state?.history?.length) reasons.add(s.state.history.at(-1).reason);
    maxCacheBytes = Math.max(maxCacheBytes, row.cacheBytes); maxGpuBytes = Math.max(maxGpuBytes, row.gpuEstimatedBytes); maxCpuMs = Math.max(maxCpuMs, row.cpuFrameMs); peakFallbacks = Math.max(peakFallbacks, row.fallbacks); peakCircuitOpenings = Math.max(peakCircuitOpenings, row.circuitOpenings);
    if (row.fps > 0) minFps = Math.min(minFps, row.fps);
    if (row.lastError || row.overBudget || row.issues.length || row.cacheBytes > row.cacheBudgetBytes + 8 * 1024 * 1024 || row.gpuEstimatedBytes > 512 * 1024 * 1024) issues.push({ at: row.at, error: row.lastError, overBudget: row.overBudget, issues: row.issues, cacheBytes: row.cacheBytes, gpuEstimatedBytes: row.gpuEstimatedBytes });
    if (row.tickAt && row.tickAt === lastTick) frozenTicks += 1; else frozenTicks = 0; lastTick = row.tickAt || lastTick;
    if (frozenTicks >= 9) issues.push({ at: row.at, error: `controller tick unchanged for ${frozenTicks + 1} samples` });
  } catch (error) { failures += 1; fs.appendFileSync(output, `${JSON.stringify({ at: new Date().toISOString(), sampleError: String(error?.message || error) })}\n`); }
  const wait = Math.min(intervalMs, Math.max(0, deadline - Date.now())); if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}
const summary = { startedAt, finishedAt: new Date().toISOString(), requestedMinutes: minutes, intervalMs, samples, failures, uniqueWallpapers: ids.size, wallpapers: [...ids], types: [...types], recentReasons: [...reasons], maxCacheBytes, cacheBudgetBytes: 512 * 1024 * 1024, maxGpuEstimatedBytes: maxGpuBytes, maxCpuFrameMsObserved: maxCpuMs, minimumActiveFpsSample: Number.isFinite(minFps) ? minFps : null, fallbacks: peakFallbacks, circuitOpenings: peakCircuitOpenings, issues };
fs.writeFileSync(output.replace(/\.jsonl$/i, '') + '.summary.json', `${JSON.stringify(summary, null, 2)}\n`); console.log(JSON.stringify(summary)); process.exitCode = issues.some((item) => item.error && !/tick unchanged/.test(item.error)) ? 1 : 0;
