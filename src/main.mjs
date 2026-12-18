#!/usr/bin/env node
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { ConfigStore } from './config.mjs';
import { runtimePaths, VERSION } from './paths.mjs';
import { LiveWallService } from './app.mjs';
import { createControlServer, listenControl } from './server.mjs';

const args = new Set(process.argv.slice(2));
const paths = runtimePaths();
fs.mkdirSync(paths.root, { recursive: true });

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function existingService() {
  try {
    const lock = JSON.parse(fs.readFileSync(paths.lock, 'utf8'));
    return alive(lock.pid) ? lock : null;
  } catch { return null; }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  }
}

const configStore = new ConfigStore(paths.config);
const existing = existingService();
if (existing) {
  const url = `http://127.0.0.1:${existing.controlPort}/`;
  console.log(`Codex LiveWall is already running (pid ${existing.pid}): ${url}`);
  if (args.has('--open')) openBrowser(url);
  process.exit(0);
}

try { fs.unlinkSync(paths.lock); } catch {}
fs.writeFileSync(paths.lock, JSON.stringify({ pid: process.pid, version: VERSION, controlPort: configStore.value.controlPort, startedAt: new Date().toISOString() }), { encoding: 'utf8', flag: 'wx' });

const app = new LiveWallService({ configStore, paths, log: (line) => console.log(line) });
const server = createControlServer(app, configStore);
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  try { server.close(); } catch {}
  try { app.stop(); } catch {}
  try { fs.unlinkSync(paths.lock); } catch {}
}
app.shutdownHook = () => setImmediate(() => { shutdown(); process.exit(0); });

try {
  await listenControl(server, configStore.value.controlPort);
} catch (error) {
  try { fs.unlinkSync(paths.lock); } catch {}
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${configStore.value.controlPort} is already in use. Existing service: ${existingService() ? 'yes' : 'no'}.`);
    process.exitCode = 1;
  } else throw error;
}

if (!process.exitCode) {
  const url = `http://127.0.0.1:${configStore.value.controlPort}/`;
  console.log(`Codex LiveWall v${VERSION} controller: ${url}`);
  await app.start();
  if (args.has('--open')) openBrowser(url);
  process.on('SIGINT', () => { shutdown(); process.exit(0); });
  process.on('SIGTERM', () => { shutdown(); process.exit(0); });
  process.on('exit', () => { try { fs.unlinkSync(paths.lock); } catch {} });
}
