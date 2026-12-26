// What a question of Claude Code is about, taken from the call it wrote in the transcript right before asking.
// The screen shows only what fits in it and breaks long lines; a command, a change or a plan approved with a
// button has to be there whole.
import fs from 'node:fs';
import path from 'node:path';

const MAX_COMMAND = 60_000; // characters
const MAX_CHANGE = 30_000;
const MAX_FILE = 2 * 1024 * 1024;
const AROUND = 3; // lines kept around each change

// A text without what a terminal may lose or add on the way: spaces, line breaks, emoji.
const bare = (s) => String(s ?? '').replace(/[^\p{L}\p{N}!-~]/gu, '');
const linesOf = (s) => String(s).replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');

function readText(file) {
  try {
    return fs.statSync(file).size > MAX_FILE ? null : fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return null;
  }
}

// The file as people know it: from the folder of the project when it is in there.
function shortPath(file, folder) {
  const inside = path.relative(folder, file);
  return !inside || inside.startsWith('..') || path.isAbsolute(inside) ? file : inside;
}

// The lines that go out and come in between two texts: the longest sequence they have in common stays.
function compare(a, b) {
  if (a.length * b.length > 4e6) return [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  const w = b.length + 1;
  const common = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) common[i * w + j] = a[i] === b[j] ? common[(i + 1) * w + j + 1] + 1 : Math.max(common[(i + 1) * w + j], common[i * w + j + 1]);
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(` ${a[i++]}`);
      j++;
    } else if (i < a.length && (j >= b.length || common[(i + 1) * w + j] >= common[i * w + j + 1])) out.push(`-${a[i++]}`);
    else out.push(`+${b[j++]}`);
  }
  return out;
}

export function changeBetween(before, after) {
  const a = linesOf(before);
  const b = linesOf(after);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const all = [...a.slice(0, head).map((l) => ` ${l}`), ...compare(a.slice(head, a.length - tail), b.slice(head, b.length - tail)), ...a.slice(a.length - tail).map((l) => ` ${l}`)];
  const near = new Set();
  all.forEach((l, i) => {
    if (l[0] !== ' ') for (let k = i - AROUND; k <= i + AROUND; k++) near.add(k);
  });
  const out = [];
  all.forEach((l, i) => {
    if (near.has(i)) out.push(l);
    else if (out.length && out[out.length - 1] !== '@') out.push('@');
  });
  if (out[out.length - 1] === '@') out.pop();
  return out;
}

function clipChange(lines) {
  let size = 0;
  const end = lines.findIndex((l) => (size += l.length + 1) > MAX_CHANGE);
  return (end < 0 ? lines : [...lines.slice(0, Math.max(1, end)), `@mais ${lines.length - Math.max(1, end)} linhas`]).map((l) => (l.length > 4000 ? `${l.slice(0, 4000)}… (mais ${l.length - 4000} letras)` : l)).join('\n');
}

const clip = (s) => (s.length > MAX_COMMAND ? `${s.slice(0, MAX_COMMAND)}\n… (mais ${s.length - MAX_COMMAND} letras: veja no terminal)` : s);

function command(menu, input) {
  const all = String(input.command ?? '');
  if (menu.change || !menu.code || !bare(all).includes(bare(menu.code))) return null;
  const why = String(input.description ?? '').trim();
  return { title: menu.title || 'Shell command', words: [...(why ? [why] : []), ...menu.words.filter((w) => !bare(why).includes(bare(w)))], code: clip(all.trim()) };
}

// `after` the file the way it would become, `before` the way it is.
function change(menu, file, before, after, folder) {
  const named = /(?:edit to|create|write|overwrite) (.+?)\?$/i.exec(menu.question)?.[1] ?? '';
  if (!menu.change || !file || path.basename(named).toLowerCase() !== path.basename(file).toLowerCase()) return null;
  const lines = before === null ? linesOf(after).map((l) => ` ${l}`) : changeBetween(before, after);
  const text = (all) => all.filter((l) => l[0] !== '@').map((l) => bare(l.slice(1)));
  const shown = text(menu.code.split('\n'));
  // Everything on the screen has to be in it: as one piece or, when the same change can be told in another order,
  // line by line (the first one may be the end of a line that began above the screen).
  const known = new Set([...linesOf(before ?? ''), ...linesOf(after)].map(bare));
  if (!text(lines).join('').includes(shown.join('')) && !shown.slice(menu.cut ? 1 : 0).every((l) => known.has(l))) return null;
  return lines.length ? { words: [shortPath(file, folder)], code: clipChange(lines) } : null;
}

const KINDS = {
  Bash: command,
  PowerShell: command,
  Write: (menu, { file_path: file, content }, folder) => change(menu, file, readText(file), String(content ?? ''), folder),
  Edit: (menu, { file_path: file, old_string: from = '', new_string: to = '', replace_all: all }, folder) => {
    const now = readText(file);
    if (now === null || !from) return change(menu, file, from || null, to, folder);
    const old = from.replace(/\r\n?/g, '\n');
    if (!now.includes(old)) return change(menu, file, from, to, folder);
    return change(menu, file, now, all ? now.split(old).join(to) : now.replace(old, () => to), folder);
  },
  ExitPlanMode: (menu, { plan }) => (plan && /^(would you like to proceed|claude has written up a plan|ready to code)/i.test(menu.question) ? { words: [], code: '', plan: clip(String(plan).trim()) } : null),
};

// { title?, words, code, plan?, cut } in place of what was read on the screen, or null when no call matches it. `calls` are
// the ones waiting for a result: [{ name, input }].
export function asked(menu, calls, folder) {
  if (menu.helper) return null; // the agent inside the agent keeps a transcript of its own
  for (const { name, input } of calls) {
    const found = KINDS[name]?.(menu, input ?? {}, folder);
    if (found) return { ...found, cut: false };
  }
  return null;
}
