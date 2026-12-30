// The official limits of the Claude plan: the 5-hour window, the week and, for whoever has one, the separate
// week of a model (Fable). Two places on disk have them, both written by Claude Code itself:
//
// - its own record of the last time it looked at the plan's usage (.claude.json), the only one with the models;
// - the status line of Maestro (claude-statusline.mjs), optional, renewed at every answer.
//
// When both are old, Claude Code is asked to look again with "claude -p /usage", which it answers by itself:
// no message goes to a model and nothing is taken from the plan.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IS_WIN, MAESTRO_HOME, readJson } from './config.mjs';
import { envForAgents, findOnPath } from './agents/command.mjs';

export const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
export const CLAUDE_LIMITS = path.join(MAESTRO_HOME, 'claude-limits.json');
const CLAUDE_RECORD = path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
const REFRESH_EVERY = 5 * 60_000;
const GIVE_UP = 45_000;
// Checked with this version. An older one could take "/usage" for a message and spend the plan on it.
const OLDEST = [2, 1, 358];

// { used, resetsAt } of a window. When the reset time already passed, the reading predates the reset: the
// window is back to 0%.
export function limitWindow(used, resetsAt, now) {
  if (typeof used !== 'number') return null;
  if (resetsAt && resetsAt <= now) return { used: 0, resetsAt: null, reset: true };
  return { used, resetsAt: resetsAt || null };
}

function fromStatusLine(data, now) {
  if (!data?.updatedAt) return null;
  const read = (w) => limitWindow(w?.used_percentage, w?.resets_at * 1000, now);
  return { fiveHour: read(data.five_hour), week: read(data.seven_day), models: [], updatedAt: data.updatedAt };
}

// That file also has the account of the person; only the limits leave this function.
function fromRecord(data, now) {
  const record = data?.cachedUsageUtilization;
  if (!record?.fetchedAtMs || !record.utilization) return null;
  const account = data.oauthAccount?.accountUuid;
  if (account && record.accountUuid && account !== record.accountUuid) return null; // of the account used before
  const read = (used, resetsAt) => limitWindow(used, Date.parse(resetsAt ?? ''), now);
  const { five_hour, seven_day, limits } = record.utilization;
  const list = Array.isArray(limits) ? limits : [];
  const models = new Map();
  for (const l of list) {
    const name = l.kind === 'weekly_scoped' && l.scope?.model?.display_name;
    const w = name && read(l.percent, l.resets_at);
    if (w) models.set(name, { name, ...w });
  }
  return {
    fiveHour: read(five_hour?.utilization, five_hour?.resets_at),
    week: read(seven_day?.utilization, seven_day?.resets_at),
    models: [...models.values()],
    updatedAt: record.fetchedAtMs,
  };
}

// The newest reading, completed with what only the other one has.
export function mergeLimits(statusLine, record, now) {
  const [newest, other] = [fromStatusLine(statusLine, now), fromRecord(record, now)].filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!newest) return null;
  const limits = {
    fiveHour: newest.fiveHour ?? other?.fiveHour ?? null,
    week: newest.week ?? other?.week ?? null,
    models: newest.models.length ? newest.models : (other?.models ?? []),
    updatedAt: newest.updatedAt,
  };
  return limits.fiveHour || limits.week || limits.models.length ? limits : null;
}

function run(exe, args, { errors = false } = {}) {
  return new Promise((resolve) => {
    const script = /\.(cmd|bat)$/i.test(exe); // how npm installs it on Windows: only runs through cmd
    const options = { cwd: MAESTRO_HOME, env: envForAgents(), windowsHide: true, stdio: ['ignore', 'pipe', errors ? 'pipe' : 'ignore'] };
    const child = script ? spawn([exe, ...args].map((a) => `"${a}"`).join(' '), { ...options, shell: true }) : spawn(exe, args, options);
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr?.setEncoding('utf8').on('data', (d) => (out += d));
    const timer = setTimeout(() => {
      if (IS_WIN) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
      else child.kill();
    }, GIVE_UP);
    const done = () => (clearTimeout(timer), resolve(out));
    child.on('error', done);
    child.on('close', done);
  });
}

function claudeProgram() {
  const exe = findOnPath('claude');
  return !exe || (IS_WIN && !/\.(exe|cmd|bat)$/i.test(exe)) ? null : exe;
}

// Everything a command of Claude Code printed; null when it is not on this computer.
export async function runClaude(args) {
  const exe = claudeProgram();
  return exe && run(exe, args, { errors: true });
}

export function recentEnough(version) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m) return false;
  const diff = OLDEST.map((n, i) => Number(m[i + 1]) - n).find((d) => d !== 0) ?? 0;
  return diff >= 0;
}

let asking = false;
let askedAt = 0;
let unfit = false; // this Claude Code took the command for something else: not asked again

async function ask() {
  const exe = claudeProgram();
  if (!exe) return;
  if (!recentEnough(await run(exe, ['--version']))) return;
  const out = await run(exe, ['-p', '/usage', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', '']);
  try {
    unfit = JSON.parse(out).local_command !== 'usage';
  } catch {
    // No answer (offline, for example): tried again later.
  }
}

// What is known now. An old reading is renewed in the background: `refreshing` tells the panel to come back.
export function claudeLimits(now) {
  const record = readJson(CLAUDE_RECORD, null);
  const age = now - (record?.cachedUsageUtilization?.fetchedAtMs ?? 0);
  if (record && !asking && !unfit && age > REFRESH_EVERY && now - askedAt > REFRESH_EVERY) {
    asking = true;
    askedAt = now;
    ask()
      .catch(() => {})
      .finally(() => (asking = false));
  }
  return { limits: mergeLimits(readJson(CLAUDE_LIMITS, null), record, now), refreshing: asking };
}
