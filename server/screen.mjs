// Reads what an agent's TUI is showing: a question waiting for a choice, whether it is working, what is
// typed in its input box. It turns the menus of Claude Code and Codex into data, so a question can be
// answered with a button (on the computer or on the phone) without anyone touching the terminal.
import crypto from 'node:crypto';

// Text that agent TUIs show while they are working.
const BUSY = [
  /esc to interrupt/i,
  /esc para interromper/i,
  /\bWorking \(\d/,
  /Waiting for startup/,
  /ctrl\+c to (interrupt|cancel)/i,
  /^\s*[✻✽✶✳✢·✦*]\s+\S.{0,120}…\s+\(\d+/m, // ✻ Reticulating… (2s · ↓ 122 tokens)
];

export const isBusy = (text) => BUSY.some((re) => re.test(text));

const RULE = /^\s*[─━═▔]{8,}\s*$/;
const DOTTED = /^\s*[╌┄]{6,}\s*$/;
const FOOTER = /(esc to (cancel|close|exit|go back|dismiss)|enter to (confirm|select|submit|save|continue|toggle)|press enter to|space to toggle)/i;
const POINTER = /^(\s*)([❯›▶])(\s+)(\S.*)$/;
const NUMBER = /^(\d+)\.\s+/;
const CHECK = /^\[([ xX✔✓])\]\s*/;
const SPEECH = /^\s{0,2}([•●✻✽✶■✗✓✔⎿⏺]|[❯›]\s)/; // a line of the conversation, not of the menu
const SHORTCUT = /\s*\((shift\+tab|esc|[a-z])\)\s*$/i;
const MORE = /^\s*[↑↓] \d+ more lines?\s*$/; // the question is taller than the screen
const GUTTER = /^\s*│ ?/; // drawn beside a text that takes more than one line
const TOOL = /^((bash|powershell|shell) command|(edit|update|create|write|new|overwrite|read) (file|notebook)s?|fetch|web ?search|tool use)$/i; // how Claude Code calls what it asks to do
const FREE = /^(type (something|your)|tell (claude|codex) what)/i; // an option to write in

const indentOf = (line) => line.length - line.trimStart().length;
const firstWord = (text) => text.trim().split(/\s+/)[0];

// How a line goes on in the one below: ' ' when the next word did not fit and moved down, '' when a word longer
// than the whole line was cut at the edge, null when the one below is another line.
function seam(line, next, cols) {
  if (!cols || !line || !next.trim()) return null;
  const word = firstWord(next);
  const cut = line.length >= cols - 1 && line.trim().split(/\s+/).pop().length + word.length > cols - 10;
  if (cut && !/^(from|during|in|and|or|to|for|commands?)$/i.test(word)) return ''; // a path that just fits is not cut
  return line.length + 1 + word.length > cols - 6 ? ' ' : null;
}

// Lines as they were before the terminal broke them.
function join(lines, cols) {
  const out = [];
  lines.forEach((line, i) => {
    const glue = i ? seam(lines[i - 1], line, cols) : null;
    if (glue === null) out.push(line.trim());
    else out[out.length - 1] += glue + line.trim();
  });
  return out;
}

// The menu on screen, or null. `pointer` is the option the TUI has selected right now.
//   { id, title, question, options: [{ label, hint, checked?, input?, submit? }], pointer, multi, step, review }
// and what the question is about:
//   words   what it is for, in the words of the agent
//   code    the thing itself: a command, an address, a file
//   change  `code` is a change in a file: each line starts with "-", "+", " " (stays) or "@" (a gap)
//   notes   what the program warns about
//   helper  the agent inside the agent that is asking
//   cut     the beginning did not fit on the screen, and is not here
export function readMenu(text, cols = 0) {
  const lines = String(text ?? '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  const hiding = lines.findLastIndex((l) => MORE.test(l));
  if (hiding >= 0) lines[hiding] = '';

  // Its key hints are at the very bottom of the screen; that is what tells a live menu from an old one. A
  // narrow terminal breaks them in two ("… · esc to" / "cancel").
  let foot = -1;
  for (let i = lines.length - 1, seen = 0; i >= 0 && seen < 6; i--) {
    if (!lines[i].trim()) continue;
    seen++;
    const next = lines[i + 1]?.trim() ?? '';
    if (FOOTER.test(lines[i]) || (next && !FOOTER.test(next) && FOOTER.test(`${lines[i].trim()} ${next}`))) foot = i;
  }
  if (foot < 0) return null;

  let at = -1;
  let point = null;
  for (let i = foot - 1; i >= 0 && i > foot - 60 && !RULE.test(lines[i]); i--) {
    point = POINTER.exec(lines[i]);
    if (point) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const col = point[1].length + 2; // where every option starts; a "Next" button after them sits further in
  const isOption = (i) => i === at || (lines[i].trim() && indentOf(lines[i]) === col);

  let first = at;
  for (let i = at - 1; i >= 0 && lines[i].trim() && indentOf(lines[i]) >= col; i--) if (isOption(i)) first = i;
  // Until the blank line that closes the list. One that starts further to the left is the rest of the line
  // above, cut by the terminal itself (its size has just changed): stopping there would hide the answers
  // that come after, and the last one is usually "No".
  let last = at;
  for (let i = at + 1; i < foot && lines[i].trim() && !RULE.test(lines[i]); i++) last = i;

  const options = [];
  let pointer = 0;
  let multi = false;
  for (let i = first; i <= last; i++) {
    const raw = i === at ? point[4] : lines[i].trim();
    if (isOption(i)) {
      if (i === at) pointer = options.length;
      options.push({ text: raw, rest: [], end: lines[i] });
      continue;
    }
    const cur = options[options.length - 1];
    if (indentOf(lines[i]) < col) {
      const glue = lines[i - 1].length >= cols - 1 ? '' : ' ';
      if (cur.rest.length) cur.rest.push(cur.rest.pop() + glue + raw);
      else {
        cur.text += glue + raw;
        cur.end = lines[i];
      }
      continue;
    }
    if (/^(next|submit|done|continue)\b/i.test(raw) && options.some((o) => CHECK.test(o.text.replace(NUMBER, '')))) {
      options.push({ text: raw, rest: [], end: lines[i], submit: true });
      continue;
    }
    const glue = cur.rest.length ? null : seam(cur.end, raw, cols);
    if (glue === null) cur.rest.push(raw);
    else {
      cur.text += glue + raw;
      cur.end = lines[i];
    }
  }

  const parsed = options.map((o) => {
    let label = o.text.replace(NUMBER, '');
    const check = CHECK.exec(label);
    if (check) {
      multi = true;
      label = label.slice(check[0].length);
    }
    const [name, ...cells] = label.replace(/^▸\s*/, '').split(/\s{2,}/); // "Haiku 5.5      Fastest for quick answers"
    const option = { label: name.replace(SHORTCUT, '').replace(/\s*[✔✓]$/, '').trim(), hint: [...cells, ...o.rest].join(' ').trim() };
    if (check) option.checked = check[1] !== ' ';
    if (FREE.test(option.label)) option.input = true;
    if (o.submit || (multi && /^(next|submit)\b/i.test(option.label))) option.submit = true;
    return option;
  });
  if (parsed.length < 2 && !/\?/.test(lines.slice(Math.max(0, first - 6), first).join(' '))) return null;

  // Above the options, up to the rule that opens the question or to the conversation before it.
  let top = first;
  let inside = false; // between the two dotted lines anything goes
  for (let i = first - 1; i >= 0 && i > first - 200; i--) {
    if (DOTTED.test(lines[i])) inside = !inside;
    else if (!inside && (RULE.test(lines[i]) || SPEECH.test(lines[i]))) break;
    top = i;
  }
  // The last step of a series of questions shows the answers and asks to send them.
  const review = /^submit answers$/i.test(parsed[0].label);
  const about = readAbout(lines.slice(top, first), cols, { opened: top > 0 && RULE.test(lines[top - 1]), startsInside: inside, review });
  const cut = hiding >= top || inside;

  const id = crypto
    .createHash('sha1')
    .update(JSON.stringify([about.question, about.words, about.code, parsed.map((o) => (o.submit ? 'ok' : o.label))]))
    .digest('hex')
    .slice(0, 12);
  return { id, ...about, options: parsed, pointer, multi, review, cut };
}

// What is above the options: the question, and what it is about.
function readAbout(lines, cols, { opened, startsInside, review }) {
  // Between two dotted lines is the thing itself. With only the closing one on screen, it began further up.
  let inside = startsInside;
  let passed = startsInside;
  let box = [];
  const paragraphs = []; // { lines, after }: `after` the box, or before it
  let open = null;
  for (const line of lines) {
    if (DOTTED.test(line)) {
      inside = !inside;
      passed = true;
      open = null;
    } else if (inside) box.push(line);
    else if (!line.trim()) open = null;
    else {
      const words = GUTTER.test(line) ? line.replace('│', ' ') : line;
      if (open) open.lines.push(words);
      else paragraphs.push((open = { lines: [words], after: passed }));
    }
  }

  let step = null;
  let title = '';
  const poll = paragraphs.length > 0 && /^\s*Ask\s/.test(paragraphs[0].lines[0]); // a question of its own, not a permission
  if (poll) {
    const [head, ...tabs] = paragraphs.shift().lines[0].trim().split(/\s{2,}/);
    title = head.replace(/^Ask(\s*·\s*)?/, '');
    if (tabs.length > 2) step = { at: Math.min(tabs.filter((t) => /[✔✓]/.test(t)).length + 1, tabs.length - 1), of: tabs.length - 1 };
  }

  const asked = paragraphs.map((p) => join(p.lines, cols).join(' '));
  const known = asked.findIndex((t) => /^(do you want|would you like|allow |trust )/i.test(t));
  const asks = known >= 0 ? known : asked.findLastIndex((t) => /\?\s*$/.test(t));
  const picked = asks >= 0 ? asks : paragraphs.length - 1;
  const question = review ? 'Enviar estas respostas?' : picked >= 0 ? asked[picked] : '';
  let others = paragraphs.filter((_, i) => review || i !== picked);

  // The first line, when it is not the question itself, is the title.
  let helper = '';
  if (!poll && !review && others.length && others[0] === paragraphs[0]) {
    const [head] = others[0].lines[0].trim().split(/\s{2,}/); // further to the right there may be a key to press
    const name = head.replace(/\s*·\s*from the (.+?) agent$/i, (_, who) => ((helper = who), ''));
    if ((opened && name.length <= 60) || TOOL.test(name)) {
      title = name;
      others = [{ ...others[0], lines: others[0].lines.slice(1) }, ...others.slice(1)].filter((p) => p.lines.length);
    }
  }

  // Codex draws no box: the command starts with "$" and goes on to the end. Nor did older versions of Claude Code.
  if (!box.length) {
    const from = others.findIndex((p) => /^\s*\$ /.test(p.lines[0]));
    const start = from >= 0 ? from : /command$/i.test(title) ? 0 : -1;
    if (start >= 0 && others[start]) {
      const cutAt = Math.min(...others[start].lines.map(indentOf));
      const code = from >= 0 ? others.slice(start) : [others[start]];
      box = code.flatMap((p, i) => [...(i ? [''] : []), ...p.lines.map((l) => l.slice(Math.min(cutAt, indentOf(l))))]);
      box[0] = box[0].replace(/^\$ /, '');
      others = others.filter((p) => !code.includes(p));
    }
  }

  const change = /^(edit|update|create|write|new|overwrite) (file|notebook)$/i.test(title) || /^do you want to (make this edit to|create|write|overwrite) /i.test(question);
  const whole = /^(create|write|new) /i.test(title) || /^do you want to (create|write) /i.test(question);
  const code = (change ? changeLines(box, cols, whole) : boxLines(box, cols, !title || /command$/i.test(title))).join('\n').replace(/^\n+|\s+$/g, '');
  const wordsOf = (after) => others.filter((p) => p.after === after).flatMap((p) => join(p.lines, cols));
  return { title, helper, question, words: wordsOf(false), code, change: change && Boolean(code), notes: wordsOf(true), step };
}

// The text in the box. A command keeps every space, so a line that goes on begins with the space it was broken at.
function boxLines(lines, cols, literal) {
  const out = [];
  lines.forEach((line, i) => {
    const text = GUTTER.test(line) ? line.replace(GUTTER, '') : line.replace(/^ /, '');
    const above = i ? lines[i - 1] : '';
    let glue = null;
    if (!literal) glue = seam(above, text, cols);
    else if (above && cols && (above.length >= cols - 1 || (/^ \S/.test(text) && above.length + 1 + firstWord(text).length > cols - 1))) glue = '';
    if (glue === null) out.push(text);
    else out[out.length - 1] += glue + (literal ? text : text.trim());
  });
  return out;
}

// The lines of a change in a file: a number, the sign and the text. What does not fit goes on below, where the
// number would be blank.
function changeLines(lines, cols, whole) {
  const width = Math.min(...lines.map((l) => /^\s*\d+(?=\s|$)/.exec(l)?.[0].length ?? Infinity));
  if (width === Infinity) return lines.map((l) => ` ${l.replace(/^ /, '')}`);
  const out = [];
  let full = false;
  for (const line of lines) {
    const rest = line.slice(width + 1);
    const sign = !whole && /^[-+]/.test(rest) ? rest[0] : ' ';
    const text = whole ? rest : rest.slice(1);
    if (/^\s*\d+$/.test(line.slice(0, width))) out.push(sign + text);
    else if (full) out[out.length - 1] += text;
    else if (/^\s*(\.{3}|…|⋮|⋯)\s*$/.test(line)) out.push('@');
    else if (line.trim() && !/^\s*\\ No newline at end of file/.test(line)) out.push(sign + text);
    full = cols > 0 && line.length >= cols - 1;
  }
  return out;
}

// What is typed in the agent's input box right now ('' when it is empty, null when there is no box on
// screen). Claude Code draws the box between two rules; Codex has a single line starting with ›.
export function draftText(text) {
  const lines = String(text ?? '').split('\n');
  const rules = [];
  for (let i = lines.length - 1; i >= 0 && rules.length < 2; i--) if (RULE.test(lines[i])) rules.unshift(i);
  if (rules.length === 2) {
    const box = lines.slice(rules[0] + 1, rules[1]);
    if (/^\s*[❯>]/.test(box[0] ?? '')) {
      return box
        .join('\n')
        .replace(/^\s*[❯>]\s?/, '')
        .trim();
    }
  }
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 40); i--) {
    if (/^›(\s|$)/.test(lines[i]) && !/^›\s+\d+\.\s/.test(lines[i])) {
      return lines
        .slice(i)
        .join('\n')
        .split(/\n\s*\n/)[0]
        .replace(/^›\s?/, '')
        .trim();
    }
  }
  return null;
}

const squash = (s) => s.replace(/\s+/g, '');

// True while the text just sent is still sitting in the box, that is, Enter did not submit it. A long one may
// show only its middle or its end.
export function stillTyped(screen, sent) {
  const draft = draftText(screen);
  if (!draft) return false;
  if (/\[(Pasted (text|content)|Image) ?#?\d/i.test(draft)) return true;
  const a = squash(draft);
  const b = squash(sent);
  return a.length > 0 && b.length > 0 && (a.startsWith(b.slice(0, 24)) || b.startsWith(a.slice(0, 24)) || (a.length >= 24 && b.includes(a.slice(0, 24))));
}

export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const LEVEL = LEVELS.join('|');

// How much Claude Code says it is thinking: at the top, where it opened ("Opus 5.6 with high effort"), and for a moment
// at the bottom when that changes ("● high · /effort").
export function engineOn(text) {
  const now = new RegExp(`\\S (${LEVEL}) · /effort\\s*$`, 'm').exec(text)?.[1] ?? null;
  const opened = new RegExp(`^[\\s▀-▟]*(\\w[\\w. ]*?) with (${LEVEL}) effort\\b`, 'm').exec(text);
  return { now, opened: opened && { model: opened[1], level: opened[2] } };
}

// The ruler /effort opens: { levels, at, once }, or null. `once`: it can be for this conversation only.
//       ────────────────────▲─────────────────────
//       low     medium     high     xhigh      max
export function readRuler(text) {
  const lines = String(text ?? '').split('\n');
  const y = lines.findLastIndex((l) => /[─━]▲|▲[─━]/.test(l));
  if (y < 0) return null;
  const spots = [...(lines[y + 1] ?? '').matchAll(new RegExp(`\\b(${LEVEL})\\b`, 'g'))].map((m) => ({ level: m[1], x: m.index + (m[1].length - 1) / 2 }));
  if (spots.length < 2) return null;
  const x = lines[y].indexOf('▲');
  const near = spots.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
  return { levels: spots.map((s) => s.level), at: near.level, once: /\bs to use this session only/.test(lines.slice(y).join(' ')) };
}

// The agent has quit and what is left is the shell it was started from.
export function atShellPrompt(text) {
  const last = String(text ?? '').trimEnd().split('\n').pop() ?? '';
  return /^(PS )?[A-Za-z]:\\[^<>|]*>\s*$/.test(last.trim()) || /^PS \\\\[^>]*>\s*$/.test(last.trim()) || /^[\w.-]+@[\w.-]+:[^\n]*[$#]$/.test(last.trim());
}

export function commandMissing(text) {
  return /CommandNotFoundException|is not recognized as (the name of|an internal)|não é reconhecido como|command not found|comando não encontrado/i.test(String(text ?? ''));
}

// Claude Code shows /rc at the right of its footer while Remote Control is on.
export function remoteOn(text) {
  return String(text ?? '')
    .trimEnd()
    .split('\n')
    .slice(-4)
    .some((l) => /(^|\s)\/rc(\s|$)/.test(l));
}
