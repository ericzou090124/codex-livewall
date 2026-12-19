#!/usr/bin/env node
// Diagnostic-only: inject the working-tree Scene runtime and mount one package
// even when static admission still blocks it for unrelated layers.  This is
// used to validate an individual capability on the official Codex renderer;
// it never changes compatibility metadata or makes an item eligible.
import fs from 'node:fs';
import { CdpConnection, discoverCodexTarget } from '../src/cdp.mjs';
import { installSceneRuntime } from '../src/scene-runtime.js';
import { sceneShaderCompiler } from '../src/scene-shader.mjs';
import { createSceneTextRuntime } from '../src/scene-text.mjs';
import { createSceneParticleMath } from '../src/particle-math.mjs';
import { scanWallpaperLibrary } from '../src/library.mjs';
import { RESOURCE_LIMITS } from '../src/resource-governor.mjs';

const port = Number(process.argv[2] || 9335); const id = String(process.argv[3] || ''); const waitMs = Math.max(500, Number(process.argv[4] || 3500));
const item = scanWallpaperLibrary({ maxVideoMB: 512 }).items.find((entry) => entry.id === id); if (!item?.sourcePath) throw new Error(`Package ${id} not found`);
const target = await discoverCodexTarget(port); if (!target?.webSocketDebuggerUrl) throw new Error(`No Codex renderer on loopback port ${port}`); const connection = await new CdpConnection(target.webSocketDebuggerUrl).connect();
try {
  const installed = await connection.evaluate(`(${installSceneRuntime.toString()})(${sceneShaderCompiler.toString()},${createSceneTextRuntime.toString()},${createSceneParticleMath.toString()})`, { timeoutMs: 30000 });
  const key = `diagnostic-${id}`; await connection.evaluate(`(()=>{const api=window.__CODEX_LIVEWALL__;api.removeExternal(${JSON.stringify(key)});api.createExternal(${JSON.stringify(key)},'scene');const r=window.__CODEX_LIVEWALL_SCENE__.runtime;r.receiveStart(${JSON.stringify(key)},${fs.statSync(item.sourcePath).size});return true})()`);
  const bytes = fs.readFileSync(item.sourcePath); for (let offset = 0; offset < bytes.length; offset += 256 * 1024) await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.receivePush(${JSON.stringify(key)},${JSON.stringify(bytes.subarray(offset, offset + 256 * 1024).toString('base64'))})`, { timeoutMs: 30000 });
  await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.receiveFinish(${JSON.stringify(key)})`);
  const options = { id: key, fit: 'cover', resourceLimits: { targetFps: RESOURCE_LIMITS.targetFps, frameBudgetMs: RESOURCE_LIMITS.frameBudgetMs, gpuSoftBytes: RESOURCE_LIMITS.gpuSoftBytes, gpuHardBytes: RESOURCE_LIMITS.gpuHardBytes, maxSlowFrames: 12 } };
  const mounted = await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.mount(${JSON.stringify(key)},window.__CODEX_LIVEWALL__.externalNode(${JSON.stringify(key)}),${JSON.stringify(options)})`, { timeoutMs: 60000 }); await new Promise((resolve) => setTimeout(resolve, waitMs)); const status = await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.player(${JSON.stringify(key)})?.status() || null`);
  console.log(JSON.stringify({ observedAt: new Date().toISOString(), installed, mountedVersion: mounted?.version, status }, null, 2));
} finally { try { await connection.evaluate(`(()=>{const key=${JSON.stringify(`diagnostic-${id}`)};window.__CODEX_LIVEWALL_SCENE__?.runtime.player(key)?.destroy?.();window.__CODEX_LIVEWALL_SCENE__?.runtime.discard(key);window.__CODEX_LIVEWALL__?.removeExternal(key);return true})()`); } catch {} connection.close(); }
