// Turns what a CLI wrote about a conversation into what the chat shows: each message, each answer, and in
// between the notes the agent left while it worked.
import { readLines } from './agents/codex.mjs';
import { headLines, tailLines } from './local.mjs';
import { gist, oneLine, plainPrompt } from './agents/command.mjs';

// Feed it the events of a transcript, in order. It calls back with:
//   prompt(event) · step(event) · answer(event) · end(event) · interrupted(event) · title(event) · remote(event)
//   · files(event), the files that were changed · context(event), how much of the conversation the model holds
const CHANGES = /^(Write|Edit|MultiEdit|NotebookEdit)$/;

export class TurnReader {
  constructor(on) {
    this.on = on;
    this.held = null; // the latest text: an answer if the turn ends here, a step if the agent goes on working
    this.open = false;
    this.doing = null;
    this.calls = new Map(); // tools called and not answered yet, by id: { id, name, input }
  }

  release(as) {
    const e = this.held;
    this.held = null;
    if (e) this.on[as]?.(e);
  }

  // Can be told more than once about the same turn: the last text says it, and so does the line after it.
  finish(e) {
    this.release('answer');
    this.open = false;
    this.doing = null;
    this.calls.clear();
    this.on.end?.(e);
  }

  push(e) {
    switch (e.type) {
      case 'prompt':
        this.release(e.queued ? 'step' : 'answer');
        this.open = true;
        this.on.prompt?.(e);
        break;
      case 'text':
        this.release('step');
        this.held = e;
        if (e.last) this.finish(e);
        break;
      case 'tool':
        this.release('step');
        this.open = true;
        this.doing = e.label;
        if (e.call) this.calls.set(e.call.id, e.call);
        break;
      case 'result':
        for (const id of e.ids) {
          const call = this.calls.get(id);
          this.calls.delete(id);
          const file = CHANGES.test(call?.name ?? '') && !e.failed?.includes(id) && (call.input?.file_path ?? call.input?.notebook_path);
          if (file) this.on.files?.({ at: e.at, files: [String(file)] });
        }
        break;
      case 'end':
        this.finish(e);
        break;
      case 'interrupted':
        this.release('step');
        this.open = false;
        this.doing = null;
        this.calls.clear();
        this.on.interrupted?.(e);
        break;
      default:
        this.on[e.type]?.(e);
    }
  }
}

const eventsOf = (provider, file, bytes) => (file.endsWith('.zst') ? readLines(file) : tailLines(file, bytes)).flatMap((l) => provider.read(l));

// Agents talk to each other through prompts that carry who sent them (see formatIncoming in orchestrator.mjs).
const INCOMING = /^\[(.+?) via maestro\] ([\s\S]*?)\n?\(Para responder ou devolver o resultado: maestro ask [\s\S]*\)\s*$/;

export function unwrapIncoming(text) {
  const m = INCOMING.exec(String(text ?? '').replace(/\r\n?/g, '\n'));
  return m ? { fromName: m[1], text: m[2].trim() } : null;
}

const spoken = (e) => unwrapIncoming(e.text)?.text ?? e.text;

// Where a conversation stands: its title, the last thing said by each side and whether it stopped midway.
export function digest(provider, file, bytes = 1024 * 1024) {
  const d = { title: null, lastPrompt: null, lastPromptAt: 0, lastAnswer: null, lastAnswerAt: 0, failed: false, remoteUrl: null, open: false, context: null };
  let own = false;
  const reader = new TurnReader({
    prompt: (e) => Object.assign(d, { lastPrompt: oneLine(spoken(e), 300), lastPromptAt: e.at }),
    answer: (e) => Object.assign(d, { lastAnswer: gist(e.text, 300), lastAnswerAt: e.at, failed: Boolean(e.error) }),
    title: (e) => {
      if (own && !e.own) return;
      own = Boolean(e.own);
      d.title = e.title;
    },
    remote: (e) => (d.remoteUrl = e.url),
    context: (e) => (d.context = { tokens: e.tokens, window: e.window }),
  });
  for (const e of eventsOf(provider, file, bytes)) reader.push(e);
  d.open = reader.open;
  reader.release('answer');
  // A long turn can fill the whole tail: the title is then the first thing the user asked.
  if (!d.title && !d.lastPrompt) {
    const first = headLines(file, 512 * 1024)
      .flatMap((l) => provider.read(l))
      .find((e) => e.type === 'prompt');
    if (first) Object.assign(d, { lastPrompt: oneLine(spoken(first), 300), lastPromptAt: first.at });
  }
  return d;
}

// How a conversation begins: { at, text }, or null when nothing was asked in it yet.
export function firstPrompt(provider, file) {
  for (const line of headLines(file, 1024 * 1024)) {
    const e = provider.read(line).find((x) => x.type === 'prompt');
    if (e) return { at: e.at, text: plainPrompt(spoken(e)).slice(0, 300) };
  }
  return null;
}

// The latest messages of a conversation, for showing one that was not lived through in Maestro.
export function lastMessages(provider, file, { max = 60, bytes = 6 * 1024 * 1024 } = {}) {
  const out = [];
  const reader = new TurnReader({
    prompt: (e) => out.push({ kind: 'prompt', at: e.at, text: e.text, images: e.images, queued: e.queued }),
    answer: (e) => out.push({ kind: 'output', at: e.at, text: e.text, error: e.error }),
  });
  for (const e of eventsOf(provider, file, bytes)) reader.push(e);
  reader.release('answer');
  return out.slice(-max);
}
