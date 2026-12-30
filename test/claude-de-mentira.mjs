// A stand-in for Claude Code in the tests: the same input box, menus, transcript and hooks, without a model.
// What it does depends on the message:
//   "demora"    works until it is interrupted        "pergunta"  asks for permission before answering
//   "quantas"   says how many messages it remembers   "onde"      says the folders it may work in
//   "longa"     asks about a command taller than the screen
//   "arquivo"   changes one file and fails to change another
//   "piscando"  with "pergunta": the question goes on being drawn again, as when the agent works behind it
//   "/effort"   opens the ruler of how much it thinks
//   "/model"    opens the list of models
//   "limite"    fails like an account with no credit  anything else is repeated back
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

// Older versions stop at an option they do not know.
const refused = args.find((a) => String(process.env.MENTIRA_RECUSA ?? '').split(',').includes(a));
if (refused) {
  console.error(`error: unknown option '${refused}'`);
  process.exit(1);
}

if (process.env.MENTIRA_LENTA) await new Promise((r) => setTimeout(r, Number(process.env.MENTIRA_LENTA)));

const id = flag('--resume') ?? flag('--session-id') ?? crypto.randomUUID();
const folder = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', fs.realpathSync.native(process.cwd()).replace(/[^a-zA-Z0-9]/g, '-'));
const file = path.join(folder, `${id}.jsonl`);
if (flag('--resume') && !fs.existsSync(file)) {
  console.error(`No conversation found with session ID: ${id}`);
  process.exit(1);
}
fs.mkdirSync(folder, { recursive: true });

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
let level = flag('--effort') ?? 'medium';
let ruler = null; // the level under the mark, while it is open
const MODELS = ['Default (recommended)  Opus 5.6 · For complex work and everyday tasks', 'Fable 5.2              For your toughest challenges', 'Haiku 5.5              Fastest for quick answers'];
let model = flag('--model') ?? 'claude-opus-5-6';
let list = null; // the model selected, while the list is open

const write = (entry) => fs.appendFileSync(file, `${JSON.stringify({ ...entry, sessionId: id, timestamp: new Date().toISOString() })}\n`);
const typed = (text) => write({ type: 'user', message: { role: 'user', content: text } });
const called = (command) => write({ type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'chamada', name: 'Bash', input: { command, description: 'Cria um arquivo' } }] } });
const returned = () => write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'chamada', content: 'ok' }] } });
const noted = (text) => write({ type: 'system', subtype: 'local_command', content: `<local-command-stdout>${text}</local-command-stdout>`, isMeta: false });
const said = (text, more = {}) => write({ type: 'assistant', effort: level, ...more, message: { role: 'assistant', model, stop_reason: 'end_turn', usage: { input_tokens: 10, cache_read_input_tokens: 990 + remembered() * 1000 }, content: [{ type: 'text', text }] } });
const remembered = () =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('{"type":"user"') && !l.includes('Request interrupted')).length;

// ---- hooks ---------------------------------------------------------------------------------------------

const settings = flag('--settings') ? JSON.parse(fs.readFileSync(flag('--settings'), 'utf8')) : {};

async function hook(event, extra = {}) {
  const body = JSON.stringify({ hook_event_name: event, session_id: id, transcript_path: file, cwd: process.cwd(), ...extra });
  for (const h of (settings.hooks?.[event] ?? []).flatMap((x) => x.hooks)) {
    if (h.type === 'http') {
      const headers = Object.fromEntries(Object.entries(h.headers).map(([k, v]) => [k, v.replace(/\$(\w+)/g, (_, name) => process.env[name] ?? '')]));
      await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body }).catch(() => {});
    } else {
      const child = spawn(h.command, { shell: true, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
      child.on('error', () => {});
      child.stdin.end(body);
    }
  }
}

// ---- screen --------------------------------------------------------------------------------------------

const MENU = ['Yes', "Yes, and don't ask again for: criar *", 'No'];
let draft = '';
let menu = null; // the option selected, while a question is open
let asked = '';
let command = '';
let busySince = 0;
let last = 'Bem-vindo.';

// A long paste is shown as a mark.
const shown = () => (draft.split('\n').length > 10 ? `[Pasted text #1 +${draft.split('\n').length} lines]` : draft);

function draw() {
  const rule = '─'.repeat(process.stdout.columns ?? 100);
  const lines = [`● ${last}`, ''];
  if (ruler !== null) {
    const marks = 'low     medium     high     xhigh      max';
    const at = marks.indexOf(` ${LEVELS[ruler]}`) + 2 + (ruler ? 0 : 1);
    lines.push(rule, '  Effort', '', `     ${'─'.repeat(at)}▲${'─'.repeat(marks.length - at)}`, `     ${marks}`, '', '  ←/→ to adjust · s to use this session only · enter to save · esc to cancel');
  } else if (list !== null) {
    lines.push('▔'.repeat(rule.length), '  Select model', '  Your pick is the default for new sessions. For other models, use --model.', '');
    lines.push(...MODELS.map((o, i) => `  ${i === list ? '❯' : ' '} ${i + 1}.  ${o}`), '    ▸   More models', '', '  ◐ Medium effort (default) ←/→ to adjust', '', '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel');
  } else if (menu !== null && /piscando/.test(asked) && Date.now() % 800 > 600) {
    lines.push(`✻ Pensando… (3s · esc to interrupt)`, '', rule, ' Bash command'); // halfway through a redraw
  } else if (menu !== null) {
    const dots = '╌'.repeat(rule.length);
    const code = command.split('\n');
    const box = [rule, ' Bash command', ' Cria um arquivo', '', dots, ...code.map((l) => (code.length > 1 ? ` │ ${l}` : ` ${l}`)), dots, '', ' Do you want to proceed?'];
    box.push(...MENU.map((o, i) => ` ${i === menu ? '❯' : ' '} ${i + 1}. ${o}`));
    const over = Math.max(0, box.length + 4 - (process.stdout.rows ?? 30)); // what does not fit is at the top
    if (over) lines.length = 0;
    lines.push(...box.slice(over), over ? ` ↑ ${over} more lines` : '', ' tab to amend · esc to cancel');
  } else {
    if (busySince) lines.push(`✻ Pensando… (${Math.round((Date.now() - busySince) / 1000)}s · esc to interrupt)`, '');
    lines.push(rule, ...`❯ ${shown()}`.split('\n'), rule, '  ? for shortcuts');
  }
  process.stdout.write(`\x1b[2J\x1b[H${lines.join('\r\n')}`);
}
setInterval(() => busySince && draw(), 500);
setInterval(() => menu !== null && /piscando/.test(asked) && draw(), 100);

// ---- turns ---------------------------------------------------------------------------------------------

async function send(text) {
  if (text === '/effort') {
    ruler = LEVELS.indexOf(level);
    return draw();
  }
  if (text === '/model') {
    list = 0;
    return draw();
  }
  last = text;
  busySince = Date.now();
  typed(text);
  draw();
  await hook('UserPromptSubmit');
  if (text.startsWith('Prepare a passagem')) return void setTimeout(() => answer('## Objetivo\n\nVender vestidos'), 600);
  if (text.startsWith('Esta conversa continua')) return void setTimeout(() => answer(`Entendi. Lembro de ${remembered()} mensagens.`), 300);
  if (/demora/.test(text)) return;
  if (/pergunta/.test(text)) {
    busySince = 0;
    menu = 0;
    asked = text;
    command = /longa/.test(text) ? Array.from({ length: 60 }, (_, i) => `echo linha ${i + 1}`).join('\n') : `criar ${text}`;
    called(command);
    return draw();
  }
  await new Promise((r) => setTimeout(r, 300));
  if (/arquivo/.test(text)) {
    for (const name of ['certo', 'errado']) {
      write({ type: 'assistant', message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: name, name: 'Write', input: { file_path: path.join(process.cwd(), 'artes', `${name}.html`), content: '' } }] } });
      write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: name, is_error: name === 'errado', content: '' }] } });
    }
  }
  if (/limite/.test(text)) return answer("You've hit your session limit · resets 6pm", { isApiErrorMessage: true });
  if (/onde/.test(text)) return answer([process.cwd(), flag('--add-dir'), flag('--append-system-prompt-file')].filter(Boolean).join(' + '));
  answer(/quantas/.test(text) ? `Lembro de ${remembered()} mensagens.` : `Recebi: ${text}`);
}

function answer(text, more) {
  last = text;
  said(text, more);
  write({ type: 'system', subtype: 'turn_duration', durationMs: 1000 });
  busySince = 0;
  draw();
  hook('Stop', { last_assistant_message: text });
}

function stop() {
  typed('[Request interrupted by user]');
  last = 'Interrompido.';
  busySince = 0;
  menu = null;
  draw();
}

function choose() {
  const picked = menu;
  menu = null;
  returned();
  if (picked === MENU.length - 1) return stop();
  answer(`Autorizado: ${asked}`);
}

// ---- keys ----------------------------------------------------------------------------------------------

function key(k) {
  if (ruler !== null) {
    if (k === '\x1b[C') ruler = Math.min(LEVELS.length - 1, ruler + 1);
    else if (k === '\x1b[D') ruler = Math.max(0, ruler - 1);
    else if (k === 's' || k === '\r' || k === '\x1b') {
      if (k !== '\x1b') level = LEVELS[ruler];
      if (k !== '\x1b') noted(`Set effort level to ${level}${k === 's' ? ' (this session only)' : ''}: how much it thinks`);
      last = k === 's' ? `Raciocínio: ${level}, só nesta conversa` : k === '\r' ? 'SALVO PARA TUDO' : 'Cancelled';
      ruler = null;
    }
    return draw();
  }
  if (list !== null) {
    if (k === '\x1b[A') list = Math.max(0, list - 1);
    else if (k === '\x1b[B') list = Math.min(MODELS.length - 1, list + 1);
    else if (k === 's' || k === '\r' || k === '\x1b') {
      if (k !== '\x1b') model = ['claude-opus-5-6', 'claude-fable-5-2', 'claude-haiku-5-5'][list];
      if (k !== '\x1b') noted(`Set model to \`${['Opus 5.6 (default)', 'Fable 5.2', 'Haiku 5.5'][list]}\`${k === 's' ? ' for this session only' : ' and saved as your default for new sessions'}`);
      last = k === 's' ? `Modelo: ${model}, só nesta conversa` : k === '\r' ? 'SALVO PARA TUDO' : 'Cancelled';
      list = null;
    }
    return draw();
  }
  if (menu !== null) {
    if (k === '\x1b[A') menu = Math.max(0, menu - 1);
    else if (k === '\x1b[B') menu = Math.min(MENU.length - 1, menu + 1);
    else if (k === '\r') return choose();
    else if (k === '\x1b') return stop();
    return draw();
  }
  if (k === '\x1b') return busySince ? stop() : undefined;
  if (k === '\r') {
    const text = draft.trim();
    draft = '';
    return text ? send(text) : draw();
  }
  if (k === '\x15') draft = '';
  else if (k >= ' ' || k === '\n') draft += k;
  draw();
}

process.stdin.setRawMode?.(true);
process.stdin.setEncoding('utf8');
let paste = null;
process.stdin.on('data', (data) => {
  for (const k of data.match(/\x1b\[\d+~|\x1b\[[A-Z]|[\s\S]/g) ?? []) {
    if (k === '\x1b[200~') paste = '';
    else if (k === '\x1b[201~') {
      draft += paste ?? '';
      paste = null;
      draw();
    } else if (paste !== null) paste += k === '\r' ? '\n' : k;
    else key(k);
  }
});

await hook('SessionStart', { source: flag('--resume') ? 'resume' : 'startup' });
draw();
