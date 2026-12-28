import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Installed by the setup program: only what is needed to run came along, Node included.
export const INSTALLED = !fs.existsSync(path.join(APP_ROOT, 'web', 'src'));
export const IS_WIN = process.platform === 'win32';
export const HOST = '127.0.0.1';
export const PORT = Number(process.env.MAESTRO_PORT) || 4317;
export const MAESTRO_HOME = process.env.MAESTRO_HOME || path.join(os.homedir(), '.maestro-agents');
export const BIN_DIR = path.join(MAESTRO_HOME, 'bin');
export const HOOKS_DIR = path.join(MAESTRO_HOME, 'hooks');
export const VAULT_DIR = path.join(MAESTRO_HOME, 'conversas');
export const CLI_PATH = path.join(APP_ROOT, 'cli', 'maestro.mjs');

// Where the agent skills get installed. MAESTRO_SKILLS_DIR="" disables the install.
export const SKILL_DIRS = (process.env.MAESTRO_SKILLS_DIR ?? path.join(os.homedir(), '.claude', 'skills'))
  .split(path.delimiter)
  .filter(Boolean);

export const GRID = 20;

export const DEFAULT_PRESETS = [
  { id: 'claude', name: 'Claude Code', command: 'claude', kind: 'claude', color: '#d97757' },
  { id: 'codex', name: 'Codex', command: 'codex', kind: 'codex', color: '#10a37f' },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', kind: 'gemini', color: '#4796e3' },
  { id: 'grok', name: 'Grok', command: 'grok', kind: 'grok', color: '#d3a13b' },
  { id: 'copilot', name: 'GitHub Copilot', command: 'copilot', kind: 'copilot', color: '#d16ba5' },
  { id: 'qwen', name: 'Qwen Code', command: 'qwen', kind: 'qwen', color: '#8b5cf6' },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', kind: 'opencode', color: '#6366f1' },
  { id: 'shell', name: 'Shell', command: '', kind: 'shell', color: '#64748b' },
];

// A list saved by an older Maestro gets the programs that came after it, once: the ones the person took out stay out.
const FIRST_ONES = ['claude', 'codex', 'opencode', 'shell'];
export function withNewPresets(saved, offered = FIRST_ONES) {
  const command = (p) => String(p.command ?? '').trim().toLowerCase();
  const fresh = DEFAULT_PRESETS.filter((d) => !offered.includes(d.id) && !saved.some((p) => p.id === d.id || command(p) === d.command));
  const last = saved.findIndex((p) => p.kind === 'opencode' || p.kind === 'shell');
  const at = last < 0 ? saved.length : last;
  return [...saved.slice(0, at), ...fresh.map((p) => ({ ...p })), ...saved.slice(at)];
}

export function newId(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('hex');
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Files Maestro writes itself. Only one that is not there counts as empty: a damaged one is set aside before
// anything is written over it, and one that cannot be read right now is an error, not a blank start.
export const damaged = []; // what the user has to be told
export function readState(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object') return data;
  } catch {}
  const copy = `${file}.danificado-${Date.now()}`;
  fs.copyFileSync(file, copy);
  damaged.push(`O arquivo ${file} estava danificado e começou vazio. O original ficou guardado em ${copy}.`);
  console.warn(damaged.at(-1));
  return fallback;
}

// The new content is complete on disk before the old file is touched, so a full disk or a crash never leaves
// a truncated file behind.
export function writeFileAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd); // or a power cut could leave the new name pointing at nothing
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmp, file);
    } catch {
      // Windows can refuse the rename while another process holds the file open.
      fs.copyFileSync(tmp, file);
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Same folder, however it was typed: Windows and macOS ignore case, and links point to one real place.
export function sameDir(a, b) {
  const key = (p) => {
    let full = path.resolve(p);
    try {
      full = fs.realpathSync.native(full);
    } catch {}
    return IS_WIN || process.platform === 'darwin' ? full.toLowerCase() : full;
  };
  return key(a) === key(b);
}

export function snap(v) {
  return Math.round(v / GRID) * GRID;
}

class GlobalConfig {
  constructor() {
    this.file = path.join(MAESTRO_HOME, 'config.json');
    const data = readState(this.file, {});
    this.workspaces = data.workspaces ?? [];
    this.presets = data.presets ? withNewPresets(data.presets, data.offered) : DEFAULT_PRESETS.map((p) => ({ ...p }));
    this.settings = { shell: null, ...data.settings };
  }

  save() {
    const data = { workspaces: this.workspaces, presets: this.presets, offered: DEFAULT_PRESETS.map((p) => p.id), settings: this.settings };
    writeFileAtomic(this.file, JSON.stringify(data, null, 2));
  }

  findPreset(nameOrId) {
    if (!nameOrId) return null;
    const key = String(nameOrId).toLowerCase();
    return this.presets.find((p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key) ?? null;
  }
}

export const config = new GlobalConfig();

// What to tell the person about an error of the computer itself.
export const plainError = (e) => (e?.code === 'ENOSPC' ? 'O computador está sem espaço em disco. Libere espaço e tente de novo.' : e?.message || 'Algo deu errado.');
