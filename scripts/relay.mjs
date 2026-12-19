#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { scanWallpaperLibrary } from '../src/library.mjs';
import { createRelayServer, listenRelay } from '../src/relay.mjs';

const args = process.argv.slice(2); const value = (name, fallback) => { const index = args.indexOf(`--${name}`); return index >= 0 && args[index + 1] ? args[index + 1] : fallback; };
const host = value('host', '127.0.0.1'); const port = Number(value('port', '47879')); const tokenFile = path.resolve(value('token-file', process.env.CODEX_LIVEWALL_RELAY_TOKEN_FILE || path.join(process.env.LOCALAPPDATA || os.homedir(), 'CodexLiveWall', 'relay-token.txt')));
let token = process.env.CODEX_LIVEWALL_RELAY_TOKEN || '';
if (!token) { try { token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch { fs.mkdirSync(path.dirname(tokenFile), { recursive: true }); token = crypto.randomBytes(32).toString('base64url'); fs.writeFileSync(tokenFile, `${token}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 }); } }
if (token.length < 24) throw new Error('Relay token must contain at least 24 characters');
const server = createRelayServer({ libraryProvider: () => scanWallpaperLibrary({ maxVideoMB: 512 }).items, token }); const address = await listenRelay(server, { host, port });
console.log(`Codex LiveWall relay listening on http://${address.address}:${address.port} (token file: ${tokenFile})`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
