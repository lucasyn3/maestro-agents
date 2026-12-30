// What Maestro knows about the agent running in a terminal: its state, the question it is waiting on and the
// conversation it is in. It also types on the user's behalf, checking on the screen that every message and
// every choice really went through.
import path from 'node:path';
import { conversations } from '../conversations.mjs';
import { activity } from '../activity.mjs';
import { Follower, sizeOf } from '../local.mjs';
import { TurnReader, lastMessages, unwrapIncoming } from '../transcript.mjs';
import { LEVELS, atShellPrompt, commandMissing, draftText, engineOn, isBusy, readMenu, readRuler, remoteOn, stillTyped } from '../screen.mjs';
import { PROGRAMS } from '../programs.mjs';
import { joinTopics } from '../areas.mjs';
import { renewLead } from '../lead.mjs';
import * as roles from '../roles.mjs';
import { withoutFiles } from '../uploads.mjs';
import { appendArgs, gist, oneLine, plainPrompt, samePrompt } from './command.mjs';
import { appRules } from '../apps.mjs';
import { hooksFor } from './hooks.mjs';
import { providerOf } from './index.mjs';

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const RIGHT = '\x1b[C';
const LEFT = '\x1b[D';
const ENTER = '\r';
const ESC = '\x1b';
const CLEAR_LINE = '\x15';
const OPENING = 30 * 60_000; // how long a message waits for the first question to be answered

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const RESUME_TEXT = 'Continue de onde você parou.';

// The messages Maestro writes to move to a clean conversation (orchestrator.mjs), as the lists show them.
const HANDOFFS = [
  ['Prepare a passagem desta conversa', 'Resumir a conversa'],
  ['Esta conversa continua uma anterior', 'Continuar a partir do resumo'],
];

const LOST = {
  gone: 'A conversa anterior não está mais no disco; comecei uma nova.',
  unsent: 'O Maestro fechou antes de esta mensagem chegar ao agente.',
  missing: 'Não achei no computador a conversa que está no comando deste agente.',
  taken: 'A conversa que está no comando deste agente já está aberta em outro. Este ficou com uma só dele.',
  unknown: 'O Maestro fechou antes de saber em qual conversa o agente estava. Procure por ela em Conversas anteriores.',
};

// How long a question may be missing from the screen, with nobody having answered it, before it counts as gone.
const GONE_MS = 2500;

// "Opus 5.6" and "claude-opus-5-6" are the same one.
const plainModel = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|^claude-|-\d{8}$/g, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '-');
const sameModel = (a, b) => plainModel(a) === plainModel(b);

export class Agent {
  constructor(ws, node, session) {
    this.ws = ws;
    this.node = node;
    this.session = session;
    // How much Maestro adds to the command. It steps down when the CLI refuses to start with it.
    this.mode = 'full'; // full → no-hooks → plain
    this.state = 'off'; // off · starting · working · attention · ready
    this.since = Date.now();
    this.typing = Promise.resolve();
    this.waiters = new Set();
    this.confirmed = new Map(); // chat entry -> when the agent got it
    this.reset();
  }

  reset() {
    this.opened = false; // its input box has been on screen: past the opening questions
    this.menu = null;
    this.menuAt = 0; // when it was last seen
    this.about = null; // what the question is about, when the transcript has it whole
    this.missing = false; // the person already knows its program is not installed
    this.remote = false;
    this.levelWish = null;
    this.newModel = null; // the model just chosen, until the next message to the agent
    this.submittedAt = 0;
    this.busyAt = 0;
    this.overAt = 0;
    this.answers = [];
    this.asker = null;
    this.topic = null; // the category the turn is about, when it was asked beside one
    this.inTurn = false;
    this.reader = null;
    this.follower = null;
  }

  get store() {
    return conversations(this.ws);
  }

  // The conversation this agent is in, when Maestro is the one keeping track of it.
  get record() {
    return this.cli ? this.store.get(this.node.id) : null;
  }

  // ---- starting --------------------------------------------------------------------------------------

  // What the terminal should run: { command, cwd, env, stay }. `stay` leaves a shell open afterwards.
  launch() {
    const { ws, node } = this;
    this.reset();
    if (node.maestro) renewLead(ws);
    const role = node.roleId ? roles.findRole(ws, node.roleId) : null;
    const folder = node.cwd || ws.dir; // where its work is
    const written = role ? roles.materializeRole(ws, role, folder) : null;
    this.provider = providerOf(node);
    this.cli = this.provider && this.mode !== 'plain' ? this.provider.inspect(node.command) : null;
    // Starting anywhere else, Claude Code asks about the folder of the work every single time.
    const roleFile = written && this.mode === 'full' && this.cli?.takesRole ? written.file : null;
    const cwd = written && !roleFile ? written.dir : folder;
    const addDir = cwd === folder ? null : folder;
    const apps = this.provider?.id === 'claude' ? appRules(node) : null;
    this.apps = JSON.stringify(apps);
    this.asksApps = !apps?.ask.length; // only the extra settings file can make it ask every time
    if (!this.cli) {
      const command = node.command ?? '';
      const more = [...(addDir ? ['--add-dir', addDir] : []), ...(apps?.deny.length ? ['--disallowedTools', apps.deny.join(',')] : [])];
      return { command: node.kind === 'claude' && command && more.length ? appendArgs(command, more) : command, cwd, env: {}, stay: true };
    }

    const plan = this.store.plan(ws, node, this.provider, this.cli, cwd, written?.dir);
    this.plan = plan;
    const hooks = this.mode === 'full' && this.cli.hooks ? hooksFor(this.provider, this.cli, node.id, apps) : null;
    if (hooks) this.asksApps = true;
    const noApps = !hooks && apps?.deny.length ? apps.deny.join(',') : null; // without the file, the limits go in the command
    const r = this.record;
    if (r.lost) {
      this.note(LOST[r.lost] ?? LOST.gone);
      delete r.lost;
    }
    const remoteName = r.remote.wanted && this.cli.remote ? `${node.name} ${ws.name}`.replace(/[^\p{L}\p{N} ._-]/gu, ' ').trim() : null;
    this.follow();
    this.read();
    // Whatever was going on in the transcript stopped when the last process did.
    if (this.reader.open || r.turnAt) r.interrupted ??= { at: r.turnAt || r.lastPromptAt, prompt: r.lastPrompt };
    this.reader.open = false;
    this.reader.doing = null;
    this.reader.calls.clear();
    r.turnAt = 0;
    return {
      command: appendArgs(this.cli.command, this.provider.args({ ...plan, addDir, roleFile, hooks: hooks?.arg, remoteName, noApps, ...(this.mode === 'full' && r.engine ? { level: r.engine.picked && r.engine.level, model: r.engine.modelPicked && r.engine.modelId } : {}) })),
      cwd,
      env: hooks?.env ?? {},
      stay: false,
    };
  }

  // The CLI closed right after starting: it refused something Maestro asked for. Returns true when it is
  // worth starting again, asking for less.
  retry() {
    if (!this.cli || this.opened || this.session.typedAt || Date.now() - this.session.startedAt > 30_000) return false;
    const text = this.session.screenText();
    if (commandMissing(text)) {
      this.notInstalled();
      return false;
    }
    if (this.plan.resume && /no conversation found|no (saved )?session|session \S* ?not found/i.test(text)) {
      this.store.move(this.node.id);
      this.note('O programa não encontrou a conversa anterior; comecei uma nova.');
      return true;
    }
    if (this.mode === 'plain') return false;
    // Without Maestro's options it would open blank, with the old conversation still in view.
    if (this.mode === 'no-hooks' && this.plan.resume) return false;
    this.mode = this.mode === 'full' ? 'no-hooks' : 'plain';
    return true;
  }

  // ---- the conversation ------------------------------------------------------------------------------

  follow() {
    const r = this.record;
    this.reader = new TurnReader({
      prompt: (e) => this.heard(e),
      step: (e) => this.said('step', e),
      answer: (e) => this.said('output', e),
      end: () => this.turnOver(),
      interrupted: (e) => {
        this.note('Interrompido.', e.at);
        this.turnOver();
      },
      title: (e) => {
        if (r.ownTitle && !e.own) return;
        r.ownTitle = Boolean(e.own);
        r.title = e.title;
      },
      remote: (e) => (r.remote.url = e.url),
      files: (e) => this.changedFiles(e),
      engine: (e) => this.thinks(e),
      context: (e) => (r.context = { tokens: e.tokens, window: e.window }),
    });
    if (sizeOf(r.file) && (r.offset === null || !activity.hasTalk(this.ws, this.node.id, r.key))) {
      const { id } = this.node;
      // It may have been talking here for long, with only its screen to go by.
      const given = r.offset === null && r.starts === r.id;
      activity.import(
        this.ws,
        lastMessages(this.provider, r.file, given ? { max: 400, bytes: 24 * 1024 * 1024 } : {}).map((m) => {
          const incoming = m.kind === 'prompt' ? unwrapIncoming(withoutFiles(m.text)) : null;
          const from = m.kind === 'prompt' ? this.nodeNamed(incoming?.fromName) : id;
          const meta = m.kind === 'prompt' ? { via: 'transcript' } : { md: true, ...(m.error ? { error: true } : {}) };
          return { kind: from && m.kind === 'prompt' ? 'ask' : m.kind, from, to: m.kind === 'prompt' ? id : null, text: incoming?.text ?? withoutFiles(m.text), at: m.at, meta, queued: m.queued };
        }),
        given ? { id, key: r.key } : null,
      );
      r.offset = sizeOf(r.file);
    }
    r.offset ??= 0;
    this.follower = r.file ? new Follower(r.file, r.offset) : null;
  }

  nodeNamed(name) {
    return (name && this.ws.nodes.find((n) => n.type === 'terminal' && n.name === name)?.id) ?? null;
  }

  // Takes in what the CLI wrote since the last time.
  read() {
    const r = this.record;
    if (!r) return;
    if (!r.id && r.lastPromptAt >= this.session.startedAt) this.identify();
    if (!this.follower) return;
    const lines = this.follower.read();
    if (!lines.length) return;
    for (const line of lines) for (const e of this.provider.read(line)) this.reader.push(e);
    r.offset = this.follower.offset;
    this.store.changed();
  }

  // Codex picks the id of a conversation: it is the one session born in this folder since the agent started.
  // and opens with what was sent to it. In doubt the notify hook decides, at the end of the turn.
  identify() {
    const r = this.record;
    const found = this.store.match(this.provider, this.node.id, this.provider.born?.(r.home, r.cwd, this.session.startedAt) ?? []);
    if (found) this.claim(found.id, found.file);
  }

  claim(id, file) {
    const r = this.record;
    Object.assign(r, { id, file, offset: 0, sent: [] });
    this.follow();
    this.store.changed();
  }

  // The agent itself moved to another conversation (/clear, /resume, /new).
  moved(id, file) {
    if (!this.record.id) return this.claim(id, file);
    this.read();
    const other = Object.entries(this.store.agents).find(([nodeId, o]) => nodeId !== this.node.id && o.id === id);
    this.store.move(this.node.id, { id, file });
    this.follow();
    if (other) this.note(`Esta conversa também está aberta em ${this.ws.node(other[0])?.name ?? 'outro agente'}: use só um dos dois.`);
  }

  notInstalled() {
    const program = PROGRAMS[this.node.kind];
    if (program) this.note(`O ${program.name} não está instalado neste computador. Instale seguindo ${program.url}, entre na sua conta, feche e abra o Maestro e reinicie este agente.`);
  }

  note(text, at) {
    this.tell({ kind: 'system', text, at });
  }

  changedFiles(e) {
    const base = this.node.cwd || this.ws.dir;
    for (const file of e.files) {
      const near = path.relative(base, path.resolve(base, file));
      this.tell({ kind: 'file', text: (near.startsWith('..') ? file : near).replaceAll('\\', '/'), at: e.at });
    }
  }

  // Puts something from the agent in the chat. What was read just before Maestro was cut short comes again
  // when the transcript is picked up where the last save left it.
  tell(entry) {
    const from = this.node.id;
    if (entry.at < this.session.startedAt && activity.knows(this.ws, { ...entry, from })) return;
    activity.log(this.ws, { ...entry, from });
  }

  // A message reached the agent: from Maestro (then it is in the chat already) or typed somewhere else, such
  // as the terminal itself or the Claude app through Remote Control.
  heard(e) {
    this.newModel = null;
    const incoming = unwrapIncoming(e.text);
    const text = withoutFiles(incoming?.text ?? e.text);
    const known = this.alreadyInChat(text, e.at);
    if (known) this.asker = known.kind === 'ask' ? known.from : null;
    else {
      const from = this.nodeNamed(incoming?.fromName);
      activity.log(this.ws, { kind: from ? 'ask' : 'prompt', from, to: this.node.id, text, at: e.at, meta: { via: 'terminal' } });
      this.asker = from;
    }
    this.topic = this.topicWith(known?.meta?.about ?? null);
    this.inTurn = true;
    this.asked(text, e.at);
  }

  // A message that arrives in the middle of a turn gets the same answer as the one before it.
  topicWith(about) {
    return joinTopics(this.inTurn, this.topic, about);
  }

  asked(text, at = Date.now()) {
    const r = this.record;
    if (!r || /^\/\w/.test(text)) return; // a command such as /clear is not part of the conversation
    this.store.sending(r, text, at);
    const label = HANDOFFS.find(([start]) => text.startsWith(start))?.[1];
    Object.assign(r, { lastPrompt: label ?? (oneLine(withoutFiles(text), 300) || (withoutFiles(text) === text ? '(imagem)' : '(arquivo)')), lastPromptAt: at, turnAt: at, interrupted: null, suggestion: null });
    r.seenAt = Math.max(r.seenAt, at);
    this.store.changed();
  }

  alreadyInChat(text, at) {
    const sent = plainPrompt(text);
    const { entries } = activity.of(this.ws);
    for (let i = entries.length - 1, seen = 0; i >= 0 && seen < 200; i--, seen++) {
      const e = entries[i];
      if (e.to !== this.node.id || !['prompt', 'ask', 'routine'].includes(e.kind) || this.confirmed.has(e.id)) continue;
      if (e.at > at + 5000 || at - e.at > 30 * 60_000) continue;
      if (!samePrompt(e.text, sent)) continue;
      this.confirmed.set(e.id, Date.now());
      return e;
    }
    return null;
  }

  said(kind, e) {
    const r = this.record;
    // The Stop hook may have delivered this answer a moment before the transcript did.
    if (kind === 'output' && this.told === e.text && Date.now() - this.toldAt < 20_000) return void (this.told = null);
    this.tell({ kind, to: this.asker, text: e.text, at: e.at, meta: { md: true, ...(e.error ? { error: true } : {}), ...(this.topic ? { about: this.topic } : {}) } });
    if (kind !== 'output') return;
    this.answers.push({ at: Date.now(), text: e.text });
    if (this.answers.length > 50) this.answers.shift();
    if (r) Object.assign(r, { lastAnswer: gist(e.text, 300), lastAnswerAt: e.at, failed: Boolean(e.error) });
  }

  turnOver() {
    const r = this.record;
    this.overAt = Date.now();
    this.asker = null;
    this.topic = null;
    this.inTurn = false;
    this.retitle();
    if (!r?.turnAt) return;
    r.turnAt = 0;
    this.store.changed();
    this.store.protect(this.provider, r);
  }

  // Codex keeps the titles of its conversations in a list of its own.
  retitle() {
    const r = this.record;
    const title = r?.id && this.provider.title?.(r.home, r.id);
    if (!title || title === r.title) return;
    r.title = title;
    this.store.changed();
  }

  // ---- hooks -----------------------------------------------------------------------------------------

  async hook(kind, body) {
    const r = this.record;
    if (!r || kind !== this.provider.id) return;
    if (kind === 'codex') {
      const id = String(body['thread-id'] ?? '');
      // Codex also announces the side conversation it uses to make up a title; that one has no session file.
      const file = id && id !== r.id ? this.provider.find(r.home, r.cwd, id) : null;
      if (file) this.moved(id, file);
      this.retitle();
      return this.refresh();
    }
    const id = String(body.session_id ?? '');
    if (id && id !== r.id) this.moved(id, body.transcript_path || this.provider.path(r.home, r.cwd, id));
    else if (body.transcript_path && body.transcript_path !== r.file && !sizeOf(r.file)) {
      r.file = body.transcript_path;
      this.follow();
    }
    if (body.hook_event_name === 'UserPromptSubmit') this.submittedAt = Date.now();
    if (body.hook_event_name === 'Stop') await this.stopped(String(body.last_assistant_message ?? '').trim());
    if (body.hook_event_name === 'StopFailure') {
      this.read();
      this.turnOver();
    }
    this.refresh();
  }

  // The turn ended. Its last message is normally in the transcript by now; if not, the hook brought it too.
  async stopped(message) {
    const before = this.answers.length;
    for (let i = 0; i < 8; i++) {
      this.read();
      if (!message || this.answers.slice(-3).some((a) => a.text === message && Date.now() - a.at < 60_000)) return this.turnOver();
      await sleep(200);
    }
    if (this.answers.length === before) {
      this.said('output', { text: message, at: Date.now() });
      this.told = message;
      this.toldAt = Date.now();
    }
    this.turnOver();
  }

  // ---- state -----------------------------------------------------------------------------------------

  look() {
    return this.provider ? readMenu(this.session.rowsText(), this.session.cols) : null;
  }

  // Called every second, and whenever something is known to have changed.
  refresh() {
    const s = this.session;
    const now = Date.now();
    let state;
    let menu = null;
    if (!s.running) state = 'off';
    else if (!this.provider) {
      state = s.computeBusy() ? 'working' : 'ready';
      if (!this.missing && PROGRAMS[this.node.kind] && !s.typedAt && now - s.startedAt < 30_000 && commandMissing(s.screenText())) {
        this.missing = true;
        this.notInstalled();
      }
    }
    else {
      this.read();
      const screen = s.rowsText();
      menu = readMenu(screen, s.cols);
      // Caught halfway through a redraw: the question is probably still there. The next look will tell. While the
      // agent works behind it that happens all the time, and each time it came back it would call the person again.
      if (menu) this.menuAt = now;
      else if (this.menu && ((!isBusy(screen) && now - s.lastOutputAt < 60) || (s.typedAt <= this.menuAt && now - this.menuAt < GONE_MS))) return;
      if (this.record && this.provider.id === 'claude' && !menu) this.seeEngine(screen);
      this.remote = this.provider.remote && !menu ? remoteOn(screen) : this.remote;
      if (!this.cli && atShellPrompt(screen)) state = 'off'; // the agent quit and left its shell behind
      else if (menu) state = 'attention';
      else if (isBusy(screen)) {
        state = 'working';
        this.busyAt = now;
        this.opened = true;
      } else {
        const box = draftText(screen) !== null;
        if (box) this.opened = true;
        if (!this.opened) state = now - s.startedAt > 90_000 ? 'ready' : 'starting';
        // Right after a message goes in, and between two steps, nothing on screen says it is working.
        else if ((this.reader?.open || this.submittedAt > this.overAt) && now - Math.max(this.busyAt, this.submittedAt) < 5000) state = 'working';
        else {
          state = 'ready';
          if (this.reader?.open || this.record?.turnAt) this.settle(now);
        }
      }
    }
    if (!menu) this.about = null;
    else if (!this.about || menu.id !== this.menu?.id) this.about = this.provider.asked?.(menu, [...(this.reader?.calls.values() ?? [])], this.node.cwd || this.ws.dir) ?? null;
    this.menu = menu;
    if (state !== this.state) {
      this.state = state;
      this.since = now;
    }
    this.release(now);
    if (state === 'ready' && this.remoteWish !== undefined) {
      const on = this.remoteWish;
      this.remoteWish = undefined;
      this.setRemote(on).catch(() => {});
    }
    if (this.levelWish && this.canType()) {
      const level = this.levelWish;
      this.levelWish = null;
      this.think(level).catch((e) => this.note(e.message));
    }
  }

  // ---- how much it thinks ----------------------------------------------------------------------------

  // What it is really using, as it says. What the person has just chosen counts until something newer shows up.
  // `chosen`: it is the answer to /model or /effort, which may bring only one of the two.
  thinks({ level, model, at, chosen = false }) {
    const r = this.record;
    const e = r.engine;
    const known = LEVELS.includes(level) && !this.levelWish;
    if (at <= (e?.at ?? 0) || !(known || (chosen && model))) return;
    // Changed in the middle of a task: what was already being written still comes from the model before.
    if (!chosen && this.newModel && !sameModel(model, this.newModel)) return;
    if (chosen && model) this.newModel = model;
    r.engine = { picked: false, ...e, level: known ? level : e?.level ?? null, model: model ?? e?.model ?? null, at };
    if (/^claude-/.test(model ?? '')) r.engine.modelId = model;
    else if (chosen && model && !sameModel(model, e?.modelId)) r.engine.modelId = null; // it comes with the next answer
    this.store.changed();
  }

  seeEngine(screen) {
    const { now, opened } = engineOn(screen);
    const e = this.record.engine;
    if (now && now !== e?.level) this.thinks({ level: now, model: e?.model ?? opened?.model, at: Date.now() });
    // The line at the top stays as it was when the agent opened.
    else if (opened && (e?.at ?? 0) < this.session.startedAt) this.thinks({ ...opened, at: this.session.startedAt });
  }

  // Its box is there, empty, to take a command. Claude Code takes these while it works, too.
  canType = () => ['ready', 'working'].includes(this.state) && this.opened && this.draft() === '';

  async command(text) {
    this.session.write(`\x1b[200~${text}\x1b[201~`);
    await this.until(() => this.draft() === text, 2500, 60);
    await sleep(250);
    this.session.write(ENTER);
  }

  // For this conversation only: /effort followed by a level would change it for everything else the person does with
  // Claude Code. So it goes through the ruler, and Maestro opens the agent with that level from now on.
  async think(level) {
    if (this.provider?.id !== 'claude' || !this.record) throw new Error('Só dá para escolher isso no Claude Code.');
    const before = this.record.engine;
    this.store.think(this.node.id, level);
    if (!this.canType()) return void (this.levelWish = level); // as soon as there is room for a command
    let seen = null;
    const ruler = () => (seen = readRuler(this.session.rowsText()) ?? seen);
    // The screen may be caught halfway through a redraw, more so while the agent works: one look without the ruler
    // does not mean it is gone.
    const open = (ms = 1500) => this.until(() => readRuler(this.session.rowsText()), ms, 40);
    const leave = async () => (await open(700)) && this.session.write(ESC);
    const undo = (why) => {
      this.record.engine = before;
      this.store.changed();
      throw new Error(why);
    };
    return this.exclusive(async () => {
      await this.command('/effort');
      if (!(await open(6000))) undo(`${this.node.name} não abriu a escolha do raciocínio. O modelo dele pode não ter essa opção.`);
      const { levels, once } = ruler();
      // A model or an account may not go that far.
      const goal = levels.includes(level) ? level : LEVELS.slice(0, LEVELS.indexOf(level)).findLast((l) => levels.includes(l)) ?? levels[0];
      for (let i = 0; once && i < 8 && ruler().at !== goal; i++) {
        const { at } = ruler();
        this.session.write(levels.indexOf(at) < levels.indexOf(goal) ? RIGHT : LEFT);
        await this.until(() => ruler().at !== at, 1500, 40);
      }
      if (!once || !(await open()) || ruler().at !== goal) {
        await leave();
        undo(once ? 'Não consegui mudar o raciocínio. Tente de novo ou digite /effort no terminal.' : 'Atualize o Claude Code para mudar o raciocínio por aqui.');
      }
      this.session.write('s');
      await this.steady(() => !readRuler(this.session.rowsText()), 4000);
      if (goal !== level) this.store.think(this.node.id, goal);
      this.refresh();
    });
  }

  // Its exact name comes with the next answer, and Maestro opens the agent with it from then on.
  pickedModel(name, at) {
    const own = !/^default\b/i.test(name);
    const e = this.record.engine;
    // Claude Code may have said it already.
    if (this.newModel && (e?.at ?? 0) > at) e.modelPicked = own;
    else {
      this.newModel = own ? name : null;
      this.record.engine = { picked: false, level: null, ...e, model: own ? name : null, modelId: null, modelPicked: own, at };
    }
    this.store.changed();
  }

  // Opens its own list of models, which shows up as a question.
  models() {
    if (this.provider?.id !== 'claude') throw new Error('Só dá para trocar o modelo por aqui no Claude Code.');
    if (!this.canType()) throw new Error(`${this.node.name} não pode trocar de modelo agora: responda a pergunta dele ou apague o que está escrito no terminal.`);
    return this.exclusive(async () => {
      await this.command('/model');
      await this.until(() => this.look(), 5000);
      this.refresh();
    });
  }

  // The screen says the agent is done but nothing announced it.
  settle(now) {
    const r = this.record;
    if (now - Math.max(this.busyAt, this.submittedAt, r?.turnAt ?? 0) < 8000) return;
    if (this.reader?.open) this.reader.finish({ at: now });
    this.turnOver();
  }

  status() {
    const { state, since, menu, cli } = this;
    const { running, exitCode, problem } = this.session;
    return {
      running,
      exitCode,
      busy: state === 'working',
      state,
      since,
      menu: menu && { ...menu, pointer: undefined, review: undefined, ...this.about },
      doing: state === 'working' ? this.reader?.doing ?? null : null,
      problem: problem ?? null,
      helping: state === 'working' && Boolean(this.asker),
      managed: Boolean(cli),
      thinking: cli && this.provider.id === 'claude' && this.record ? { level: this.record.engine?.level ?? null, model: this.record.engine?.model ?? null, pending: Boolean(this.levelWish) } : null,
      remote: cli?.remote ? { on: running && this.remote, wanted: Boolean(this.record?.remote.wanted), url: running && this.remote ? this.record?.remote.url ?? null : null } : null,
    };
  }

  // Resolves when the agent is done with a message sent just now (`entry` is the message in the chat):
  //   { kind: 'idle', text } — text is null when it left nothing in a transcript — or { kind: 'exited' }
  done(entry) {
    let waiter;
    const promise = new Promise((resolve) => {
      waiter = { entry: entry.id, since: Date.now(), resolve };
      this.waiters.add(waiter);
    });
    return { promise, cancel: () => this.waiters.delete(waiter) };
  }

  // The terminal is being removed.
  dismiss() {
    for (const w of this.waiters) w.resolve({ kind: 'exited' });
    this.waiters.clear();
  }

  release(now) {
    for (const w of this.waiters) {
      if (this.state === 'off') w.resolve({ kind: 'exited' });
      else if (this.state !== 'ready' || this.reader?.open || now - w.since < 2500) continue;
      else {
        // It may have been busy with something else: only what came after it got this message counts.
        const heard = this.confirmed.get(w.entry);
        let answers = heard ? this.answers.filter((a) => a.at >= heard) : [];
        if (!answers.length) {
          if (now - Math.max(w.since, this.busyAt, this.session.lastOutputAt) < 4000) continue;
          answers = this.answers.filter((a) => a.at >= w.since);
        }
        w.resolve({ kind: 'idle', text: answers.map((a) => a.text).join('\n\n') || null });
      }
      this.waiters.delete(w);
    }
  }

  // ---- typing ----------------------------------------------------------------------------------------

  // One thing at a time: two messages, or a message and an answer, must not be typed over each other.
  exclusive(fn) {
    const run = this.typing.then(fn);
    this.typing = run.catch(() => {});
    return run;
  }

  async until(check, ms, step = 120) {
    const end = Date.now() + ms;
    for (;;) {
      await this.session.flush();
      if (check()) return true;
      if (Date.now() > end || !this.session.running) return false;
      await sleep(step);
    }
  }

  // The same, for something that a screen caught halfway through a redraw could also look like: it has to
  // still be true a moment later.
  async steady(check, ms) {
    const end = Date.now() + ms;
    while (await this.until(check, Math.max(0, end - Date.now()))) {
      await sleep(120);
      await this.session.flush();
      if (check()) return true;
    }
    return false;
  }

  // Waits for the agent to be past its opening screen, or stopped at an opening question.
  async awake() {
    const s = this.session;
    if (!this.provider) {
      await this.until(() => Date.now() - s.startedAt > 2500 && Date.now() - s.lastOutputAt > 1500, 25_000, 300);
      return;
    }
    await this.until(() => (this.refresh(), this.opened || this.menu || this.state === 'off'), 60_000, 250);
    if (!s.running) throw new Error(`${this.node.name} não abriu. Veja a mensagem de erro no terminal.`);
    await sleep(250);
  }

  // The question on screen, for whoever is about to type: a half drawn one must not pass for none.
  async asking() {
    let menu = null;
    await this.until(() => (menu = this.look()) || !this.menu, 1200, 40);
    return menu;
  }

  draft() {
    return draftText(this.session.rowsText({ ghosts: false }));
  }

  // Sends a message. It never types into an open question: if the question takes a free answer the text goes
  // there, otherwise the question is dismissed first, which the agent reads as "do this instead". Only the
  // user gets to do that: with `patience` (ms) the message waits for the question to be answered.
  // `cancelled` tells, right before typing, that nobody wants it sent anymore.
  async prompt(text, images = [], { patience = 0, cancelled = () => false } = {}) {
    const began = Date.now();
    while (!(await this.exclusive(() => cancelled() || this.submit(text, images, patience > 0)))) {
      // Before it opens there is only the question about the folder: the message waits for that too.
      if (Date.now() - began > (this.opened ? patience : Math.max(patience, OPENING))) throw new Error(`${this.node.name} está esperando uma resposta do usuário.`);
      await sleep(1000);
    }
  }

  async submit(text, images, polite) {
    await this.awake();
    if (!this.provider) {
      await this.session.sendPrompt(text, this.node.kind, images);
      return true;
    }
    await this.session.flush();
    const menu = await this.asking();
    if (menu) {
      if (polite || !this.opened) return false;
      const free = menu.options.findIndex((o) => o.input);
      if (free >= 0 && !images.length && text.trim()) {
        await this.pick(menu, { option: free, text });
        return true;
      }
      this.session.write(ESC);
      if (!(await this.steady(() => !this.look(), 4000))) throw new Error(`${this.node.name} está esperando uma resposta. Responda à pergunta e tente de novo.`);
      await sleep(400);
    }
    // Something half typed in the box (or a refused prompt that came back) would be sent along.
    for (let i = 0; i < 20 && this.draft(); i++) {
      this.session.write(CLEAR_LINE);
      await sleep(80);
      await this.session.flush();
    }
    // Codex shows its box a moment before it can take a paste; what comes then is typed key by key and loses its
    // line breaks.
    const quiet = () => Date.now() - this.session.lastOutputAt > 700;
    if (this.provider.id === 'codex' && Date.now() - this.session.startedAt < 60_000) await this.until(quiet, 6000);
    await this.session.typePrompt(text, images);
    if (this.provider.id === 'codex' && text.length > 1200 && !(await this.until(() => /\[Pasted/i.test(this.draft() ?? ''), 4000))) {
      for (let i = 0; i < 80 && this.draft(); i++) {
        this.session.write(CLEAR_LINE);
        await sleep(40);
        await this.session.flush();
      }
      await this.until(quiet, 3000);
      await this.session.typePrompt(text, images);
    }
    // On Windows Codex takes fast input for a paste: it only shows the text a moment later, and an Enter that
    // arrives before that becomes one more line break in it.
    if (await this.until(() => this.draft(), 5000, 60)) await sleep(200);
    const before = Date.now();
    const gone = () => this.submittedAt >= before || (!stillTyped(this.session.rowsText({ ghosts: false }), text) && !(images.length && this.draft()));
    for (let i = 0; i < 5; i++) {
      this.session.write(ENTER);
      if (await this.steady(gone, 1500)) {
        this.submittedAt = Math.max(this.submittedAt, before);
        return true;
      }
    }
    throw new Error(`Não consegui enviar a mensagem para ${this.node.name}. Ela ficou escrita no terminal.`);
  }

  // Answers the question on screen. `menuId` is the one the user was looking at.
  choose(menuId, answer) {
    return this.exclusive(async () => {
      await this.session.flush();
      const menu = await this.asking();
      if (!menu || menu.id !== menuId) throw new Error('Essa pergunta já foi respondida ou mudou. Confira a atual.');
      await this.pick(menu, answer);
      this.menu = null;
      this.refresh();
    });
  }

  async pick(menu, { option = -1, checked = null, text = '' }) {
    const { options } = menu;
    if (menu.multi) {
      for (let i = 0; i < options.length; i++) {
        if (options[i].checked === undefined || options[i].input) continue;
        if (options[i].checked === Boolean(checked?.includes(i))) continue;
        await this.point(i);
        this.session.write(' ');
        if (!(await this.until(() => this.look()?.options[i]?.checked === !options[i].checked, 2000))) throw new Error('Não consegui marcar a opção. Responda pelo terminal.');
      }
      option = options.findIndex((o) => o.submit);
    }
    if (!options[option]) throw new Error('Opção inválida.');
    await this.point(option);
    if (options[option].input) {
      const words = String(text).replace(/\s+/g, ' ').trim();
      if (!words) throw new Error('Escreva a resposta.');
      this.session.write(words);
      await this.until(() => plainPrompt(this.session.screenText()).includes(words.slice(0, 20)), 2500);
      await sleep(150);
    }
    // The list of models: Enter would change it for everything the person does with Claude Code.
    const onlyHere = !/^more models$/i.test(options[option].label) && /\bs to use this session only\b/.test(this.session.rowsText().replace(/\s+/g, ' '));
    const at = Date.now();
    this.session.write(onlyHere ? 's' : ENTER);
    await this.steady(() => this.look()?.id !== menu.id, 3000);
    if (onlyHere && this.record && /^select model\b/i.test(menu.question)) this.pickedModel(options[option].label, at);
    // Every question has been answered by hand already; no need to ask whether to send the answers.
    const next = this.look();
    if (next?.review && menu.step) await this.pick(next, { option: 0 });
  }

  // Moves the selection to an option, one arrow at a time, watching it get there.
  async point(index) {
    for (let tries = 0; tries < 60; tries++) {
      let at = -1;
      if (!(await this.until(() => (at = this.look()?.pointer ?? -1) >= 0, 1000, 40))) break;
      if (at === index) return;
      this.session.write(at < index ? DOWN : UP);
      await this.until(() => ![at, undefined].includes(this.look()?.pointer), 1000, 40);
    }
    throw new Error('Não consegui chegar até essa opção. Responda pelo terminal.');
  }

  // Stops what the agent is doing, as pressing Esc in its terminal would.
  interrupt() {
    return this.exclusive(async () => {
      for (let i = 0; i < 3; i++) {
        await this.session.flush();
        if (!isBusy(this.session.rowsText()) && !this.look()) break;
        this.session.write(ESC);
        if (await this.steady(() => !isBusy(this.session.rowsText()) && !this.look(), 2500)) break;
      }
      this.refresh();
    });
  }

  // Remote Control: the same conversation, live in the Claude app. Remembered, so it comes back on by itself
  // when the agent is reopened.
  async setRemote(on) {
    const r = this.record;
    if (!r || !this.cli.remote) throw new Error('O controle remoto só existe no Claude Code.');
    r.remote.wanted = on;
    this.store.changed();
    if (!this.session.running) return; // it goes on the command line next time
    if (this.state !== 'ready') return void (this.remoteWish = on); // as soon as it is free to take a command
    return this.exclusive(async () => {
      await this.session.flush();
      if (remoteOn(this.session.rowsText()) === on) return this.refresh();
      this.session.write('\x1b[200~/remote-control\x1b[201~');
      await sleep(500);
      this.session.write(ENTER);
      if (on) await this.until(() => remoteOn(this.session.rowsText()) || this.look(), 20_000);
      else {
        await this.until(() => this.look(), 5000);
        const menu = this.look();
        const off = menu?.options.findIndex((o) => /disconnect/i.test(o.label)) ?? -1;
        if (off < 0) throw new Error('Não consegui desligar o controle remoto. Digite /remote-control no terminal.');
        await this.pick(menu, { option: off });
      }
      this.remote = remoteOn(this.session.rowsText());
      this.refresh();
    });
  }
}
