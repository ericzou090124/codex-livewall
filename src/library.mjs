import fs from 'node:fs';
import path from 'node:path';
import { steamLibraryFiles } from './paths.mjs';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.m4v', '.mov']);
const PREVIEW_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

function decodeVdfPath(value) {
  return value.replace(/\\\\/g, '\\');
}

export function parseLibraryFolders(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const roots = [];
  for (const match of text.matchAll(/"path"\s+"([^"]+)"/gi)) {
    const library = decodeVdfPath(match[1]);
    const workshop = path.join(library, 'steamapps', 'workshop', 'content', '431960');
    if (fs.existsSync(workshop) && fs.statSync(workshop).isDirectory()) roots.push(workshop);
  }
  const adjacent = path.join(path.dirname(file), 'workshop', 'content', '431960');
  if (fs.existsSync(adjacent) && fs.statSync(adjacent).isDirectory()) roots.push(adjacent);
  return [...new Set(roots)];
}

function safeChild(directory, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\0') || path.isAbsolute(relative)) return null;
  const root = path.resolve(directory);
  const target = path.resolve(root, relative.replaceAll('/', path.sep));
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  try {
    if ((fs.statSync(root).isDirectory()) && fs.statSync(target).isFile()) return target;
  } catch {}
  return null;
}

function cleanTitle(value, fallback) {
  const clean = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.slice(0, 120) || fallback;
}

export function discoverWorkshopRoots() {
  const roots = [];
  for (const file of steamLibraryFiles()) {
    try { roots.push(...parseLibraryFolders(file)); } catch {}
  }
  return [...new Set(roots)];
}

export function scanVideoLibrary({ maxVideoMB = 512 } = {}) {
  const roots = discoverWorkshopRoots();
  const items = [];
  const types = {};
  for (const root of roots) {
    let directories;
    try { directories = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const entry of directories) {
      if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
      const directory = path.join(root, entry.name);
      let project;
      try { project = JSON.parse(fs.readFileSync(path.join(directory, 'project.json'), 'utf8').replace(/^\uFEFF/, '')); }
      catch { types.invalid = (types.invalid || 0) + 1; continue; }
      const type = String(project.type || 'unknown').toLowerCase();
      types[type] = (types[type] || 0) + 1;
      if (type !== 'video') continue;
      const sourcePath = safeChild(directory, String(project.file || ''));
      if (!sourcePath || !VIDEO_EXTENSIONS.has(path.extname(sourcePath).toLowerCase())) continue;
      let stat;
      try { stat = fs.statSync(sourcePath); } catch { continue; }
      const bytes = stat.size;
      const previewName = String(project.preview || '');
      let previewPath = safeChild(directory, previewName);
      if (!previewPath || !PREVIEW_EXTENSIONS.has(path.extname(previewPath).toLowerCase())) previewPath = null;
      items.push({
        id: entry.name,
        title: cleanTitle(project.title, `Video wallpaper ${entry.name}`),
        author: cleanTitle(project.contentrating || '', ''),
        type: 'video',
        sourcePath,
        extension: path.extname(sourcePath).toLowerCase(),
        bytes,
        megabytes: Math.round(bytes / 1048576 * 10) / 10,
        mtimeMs: stat.mtimeMs,
        playable: bytes <= maxVideoMB * 1048576,
        previewPath,
        workshopRoot: root,
      });
    }
  }
  items.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  return { items, types, roots, scannedAt: new Date().toISOString() };
}

export function contentTypeFor(file) {
  return ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' })[path.extname(file).toLowerCase()] || 'application/octet-stream';
}
