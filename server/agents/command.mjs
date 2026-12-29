// The command of a terminal is whatever the user typed in its preset. Maestro only adds its own arguments
// when that command is one plain call ("claude --model opus", "C:\...\dev-claude.cmd"); anything fancier
// (pipes, several commands) runs exactly as written.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IS_WIN, config } from '../config.mjs';

const expand = (value) =>
  value
    .trim()
    .replace(/%([^%]+)%/g, (all, k) => process.env[k] ?? all)
    .replace(/\$(?:env:)?\{?(\w+)\}?/g, (all, k) => (k === 'HOME' ? os.homedir() : process.env[k] ?? all))
    .replace(/^~(?=[\\/]|$)/, os.homedir());

export function parseCommand(command) {
  const text = String(command ?? '').trim();
  if (!text || /[\r\n`]/.test(text)) return null;
  const words = [];
  const re = /\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/gy;
  while (re.lastIndex < text.length) {
    const start = re.lastIndex;
    const m = re.exec(text);
    if (!m) return null; // an unclosed quote
    const word = m[1] ?? m[2] ?? m[3];
    if (m[3] !== undefined && /[;|<>]|\$\(|&&/.test(word)) return null;
    // name="value" is a single word even though it is matched in two pieces.
    if (start > 0 && !/^\s/.test(m[0]) && words.length) words[words.length - 1] += word;
    else words.push(word);
  }
  if (words[0] === '&') words.shift();
  if (!words.length || words.includes('&')) return null;
  return { exe: expand(words[0]), args: words.slice(1) };
}

export const hasFlag = (args, flags) => args.some((a) => flags.includes(a.split('=')[0]));

export const baseName = (exe) =>
  exe
    .split(/[\\/]/)
    .pop()
    .replace(/\.(exe|cmd|bat|ps1|sh)$/i, '')
    .toLowerCase();

function shellName() {
  if (!IS_WIN) return 'sh';
  return /(^|\\)cmd(\.exe)?$/i.test(config.settings.shell || 'powershell') ? 'cmd' : 'powershell';
}

export function quoteForShell(value) {
  const text = String(value);
  const shell = shellName();
  if (shell === 'cmd') return `"${text}"`;
  return shell === 'sh' ? `'${text.replace(/'/g, `'\\''`)}'` : `'${text.replace(/'/g, "''")}'`;
}

// The user's command with Maestro's arguments after it. PowerShell only runs a quoted path when it comes
// after &, so that is added when it was left out.
export function appendArgs(command, args) {
  let text = String(command).trim();
  if (shellName() === 'powershell' && /^["']/.test(text)) text = `& ${text}`;
  return [text, ...args.map((a) => (/^[\w./:=-]+$/.test(a) ? a : quoteForShell(a)))].join(' ');
}

// Swaps the program at the start of a command, keeping its arguments as they were typed.
export function withProgram(command, exe) {
  const rest = String(command)
    .trim()
    .replace(/^&\s*/, '')
    .replace(/^("[^"]*"|'[^']*'|\S+)/, '');
  return `${shellName() === 'powershell' ? '& ' : ''}${quoteForShell(exe)}${rest}`;
}

const SESSION_VARS = [
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
];

// An agent started by Maestro must not believe it is nested inside a Claude Code session that happened to
// launch the server. Only session-scoped variables go; user settings such as CLAUDE_CODE_USE_BEDROCK stay.
export function envForAgents() {
  const env = { ...process.env };
  for (const key of SESSION_VARS) delete env[key];
  return env;
}

// Full path of a program on the PATH, or null.
export function findOnPath(name) {
  if (/[\\/]/.test(name)) return fs.existsSync(name) ? name : null;
  const exts = IS_WIN ? ['.exe', '.cmd', '.bat', '.ps1', ''] : [''];
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  for (const dir of String(process.env[key] ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const full = path.join(dir, name + ext);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return null;
}

// A variable set by a small wrapper script such as:
//   set CLAUDE_CONFIG_DIR=C:\Users\voce\.claude-revisor
//   claude %*
export function wrapperVariable(exe, name) {
  if (!/\.(cmd|bat|ps1|sh)$/i.test(exe)) return null;
  try {
    if (fs.statSync(exe).size > 64 * 1024) return null;
    const m = new RegExp(`${name}\\s*=\\s*["']?([^"'\\r\\n]+)`, 'i').exec(fs.readFileSync(exe, 'utf8'));
    return m ? expand(m[1]) : null;
  } catch {
    return null;
  }
}

// Text of a message without what the CLIs add around it, for comparing what was sent with what arrived.
export function plainPrompt(text) {
  return String(text ?? '')
    .replace(/\[(Image|Pasted text) ?#\d+[^\]]*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Whether what arrived (`got`, already plain) is the message that was sent.
export function samePrompt(sent, got) {
  const typed = plainPrompt(sent);
  return typed === got || (typed.length > 80 && got.startsWith(typed.slice(0, 80)));
}

export const oneLine = (text, max = 160) => {
  const s = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

// What an answer says, for a preview of one line: its tables and blocks of code would only be noise there.
export const gist = (md, max) =>
  oneLine(
    String(md ?? '')
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/^[ \t]*\|.*$/gm, ' '),
    max,
  ) || oneLine(md, max);

export const fileName = (p) =>
  String(p ?? '')
    .split(/[\\/]/)
    .pop();
