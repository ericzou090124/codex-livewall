import os from 'node:os';
import path from 'node:path';

export const APP_NAME = 'Codex LiveWall';
export const VERSION = '0.12.0';

export function appDataRoot() {
  return process.env.CODEX_LIVEWALL_HOME || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'CodexLiveWall');
}

export function runtimePaths(root = appDataRoot()) {
  return {
    root,
    config: path.join(root, 'config.json'),
    state: path.join(root, 'state.json'),
    lock: path.join(root, 'service.lock'),
    log: path.join(root, 'livewall.log'),
  };
}

export function steamLibraryFiles() {
  if (process.env.CODEX_LIVEWALL_LIBRARYFOLDERS) return [process.env.CODEX_LIVEWALL_LIBRARYFOLDERS];
  const files = [
    'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf',
    'C:\\Program Files\\Steam\\steamapps\\libraryfolders.vdf',
    path.join(process.env.LOCALAPPDATA || '', 'Steam', 'steamapps', 'libraryfolders.vdf'),
  ].filter(Boolean);
  return [...new Set(files)];
}
