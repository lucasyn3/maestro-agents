import type { Terminal } from '@xterm/xterm';

// Text of the whole buffer (scrollback + screen), with rows the terminal soft-wrapped joined back.
export function bufferLines(term: Terminal): string[] {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buf.length; i++) {
    const line = buf.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines;
}

// A line that starts a new item, so it never continues the line above.
const STARTS_ITEM = /^\s*([-*+•·⏺●○◦▪▸►✓✔✗✘⎿└├│>›❯$#]|\d+[.)]|```)(\s|$)/;
// Agent TUIs (Claude Code, Codex) break long lines themselves to fit the terminal, with real line breaks.
// A line that ends so close to the right edge that the next line's first word would not have fit was
// most likely broken that way: join it back.
const EDGE_SLACK = 10;
// A line drawn across the screen: it takes the whole width without being text that was broken.
const RULE = /^\s*[─━═▔╌┄]{8,}\s*$/;

export function unwrapLines(lines: string[], cols: number): string[] {
  const out: string[] = [];
  let last = '';
  for (const line of lines) {
    if (out.length && last.trim() && line.trim() && !STARTS_ITEM.test(line) && !RULE.test(last) && last.length >= cols * 0.6 && last.length <= cols) {
      const word = line.trimStart().split(/\s+/)[0];
      if (last.length + 1 + word.length > cols - EDGE_SLACK) {
        out[out.length - 1] = `${out[out.length - 1].replace(/\s+$/, '')} ${line.trimStart()}`;
        last = line;
        continue;
      }
    }
    out.push(line);
    last = line;
  }
  return out;
}

// For reading in a column of any width: lines drawn across the terminal would take several rows here.
export const readable = (text: string, cols: number) =>
  unwrapLines(text.split('\n'), cols)
    .join('\n')
    .replace(/([─━═▔╌┄])\1{23,}/g, (m) => m.slice(0, 24));

function dedent(lines: string[]): string[] {
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return cut ? lines.map((l) => l.slice(cut)) : lines;
}

// Text copied out of a terminal, made pasteable: no trailing spaces, no box borders around it, no common
// indentation, and lines the TUI broke to fit the screen joined back.
export function tidyTerminalText(text: string, cols: number): string {
  let lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const content = lines.filter((l) => l.trim());
  if (content.length && content.every((l) => /^\s*[│┃]/.test(l))) lines = lines.map((l) => l.replace(/^\s*[│┃] ?/, ''));
  if (content.length && content.every((l) => /[│┃]$/.test(l))) lines = lines.map((l) => l.replace(/\s*[│┃]$/, ''));
  lines = dedent(unwrapLines(lines, cols));
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.join('\n');
}
