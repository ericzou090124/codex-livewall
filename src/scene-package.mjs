import fs from 'node:fs';

const utf8 = new TextDecoder('utf-8');

function decodeJson(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return JSON.parse(new TextDecoder('utf-16-le').decode(bytes.subarray(2)));
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return JSON.parse(new TextDecoder('utf-16-be').decode(bytes.subarray(2)));
  return JSON.parse(utf8.decode(bytes).replace(/^\uFEFF/, ''));
}

export function readPackageIndex(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size; if (size < 16 || size > 2 * 1024 * 1024 * 1024) throw new Error('Scene package has an unsupported size');
    let header = Buffer.alloc(Math.min(size, 262144)); fs.readSync(fd, header, 0, header.length, 0);
    const u32 = (offset) => header.readUInt32LE(offset);
    const magicLength = u32(0); if (magicLength < 4 || magicLength > 16) throw new Error('Invalid scene.pkg signature');
    const magic = header.toString('ascii', 4, 4 + magicLength); if (!magic.startsWith('PKGV')) throw new Error('Unsupported scene.pkg version');
    const count = u32(4 + magicLength); if (count > 200000) throw new Error('Invalid scene.pkg entry count');
    let cursor = 8 + magicLength; const raw = [];
    for (let i = 0; i < count; i += 1) {
      if (cursor + 12 > header.length) throw new Error('Scene package header is too large');
      const length = u32(cursor); cursor += 4; if (cursor + length + 8 > header.length) throw new Error('Truncated scene.pkg entry table');
      const name = utf8.decode(header.subarray(cursor, cursor + length)); cursor += length; const offset = u32(cursor); const entrySize = u32(cursor + 4); cursor += 8;
      raw.push([name, offset, entrySize]);
    }
    const dataStart = cursor; const index = new Map();
    for (const [name, offset, entrySize] of raw) { if (dataStart + offset + entrySize > size) throw new Error(`Invalid scene.pkg entry bounds: ${name}`); index.set(name, { offset: dataStart + offset, size: entrySize }); }
    return { fd, size, magic, version: Number(magic.slice(4)) || 0, dataStart, index };
  } catch (error) { fs.closeSync(fd); throw error; }
}

export function readPackageEntry(pkg, name) {
  const entry = pkg.index.get(name); if (!entry) return null; const bytes = Buffer.allocUnsafe(entry.size);
  const read = fs.readSync(pkg.fd, bytes, 0, entry.size, entry.offset); if (read !== entry.size) throw new Error(`Could not read ${name} from scene.pkg`); return bytes;
}

export function closePackage(pkg) { try { fs.closeSync(pkg.fd); } catch {} }

function jsonEntry(pkg, name) { const bytes = readPackageEntry(pkg, name); return bytes ? decodeJson(bytes) : null; }

/** Static capability classification. It never claims support for a pass that
 * the independent renderer has not implemented; UI and scheduler use this. */
export function inspectScenePackage(file) {
  let pkg;
  try {
    pkg = readPackageIndex(file); const scene = jsonEntry(pkg, 'scene.json'); if (!scene) throw new Error('scene.json is missing');
    const objects = Array.isArray(scene.objects) ? scene.objects : []; const renderers = new Set(); const materials = new Set(); const blockers = []; let imageObjects = 0; let particleObjects = 0; let textObjects = 0; let otherObjects = 0; let effectReferences = 0; let animatedModels = 0; let audioObjects = 0;
    const unsupportedShaders = new Set();
    for (const object of objects) {
      if (object.visible === false) continue;
      if (Array.isArray(object.effects) && object.effects.length) effectReferences += object.effects.length;
      if (Array.isArray(object.animationlayers) && object.animationlayers.length) animatedModels += 1;
      if (object.sound || object.volume !== undefined || object.startsilent !== undefined) audioObjects += 1;
      if (object.image) {
        imageObjects += 1;
        try { const model = jsonEntry(pkg, object.image); if (model?.material) materials.add(model.material); }
        catch { blockers.push('unreadable image model'); }
      } else if (object.particle) {
        particleObjects += 1;
        try {
          const system = jsonEntry(pkg, object.particle); for (const renderer of system?.renderer || []) if (renderer?.name) renderers.add(renderer.name);
          const material = system?.material ? jsonEntry(pkg, system.material) : null; if (!material) blockers.push('particle material is missing');
          for (const pass of material?.passes || []) { const shader = String(pass.shader || 'genericparticle'); if (shader !== 'genericparticle') unsupportedShaders.add(shader); }
          if (!Array.isArray(material?.passes) || !material.passes.some((pass) => Array.isArray(pass.textures) && pass.textures.length)) blockers.push('particle material has no texture pass');
        }
        catch { blockers.push('unreadable particle system'); }
      } else if (Object.hasOwn(object, 'text')) textObjects += 1;
      else otherObjects += 1;
    }
    for (const name of materials) {
      try { const material = jsonEntry(pkg, name); for (const pass of material?.passes || []) { const shader = String(pass.shader || 'genericimage2'); if (!/^genericimage[234]$/.test(shader) && !/^genericparticle$/.test(shader)) unsupportedShaders.add(shader); } }
      catch { blockers.push('unreadable material'); }
    }
    if (effectReferences) blockers.push(`${effectReferences} effect reference(s)`);
    if (textObjects) blockers.push(`${textObjects} text layer(s)`);
    if (otherObjects) blockers.push(`${otherObjects} layer(s) outside image/particle`);
    if (animatedModels) blockers.push(`${animatedModels} animated model layer(s)`);
    if (audioObjects) blockers.push(`${audioObjects} audio layer(s)`);
    const nonSprite = [...renderers].filter((name) => name !== 'sprite'); if (nonSprite.length) blockers.push(`particle renderer ${nonSprite.join('/')}`);
    if (unsupportedShaders.size) blockers.push(`shader ${[...unsupportedShaders].join(',')}`);
    if (!objects.length) blockers.push('no scene objects');
    const uniqueBlockers = [...new Set(blockers)];
    const support = uniqueBlockers.length ? ((imageObjects || particleObjects) ? 'experimental' : 'unsupported') : 'native';
    return { support, playable: support === 'native', quality: support === 'native' ? 'native-realtime' : support === 'experimental' ? 'base-layers-only' : 'none', blockers: uniqueBlockers, features: { packageVersion: pkg.version, entries: pkg.index.size, objects: objects.length, images: imageObjects, particles: particleObjects, texts: textObjects, other: otherObjects, effects: effectReferences, renderers: [...renderers], materials: materials.size, unsupportedShaders: [...unsupportedShaders] } };
  } catch (error) { return { support: 'unsupported', playable: false, quality: 'none', blockers: [String(error?.message || error)], features: {} }; }
  finally { if (pkg) closePackage(pkg); }
}
