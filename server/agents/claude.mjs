// Claude Code: how to open it on a given conversation and how to read the transcript it keeps on disk
// (<config>/projects/<folder>/<session id>.jsonl, one JSON object per line).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLine } from '../local.mjs';
import { asked } from './asked.mjs';
import { baseName, fileName, findOnPath, hasFlag, oneLine, parseCommand, wrapperVariable } from './command.mjs';

// With any of these the user is choosing the conversation, so Maestro stays out of the way.
const OWN_SESSION = ['-r', '--resume', '-c', '--continue', '--session-id', '--from-pr', '--fork-session', '--no-session-persistence', '-p', '--print'];
// A command that opens one conversation by its id: that is where the agent starts, and Maestro takes it from there.
const STARTS = /\s(?:-r|--resume)(?:\s+|=)(["']?)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\1(?=\s|$)/i;
const SUBCOMMANDS = ['agents', 'auth', 'config', 'doctor', 'install', 'mcp', 'plugin', 'purge', 'remote-control', 'setup-token', 'update'];
const SESSION_FILE = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;

const slug = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-');

function realDir(dir) {
  try {
    return fs.realpathSync.native(dir);
  } catch {
    return dir;
  }
}

// Messages Claude Code writes as if they came from the user: command output, reminders, notifications.
const PASTED = /<\/?pasted_content\b[^>]*>\n? ?/g; // it marks what was pasted, which is how messages get there
const NOT_TYPED = /^\s*(<(command-|local-command|bash-|task-notification|agent-message|system-reminder|user-memory|ide_)|Caveat: The messages below|This session is being continued)/;

function typedText(content) {
  if (typeof content === 'string') return NOT_TYPED.test(content) ? null : { text: content.replace(PASTED, '').trim(), images: 0 };
  if (!Array.isArray(content) || content.some((c) => c.type === 'tool_result')) return null;
  const text = content
    .filter((c) => c.type === 'text' && !NOT_TYPED.test(c.text))
    .map((c) => c.text)
    .join('\n')
    .replace(PASTED, '')
    .trim();
  const images = content.filter((c) => c.type === 'image').length;
  return text || images ? { text, images } : null;
}

// What /model and /effort answer, typed by the person or by Maestro: the change counts from then on, long before the
// first message written with it. { model, level }, each null when it stays as it was; null: it is something else.
function changedEngine(content) {
  if (typeof content !== 'string' || !content.startsWith('<local-command-stdout>')) return null;
  const said = content.slice('<local-command-stdout>'.length).replace(/\x1b\[[\d;]*m|`/g, '').trim();
  const model = /^(?:Set|Kept|Switched|Changed) model (?:to|as) (.+?)(?: \(default\))?(?=\s*(?: and saved\b| for this session\b| with \w+ effort\b|<|\n|$))/.exec(said)?.[1] ?? null;
  const level = (model ? / with (\w+) effort\b/ : /^Set effort level to (\w+)/).exec(said.split('\n')[0])?.[1] ?? null;
  return model || level ? { model, level } : null;
}

const MCP = /^mcp__(.+?)__(.+)$/;

function toolLabel(name, input = {}) {
  const file = fileName(input.file_path ?? input.notebook_path ?? '');
  switch (name) {
    case 'Read':
      return `Lendo ${file}`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editando ${file}`;
    case 'Write':
      return `Escrevendo ${file}`;
    case 'Bash':
    case 'PowerShell':
      return `Rodando: ${oneLine(input.description || input.command, 90)}`;
    case 'Grep':
    case 'Glob':
      return 'Procurando nos arquivos';
    case 'WebSearch':
      return `Pesquisando: ${oneLine(input.query, 70)}`;
    case 'WebFetch':
      return 'Lendo uma página da internet';
    case 'Agent':
    case 'Task':
      return `Ajudante: ${oneLine(input.description, 80)}`;
    case 'Skill':
      return `Usando a skill ${input.skill ?? ''}`.trim();
    case 'AskUserQuestion':
      return 'Fazendo uma pergunta';
    case 'ExitPlanMode':
      return 'Mostrando o plano';
    default: {
      if (/^(TodoWrite|Task(Create|Update|List|Get))$/.test(name)) return 'Organizando as tarefas';
      const mcp = MCP.exec(name);
      return mcp ? `Usando ${mcp[1].replace(/^claude_ai_/, '').replace(/_/g, ' ')}` : `Usando ${name}`;
    }
  }
}

export const claude = {
  id: 'claude',
  name: 'Claude Code',
  remote: true,
  picksId: true, // the id of a new conversation is ours to choose
  asked,

  owns: (node) => node.kind === 'claude' || (node.kind === 'custom' && baseName(parseCommand(node.command)?.exe ?? '') === 'claude'),

  // What Maestro can do with this command, or null when it must run exactly as written. `starts`: the conversation it
  // asks for, already out of the command.
  inspect(command) {
    const starts = STARTS.exec(command ?? '')?.[2].toLowerCase() ?? null;
    if (starts) command = command.replace(STARTS, '');
    const cmd = parseCommand(command);
    if (!cmd || hasFlag(cmd.args, OWN_SESSION) || SUBCOMMANDS.includes(cmd.args[0])) return null;
    const exe = findOnPath(cmd.exe) ?? cmd.exe;
    const home = wrapperVariable(exe, 'CLAUDE_CONFIG_DIR') || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    return { command, starts, exe, home, hooks: !hasFlag(cmd.args, ['--settings']), remote: !hasFlag(cmd.args, ['--remote-control', '--rc']), takesRole: !hasFlag(cmd.args, ['--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file']) };
  },

  newId: () => crypto.randomUUID(),

  args({ id, resume, hooks, addDir, roleFile, remoteName, level, model, noApps }) {
    return [
      ...(resume ? ['--resume', id] : ['--session-id', id]),
      ...(hooks ? ['--settings', hooks] : []),
      ...(roleFile ? ['--append-system-prompt-file', roleFile] : []),
      ...(addDir ? ['--add-dir', addDir] : []), // it only touches files under its folder unless told otherwise
      ...(remoteName ? ['--remote-control', remoteName] : []),
      ...(level ? ['--effort', level] : []),
      ...(model ? ['--model', model] : []),
      ...(noApps ? ['--disallowedTools', noApps] : []),
    ];
  },

  // Where the transcript of a conversation started in `cwd` is, or will be.
  path: (home, cwd, id) => path.join(home, 'projects', slug(realDir(cwd)), `${id}.jsonl`),

  find(home, cwd, id) {
    const projects = path.join(home, 'projects');
    for (const dir of [realDir(cwd), cwd]) {
      const file = path.join(projects, slug(dir), `${id}.jsonl`);
      if (fs.existsSync(file)) return file;
    }
    try {
      for (const d of fs.readdirSync(projects)) {
        const file = path.join(projects, d, `${id}.jsonl`);
        if (fs.existsSync(file)) return file;
      }
    } catch {}
    return null;
  },

  // Conversations started in this folder: [{ id, file, at, size }], newest first.
  list(home, cwd) {
    const out = [];
    for (const dir of new Set([slug(realDir(cwd)), slug(cwd)])) {
      const folder = path.join(home, 'projects', dir);
      let names = [];
      try {
        names = fs.readdirSync(folder);
      } catch {}
      for (const name of names) {
        const id = SESSION_FILE.exec(name)?.[1];
        if (!id || out.some((c) => c.id === id)) continue;
        try {
          const file = path.join(folder, name);
          const st = fs.statSync(file);
          out.push({ id, file, at: st.mtimeMs, size: st.size });
        } catch {}
      }
    }
    return out.sort((a, b) => b.at - a.at);
  },

  // One line of the transcript as what it means to the chat:
  //   prompt { text, images } · text { text, last } · tool { label, call: { id, name, input } } · result { ids }
  //   end · interrupted · title { title, own } · remote { url } · engine { model, level, chosen }
  read(line) {
    // Most of the file is bookkeeping in huge lines; those start with their type and are skipped unparsed.
    const type = /^\{"type":"([^"]+)"/.exec(line)?.[1];
    if (type && !['user', 'assistant', 'system', 'ai-title', 'custom-title', 'attachment'].includes(type)) return [];
    const j = parseLine(line);
    if (!j || j.isSidechain || j.isMeta) return [];
    const at = Date.parse(j.timestamp) || Date.now();
    if (j.type === 'ai-title') return j.aiTitle ? [{ type: 'title', title: String(j.aiTitle) }] : [];
    if (j.type === 'custom-title') return j.customTitle ? [{ type: 'title', title: String(j.customTitle), own: true }] : [];
    if (j.type === 'system') {
      if (j.subtype === 'turn_duration') return [{ type: 'end', at }];
      const engine = j.subtype === 'local_command' && changedEngine(j.content);
      if (engine) return [{ type: 'engine', at, ...engine, chosen: true }];
      if (j.subtype === 'bridge_status' && j.url) return [{ type: 'remote', url: String(j.url) }];
      return [];
    }
    if (j.type === 'attachment') {
      // A message typed while the agent was working and handed over in the middle of the turn.
      const a = j.attachment;
      if (a?.type !== 'queued_command' || (a.commandMode && a.commandMode !== 'prompt')) return [];
      const typed = typedText(a.prompt);
      return typed ? [{ type: 'prompt', at, ...typed, queued: true }] : [];
    }
    const content = j.message?.content;
    if (j.type === 'user') {
      if (j.isCompactSummary) return [];
      const ids = Array.isArray(content) ? content.filter((c) => c.type === 'tool_result').map((c) => c.tool_use_id) : [];
      if (ids.length) return [{ type: 'result', at, ids, failed: content.filter((c) => c.is_error).map((c) => c.tool_use_id) }];
      const engine = changedEngine(content);
      if (engine) return [{ type: 'engine', at, ...engine, chosen: true }];
      const typed = typedText(content);
      if (!typed) return [];
      if (/^\[Request interrupted by user/.test(typed.text)) return [{ type: 'interrupted', at }];
      return [{ type: 'prompt', at, ...typed }];
    }
    if (j.type !== 'assistant' || !Array.isArray(content)) return [];
    const last = j.message.stop_reason === 'end_turn';
    const out = [];
    if (j.effort && /^claude/.test(j.message.model ?? '')) out.push({ type: 'engine', at, model: j.message.model, level: j.effort.level ?? j.effort });
    // What went to the model this time is the whole conversation as it holds it now.
    const u = j.message.usage;
    const tokens = (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
    if (tokens) out.push({ type: 'context', at, tokens, window: null });
    for (const c of content) {
      if (c.type === 'text' && c.text?.trim() && c.text.trim() !== 'No response requested.') out.push({ type: 'text', at, text: c.text.trim(), last, error: Boolean(j.isApiErrorMessage) });
      else if (c.type === 'tool_use') out.push({ type: 'tool', at, label: toolLabel(c.name, c.input), call: { id: c.id, name: c.name, input: c.input } });
    }
    return out;
  },
};
