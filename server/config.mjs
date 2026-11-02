import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const IS_WIN = process.platform === 'win32';
export const HOST = '127.0.0.1';
export const PORT = Number(process.env.MAESTRO_PORT) || 4317;
export const MAESTRO_HOME = process.env.MAESTRO_HOME || path.join(os.homedir(), '.maestro-agents');
export const BIN_DIR = path.join(MAESTRO_HOME, 'bin');
export const CLI_PATH = path.join(APP_ROOT, 'cli', 'maestro.mjs');

// Where the agent skills get installed. MAESTRO_SKILLS_DIR="" disables the install.
export const SKILL_DIRS = (process.env.MAESTRO_SKILLS_DIR ?? path.join(os.homedir(), '.claude', 'skills'))
  .split(path.delimiter)
  .filter(Boolean);

export const GRID = 20;

export const DEFAULT_PRESETS = [
  { id: 'claude', name: 'Claude Code', command: 'claude', kind: 'claude', color: '#d97757' },
  { id: 'codex', name: 'Codex', command: 'codex', kind: 'codex', color: '#10a37f' },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', kind: 'opencode', color: '#6366f1' },
  { id: 'shell', name: 'Shell', command: '', kind: 'shell', color: '#64748b' },
];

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

export function writeFileAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows can refuse the rename while another process holds the file open.
    fs.writeFileSync(file, data);
    fs.rmSync(tmp, { force: true });
  }
}

export function snap(v) {
  return Math.round(v / GRID) * GRID;
}

class GlobalConfig {
  constructor() {
    this.file = path.join(MAESTRO_HOME, 'config.json');
    const data = readJson(this.file, {});
    this.workspaces = data.workspaces ?? [];
    this.presets = data.presets ?? DEFAULT_PRESETS.map((p) => ({ ...p }));
    this.settings = { shell: null, ...data.settings };
  }

  save() {
    const data = { workspaces: this.workspaces, presets: this.presets, settings: this.settings };
    writeFileAtomic(this.file, JSON.stringify(data, null, 2));
  }

  findPreset(nameOrId) {
    if (!nameOrId) return null;
    const key = String(nameOrId).toLowerCase();
    return this.presets.find((p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key) ?? null;
  }
}

export const config = new GlobalConfig();
