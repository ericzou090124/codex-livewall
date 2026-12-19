#!/usr/bin/env node
// Isolated headless-Chrome capability probe.  It does not attach to Codex or
// the running controller, so it can validate shader/runtime compatibility
// without disturbing a live soak.  Performance numbers are software/headless
// diagnostics only; final admission still requires the official renderer.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CdpConnection } from '../src/cdp.mjs';
import { installSceneRuntime } from '../src/scene-runtime.js';
import { sceneShaderCompiler } from '../src/scene-shader.mjs';
import { createSceneTextRuntime } from '../src/scene-text.mjs';
import { createSceneParticleMath } from '../src/particle-math.mjs';
import { scanWallpaperLibrary } from '../src/library.mjs';
import { RESOURCE_LIMITS } from '../src/resource-governor.mjs';

const id = String(process.argv[2] || ''); const waitMs = Math.max(1000, Number(process.argv[3] || 5000)); const screenshot = process.argv[4] || ''; const seriesMs = Math.max(0, Number(process.argv[5] || 0)); const seriesInterval = Math.max(100, Number(process.argv[6] || 250));
const item = scanWallpaperLibrary({ maxVideoMB: 512 }).items.find((entry) => entry.id === id); if (!item?.sourcePath) throw new Error(`Package ${id} not found`);
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find((candidate) => fs.existsSync(candidate)); if (!chrome) throw new Error('No Chromium browser found');
const port = await new Promise((resolve, reject) => { const server = net.createServer(); server.once('error', reject); server.listen(0, '127.0.0.1', () => { const selected = server.address().port; server.close(() => resolve(selected)); }); });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clw-chrome-probe-')); const browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1280,720', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
let connection = null;
try {
  let target = null; for (let attempt = 0; attempt < 80 && !target; attempt += 1) { try { const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); target = targets.find((entry) => entry.type === 'page'); } catch {} if (!target) await new Promise((resolve) => setTimeout(resolve, 100)); } if (!target?.webSocketDebuggerUrl) throw new Error('Headless Chromium debugging endpoint did not become ready');
  connection = await new CdpConnection(target.webSocketDebuggerUrl).connect(); await connection.send('Page.enable'); await connection.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  const installed = await connection.evaluate(`(${installSceneRuntime.toString()})(${sceneShaderCompiler.toString()},${createSceneTextRuntime.toString()},${createSceneParticleMath.toString()})`, { timeoutMs: 30000 });
  const key = `diagnostic-${id}`; await connection.evaluate(`(()=>{const c=document.createElement('canvas');c.id=${JSON.stringify(key)};c.style.cssText='position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647';document.body.appendChild(c);const r=window.__CODEX_LIVEWALL_SCENE__.runtime;r.receiveStart(${JSON.stringify(key)},${fs.statSync(item.sourcePath).size});return true})()`);
  const bytes = fs.readFileSync(item.sourcePath); for (let offset = 0; offset < bytes.length; offset += 256 * 1024) await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.receivePush(${JSON.stringify(key)},${JSON.stringify(bytes.subarray(offset, offset + 256 * 1024).toString('base64'))})`, { timeoutMs: 30000 });
  await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.receiveFinish(${JSON.stringify(key)})`); const options = { id: key, fit: 'cover', resourceLimits: { targetFps: RESOURCE_LIMITS.targetFps, frameBudgetMs: RESOURCE_LIMITS.frameBudgetMs, gpuSoftBytes: RESOURCE_LIMITS.gpuSoftBytes, gpuHardBytes: RESOURCE_LIMITS.gpuHardBytes, maxSlowFrames: 12 } };
  const mounted = await connection.evaluate(`window.__CODEX_LIVEWALL_SCENE__.runtime.mount(${JSON.stringify(key)},document.getElementById(${JSON.stringify(key)}),${JSON.stringify(options)})`, { timeoutMs: 60000 }); await new Promise((resolve) => setTimeout(resolve, waitMs)); const statusExpression = `window.__CODEX_LIVEWALL_SCENE__.runtime.player(${JSON.stringify(key)})?.status() || null`; const status = await connection.evaluate(statusExpression);
  if (screenshot) { const shot = await connection.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 20000); fs.mkdirSync(path.dirname(path.resolve(screenshot)), { recursive: true }); fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64')); }
  const series = []; const seriesDeadline = Date.now() + seriesMs; while (Date.now() < seriesDeadline) { await new Promise((resolve) => setTimeout(resolve, Math.min(seriesInterval, Math.max(0, seriesDeadline - Date.now())))); const sample = await connection.evaluate(statusExpression); series.push({ at: new Date().toISOString(), particleFade: sample?.particleFade || null, renderedLayers: sample?.renderedLayers ?? null, cpuFrameMs: sample?.governance?.cpuFrameMs ?? null, overBudget: Boolean(sample?.overBudget) }); }
  console.log(JSON.stringify({ observedAt: new Date().toISOString(), browser: chrome, renderedOutsideCodex: true, installed, mountedVersion: mounted?.version, status: mounted ? status : { mountError: status }, series }, null, 2));
} finally { try { connection?.close(); } catch {} try { browser.kill(); } catch {} await new Promise((resolve) => setTimeout(resolve, 300)); try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }
