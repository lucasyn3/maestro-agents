// Claude Code deletes the transcripts that have not been touched for 30 days whenever it starts, and with
// them any chance of reopening the conversation. So every transcript Maestro knows about gets a second name
// (a hard link) in ~/.maestro-agents/conversas before an agent is started. The link costs no disk space, it
// follows the file as it grows, and the content survives when the original name is deleted.
import fs from 'node:fs';
import path from 'node:path';
import { VAULT_DIR, readJson, writeFileAtomic } from './config.mjs';

const INDEX = path.join(VAULT_DIR, 'indice.json');
const MAX_ORPHANS = 1024 * 1024 * 1024; // bytes held only by the vault
const MAX_COPY = 64 * 1024 * 1024;

let index = null;
const load = () => (index ??= readJson(INDEX, {}));
const nameOf = (id) => path.join(VAULT_DIR, `${id}.jsonl`);

function sameFile(a, b) {
  try {
    const x = fs.statSync(a, { bigint: true });
    const y = fs.statSync(b, { bigint: true });
    return x.ino === y.ino && x.dev === y.dev;
  } catch {
    return false;
  }
}

// The new name replaces the old one only once it is ready, so failing halfway loses nothing.
function link(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const tmp = `${to}.${process.pid}.tmp`;
  try {
    try {
      fs.linkSync(from, tmp);
    } catch {
      // Another drive, or a file system without links.
      if (fs.statSync(from).size > MAX_COPY) throw new Error('grande demais para copiar');
      fs.copyFileSync(from, tmp);
    }
    fs.renameSync(tmp, to);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// A shorter file is a damaged one, not a newer one: the copy that has everything stays.
function outdated(file, copy) {
  if (sameFile(file, copy)) return false;
  const now = fs.statSync(file);
  const old = fs.statSync(copy, { throwIfNoEntry: false });
  return !old || now.size > old.size || (now.size === old.size && now.mtimeMs > old.mtimeMs + 2000);
}

// `items`: [{ id, file, home, cwd }]
export function protect(items) {
  const known = load();
  let changed = false;
  for (const { id, file, home, cwd } of items) {
    const kept = nameOf(id);
    try {
      if (outdated(file, kept)) link(file, kept);
      const at = Math.round(fs.statSync(kept).mtimeMs);
      if (known[id]?.home === home && known[id]?.cwd === cwd && Math.abs(known[id].at - at) < 60_000) continue;
      known[id] = { home, cwd, at };
      changed = true;
    } catch {
      // Nothing is lost by failing here: the original is still where it was.
    }
  }
  if (changed) save();
}

function save() {
  try {
    writeFileAtomic(INDEX, JSON.stringify(load()));
  } catch {}
}

// Conversations of this folder that the vault holds: [{ id, file, at }].
export function kept(home, cwd) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  return Object.entries(load())
    .filter(([id, e]) => same(e.home, home) && same(e.cwd, cwd) && fs.existsSync(nameOf(id)))
    .map(([id, e]) => ({ id, file: nameOf(id), at: e.at }));
}

export const fileOf = (id) => (fs.existsSync(nameOf(id)) ? nameOf(id) : null);

// Puts a conversation where the CLI looks for it, with a fresh date so it is not cleaned up again.
export function place(from, target) {
  if (!fs.existsSync(target)) link(from, target);
  touch(target);
}

export function restore(id, target) {
  const file = fileOf(id);
  if (file) place(file, target);
  return Boolean(file);
}

export const modified = (file) => fs.statSync(file).mtimeMs;

export function touch(file) {
  const now = new Date();
  fs.utimesSync(file, now, now);
}

// Drops the oldest conversations that only exist here once they add up to too much. `keep`: ids in use.
export function prune(keep) {
  const orphans = [];
  for (const [id, e] of Object.entries(load())) {
    try {
      const st = fs.statSync(nameOf(id));
      if (st.nlink === 1 && !keep.has(id)) orphans.push({ id, at: e.at, size: st.size });
    } catch {
      delete index[id];
    }
  }
  let total = orphans.reduce((sum, o) => sum + o.size, 0);
  for (const o of orphans.sort((a, b) => a.at - b.at)) {
    if (total <= MAX_ORPHANS) break;
    fs.rmSync(nameOf(o.id), { force: true });
    delete index[o.id];
    total -= o.size;
  }
  save();
}
