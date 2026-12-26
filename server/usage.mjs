// Usage panel: how much of the 5-hour and weekly limits Claude Code and Codex have used, read only from
// files those tools already keep on disk. No login, token or network call is involved.
//
// - Codex writes the official limits into every session log (rate_limits.primary / .secondary).
// - Claude Code only logs token counts per response. The official % reaches us through an optional status
//   line (claude-statusline.mjs) that Claude Code feeds with rate_limits; until it's enabled we show tokens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_ROOT, INSTALLED, MAESTRO_HOME, readJson, writeFileAtomic } from './config.mjs';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const BRIDGE_SRC = path.join(APP_ROOT, 'server', 'claude-statusline.mjs');
const BRIDGE_DST = path.join(MAESTRO_HOME, 'claude-statusline.mjs');
const CLAUDE_LIMITS = path.join(MAESTRO_HOME, 'claude-limits.json');
const CLAUDE_SETTINGS = path.join(CLAUDE_HOME, 'settings.json');

// Every .jsonl under dir modified after `since`, newest first.
async function recentLogs(dir, since) {
  const out = [];
  async function walk(d) {
    let entries;
    try {
      entries = await fs.promises.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.jsonl')) {
        try {
          const st = await fs.promises.stat(p);
          if (st.mtimeMs >= since) out.push({ file: p, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // Deleted while walking.
        }
      }
    }
  }
  await walk(dir);
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function readRange(file, start, end) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(end - start);
    const { bytesRead } = await fh.read(buf, 0, buf.length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

// Session logs only grow, so each file is parsed once and afterwards only its new complete lines.
// `cache` maps file -> state ({ offset, ...fresh() }); a file that shrank is read again from the start.
async function newLines(cache, { file, size }, fresh) {
  let state = cache.get(file);
  if (!state || size < state.offset) {
    state = { offset: 0, ...fresh() };
    cache.set(file, state);
  }
  if (size === state.offset) return { state, lines: [] };
  const buf = await readRange(file, state.offset, size);
  const lastNewline = buf.lastIndexOf(0x0a);
  if (lastNewline < 0) return { state, lines: [] };
  state.offset += lastNewline + 1;
  return { state, lines: buf.subarray(0, lastNewline).toString('utf8').split('\n') };
}

// Forgets files that left the time window.
function prune(cache, files) {
  const live = new Set(files.map((f) => f.file));
  for (const file of cache.keys()) if (!live.has(file)) cache.delete(file);
}

const claudeFiles = new Map(); // file -> { offset, responses: Map<key, response> }

async function scanClaudeFile(f) {
  const { state: entry, lines } = await newLines(claudeFiles, f, () => ({ responses: new Map() }));
  for (const line of lines) {
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    let d;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    const m = d.message;
    const u = m?.usage;
    if (d.type !== 'assistant' || !u || !m.id) continue;
    // One response is logged once per content block, all with the same id; the last line has the final count.
    entry.responses.set(`${m.id}:${d.requestId ?? ''}`, {
      t: Date.parse(d.timestamp),
      input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      cached: u.cache_read_input_tokens ?? 0,
      output: u.output_tokens ?? 0,
    });
  }
  return entry;
}

function emptyTotals() {
  return { responses: 0, input: 0, cached: 0, output: 0, total: 0 };
}

async function claudeTokens(now) {
  const files = await recentLogs(path.join(CLAUDE_HOME, 'projects'), now - WEEK - HOUR);
  prune(claudeFiles, files);
  // A resumed or forked session copies earlier responses into its new file: count each response once.
  const all = new Map();
  for (const f of files) for (const [k, r] of (await scanClaudeFile(f)).responses) all.set(k, r);
  const fiveHour = emptyTotals();
  const week = emptyTotals();
  for (const r of all.values()) {
    for (const [bucket, span] of [
      [week, WEEK],
      [fiveHour, 5 * HOUR],
    ]) {
      if (!(now - r.t <= span)) continue;
      bucket.responses++;
      bucket.input += r.input;
      bucket.cached += r.cached;
      bucket.output += r.output;
      bucket.total += r.input + r.cached + r.output;
    }
  }
  return { fiveHour, week, any: files.length > 0 };
}

// { used, resetsAt } from a limit window (Claude says used_percentage, Codex used_percent). When the reset
// time already passed, the reading predates the reset: the window is back to 0%.
function limitWindow(w, now) {
  const used = w?.used_percentage ?? w?.used_percent;
  if (typeof used !== 'number') return null;
  const resetsAt = typeof w.resets_at === 'number' ? w.resets_at * 1000 : null;
  if (resetsAt && resetsAt <= now) return { used: 0, resetsAt: null, reset: true };
  return { used, resetsAt };
}

function claudeLimits(now) {
  const data = readJson(CLAUDE_LIMITS, null);
  if (!data?.updatedAt) return null;
  const fiveHour = limitWindow(data.five_hour, now);
  const week = limitWindow(data.seven_day, now);
  if (!fiveHour && !week) return null;
  return { fiveHour, week, updatedAt: data.updatedAt };
}

function readClaudeSettings() {
  if (!fs.existsSync(CLAUDE_SETTINGS)) return {};
  const raw = fs.readFileSync(CLAUDE_SETTINGS, 'utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Não consegui ler ${CLAUDE_SETTINGS} (o JSON está inválido). Nada foi alterado.`);
  }
}

const isBridge = (statusLine) => typeof statusLine?.command === 'string' && statusLine.command.includes('claude-statusline.mjs');

function bridgeState() {
  try {
    const { statusLine } = readClaudeSettings();
    if (!statusLine) return 'off';
    return isBridge(statusLine) ? 'on' : 'other';
  } catch {
    return 'off';
  }
}

// Turns the status line bridge on or off in Claude Code's user settings, keeping every other setting.
export function setClaudeBridge(enable) {
  const settings = readClaudeSettings();
  if (enable) {
    if (settings.statusLine && !isBridge(settings.statusLine)) {
      throw new Error('Seu Claude Code já tem uma linha de status própria. Para não apagá-la, não mexi em nada.');
    }
    fs.mkdirSync(MAESTRO_HOME, { recursive: true });
    fs.copyFileSync(BRIDGE_SRC, BRIDGE_DST);
    const node = INSTALLED ? `"${process.execPath.replaceAll('\\', '/')}"` : 'node'; // whoever installs it may not have Node
    settings.statusLine = { type: 'command', command: `${node} "${BRIDGE_DST.replaceAll('\\', '/')}"`, padding: 0 };
  } else {
    if (!isBridge(settings.statusLine)) return bridgeState();
    delete settings.statusLine;
    fs.rmSync(CLAUDE_LIMITS, { force: true });
  }
  writeFileAtomic(CLAUDE_SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
  return bridgeState();
}

// Keeps the installed copy of the bridge in step with the app after updates.
export function refreshClaudeBridge() {
  try {
    if (bridgeState() === 'on' && fs.readFileSync(BRIDGE_SRC, 'utf8') !== fs.readFileSync(BRIDGE_DST, 'utf8')) fs.copyFileSync(BRIDGE_SRC, BRIDGE_DST);
  } catch {
    // Missing copy: the status line just prints nothing until it is enabled again from the panel.
  }
}

// Codex: the newest token_count event that carries limits. Several Codex sessions can run at once, each
// logging to its own file, so the newest reading is picked by event time across all files.
const codexFiles = new Map(); // file -> { offset, hit: { rl, t } | null }

async function codexLimitsIn(f) {
  const { state, lines } = await newLines(codexFiles, f, () => ({ hit: null }));
  for (const line of lines) {
    if (!line.includes('"rate_limits"')) continue;
    try {
      const d = JSON.parse(line);
      const rl = d.payload?.rate_limits;
      const t = Date.parse(d.timestamp);
      if (rl && (rl.primary || rl.secondary) && !(t < state.hit?.t)) state.hit = { rl, t };
    } catch {
      // Not a JSON line.
    }
  }
  return state.hit;
}

async function codexUsage(now) {
  const files = await recentLogs(path.join(CODEX_HOME, 'sessions'), now - WEEK - HOUR);
  prune(codexFiles, files);
  let best = null;
  for (const f of files) {
    const hit = await codexLimitsIn(f);
    if (hit && !(hit.t <= best?.t)) best = hit;
  }
  if (!best) return { limits: null, plan: null, any: files.length > 0 || fs.existsSync(CODEX_HOME) };
  const limits = { fiveHour: null, week: null, updatedAt: best.t };
  for (const w of [best.rl.primary, best.rl.secondary]) {
    if (w?.window_minutes === 300) limits.fiveHour = limitWindow(w, now);
    else if (w?.window_minutes === 10080) limits.week = limitWindow(w, now);
  }
  return { limits, plan: best.rl.plan_type ?? null, any: true };
}

let inflight = null;

export function usage() {
  inflight ??= (async () => {
    const now = Date.now();
    const [tokens, codex] = await Promise.all([claudeTokens(now), codexUsage(now)]);
    return {
      now,
      claude: { limits: claudeLimits(now), tokens: { fiveHour: tokens.fiveHour, week: tokens.week }, bridge: bridgeState(), installed: tokens.any || fs.existsSync(CLAUDE_HOME) },
      codex: { limits: codex.limits, plan: codex.plan, installed: codex.any },
    };
  })().finally(() => (inflight = null));
  return inflight;
}
