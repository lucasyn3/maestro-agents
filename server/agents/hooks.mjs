// How agents tell Maestro what is going on, without touching the user's own settings: Claude Code gets an
// extra settings file on its command line, Codex gets its notify program replaced for that run only.
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, HOOKS_DIR, HOST, PORT, writeFileAtomic } from '../config.mjs';

const SCRIPT = path.join(APP_ROOT, 'server', 'agent-hook.mjs');
const CLAUDE_SETTINGS = path.join(HOOKS_DIR, `claude-${PORT}.json`);

export function installHooks() {
  const slashes = (p) => p.replaceAll('\\', '/'); // the command goes through a POSIX shell, even on Windows
  const post = {
    type: 'http',
    url: `http://${HOST}:${PORT}/api/hook/claude`,
    headers: { Authorization: 'Bearer $MAESTRO_TOKEN' },
    allowedEnvVars: ['MAESTRO_TOKEN'],
    timeout: 5,
  };
  const run = { type: 'command', command: `"${slashes(process.execPath)}" "${slashes(SCRIPT)}" claude`, timeout: 10 };
  const hooks = {
    SessionStart: [{ hooks: [run] }],
    UserPromptSubmit: [{ hooks: [post] }],
    Stop: [{ hooks: [post] }],
    StopFailure: [{ hooks: [post] }],
  };
  // Leaving something in a category only changes Maestro's own lists, so it needs no permission. The rest of the
  // CLI can start programs (`recruit`, `ask`) and still asks.
  const allow = ['Bash', 'PowerShell'].flatMap((shell) => ['maestro list', 'maestro area:*', 'maestro help'].map((c) => `${shell}(${c})`));
  writeFileAtomic(CLAUDE_SETTINGS, JSON.stringify({ hooks, permissions: { allow } }, null, 2));
}

// The notify program in the user's own Codex settings: it has to keep working.
export function codexNotify(home) {
  try {
    const top = fs.readFileSync(path.join(home, 'config.toml'), 'utf8').split(/^\s*\[/m)[0];
    const list = /^\s*notify\s*=\s*\[([\s\S]*?)\]/m.exec(top)?.[1];
    if (!list) return [];
    return [...list.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => (m[2] !== undefined ? m[2] : JSON.parse(`"${m[1]}"`)));
  } catch {
    return [];
  }
}

// { arg, env } to start an agent with, or null when there is no way to hook into it.
export function hooksFor(provider, cli) {
  if (provider.id === 'claude') return fs.existsSync(CLAUDE_SETTINGS) ? { arg: CLAUDE_SETTINGS, env: {} } : null;
  // Single quotes make it a literal TOML string, which survives every shell; a path that has one cannot be written.
  if (/'/.test(process.execPath + SCRIPT)) return null;
  return { arg: `notify=['${process.execPath}','${SCRIPT}','codex']`, env: { MAESTRO_CODEX_NOTIFY: JSON.stringify(codexNotify(cli.home)) } };
}
