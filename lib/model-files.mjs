import {opendir, realpath, stat} from 'node:fs/promises';
import {dirname, isAbsolute, join, relative, sep} from 'node:path';

async function absoluteDirectory(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\r\n\0]/.test(path)) {
    throw Error('Choose an absolute folder path on the Harness host.');
  }
  const root = await realpath(path);
  if (!(await stat(root)).isDirectory()) throw Error('Choose a folder.');
  return root;
}

export async function browseFolders(path) {
  const root = await absoluteDirectory(path || process.env.HOME || process.env.USERPROFILE);
  const entries = [];
  for await (const entry of await opendir(root)) {
    if (entry.isDirectory()) entries.push({name: entry.name, path: join(root, entry.name)});
    if (entries.length >= 1500) break;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return {path: root, parent: dirname(root), entries};
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'venv', '.venv', '__pycache__', '.cache']);

export async function modelFiles(path, names) {
  const root = await absoluteDirectory(path);
  const files = new Map();
  const seen = new Set();
  let inspected = 0, unreadable = 0, skippedLinks = 0;

  async function walk(directory, depth) {
    if (seen.has(directory)) return;
    if (depth > 32) throw Error('This scan would exceed 32 nested folders. Choose a narrower folder.');
    seen.add(directory);
    try {
      for await (const entry of await opendir(directory)) {
        if (++inspected > 250000) throw Error('This scan would exceed 250,000 entries. Choose a narrower folder.');
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          await walk(path, depth + 1);
          continue;
        }
        if ((!entry.isFile() && !entry.isSymbolicLink()) || !names.has(entry.name)) continue;
        try {
          const target = entry.isSymbolicLink() ? await realpath(path) : path;
          const rel = relative(root, target);
          if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
            skippedLinks++;
            continue;
          }
          const info = await stat(target);
          if (!info.isFile()) continue;
          const matches = files.get(entry.name) || new Map();
          matches.set(target, {path: target, bytes: info.size, dev: info.dev, ino: info.ino});
          files.set(entry.name, matches);
        } catch (error) {
          if (!['ENOENT', 'EACCES', 'EPERM', 'ELOOP'].includes(error.code)) throw error;
          unreadable++;
        }
      }
    } catch (error) {
      if (directory === root || !['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      unreadable++;
    }
  }

  await walk(root, 0);
  const warnings = [];
  if (unreadable) warnings.push(`${unreadable} files or folders could not be read.`);
  if (skippedLinks) warnings.push(`${skippedLinks} links pointed outside the selected folder.`);
  return {root, files, warnings};
}

export function matchFile(files, {name, size, target}, {preferDir} = {}) {
  const candidates = [...(files.get(name)?.values() || [])].filter(file => file.bytes === size);
  const isPreferred = file => Boolean(preferDir) && (file.path === join(preferDir, target || name) || dirname(file.path) === preferDir);
  const byInode = new Map();
  const unique = [];
  for (const file of candidates) {
    if (typeof file.ino === 'number' && file.ino > 0) {
      const key = `${file.dev ?? 0}:${file.ino}`;
      const existing = byInode.get(key);
      if (!existing) {
        byInode.set(key, file);
      } else if (isPreferred(file) && !isPreferred(existing)) {
        byInode.set(key, file);
      } else if (isPreferred(file) === isPreferred(existing) && file.path.localeCompare(existing.path) < 0) {
        byInode.set(key, file);
      }
    } else {
      unique.push(file);
    }
  }
  unique.push(...byInode.values());
  if (unique.length === 1) return {path: unique[0].path};
  if (unique.length > 1 && preferDir) {
    const preferred = unique.filter(isPreferred);
    if (preferred.length === 1) return {path: preferred[0].path};
  }
  const state = unique.length ? 'multiple exact-size candidates' : files.has(name) ? 'size mismatch' : 'missing';
  return {issue: name + ' (' + state + ')'};
}
