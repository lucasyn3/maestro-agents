// Every terminal node owns a real PTY. A headless xterm mirrors its screen on the server so that agents
// can read each other's output (`maestro check`) and so a browser that attaches late gets an exact replay.
import crypto from 'node:crypto';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import pty from 'node-pty';
import headless from '@xterm/headless';
import serializePkg from '@xterm/addon-serialize';
import { BIN_DIR, IS_WIN, PORT, HOST, config } from './config.mjs';
import { Agent } from './agents/agent.mjs';
import { quoteForShell } from './agents/command.mjs';
import { providerOf } from './agents/index.mjs';
import { conversations } from './conversations.mjs';
import { isBusy } from './screen.mjs';

const { Terminal } = headless;
const { SerializeAddon } = serializePkg;

const STARTING_TOGETHER = 3;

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

// What a terminal answers on its own when a program asks about it; not something a person typed.
const TERMINAL_REPLY = /^\x1b(\[[?>]?[\d;]*[cRn]|\[[IO]|\]|P)/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// By its full path: on some computers the terminal library does not find it through the PATH.
const WINDOWS_SHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// `stay`: leave a shell open when the command ends. Without it the terminal ends with the agent, which is how
// Maestro knows for sure that the agent is gone.
function shellLaunch(command, stay) {
  if (IS_WIN) {
    const shell = config.settings.shell || WINDOWS_SHELL;
    if (/(^|\\)cmd(\.exe)?$/i.test(shell)) return { file: 'cmd.exe', args: command ? [stay ? '/K' : '/C', command] : [] };
    return { file: shell, args: command ? ['-NoLogo', ...(stay ? ['-NoExit'] : []), '-Command', command] : ['-NoLogo'] };
  }
  const shell = config.settings.shell || process.env.SHELL || '/bin/bash';
  return { file: shell, args: command ? ['-l', '-c', stay ? `${command}; exec ${shell} -l` : command] : ['-l'] };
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
  constructor(ws, node, { cols = 100, rows = 30 } = {}) {
    super();
    this.ws = ws;
    this.node = node;
    this.wsId = ws.id;
    this.nodeId = node.id;
    this.token = null;
    this.cols = cols;
    this.rows = rows;
    this.running = false;
    this.exitCode = null;
    this.problem = null;
    this.startedAt = 0;
    this.lastOutputAt = 0;
    this.typedAt = 0;
    this.agent = new Agent(ws, node, this);
  }

  start() {
    const { ws, node } = this;
    this.term?.dispose();
    this.term = new Terminal({ cols: this.cols, rows: this.rows, scrollback: 4000, allowProposedApi: true });
    this.serializer = new SerializeAddon();
    this.term.loadAddon(this.serializer);
    this.token = crypto.randomBytes(24).toString('hex'); // whatever is left of the last process loses its access
    this.startedAt = Date.now();
    this.lastOutputAt = Date.now();
    this.typedAt = 0;
    this.exitCode = null;
    this.problem = null;

    let proc;
    try {
      const { command, cwd, env: extra, stay } = this.agent.launch();
      const { file, args } = shellLaunch(command, stay);
      const env = buildEnv({
        MAESTRO_URL: `http://${HOST}:${PORT}`,
        MAESTRO_TOKEN: this.token,
        MAESTRO_TERMINAL_ID: node.id,
        MAESTRO_TERMINAL_NAME: node.name,
        MAESTRO_WORKSPACE_NAME: ws.name,
        MAESTRO_WORKSPACE_DIR: ws.dir,
        MAESTRO_CLI: path.join(BIN_DIR, IS_WIN ? 'maestro.cmd' : 'maestro'),
        ...extra,
      });
      proc = pty.spawn(file, args, { name: 'xterm-256color', cols: this.cols, rows: this.rows, cwd, env });
    } catch (e) {
      // Most often the folder is gone.
      this.pty = null;
      this.running = false;
      this.problem = `Não consegui abrir: ${e.message}`;
      this.term.write(`\r\n${this.problem}\r\n`);
      return;
    }
    this.pty = proc;
    this.running = true;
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
      // The last lines on screen may still be on their way to the mirror.
      this.flush().then(() => proc === this.pty && this.emit('exit', exitCode));
    });
  }

  get busy() {
    return this.agent.state === 'working';
  }

  write(data) {
    if (!this.running) return;
    if (!TERMINAL_REPLY.test(data)) this.typedAt = Date.now();
    this.pty.write(data);
  }

  // Puts a message in an agent's input box, without submitting it. Text with line breaks goes in as a
  // bracketed paste so that the TUI does not submit at the first one. Images (absolute paths) go first, each
  // in its own paste: Claude Code and Codex turn a pasted image path into an attachment ([Image #1]).
  async typePrompt(text, images = []) {
    let clean = String(text).replace(/\r\n?/g, '\n').trimEnd();
    for (const image of images) {
      this.write(`\x1b[200~${/\s/.test(image) ? `"${image}"` : image}\x1b[201~`);
      await sleep(500);
    }
    if (images.length && clean.trim()) clean = ` ${clean}`;
    if (!clean.trim()) return;
    if (clean.includes('\n')) this.write(`\x1b[200~${clean.replace(/\n/g, '\r')}\x1b[201~`);
    else this.write(clean);
    await sleep(Math.min(1500, 150 + clean.length / 4));
  }

  // For what is not one of the agents Maestro knows: a plain shell runs each line as a command (images go as
  // quoted paths at the end), any other TUI gets the text and an Enter.
  async sendPrompt(text, kind, images = []) {
    if (kind !== 'shell') {
      await this.typePrompt(text, images);
      this.write('\r');
      return;
    }
    const clean = [String(text).replace(/\r\n?/g, '\n').trim(), ...images.map(quoteForShell)].filter(Boolean).join(' ');
    for (const line of clean.split('\n')) {
      this.write(`${line}\r`);
      await sleep(60);
    }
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

  // Resolves once everything received so far is on the mirrored screen.
  flush() {
    return this.closed ? Promise.resolve() : new Promise((resolve) => this.term.write('', resolve));
  }

  // Text of buffer rows [from, to), with soft-wrapped rows joined back into their logical line. Codex pads its
  // rows with blanks up to the edge, which makes them look wrapped without being so.
  logicalLines(from, to) {
    const buf = this.term.buffer.active;
    while (from > 0 && buf.getLine(from)?.isWrapped) from--;
    const lines = [];
    for (let i = from; i < to; i++) {
      const line = buf.getLine(i);
      if (!line) continue;
      const text = line.translateToString(true);
      if (line.isWrapped && lines.length && !/\s\s$/.test(lines[lines.length - 1])) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    return trimBlank(lines.map((l) => l.trimEnd()));
  }

  screenText() {
    const { baseY } = this.term.buffer.active;
    return this.logicalLines(baseY, baseY + this.term.rows).join('\n');
  }

  // The screen row by row, exactly as the agent drew it. `ghosts: false` leaves faint text out.
  rowsText({ ghosts = true } = {}) {
    const buf = this.term.buffer.active;
    const lines = [];
    for (let y = buf.baseY; y < buf.baseY + this.term.rows; y++) {
      const line = buf.getLine(y);
      if (line) lines.push(ghosts ? line.translateToString(true).trimEnd() : solidText(line, this.term.cols));
    }
    return trimBlank(lines).join('\n');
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

  computeBusy() {
    return this.running && (Date.now() - this.lastOutputAt < 2000 || isBusy(this.screenText()));
  }

  serialize() {
    return this.serializer.serialize({ scrollback: 2000 });
  }

  kill() {
    const proc = this.pty;
    this.pty = null;
    this.running = false;
    this.closed = true;
    try {
      proc?.kill();
    } catch {}
    this.agent.dismiss();
    this.term?.dispose();
  }
}

// A row without its faint text: the suggestions and placeholders agents draw inside an empty input box, which
// must not be taken for something typed there. The cursor sits on the first letter of the suggestion.
function solidText(line, cols) {
  let out = '';
  for (let x = 0; x < cols; x++) {
    const cell = line.getCell(x);
    if (!cell || !cell.getWidth()) continue;
    const ghost = cell.isDim() || (cell.isInverse() && line.getCell(x + 1)?.isDim());
    out += ghost ? ' ' : cell.getChars() || ' ';
  }
  return out.trimEnd();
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
    this.sizes = new Map(); // node -> size its view asked for before the terminal existed
    this.queue = []; // agents of a project that has just been opened, waiting for their turn to start
    this.starting = 0;
    this.told = new Map(); // node -> last status sent
    setInterval(() => this.tick(), 1000).unref();
  }

  get(nodeId) {
    return this.sessions.get(nodeId) ?? null;
  }

  fromToken(token) {
    if (!token) return null;
    for (const s of this.sessions.values()) if (s.token === token) return s;
    return null;
  }

  ensure(ws, node) {
    const existing = this.sessions.get(node.id);
    if (existing) {
      if (!existing.running) this.restart(ws, node);
      return existing;
    }
    this.queue = this.queue.filter((q) => q.node.id !== node.id);
    const session = new TerminalSession(ws, node, this.sizes.get(node.id));
    this.sessions.set(node.id, session);
    session.on('data', (data) => this.emit('data', node.id, data));
    session.on('exit', () => this.ended(session));
    session.on('resize', (cols, rows) => this.emit('resize', node.id, cols, rows));
    session.start();
    this.update(session);
    return session;
  }

  // The agent closed. If it refused to start with what Maestro added to its command, it gets another chance.
  ended(session) {
    if (session.agent.retry()) this.reopen(session);
    else this.update(session);
  }

  // Same agent, same conversation, new process.
  restart(ws, node) {
    const session = this.sessions.get(node.id);
    if (!session) return this.ensure(ws, node);
    session.agent.mode = 'full';
    this.reopen(session);
    return session;
  }

  reopen(session) {
    const proc = session.pty;
    session.pty = null;
    try {
      proc?.kill();
    } catch {}
    session.start();
    this.emit('reset', session.nodeId);
    this.update(session);
  }

  // Opens the agents of a project a few at a time: a dozen CLIs starting together fight for the disk and the
  // processor, and every one of them takes longer.
  startAll(ws, nodes) {
    for (const node of nodes) {
      if (this.sessions.get(node.id)?.running || this.queue.some((q) => q.node.id === node.id)) continue;
      if (this.sessions.has(node.id)) continue; // it was closed on purpose
      this.queue.push({ ws, node });
    }
    while (this.starting < STARTING_TOGETHER && this.queue.length) this.startNext();
  }

  async startNext() {
    const next = this.queue.shift();
    if (!next) return;
    this.starting++;
    try {
      if (next.ws.node(next.node.id)) {
        const { agent } = this.ensure(next.ws, next.node);
        if (agent.provider) await agent.until(() => agent.opened || agent.menu || agent.state === 'off', 12_000, 300);
      }
    } catch (e) {
      console.warn(`Não consegui abrir ${next.node.name}: ${e.message}`);
    } finally {
      this.starting--;
      if (this.queue.length) this.startNext();
    }
  }

  resize(nodeId, cols, rows) {
    this.sizes.set(nodeId, { cols: Math.max(20, Math.min(500, cols | 0)), rows: Math.max(5, Math.min(300, rows | 0)) });
    this.sessions.get(nodeId)?.resize(cols, rows);
  }

  // Ends the process but keeps the agent, ready to be opened again on the same conversation.
  close(nodeId) {
    this.queue = this.queue.filter((q) => q.node.id !== nodeId);
    const session = this.sessions.get(nodeId);
    if (!session?.running) return;
    const proc = session.pty;
    session.pty = null;
    session.running = false;
    try {
      proc?.kill();
    } catch {}
    this.update(session);
  }

  stop(nodeId) {
    this.queue = this.queue.filter((q) => q.node.id !== nodeId);
    const session = this.sessions.get(nodeId);
    if (!session) return;
    this.sessions.delete(nodeId);
    this.told.delete(nodeId);
    session.kill();
  }

  stopWorkspace(wsId) {
    this.queue = this.queue.filter((q) => q.ws.id !== wsId);
    for (const s of [...this.sessions.values()]) if (s.wsId === wsId) this.stop(s.nodeId);
  }

  // Everything the interface shows about an agent, running or not.
  status(ws, node) {
    const session = this.sessions.get(node.id);
    const store = conversations(ws);
    const live = session?.agent.status() ?? {
      running: false,
      exitCode: null,
      busy: false,
      state: this.queue.some((q) => q.node.id === node.id) ? 'starting' : 'off',
      since: 0,
      menu: null,
      doing: null,
      problem: null,
      managed: false,
      remote: providerOf(node)?.remote ? { on: false, wanted: Boolean(store.get(node.id)?.remote.wanted), url: null } : null,
    };
    return { ...live, talk: store.summary(node.id) };
  }

  statuses(ws) {
    const out = {};
    for (const n of ws.nodes) if (n.type === 'terminal') out[n.id] = this.status(ws, n);
    return out;
  }

  // Looks again at an agent and tells the interface if anything about it changed.
  update(session) {
    session.agent.refresh();
    this.tell(session.ws, session.node);
  }

  tell(ws, node) {
    const status = this.status(ws, node);
    const text = JSON.stringify(status);
    if (this.told.get(node.id) === text) return;
    this.told.set(node.id, text);
    this.emit('status', ws, node, status);
  }

  tick() {
    for (const s of this.sessions.values()) {
      try {
        this.update(s);
      } catch (e) {
        console.warn(`Problema ao acompanhar ${s.node.name}: ${e.message}`);
      }
    }
  }

  killAll() {
    this.queue = [];
    for (const s of this.sessions.values()) s.kill();
    this.sessions.clear();
  }
}

export const terminals = new TerminalManager();
