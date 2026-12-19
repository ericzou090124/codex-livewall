import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('Codex session guard policy covers idle, explicit launch, normal launch and duplicate takeover', () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'scripts', 'codex-guard.ps1'), '-SelfTest'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.stdout); assert.match(result.stdout, /CODEX_GUARD_SELFTEST_OK/);
});

test('LiveWall launcher and guard stay independent of Codex++', () => {
  for (const file of ['scripts/codex-guard.ps1', 'scripts/start.ps1', 'scripts/stop.ps1', 'scripts/install-shortcuts.ps1']) assert.doesNotMatch(read(file), /codex\+\+|codex-plus-plus/i, file);
});

test('normal Codex launch is repaired by an owned official-exe session guard', () => {
  const guard = read('scripts/codex-guard.ps1'); const start = read('scripts/start.ps1'); const stop = read('scripts/stop.ps1'); const installer = read('scripts/install-shortcuts.ps1');
  assert.match(guard, /Get-AppxPackage -Name 'OpenAI\.Codex'/); assert.match(guard, /--remote-debugging-address=127\.0\.0\.1 --remote-debugging-port=\$Port/); assert.match(guard, /takeover-existing/); assert.match(guard, /Close-UnmanagedCodex/); assert.match(guard, /Focus-ManagedWindow/);
  assert.match(start, /codex-guard\.ps1/); assert.match(start, /guard\.launch/); assert.match(stop, /guard\.lock/);
  assert.match(installer, /ChatGPT\.lnk\.before-livewall/); assert.match(installer, /TakeOverCodexIcon/);
});
