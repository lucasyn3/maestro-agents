// Every terminal node owns a real PTY. A headless xterm mirrors its screen on the server so that agents
// can read each other's output (`maestro check`) and so a browser that attaches late gets an exact replay.
import crypto from 'node:crypto';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import pty from 'node-pty';
import headless from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';
import { BIN_DIR, IS_WIN, PORT, HOST, config } from './config.mjs';
import * as roles from './roles.mjs';

const { Terminal } = headless;
const { SerializeAddon } = serializePkg;

// Text that agent TUIs show while they are working.
const BUSY_PATTERNS = [/esc to interrupt/i, /esc para interromper/i, /\bWorking \(\d/, /ctrl\+c to (interrupt|cancel)/i];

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function quoteForShell(value) {
  if (IS_WIN && !/powershell|pwsh/i.test(config.settings.shell || 'powershell')) return `"${value}"`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

function shellLaunch(command) {
  if (IS_WIN) {
    const shell = config.settings.shell || 'powershell.exe';
    if (/(^|\\)cmd(\.exe)?$/i.test(shell)) return { file: 'cmd.exe', args: command ? ['/K', command] : [] };
    return { file: shell, args: command ? ['-NoLogo', '-NoExit', '-Command', command] : ['-NoLogo'] };
  }
  const shell = config.settings.shell || process.env.SHELL || '/bin/bash';
  return { file: shell, args: command ? ['-l', '-c', `${command}; exec ${shell} -l`] : ['-l'] };
}

function buildEnv(extra) {
  const env = { ...process.env };
  // On Windows the variable is usually spelled "Path"; reuse whatever key is there.
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[pathKey] = BIN_DIR + path.delimiter + (env[pathKey] ?? '');
  // An agent started by Maestro must not believe it is nested inside a Claude Code session that happened to
  // launch the server. Only session-scoped variables go; user settings such as CLAUDE_CODE_USE_BEDROCK stay.
  for (const key of SESSION_VARS) delete env[key];
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', ...extra };
}

export class TerminalSession extends EventEmitter {
  constructor(ws, node) {
    super();
    this.wsId = ws.id;
    this.nodeId = node.id;
    this.token = crypto.randomBytes(24).toString('hex');
    this.cols = 100;
    this.rows = 30;
    this.running = false;
    this.exitCode = null;
    this.startedAt = 0;
    this.lastOutputAt = 0;
    this.busy = false;
    this.start(ws, node);
  }

  start(ws, node) {
    this.term?.dispose();
    this.term = new Terminal({ cols: this.cols, rows: this.rows, scrollback: 4000, allowProposedApi: true });
    this.serializer = new SerializeAddon();
    this.term.loadAddon(this.serializer);

    let cwd = node.cwd || ws.dir;
    let command = node.command ?? '';
    const role = node.roleId ? roles.findRole(ws, node.roleId) : null;
    if (role) {
      cwd = roles.materializeRole(ws, role);
      // Claude Code only touches files under its working directory unless told otherwise.
      if (node.kind === 'claude' && command) command += ` --add-dir ${quoteForShell(ws.dir)}`;
    }
    const { file, args } = shellLaunch(command);
    const env = buildEnv({
      MAESTRO_URL: `http://${HOST}:${PORT}`,
      MAESTRO_TOKEN: this.token,
      MAESTRO_TERMINAL_ID: node.id,
      MAESTRO_TERMINAL_NAME: node.name,
      MAESTRO_WORKSPACE_NAME: ws.name,
      MAESTRO_WORKSPACE_DIR: ws.dir,
      MAESTRO_CLI: path.join(BIN_DIR, IS_WIN ? 'maestro.cmd' : 'maestro'),
    });

    this.pty = pty.spawn(file, args, { name: 'xterm-256color', cols: this.cols, rows: this.rows, cwd, env });
    this.running = true;
    this.exitCode = null;
    this.startedAt = Date.now();
    this.lastOutputAt = Date.now();
    const proc = this.pty;
    proc.onData((data) => {
      if (proc !== this.pty) return;
      this.lastOutputAt = Date.now();
      // Forward only once the mirror has parsed the chunk, so a replay plus the live stream never
      // overlap or leave a gap.
      this.term.write(data, () => this.emit('data', data));
    });
    proc.onExit(({ exitCode }) => {
      if (proc !== this.pty) return;
      this.running = false;
      this.exitCode = exitCode;
      this.emit('exit', exitCode);
    });
  }

  write(data) {
    if (this.running) this.pty.write(data);
  }

  // Types a prompt into the agent and submits it. Multi-line text goes in as a bracketed paste so the
  // TUI does not submit at the first newline.
  // Images (absolute paths) go first, each in its own paste: Claude Code and Codex turn a pasted image path
  // into an attachment ([Image #1]). A shell just gets the quoted paths at the end of the command.
  async sendPrompt(text, kind, images = []) {
    let clean = String(text).replace(/\r\n/g, '\n');
    if (kind === 'shell' && images.length) clean = [clean.trim(), ...images.map(quoteForShell)].filter(Boolean).join(' ');
    else if (images.length) {
      for (const image of images) {
        this.write(`\x1b[200~${/\s/.test(image) ? `"${image}"` : image}\x1b[201~`);
        await sleep(500);
      }
      if (!clean.trim()) {
        this.write('\r');
        return;
      }
      clean = ` ${clean}`;
    }
    if (kind === 'shell') {
      for (const line of clean.split('\n')) {
        this.write(line + '\r');
        await sleep(60);
      }
      return;
    }
    if (clean.includes('\n')) this.write(`\x1b[200~${clean.replace(/\n/g, '\r')}\x1b[201~`);
    else this.write(clean);
    await sleep(Math.min(1500, 150 + clean.length / 4));
    this.write('\r');
  }

  resize(cols, rows) {
    cols = Math.max(20, Math.min(500, cols | 0));
    rows = Math.max(5, Math.min(300, rows | 0));
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    this.term.resize(cols, rows);
    this.emit('resize', cols, rows);
    if (this.running) {
      try {
        this.pty.resize(cols, rows);
      } catch {}
    }
  }

  flush() {
    return new Promise((resolve) => this.term.write('', resolve));
  }

  // Text of buffer rows [from, to), with soft-wrapped rows joined back into their logical line.
  logicalLines(from, to) {
    const buf = this.term.buffer.active;
    while (from > 0 && buf.getLine(from)?.isWrapped) from--;
    const lines = [];
    for (let i = from; i < to; i++) {
      const line = buf.getLine(i);
      if (!line) continue;
      const text = line.translateToString(true);
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    return trimBlank(lines);
  }

  screenText() {
    const buf = this.term.buffer.active;
    return this.logicalLines(buf.baseY, buf.baseY + this.term.rows).join('\n');
  }

  // Marks the current cursor line so `textSince` can return everything printed after a prompt.
  mark() {
    return this.term.buffer.active.type === 'normal' ? this.term.registerMarker(0) : null;
  }

  textSince(marker, maxLines = 200) {
    const buf = this.term.buffer.active;
    if (!marker || marker.isDisposed || marker.line < 0 || buf.type !== 'normal') return this.screenText();
    return this.logicalLines(marker.line, buf.length).slice(-maxLines).join('\n');
  }

  hasBusyMarker() {
    const screen = this.screenText();
    return BUSY_PATTERNS.some((re) => re.test(screen));
  }

  computeBusy() {
    return this.running && (Date.now() - this.lastOutputAt < 2000 || this.hasBusyMarker());
  }

  serialize() {
    return this.serializer.serialize({ scrollback: 2000 });
  }

  status() {
    return { running: this.running, busy: this.busy, exitCode: this.exitCode };
  }

  kill() {
    const proc = this.pty;
    this.pty = null;
    this.running = false;
    try {
      proc?.kill();
    } catch {}
    this.term?.dispose();
  }
}

function trimBlank(lines) {
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end--;
  let start = 0;
  while (start < end && !lines[start].trim()) start++;
  return lines.slice(start, end);
}

class TerminalManager extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map();
    this.byToken = new Map();
    setInterval(() => this.tick(), 1000).unref();
  }

  get(nodeId) {
    return this.sessions.get(nodeId) ?? null;
  }

  fromToken(token) {
    return (token && this.byToken.get(token)) ?? null;
  }

  ensure(ws, node) {
    const existing = this.sessions.get(node.id);
    if (existing) {
      if (!existing.running) this.restart(ws, node);
      return existing;
    }
    const session = new TerminalSession(ws, node);
    this.sessions.set(node.id, session);
    this.byToken.set(session.token, session);
    session.on('data', (data) => this.emit('data', node.id, data));
    session.on('exit', () => this.emit('status', node.id, session.status()));
    session.on('resize', (cols, rows) => this.emit('resize', node.id, cols, rows));
    this.emit('status', node.id, session.status());
    return session;
  }

  restart(ws, node) {
    const session = this.sessions.get(node.id);
    if (!session) return this.ensure(ws, node);
    try {
      session.pty?.kill();
    } catch {}
    session.start(ws, node);
    this.emit('reset', node.id);
    this.emit('status', node.id, session.status());
    return session;
  }

  stop(nodeId) {
    const session = this.sessions.get(nodeId);
    if (!session) return;
    this.sessions.delete(nodeId);
    this.byToken.delete(session.token);
    session.kill();
    this.emit('status', nodeId, { running: false, busy: false, exitCode: null });
  }

  stopWorkspace(wsId) {
    for (const s of [...this.sessions.values()]) if (s.wsId === wsId) this.stop(s.nodeId);
  }

  statuses(wsId) {
    const out = {};
    for (const s of this.sessions.values()) if (s.wsId === wsId) out[s.nodeId] = s.status();
    return out;
  }

  tick() {
    for (const s of this.sessions.values()) {
      const busy = s.computeBusy();
      if (busy !== s.busy) {
        s.busy = busy;
        this.emit('status', s.nodeId, s.status());
      }
    }
  }

  killAll() {
    for (const s of this.sessions.values()) s.kill();
    this.sessions.clear();
  }
}

export const terminals = new TerminalManager();
