// Codex: how to open it on a given conversation and how to read the session file it keeps on disk
// (<home>/sessions/AAAA/MM/DD/rollout-<time>-<id>.jsonl, one JSON object per line; old ones become .zst).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { sameDir } from '../config.mjs';
import { headLines, parseLine, tailLines } from '../local.mjs';
import { baseName, fileName, findOnPath, hasFlag, oneLine, parseCommand, withProgram, wrapperVariable } from './command.mjs';

const SUBCOMMANDS = ['app', 'app-server', 'apply', 'archive', 'cloud', 'completion', 'debug', 'delete', 'doctor', 'e', 'exec', 'features', 'fork', 'login', 'logout', 'mcp', 'mcp-server', 'plugin', 'resume', 'review', 'sandbox', 'unarchive', 'update'];
// The same as in claude.mjs: a command that goes back to one conversation.
const STARTS = /\sresume\s+(["']?)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\1(?=\s|$)/i;
const SESSION_FILE = /^rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl(\.zst)?$/i;

// The desktop app installs the CLI in a folder that is not on the PATH.
function installedByTheApp() {
  const root = path.join(process.env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin');
  try {
    return (
      fs
        .readdirSync(root)
        .map((d) => path.join(root, d, 'codex.exe'))
        .filter((f) => fs.existsSync(f))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null
    );
  } catch {
    return null;
  }
}

const pad = (n) => String(n).padStart(2, '0');
const dayDir = (home, t) => {
  const d = new Date(t);
  return path.join(home, 'sessions', String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()));
};

function filesIn(dir) {
  try {
    return fs
      .readdirSync(dir)
      .map((name) => ({ id: SESSION_FILE.exec(name)?.[1], file: path.join(dir, name) }))
      .filter((s) => s.id);
  } catch {
    return [];
  }
}

// Every session file, newest day first.
function* allFiles(home) {
  const down = (dir) => {
    try {
      return fs.readdirSync(dir).filter((n) => /^\d+$/.test(n)).sort().reverse().map((n) => path.join(dir, n));
    } catch {
      return [];
    }
  };
  for (const year of down(path.join(home, 'sessions')))
    for (const month of down(year)) for (const day of down(month)) yield* filesIn(day).sort((a, b) => (a.file < b.file ? 1 : -1));
}

const metas = new Map(); // file -> { id, cwd, own }: the first line never changes

// Which folder a session belongs to. `own` is false for the ones a program or another agent started.
function metaOf(file) {
  if (!metas.has(file)) {
    const line = file.endsWith('.zst') ? readLines(file)[0] : headLines(file, 256 * 1024)[0];
    const p = parseLine(line ?? '')?.payload;
    if (!p?.id) return null; // still being written
    metas.set(file, { id: p.id, cwd: p.cwd ?? '', own: (p.source ?? 'cli') === 'cli' && (p.thread_source ?? 'user') === 'user' });
  }
  return metas.get(file);
}

// Lines of a compressed session, or [] when this Node cannot read zstd.
export function readLines(file) {
  try {
    return zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

const NOT_TYPED = /^\s*<(environment_context|user_instructions|turn_aborted|skill|permissions|INSTRUCTIONS)|^# AGENTS\.md instructions/;

function itemEvents(item, at) {
  if (item.type === 'UserMessage') {
    const text = (item.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    const images = (item.content ?? []).filter((c) => /image/i.test(c.type)).length;
    return (text && !NOT_TYPED.test(text)) || images ? [{ type: 'prompt', at, text, images }] : [];
  }
  if (item.type === 'AgentMessage') {
    const text = (item.content ?? []).map((c) => c.text ?? '').join('\n').trim();
    return text ? [{ type: 'text', at, text, last: item.phase === 'final_answer' }] : [];
  }
  if (item.type === 'FileChange') return [...(/fail|decline/i.test(item.status ?? '') ? [] : [{ type: 'files', at, files: Object.keys(item.changes ?? {}) }]), { type: 'tool', at, label: `Editando ${Object.keys(item.changes ?? {}).map(fileName).slice(0, 2).join(', ') || 'arquivos'}` }];
  return [];
}

function callLabel(p) {
  const raw = typeof p.arguments === 'string' ? p.arguments : typeof p.input === 'string' ? p.input : '';
  if (/apply_patch/.test(p.name ?? '') || /\*\*\* Begin Patch/.test(raw)) {
    const files = [...raw.matchAll(/\*\*\* (?:Update|Add|Delete) File: (.+)/g)].map((m) => fileName(m[1].trim()));
    return `Editando ${files.slice(0, 2).join(', ') || 'arquivos'}`;
  }
  const cmd = /"?\b(?:cmd|command)"?\s*:\s*(?:\[[^\]]*?)?"((?:[^"\\]|\\.)*)"\s*\]?/.exec(raw)?.[1];
  return cmd ? `Rodando: ${oneLine(cmd.replace(/\\"/g, '"').replace(/\\\\/g, '\\'), 90)}` : 'Usando uma ferramenta';
}

export const codex = {
  id: 'codex',
  name: 'Codex',
  remote: false,
  picksId: false, // Codex creates the id; it is found in the session file or told by its notify hook

  owns: (node) => node.kind === 'codex' || (node.kind === 'custom' && baseName(parseCommand(node.command)?.exe ?? '') === 'codex'),

  inspect(command) {
    let cmd = parseCommand(command);
    const starts = (cmd?.args[0] === 'resume' && STARTS.exec(command)?.[2].toLowerCase()) || null;
    if (starts) cmd = parseCommand((command = command.replace(STARTS, '')));
    if (!cmd || SUBCOMMANDS.includes(cmd.args[0])) return null;
    let exe = findOnPath(cmd.exe);
    if (!exe && cmd.exe === 'codex') {
      exe = installedByTheApp();
      if (exe) command = withProgram(command, exe);
    }
    const home = wrapperVariable(exe ?? cmd.exe, 'CODEX_HOME') || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    return { command, starts, exe: exe ?? cmd.exe, home, hooks: !cmd.args.some((a) => /^notify\s*=/.test(a)), remote: false };
  },

  newId: () => null,

  args: ({ id, resume, hooks, addDir }) => [...(hooks ? ['-c', hooks] : []), ...(resume ? ['resume', id] : []), ...(addDir ? ['--add-dir', addDir] : [])],

  path: () => null,

  find(home, cwd, id) {
    // The id starts with the time it was created, which gives the folder away.
    const born = parseInt(String(id).replace(/-/g, '').slice(0, 12), 16);
    if (born > 1.5e12 && born < 4e12) {
      for (const shift of [0, -1, 1]) {
        const hit = filesIn(dayDir(home, born + shift * 86_400_000)).find((s) => s.id === id);
        if (hit) return hit.file;
      }
    }
    for (const s of allFiles(home)) if (s.id === id) return s.file;
    return null;
  },

  list(home, cwd, { max = 300 } = {}) {
    const out = [];
    let seen = 0;
    for (const { id, file } of allFiles(home)) {
      if (++seen > max) break;
      const meta = metaOf(file);
      if (!meta?.own || !sameDir(meta.cwd, cwd)) continue;
      try {
        const st = fs.statSync(file);
        out.push({ id, file, at: st.mtimeMs, size: st.size });
      } catch {}
    }
    return out.sort((a, b) => b.at - a.at);
  },

  // Sessions of this folder created after `since`: how a conversation that has just begun is recognised.
  born(home, cwd, since) {
    const days = new Set([dayDir(home, since), dayDir(home, Date.now())]);
    const out = [];
    for (const day of days) {
      for (const { id, file } of filesIn(day)) {
        try {
          if (fs.statSync(file).birthtimeMs < since - 2000) continue;
        } catch {
          continue;
        }
        const meta = metaOf(file);
        if (meta?.own && sameDir(meta.cwd, cwd)) out.push({ id, file });
      }
    }
    return out;
  },

  // The name Codex gave to a conversation; the last one written wins.
  title(home, id) {
    const line = tailLines(path.join(home, 'session_index.jsonl'), 1024 * 1024).findLast((l) => l.includes(id));
    return parseLine(line ?? '')?.thread_name ?? null;
  },

  // Same events as claude.read.
  read(line) {
    const j = parseLine(line);
    const p = j?.payload;
    if (!p) return [];
    const at = Date.parse(j.timestamp) || Date.now();
    if (j.type === 'response_item') return /_call$/.test(p.type ?? '') ? [{ type: 'tool', at, label: callLabel(p) }] : [];
    if (j.type !== 'event_msg') return [];
    switch (p.type) {
      case 'item_completed':
        return itemEvents(p.item ?? {}, at);
      case 'user_message': // written instead of item_completed by older versions
        return p.message && !NOT_TYPED.test(p.message) ? [{ type: 'prompt', at, text: String(p.message).trim(), images: p.images?.length ?? 0 }] : [];
      case 'agent_message':
        return p.message ? [{ type: 'text', at, text: String(p.message).trim(), last: p.phase === 'final_answer' }] : [];
      case 'token_count':
        return p.info?.last_token_usage?.input_tokens ? [{ type: 'context', at, tokens: p.info.last_token_usage.input_tokens, window: p.info.model_context_window ?? null }] : [];
      case 'task_complete':
        return [...(p.error?.message ? [{ type: 'text', at, text: String(p.error.message), last: true, error: true }] : []), { type: 'end', at }];
      case 'turn_aborted':
        return [{ type: 'interrupted', at }];
      default:
        return [];
    }
  },
};
