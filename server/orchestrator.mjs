// Everything the `maestro` CLI can do from inside a terminal. The caller is identified by the per-terminal
// token injected into its PTY, and it can only reach what is wired to it on the canvas.
import path from 'node:path';
import { exec } from 'node:child_process';
import { config, newId, snap } from './config.mjs';
import { terminals } from './terminals.mjs';
import { workspaces } from './workspace.mjs';
import * as roles from './roles.mjs';
import { activity, cleanTranscript } from './activity.mjs';
import { conversations } from './conversations.mjs';
import { RESUME_TEXT } from './agents/agent.mjs';
import { oneLine } from './agents/command.mjs';
import { describeFile, uploadPath, withFiles } from './uploads.mjs';
import { AreaError, CATALOG, STATES, areasOf, decisionsGuide, decisionsText, findArea, joinTopics, topicGuide, topicOf } from './areas.mjs';
import { ensureLead, leadOf } from './lead.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// How agents see each other in `maestro list` and `maestro check`.
const STATE_NAMES = { off: 'parado', starting: 'abrindo', working: 'ocupado', attention: 'esperando o usuário responder', ready: 'livre' };

export class CliError extends Error {}
const fail = (msg) => {
  throw new CliError(msg);
};

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MISSED = 10 * 60_000; // a routine this late was due while Maestro was closed

export function parseDuration(text) {
  const s = String(text).trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s) * 60_000;
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !s) fail(`Intervalo inválido: "${text}" (use 45s, 30m, 2h, 1h30m)`);
  const ms = ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000;
  if (ms < 30_000) fail('O intervalo mínimo é 30s');
  return ms;
}

function parseClock(text) {
  const m = String(text).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) fail(`Horário inválido: "${text}" (use HH:MM)`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

export function parseSchedule(body) {
  const given = ['every', 'daily', 'weekly', 'once'].filter((k) => body[k] != null && body[k] !== '');
  if (given.length !== 1) fail('Informe exatamente um agendamento: --every, --daily, --weekly ou --once');
  const kind = given[0];
  if (kind === 'every') return { type: 'every', ms: parseDuration(body.every) };
  if (kind === 'daily') return { type: 'daily', time: parseClock(body.daily) };
  if (kind === 'weekly') {
    const [days, time] = String(body.weekly).split('@');
    const list = days.split(',').map((d) => DAYS.indexOf(d.trim().toLowerCase().slice(0, 3)));
    if (!time || list.some((d) => d < 0)) fail('Use --weekly mon,wed,fri@09:00');
    return { type: 'weekly', days: [...new Set(list)].sort(), time: parseClock(time) };
  }
  const at = new Date(String(body.once).replace(' ', 'T'));
  if (Number.isNaN(at.getTime())) fail('Use --once "AAAA-MM-DD HH:MM"');
  return { type: 'once', at: at.toISOString() };
}

export function nextFire(schedule, from = Date.now()) {
  if (schedule.type === 'every') return from + schedule.ms;
  if (schedule.type === 'once') {
    const t = new Date(schedule.at).getTime();
    return t > from ? t : null;
  }
  const [hh, mm] = schedule.time.split(':').map(Number);
  for (let add = 0; add <= 8; add++) {
    const d = new Date(from);
    d.setDate(d.getDate() + add);
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= from) continue;
    if (schedule.type === 'weekly' && !schedule.days.includes(d.getDay())) continue;
    return d.getTime();
  }
  return null;
}

export function describeSchedule(s) {
  if (s.type === 'every') {
    const min = Math.round(s.ms / 60000);
    return min >= 60 && min % 60 === 0 ? `a cada ${min / 60}h` : s.ms < 60000 ? `a cada ${s.ms / 1000}s` : `a cada ${min}min`;
  }
  if (s.type === 'daily') return `todo dia às ${s.time}`;
  if (s.type === 'weekly') return `${s.days.map((d) => DAYS[d]).join(',')} às ${s.time}`;
  return `uma vez em ${new Date(s.at).toLocaleString('pt-BR')}`;
}

// Decodes the escapes accepted by `ask --raw`: \n \r \t \e \xNN \\.
export function decodeRaw(text) {
  return String(text).replace(/\\(x[0-9a-fA-F]{2}|[nrte\\])/g, (_, c) => {
    if (c[0] === 'x') return String.fromCharCode(parseInt(c.slice(1), 16));
    return { n: '\r', r: '\r', t: '\t', e: '\x1b', '\\': '\\' }[c];
  });
}

// Agents get the sender and the way back; a plain shell gets the command exactly as written.
// transcript.mjs undoes this to show the message in the chat (unwrapIncoming).
function formatIncoming(fromName, prompt, kind) {
  if (kind === 'shell') return prompt;
  return `[${fromName} via maestro] ${prompt}\n(Para responder ou devolver o resultado: maestro ask "${fromName}" "<mensagem>")`;
}

const handoffPrompt = (goal) => `Prepare a passagem desta conversa para uma conversa nova e limpa. Quem continuar só vai saber o que estiver no seu resumo.

Responda apenas com o resumo em Markdown, sem usar ferramentas e sem alterar nada, com as seções abaixo (pule as que não se aplicam):

## Objetivo
## Situação atual (o que está pronto, o que está pela metade)
## Decisões tomadas e por quê
## Regras e preferências do usuário (com as palavras dele)
## Arquivos importantes (caminho e para que serve)
## O que já deu errado (para não repetir)
## Próximos passos

Seja específico: nomes, valores, caminhos e comandos exatos. Não invente; se algo está em dúvida, diga.${goal ? `\n\nO que vem a seguir, para você priorizar o que importa: ${goal}` : ''}`;

const briefing = ({ text, goal, file, last }) =>
  [
    'Esta conversa continua uma anterior, que ficou longa. O resumo abaixo foi escrito no fim dela e conferido pelo usuário.',
    text,
    last.length ? `## Últimas mensagens, na íntegra\n\n${last.join('\n\n')}` : '',
    file ? `Se faltar um detalhe, a conversa anterior inteira está em ${file}. Procure só o trecho necessário, sem ler o arquivo todo.` : '',
    goal ? `Agora: ${goal}` : 'Não comece nada ainda: responda em uma ou duas frases o que você entendeu e qual é o próximo passo.',
  ]
    .filter(Boolean)
    .join('\n\n');

export class Orchestrator {
  constructor({ notify, onCalls }) {
    this.notify = notify;
    this.onCalls = onCalls;
    this.calls = new Map(); // who is waiting on whom right now: id -> { ws, id, edge, from, to, text, since }
    this.pending = [];
    this.watches = new Map(); // nodeId -> what is being read off the screen of an agent that keeps no transcript
    setInterval(() => this.tickRoutines(), 5000).unref();
  }

  callsOf(ws) {
    return [...this.calls.values()].filter((c) => c.ws === ws).map(({ ws: _, ...c }) => c);
  }

  // ---- identity & reach ------------------------------------------------------------------------------

  callerFromToken(token) {
    const session = terminals.fromToken(token);
    if (!session) return null;
    const ws = workspaces.get(session.wsId);
    const node = ws?.node(session.nodeId);
    return node ? { ws, node, session } : null;
  }

  // What the caller can address: connected agents and portals, plus every note reachable through note
  // chains. A Maestro also reaches the notes and portals wired to its direct teammates.
  reach(ws, me) {
    const agents = ws.neighbors(me.id).filter((n) => n.type === 'terminal');
    const notes = new Map();
    const portals = new Map();
    const roots = [me, ...(me.maestro ? agents : [])];
    const visitChain = (note) => {
      const stack = [note];
      while (stack.length) {
        const n = stack.pop();
        if (notes.has(n.id)) continue;
        notes.set(n.id, n);
        for (const next of ws.neighbors(n.id)) if (next.type === 'note') stack.push(next);
      }
    };
    for (const root of roots) {
      for (const n of ws.neighbors(root.id)) {
        if (n.type === 'note') visitChain(n);
        if (n.type === 'portal') portals.set(n.id, n);
      }
    }
    return { agents, notes: [...notes.values()], portals: [...portals.values()] };
  }

  resolve(list, name, kind) {
    if (!name) fail(`Informe o nome do ${kind}. Rode \`maestro list\`.`);
    const key = String(name).trim().toLowerCase();
    const hit = list.find((n) => n.name === name) ?? list.find((n) => n.name.toLowerCase() === key);
    if (!hit) {
      const names = list.map((n) => `"${n.name}"`).join(', ') || 'nenhum';
      fail(`Nenhum ${kind} conectado chamado "${name}". Conectados: ${names}. Rode \`maestro list\`.`);
    }
    return hit;
  }

  requireMaestro(ctx) {
    if (!ctx.node.maestro) {
      fail('Este terminal não é o Maestro. Ative o Modo Maestro no terminal (ícone de coroa) para liberar este comando.');
    }
  }

  presetOf(node) {
    return config.findPreset(node.presetId) ?? null;
  }

  // ---- dispatch --------------------------------------------------------------------------------------

  async handle(cmd, body, ctx, res) {
    const handlers = {
      list: () => this.list(ctx),
      ask: () => this.ask(ctx, body, res),
      check: () => this.check(ctx, body),
      note: () => this.note(ctx, body),
      recruit: () => this.recruit(ctx, body),
      dismiss: () => this.dismiss(ctx, body),
      connect: () => this.connect(ctx, body),
      role: () => this.role(ctx, body),
      preset: () => this.preset(),
      notify: () => this.notifyCmd(ctx, body),
      routine: () => this.routine(ctx, body),
      portal: () => this.portal(ctx, body),
      area: () => this.area(ctx, body),
      debug: () => this.debug(ctx),
    };
    const fn = handlers[cmd];
    if (!fn) fail(`Comando desconhecido: ${cmd}. Rode \`maestro help\`.`);
    try {
      return fn();
    } catch (e) {
      if (e instanceof AreaError) fail(e.message);
      throw e;
    }
  }

  // ---- list / check ----------------------------------------------------------------------------------

  describeAgent(ws, n) {
    const preset = this.presetOf(n);
    const role = n.roleId ? roles.findRole(ws, n.roleId) : null;
    const state = STATE_NAMES[terminals.status(ws, n).state];
    return [n.name, preset ? `(${preset.name})` : '', role ? `· papel: ${role.name}` : '', n.maestro ? '· Maestro' : '', `· ${state}`]
      .filter(Boolean)
      .join(' ');
  }

  list(ctx) {
    const { ws, node: me } = ctx;
    const { agents, notes, portals } = this.reach(ws, me);
    const out = [`Você: ${this.describeAgent(ws, me)}`, `Workspace: ${ws.name} — ${ws.dir}`, ''];
    out.push('Agentes conectados:');
    if (!agents.length) out.push('  (nenhum)');
    for (const a of agents) {
      out.push(`  - ${this.describeAgent(ws, a)}`);
      if (me.maestro) {
        for (const n of ws.neighbors(a.id)) {
          if (n.id === me.id) continue;
          const label = n.type === 'terminal' ? 'agente' : n.type === 'note' ? 'nota' : 'portal';
          out.push(`      ↳ ${label}: ${n.name}`);
        }
      }
    }
    out.push('Notas:');
    if (!notes.length) out.push('  (nenhuma)');
    for (const n of notes) out.push(`  - ${n.name}${n.locked ? ' (locked: true)' : ''}`);
    out.push('Portais:');
    if (!portals.length) out.push('  (nenhum)');
    for (const p of portals) out.push(`  - ${p.name} → ${p.url || '(sem URL)'}`);
    return out.join('\n');
  }

  check(ctx, { name }) {
    const target = this.resolve(this.reach(ctx.ws, ctx.node).agents, name, 'agente');
    const s = terminals.get(target.id);
    if (!s?.running) return `[${target.name} não está rodando]`;
    return `[${target.name} · ${STATE_NAMES[s.agent.state]} · tela atual]\n${s.screenText()}`;
  }

  // ---- ask -------------------------------------------------------------------------------------------

  async ask(ctx, body, res) {
    const timeoutMs = Math.max(5, Number(body.timeout) || 600) * 1000;
    if (body.batch) {
      let map;
      try {
        map = typeof body.batch === 'string' ? JSON.parse(body.batch) : body.batch;
      } catch {
        fail('--batch precisa ser um JSON {"Agente": "prompt", ...}');
      }
      const results = await Promise.all(
        Object.entries(map).map(async ([name, prompt]) => {
          try {
            return { name, output: await this.askOne(ctx, name, String(prompt), timeoutMs, res) };
          } catch (e) {
            return { name, error: e.message };
          }
        }),
      );
      return JSON.stringify(results, null, 2);
    }
    if (body.raw != null) return this.askRaw(ctx, body.name, body.raw);
    if (!body.prompt) fail('Uso: maestro ask "Agente" "prompt"');
    return this.askOne(ctx, body.name, String(body.prompt), timeoutMs, res);
  }

  async askRaw(ctx, name, raw) {
    const target = this.resolve(this.reach(ctx.ws, ctx.node).agents, name, 'agente');
    const s = this.open(ctx.ws, target);
    await s.agent.awake();
    activity.log(ctx.ws, { kind: 'keys', from: ctx.node.id, to: target.id, text: String(raw) });
    s.write(decodeRaw(raw));
    await sleep(800);
    await s.flush();
    return `[${target.name} · tela após o envio]\n${s.screenText()}`;
  }

  // The terminal of an agent, opened again if the agent had been closed.
  open(ws, node) {
    ws.active = true;
    const s = terminals.ensure(ws, node);
    return s.running && s.agent.state === 'off' ? terminals.restart(ws, node) : s;
  }

  async askOne(ctx, name, prompt, timeoutMs, res) {
    const { ws, node: me } = ctx;
    const target = this.resolve(this.reach(ws, me).agents, name, 'agente');

    // Ask back: the target is waiting on an ask it sent to us, so this message is its answer.
    const waiting = this.pending.find((p) => p.fromId === target.id && p.toId === me.id);
    if (waiting) {
      activity.log(ws, { kind: 'reply', from: me.id, to: target.id, text: prompt });
      waiting.resolve({ kind: 'reply', text: prompt });
      return `Mensagem entregue a "${target.name}", que estava esperando sua resposta.`;
    }

    const session = this.open(ws, target);
    const { agent } = session;
    const edge = ws.edgeBetween(me.id, target.id);
    let pend;
    const replied = new Promise((resolve) => {
      pend = { id: newId(), fromId: me.id, toId: target.id, resolve };
      this.pending.push(pend);
    });
    let onClose;
    let left = false; // whoever asked gave up (Ctrl+C)
    const aborted = new Promise((resolve) => {
      onClose = () => {
        if (res.writableFinished) return;
        left = true;
        resolve({ kind: 'aborted' });
      };
      res.on('close', onClose);
    });
    let timer;
    const timedOut = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs);
    });

    this.calls.set(pend.id, { ws, id: pend.id, edge: edge?.id ?? null, from: me.id, to: target.id, text: oneLine(prompt, 160), since: Date.now() });
    this.onCalls(ws);
    let marker = null;
    let done = null;
    try {
      await agent.awake();
      await session.flush();
      marker = session.mark();
      const entry = activity.log(ws, { kind: 'ask', from: me.id, to: target.id, text: prompt });
      // A question the target has open belongs to the user; the message waits for it to be answered.
      await agent.prompt(formatIncoming(me.name, prompt, target.kind), [], { patience: timeoutMs, cancelled: () => left });
      if (left) {
        activity.log(ws, { kind: 'system', from: target.id, text: `${me.name} desistiu do pedido antes de ele chegar.` });
        return '';
      }
      agent.asked(prompt);
      done = agent.done(entry);
      const result = await Promise.race([replied, done.promise, timedOut, aborted]);
      if (result.kind === 'reply') return `[${target.name} respondeu]\n${result.text}`;
      if (result.kind === 'idle') {
        if (result.text) return `[${target.name} terminou · saída]\n${result.text}`;
        const output = session.textSince(marker);
        activity.log(ws, { kind: 'output', from: target.id, to: me.id, text: cleanTranscript(output, session.cols, target.kind) });
        return `[${target.name} terminou · saída]\n${output}`;
      }
      if (result.kind === 'exited') {
        activity.log(ws, { kind: 'system', from: target.id, text: `${target.name} parou antes de responder.` });
        return `[${target.name} encerrou o processo]\n${session.screenText()}`;
      }
      if (result.kind === 'timeout') {
        activity.log(ws, { kind: 'system', from: target.id, to: me.id, text: `Tempo esgotado esperando ${target.name}; ele continua trabalhando.` });
        return `[tempo esgotado] "${target.name}" ainda está trabalhando. NÃO reenvie o pedido: use \`maestro check "${target.name}"\` para acompanhar. Se você pediu ask back, a resposta chegará como um novo prompt.`;
      }
      return '';
    } finally {
      clearTimeout(timer);
      done?.cancel();
      res.off('close', onClose);
      marker?.dispose();
      this.pending = this.pending.filter((p) => p !== pend);
      this.calls.delete(pend.id);
      this.onCalls(ws);
    }
  }

  // A message for an agent, from the user or from a routine. `files` are the names of what was sent with it (see
  // uploads.mjs): images are handed over before the text, the others are told about after it. `aside` is for the
  // agent only and does not show in the chat. Resolves once it has been delivered; the answer reaches the chat on
  // its own.
  async send(ws, node, { kind = 'prompt', text, aside = '', files = [], meta = {}, patience = 0 }) {
    const session = this.open(ws, node);
    const { agent } = session;
    if (/^\/\w/.test(text)) meta = { ...meta, about: undefined }; // a command goes as it is
    if (meta.about) aside ||= topicGuide(meta.about);
    const all = files.map((f) => describeFile(ws, f)).filter(Boolean);
    const images = all.filter((f) => f.kind === 'image').map((f) => uploadPath(ws, f.file));
    const others = all.filter((f) => f.kind !== 'image');
    if (images.length) meta = { ...meta, images: images.map((p) => path.basename(p)) };
    if (others.length) meta = { ...meta, files: others };
    const entry = activity.log(ws, { kind, to: node.id, text, meta: Object.values(meta).some((v) => v !== undefined) ? meta : null });
    const full = withFiles(ws, text, others, aside);
    agent.asked(full);
    terminals.tell(ws, node);
    try {
      const watch = await this.watchScreen(session);
      await agent.prompt(full, images, { patience });
      this.collect(ws, node, session, entry, watch, full).catch((e) => console.warn(`Problema ao ler a resposta de ${node.name}: ${e.message}`));
    } catch (e) {
      agent.turnOver();
      activity.log(ws, { kind: 'system', from: node.id, text: e.message, meta: { error: true, ...(meta.about ? { about: meta.about } : {}) } });
      throw e;
    }
  }

  // Goes on after Maestro was closed: with the message itself, when it had not reached the agent.
  resume(ws, node, unsent) {
    const last = unsent && activity.of(ws).entries.findLast((e) => e.to === node.id && ['prompt', 'ask', 'routine'].includes(e.kind));
    if (!last) return this.send(ws, node, { text: RESUME_TEXT });
    return this.send(ws, node, { text: last.text, files: [...(last.meta?.images ?? []), ...(last.meta?.files ?? []).map((f) => f.file)], meta: last.meta?.about ? { about: last.meta.about } : {} });
  }

  // ---- the person's side: the Maestro and the categories ---------------------------------------------

  // A message for the Maestro of a project, whether or not there is one already. The very first may find it
  // stopped at an opening question, so it waits for the answer.
  toLead(ws, message) {
    ws.active = true;
    const node = ensureLead(ws);
    return { node, sent: this.send(ws, node, { patience: 30 * 60_000, ...message }) };
  }

  // Tells the Maestro what was decided about the items, all in one message. It goes in the conversation of each
  // subject; when there is only one, so does the answer.
  tellDecisions(ws) {
    const store = areasOf(ws);
    const items = store.untold();
    if (!items.length) return null;
    const topics = items.map((i) => topicOf(ws, { area: i.area, item: i.id }));
    const [one] = topics;
    const together = topics.every((t) => t.area === one.area && store.threadOf(t) === store.threadOf(one));
    const meta = together ? { about: topics.length === 1 ? one : topicOf(ws, { area: one.area, subject: one.subject }) } : { also: topics };
    const out = this.toLead(ws, { text: decisionsText(items), aside: decisionsGuide(items), meta });
    store.tellAll(items);
    out.sent.catch(() => store.tellAll(items, false)); // it did not get there: they wait to be sent again
    return out;
  }

  // Asks the Maestro to put together by subject what is in a category.
  organize(ws, id) {
    const area = findArea(id) ?? fail('Essa categoria não existe.');
    return this.toLead(ws, {
      text: `Organize por assunto o que está em ${area.name}.`,
      aside: `Junte os itens de "${area.id}" por assunto, para ele achar cada coisa e rever o que já foi feito. Veja todos com \`maestro area list ${area.id}\`. Os assuntos saem deste projeto: veja do que os itens e as conversas tratam e em que partes ele mesmo divide o trabalho (num jogo podem ser as armaduras e os mapas; numa confeitaria, os bolos e os orçamentos; num escritório, cada cliente). Use poucos, com nomes curtos e nas palavras dele, e aproveite os que já existem. Depois mande tudo de uma vez: \`maestro area subjects ${area.id} --batch arquivo.json\`, com {"Assunto": ["it-1", "it-2"]}. Não mude os itens. No fim, diga em uma frase como ficou.`,
      meta: { about: { area: area.id } },
    });
  }

  area(ctx, body) {
    const { ws, node: me } = ctx;
    const store = areasOf(ws);
    const { sub } = body;
    const show = (i) => `${i.id} · ${i.title} · ${STATES[findArea(i.area).kind][i.state]}${i.due ? ` · ${i.due}` : ''}${i.note ? ` · comentário do usuário: ${i.note}` : ''}${i.subject ? ` · assunto: ${store.subject(i.subject)?.name}` : ''}`;
    // How the subjects of a category are named, for the next item to go in the right one.
    const names = (area) => store.subjects.filter((s) => store.items.some((i) => i.area === area && i.subject === s.id)).map((s) => s.name);
    if (sub === 'list') {
      const only = body.area ? (findArea(body.area) ?? fail(`Categoria "${body.area}" não existe.`)) : null;
      return CATALOG.filter((a) => !only || a === only)
        .map((a) => {
          const items = store.items.filter((i) => i.area === a.id);
          return [`${a.id} (${a.name})${items.length ? '' : ': vazia'}${names(a.id).length ? ` · assuntos: ${names(a.id).join(', ')}` : ''}`, ...(items.length > 50 && !only ? [`  (os 50 últimos de ${items.length}; \`maestro area list ${a.id}\` mostra todos)`] : []), ...items.slice(only ? 0 : -50).map((i) => `  - ${show(i)}`)].join('\n');
        })
        .join('\n');
    }
    if (sub === 'add') {
      let inputs = [{ title: body.title, text: body.text, files: body.files, due: body.due, subject: body.subject }];
      if (body.batch != null) {
        try {
          inputs = JSON.parse(body.batch);
        } catch (e) {
          fail(`O --batch precisa ser um JSON válido: ${e.message}`);
        }
        if (!Array.isArray(inputs) || !inputs.length) fail('O --batch precisa ser uma lista: [{"title": "...", "text": "..."}]');
      }
      const made = store.add(body.area, inputs, me);
      return `Guardado:\n${made.map((i) => `  - ${show(i)}`).join('\n')}`;
    }
    if (sub === 'show') {
      const i = store.item(body.id);
      return [show(i), i.files.length ? `Arquivos: ${i.files.join(', ')}` : '', '', i.text].join('\n').trim();
    }
    if (sub === 'update') return `Atualizado: ${show(store.update(body.id, { title: body.title, text: body.text, files: body.files, due: body.due, state: body.state, area: body.area, subject: body.subject }, me))}`;
    if (sub === 'subjects') {
      const area = findArea(body.area) ?? fail('Diga a categoria: maestro area subjects propostas');
      if (body.batch == null) return names(area.id).join('\n') || 'Nenhum assunto ainda.';
      let groups;
      try {
        groups = JSON.parse(body.batch);
      } catch (e) {
        fail(`O --batch precisa ser um JSON válido: ${e.message}`);
      }
      if (!groups || typeof groups !== 'object' || Array.isArray(groups)) fail('O --batch precisa ser assim: {"Assunto": ["it-1", "it-2"]}');
      return `Organizado: ${store.sort(groups)} itens. Assuntos: ${names(area.id).join(', ')}`;
    }
    if (sub === 'remove') return `Removido: ${store.remove(body.id).title}`;
    fail('Uso: maestro area list|add|show|update|subjects|remove');
  }

  // ---- a clean conversation that knows where things stand ---------------------------------------------
  //
  // Long conversations make an agent slower and more forgetful, and compacting keeps summarising summaries.
  // Here the agent writes, once and while it still has everything in view, what someone taking over would
  // need. The user reads and corrects it, and a new conversation begins from it. The old one stays whole on
  // disk, and the new one is told where.

  async handoff(ws, node, goal) {
    const store = conversations(ws);
    const agent = terminals.get(node.id)?.agent;
    const r = store.get(node.id);
    if (!r || !(r.lastPromptAt || r.lastAnswerAt)) fail(`${node.name} ainda não tem uma conversa para resumir.`);
    if (r.handoff?.state === 'writing') return;
    if (agent && !['ready', 'off'].includes(agent.state)) fail(`Espere ${node.name} terminar o que está fazendo.`);
    const { key } = r;
    const put = (handoff) => {
      if (store.get(node.id)?.key !== key) return; // it is in another conversation by now
      r.handoff = handoff;
      store.changed();
      terminals.tell(ws, node);
    };
    goal = String(goal ?? '').trim().slice(0, 2000);
    put({ state: 'writing', text: '', goal });
    try {
      const session = this.open(ws, node);
      await session.agent.awake();
      const text = handoffPrompt(goal);
      const entry = activity.log(ws, { kind: 'prompt', to: node.id, text, meta: { handoff: 'ask' } });
      session.agent.asked(text);
      await session.agent.prompt(text);
      const done = session.agent.done(entry);
      const result = await done.promise.finally(done.cancel);
      if (r.handoff?.state !== 'writing') return; // the user gave up on it
      if (!result.text || r.failed) throw new Error(`${node.name} não escreveu o resumo.`);
      put({ state: 'ready', text: result.text, goal });
    } catch (e) {
      terminals.get(node.id)?.agent.turnOver();
      put({ state: 'failed', text: '', goal });
      throw e;
    }
  }

  async renew(ws, node, text) {
    const store = conversations(ws);
    const r = store.get(node.id);
    text = String(text ?? '').trim();
    if (!r || !text) fail('O resumo está vazio.');
    const agent = terminals.get(node.id)?.agent;
    if (agent && !['ready', 'off'].includes(agent.state)) fail(`Espere ${node.name} terminar o que está fazendo.`);
    const goal = r.handoff?.goal ?? '';
    const brief = briefing({ text, goal, file: r.file, last: this.lastWords(ws, node, r.key) });
    store.move(node.id);
    r.handoff = { state: 'ready', text, goal }; // until it is delivered
    store.changed();
    terminals.restart(ws, node);
    await this.send(ws, node, { text: brief, meta: { handoff: 'brief' } });
    r.handoff = null;
    store.changed();
    terminals.tell(ws, node);
  }

  // The end of a conversation, word for word: a summary is worst at what was just said.
  lastWords(ws, node, key) {
    return activity
      .of(ws)
      .entries.filter((e) => e.talks?.[node.id] === key && !e.meta?.error && ((e.kind === 'prompt' && e.to === node.id) || (e.kind === 'output' && e.from === node.id && !e.to)))
      .filter((e, i, all) => !e.meta?.handoff && !(e.kind === 'output' && all[i - 1]?.meta?.handoff === 'ask'))
      .slice(-4)
      .map((e) => `${e.kind === 'prompt' ? 'Usuário' : 'Você'}: ${e.text.length > 1200 ? `${e.text.slice(0, 1200)}…` : e.text}`);
  }

  // Marks where the terminal is now. A new message sent while the agent is still on the previous one extends
  // the same watch, so what is read covers both.
  async watchScreen(session) {
    await session.agent.awake();
    let watch = this.watches.get(session.nodeId);
    if (watch?.session !== session) {
      await session.flush();
      watch = { session, marker: session.mark(), last: null };
      this.watches.set(session.nodeId, watch);
    }
    return watch;
  }

  // Agents with a transcript put their own answers in the chat. For the others, and for commands that only
  // answer on screen (/status), the answer is whatever the terminal printed until it went quiet.
  async collect(ws, node, session, entry, watch, sent = entry.text) {
    watch.about = joinTopics(Boolean(watch.last), watch.about ?? null, entry.meta?.about ?? null);
    watch.last = entry;
    const done = session.agent.done(entry);
    let timer;
    const tooLong = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), 30 * 60_000);
    });
    const result = await Promise.race([done.promise, tooLong]);
    clearTimeout(timer);
    done.cancel();
    if (watch.last !== entry) return; // a newer message took over this watch
    this.watches.delete(node.id);
    const onScreen = !session.agent.follower || /^\/\w/.test(entry.text);
    const output = !result.text && onScreen && !session.closed ? cleanTranscript(session.textSince(watch.marker), session.cols, node.kind, sent) : '';
    watch.marker?.dispose();
    if (result.kind === 'exited') activity.log(ws, { kind: 'system', from: node.id, text: `${node.name} parou antes de terminar.` });
    if (!output) return;
    const meta = { ...(result.kind === 'timeout' ? { partial: true } : {}), ...(watch.about ? { about: watch.about } : {}) };
    activity.log(ws, { kind: 'output', from: node.id, text: output, meta: Object.keys(meta).length ? meta : null });
  }

  // ---- notes -----------------------------------------------------------------------------------------

  note(ctx, body) {
    const { ws, node: me } = ctx;
    const sub = body.sub;
    if (sub === 'create') {
      const content = body.content ?? '';
      const pos = this.freeSlot(ws, { x: me.x - 360, y: me.y, w: 320, h: 280 }, -1);
      const note = ws.addNode({ type: 'note', ...pos, content, name: body.name, pinnedName: Boolean(body.name) });
      ws.addEdge(me.id, note.id);
      return `Nota criada e conectada: "${note.name}"`;
    }
    const { notes } = this.reach(ws, me);
    const note = this.resolve(notes, body.name, 'nota');
    const content = ws.noteContent.get(note.id) ?? '';
    if (sub === 'read') {
      const lines = content.split('\n');
      const start = Math.max(1, Number(body.start) || 1);
      const count = Number(body.count) || lines.length;
      const slice = lines.slice(start - 1, start - 1 + count);
      const width = String(start + slice.length).length;
      return slice.map((l, i) => `${String(start + i).padStart(width)}→ ${l}`).join('\n') || '(nota vazia)';
    }
    if (sub === 'delete') {
      ws.removeNode(note.id);
      return `Nota "${note.name}" removida.`;
    }
    if (note.locked) fail(`A nota "${note.name}" está travada (locked). Peça ao usuário para destravar.`);
    if (sub === 'write') {
      const before = note.name;
      const after = ws.setNoteContent(note.id, String(body.content ?? ''));
      return before === after ? `Nota "${after}" atualizada.` : `Nota atualizada e renomeada: "${before}" → "${after}"`;
    }
    if (sub === 'edit') {
      if (!body.old) fail('Uso: maestro note edit "Nota" "texto antigo" "texto novo"');
      const idx = content.indexOf(body.old);
      if (idx < 0) fail(`Texto não encontrado na nota "${note.name}".`);
      const before = note.name;
      const after = ws.setNoteContent(note.id, content.slice(0, idx) + (body.new ?? '') + content.slice(idx + body.old.length));
      return before === after ? `Nota "${after}" editada.` : `Nota editada e renomeada: "${before}" → "${after}"`;
    }
    fail('Uso: maestro note create|read|write|edit|delete ...');
  }

  // ---- team management (Maestro Mode) ----------------------------------------------------------------

  // Finds a grid position near `want` that does not overlap other nodes, scanning in direction `dir`.
  freeSlot(ws, want, dir = 1) {
    const overlaps = (x, y) =>
      ws.nodes.some((n) => x < n.x + n.w + 20 && x + want.w + 20 > n.x && y < n.y + n.h + 20 && y + want.h + 20 > n.y);
    let { x, y } = want;
    for (let i = 0; i < 50 && overlaps(x, y); i++) x += dir * (want.w + 40);
    return { x: snap(x), y: snap(y), w: want.w, h: want.h };
  }

  recruit(ctx, body) {
    this.requireMaestro(ctx);
    const { ws, node: me } = ctx;
    const preset = body.preset ? config.findPreset(body.preset) : this.presetOf(me);
    if (body.preset && !preset) fail(`Preset "${body.preset}" não existe. Rode \`maestro preset list\`.`);
    const role = body.role ? roles.findRole(ws, body.role) : null;
    if (body.role && !role) fail(`Papel "${body.role}" não existe. Rode \`maestro role list\` ou crie com \`maestro role create\`.`);
    const command = body.command ?? preset?.command ?? me.command ?? '';
    const pos = this.freeSlot(ws, { x: me.x, y: me.y + me.h + 120, w: 720, h: 440 });
    const node = ws.addNode({
      type: 'terminal',
      ...pos,
      name: body.name || role?.name || preset?.name || 'Recruta',
      presetId: preset?.id ?? null,
      command,
      kind: preset?.kind ?? (body.command ? 'custom' : me.kind),
      color: preset?.color ?? me.color,
      roleId: role?.id ?? null,
      cwd: body.dir || null,
      maestro: false,
      recruitedBy: me.id,
      ...(me.appsOff?.length ? { appsOff: [...me.appsOff] } : {}), // nobody gets around their own limits by calling someone
    });
    ws.addEdge(me.id, node.id);
    terminals.ensure(ws, node);
    return `Recrutado "${node.name}"${preset ? ` (${preset.name})` : ''}${role ? `, papel: ${role.name}` : ''}. Ele já está conectado a você; aguarde alguns segundos antes do primeiro \`maestro ask\`.`;
  }

  dismiss(ctx, { name }) {
    this.requireMaestro(ctx);
    const target = this.resolve(this.reach(ctx.ws, ctx.node).agents, name, 'agente');
    terminals.stop(target.id);
    ctx.ws.removeNode(target.id);
    conversations(ctx.ws).forget(target.id);
    return `"${target.name}" foi dispensado e removido do canvas.`;
  }

  connect(ctx, { from, to }) {
    this.requireMaestro(ctx);
    const { ws, node: me } = ctx;
    const { agents, notes, portals } = this.reach(ws, me);
    const team = [me, ...agents, ...notes, ...portals];
    const a = this.resolve(team, from, 'nó da equipe');
    const b = this.resolve(team, to, 'nó da equipe');
    ws.addEdge(a.id, b.id);
    return `Conectado: "${a.name}" ↔ "${b.name}".`;
  }

  role(ctx, body) {
    const { ws } = ctx;
    const sub = body.sub;
    if (sub === 'list') {
      const list = roles.listRoles(ws);
      if (!list.length) return '(nenhum papel)';
      const group = (scope, title) => {
        const items = list.filter((r) => r.scope === scope);
        return items.length ? [title, ...items.map((r) => `  - ${r.name}: ${r.what ?? `${r.prompt.slice(0, 90).replace(/\s+/g, ' ')}${r.prompt.length > 90 ? '…' : ''}`}`)] : [];
      };
      return [...group('workspace', 'Workspace atual:'), ...group('global', 'Globais:'), ...group('ready', 'Prontos para usar:')].join('\n');
    }
    if (sub === 'show') {
      const r = roles.findRole(ws, body.name) ?? fail(`Papel "${body.name}" não existe.`);
      return `${r.name} (${{ global: 'global', ready: 'pronto' }[r.scope] ?? 'workspace'}, ${r.color})\n\n${r.prompt}`;
    }
    this.requireMaestro(ctx);
    if (sub === 'assign') return this.roleAssign(ctx, body);
    if (sub === 'create') {
      if (!body.name || !body.prompt) fail('Uso: maestro role create "Nome" "Prompt" [--scope current|global]');
      if (roles.findRole(ws, body.name)) fail(`Já existe um papel "${body.name}".`);
      const r = roles.saveRole(ws, { name: body.name, prompt: body.prompt, color: body.color, scope: body.scope === 'global' ? 'global' : 'workspace' });
      this.notifyChange(ws);
      return `Papel "${r.name}" criado (${r.scope === 'global' ? 'global' : 'workspace atual'}).`;
    }
    const r = roles.findRole(ws, body.name) ?? fail(`Papel "${body.name}" não existe.`);
    if (sub === 'edit') {
      let prompt = r.prompt;
      if (body.old != null) {
        if (!prompt.includes(body.old)) fail('Texto não encontrado no prompt do papel.');
        prompt = prompt.replace(body.old, body.new ?? '');
      }
      const scope = body.scope ? (body.scope === 'global' ? 'global' : 'workspace') : r.scope;
      if (scope !== r.scope) roles.deleteRole(ws, r);
      roles.saveRole(ws, { ...r, prompt, scope });
      this.notifyChange(ws);
      return `Papel "${r.name}" atualizado.`;
    }
    if (sub === 'write') {
      roles.saveRole(ws, { ...r, prompt: String(body.prompt ?? '') });
      this.notifyChange(ws);
      return `Prompt do papel "${r.name}" substituído.`;
    }
    if (sub === 'delete') {
      if (r.scope === 'ready') fail(`"${r.name}" vem com o Maestro e não pode ser removido.`);
      roles.deleteRole(ws, r);
      this.notifyChange(ws);
      return `Papel "${r.name}" removido.`;
    }
    fail('Uso: maestro role list|show|create|edit|write|assign|delete');
  }

  roleAssign(ctx, { name, role: roleName, none }) {
    this.requireMaestro(ctx);
    const { ws, node: me } = ctx;
    const target = this.resolve(this.reach(ws, me).agents, name, 'agente');
    const role = none ? null : roles.findRole(ws, roleName) ?? fail(`Papel "${roleName}" não existe.`);
    ws.updateNode(target.id, { roleId: role?.id ?? null });
    terminals.restart(ws, ws.node(target.id));
    return role
      ? `"${target.name}" agora tem o papel "${role.name}" (o agente foi reiniciado e continua na mesma conversa).`
      : `"${target.name}" ficou sem papel (o agente foi reiniciado e continua na mesma conversa).`;
  }

  preset() {
    return config.presets.map((p) => `- ${p.name}: ${p.command || '(shell padrão)'}`).join('\n');
  }

  notifyCmd(ctx, { message }) {
    if (!message) fail('Uso: maestro notify "mensagem"');
    this.notify({ title: ctx.node.name, message, wsId: ctx.ws.id });
    return 'Notificação enviada.';
  }

  notifyChange(ws) {
    ws.changed();
  }

  // ---- portals ---------------------------------------------------------------------------------------

  portal(ctx, body) {
    const { ws, node: me } = ctx;
    const sub = body.sub;
    if (sub === 'create') {
      if (!body.url) fail('Uso: maestro portal create URL ["Nome"]');
      const [w, h] = String(body.size ?? '900x600').split('x').map(Number);
      const pos = this.freeSlot(ws, { x: me.x + me.w + 60, y: me.y, w: w || 900, h: h || 600 });
      const portal = ws.addNode({ type: 'portal', ...pos, url: body.url, name: body.name || 'Portal' });
      ws.addEdge(me.id, portal.id);
      return `Portal "${portal.name}" criado em ${body.url} e conectado a você.`;
    }
    const portal = this.resolve(this.reach(ws, me).portals, body.name, 'portal');
    if (sub === 'info') return `${portal.name}\nurl: ${portal.url}\nviewport: ${portal.w}x${portal.h - 40}`;
    if (sub === 'navigate' || sub === 'edit') {
      if (!body.url) fail('Informe a URL.');
      ws.updateNode(portal.id, { url: body.url });
      return `Portal "${portal.name}" → ${body.url}`;
    }
    if (sub === 'close') {
      ws.removeNode(portal.id);
      return `Portal "${portal.name}" fechado.`;
    }
    fail(`"maestro portal ${sub}" ainda não é suportado nesta versão (só create, info, navigate e close).`);
  }

  // ---- routines --------------------------------------------------------------------------------------

  createRoutine(ws, me, body) {
    if (!body.name || !body.command) fail('Uso: maestro routine create "Nome" --command "..." --every 30m|--daily 09:00|--weekly mon@09:00|--once "AAAA-MM-DD HH:MM"');
    const schedule = parseSchedule(body);
    let target = { type: 'terminal', terminalId: me?.id ?? null };
    if (body.reminder) target = { type: 'reminder' };
    else if (body.terminal) {
      const t = ws.nodes.find((n) => n.type === 'terminal' && n.name.toLowerCase() === String(body.terminal).toLowerCase());
      if (!t) fail(`Terminal "${body.terminal}" não existe neste workspace.`);
      target = { type: 'terminal', terminalId: t.id };
    } else if (body.terminalId) target = { type: 'terminal', terminalId: body.terminalId };
    if (target.type === 'terminal' && !target.terminalId) fail('Escolha um terminal alvo ou --reminder.');
    const routine = {
      id: newId('rt-'),
      name: String(body.name).trim(),
      command: String(body.command).replace(/\\n/g, '\n'),
      schedule,
      target,
      count: body.count ? Number(body.count) : null,
      until: body.until ? new Date(body.until).toISOString() : null,
      preRun: body.preRun || null,
      skipIfBusy: body.skipIfBusy !== false,
      notify: body.notify !== false,
      enabled: body.disabled ? false : true,
      fired: 0,
      lastFiredAt: null,
      lastResult: null,
      nextAt: nextFire(schedule),
    };
    ws.routines.push(routine);
    ws.changed();
    return routine;
  }

  describeRoutine(ws, r) {
    const target = r.target.type === 'reminder' ? 'lembrete' : `→ ${ws.node(r.target.terminalId)?.name ?? '(terminal removido)'}`;
    const next = r.enabled && r.nextAt ? new Date(r.nextAt).toLocaleString('pt-BR') : '—';
    return `[${r.id.slice(3, 9)}] ${r.name} · ${describeSchedule(r.schedule)} · ${target} · ${r.enabled ? 'ativa' : 'pausada'} · próxima: ${next}`;
  }

  findRoutine(ws, body) {
    const byId = body.id && ws.routines.filter((r) => r.id.slice(3).startsWith(body.id));
    const hits = byId?.length ? byId : ws.routines.filter((r) => r.name.toLowerCase() === String(body.name ?? '').toLowerCase());
    if (!hits.length) fail(`Rotina "${body.name ?? body.id}" não encontrada. Rode \`maestro routine list\`.`);
    if (hits.length > 1) fail(`Mais de uma rotina com esse nome. Use --id:\n${hits.map((r) => this.describeRoutine(ws, r)).join('\n')}`);
    return hits[0];
  }

  routine(ctx, body) {
    this.requireMaestro(ctx);
    const { ws, node: me } = ctx;
    const sub = body.sub;
    if (sub === 'list') return ws.routines.map((r) => this.describeRoutine(ws, r)).join('\n') || '(nenhuma rotina)';
    if (sub === 'create') return `Rotina criada: ${this.describeRoutine(ws, this.createRoutine(ws, me, body))}`;
    const r = this.findRoutine(ws, body);
    if (sub === 'show') {
      return [this.describeRoutine(ws, r), `comando: ${r.command}`, r.preRun ? `pre-run: ${r.preRun}` : null, `disparos: ${r.fired}${r.count ? `/${r.count}` : ''}`, r.lastResult ? `último: ${r.lastResult}` : null]
        .filter(Boolean)
        .join('\n');
    }
    if (sub === 'enable' || sub === 'disable') {
      r.enabled = sub === 'enable';
      if (r.enabled) r.nextAt = nextFire(r.schedule);
      ws.changed();
      return this.describeRoutine(ws, r);
    }
    if (sub === 'run') {
      this.fireRoutine(ws, r, { manual: true });
      return `Rotina "${r.name}" disparada.`;
    }
    if (sub === 'delete') {
      ws.routines = ws.routines.filter((x) => x !== r);
      ws.changed();
      return `Rotina "${r.name}" removida.`;
    }
    if (sub === 'edit') {
      if (body.newName) r.name = body.newName;
      if (body.command) r.command = String(body.command).replace(/\\n/g, '\n');
      if (['every', 'daily', 'weekly', 'once'].some((k) => body[k])) {
        r.schedule = parseSchedule(body);
        r.fired = 0;
        r.nextAt = nextFire(r.schedule);
      }
      if (body.preRun !== undefined) r.preRun = body.preRun || null;
      ws.changed();
      return this.describeRoutine(ws, r);
    }
    fail('Uso: maestro routine list|show|create|edit|enable|disable|run|delete');
  }

  tickRoutines() {
    const now = Date.now();
    for (const ws of workspaces.loadedList()) {
      if (!ws.active) continue; // only read for the overview, not opened
      for (const r of ws.routines) {
        if (!r.enabled || !r.nextAt || r.nextAt > now) continue;
        if (now - r.nextAt < MISSED) this.fireRoutine(ws, r);
        else {
          r.nextAt = r.schedule.type === 'once' ? null : nextFire(r.schedule);
          r.enabled = Boolean(r.nextAt);
          r.lastResult = `${new Date().toLocaleString('pt-BR')}: pulado (o Maestro estava fechado na hora)`;
          ws.changed();
        }
      }
    }
  }

  async fireRoutine(ws, r, { manual = false } = {}) {
    if (!manual) {
      r.nextAt = r.schedule.type === 'once' ? null : nextFire(r.schedule);
      if (r.until && r.nextAt && r.nextAt > new Date(r.until).getTime()) r.nextAt = null;
    }
    const finish = (result) => {
      r.lastResult = `${new Date().toLocaleString('pt-BR')}: ${result}`;
      if (!r.nextAt && !manual) r.enabled = false;
      ws.changed();
    };
    try {
      let command = r.command;
      if (r.preRun) {
        const output = await runPreRun(r.preRun, ws, r);
        command = command.replace(/\{\{output\}\}/g, output.trim());
      }
      if (r.target.type === 'reminder') {
        this.notify({ title: `Lembrete · ${r.name}`, message: command, wsId: ws.id });
      } else {
        const node = ws.node(r.target.terminalId);
        if (!node) return finish('pulado (o agente não existe mais)');
        if (r.skipIfBusy && terminals.get(node.id)?.busy && !manual) return finish('pulado (agente ocupado)');
        await this.send(ws, node, { kind: 'routine', text: command, meta: { routine: r.name }, patience: 10 * 60_000 });
        if (r.notify) this.notify({ title: `Rotina · ${r.name}`, message: `Disparada em ${node.name}`, wsId: ws.id });
      }
      r.fired++;
      r.lastFiredAt = Date.now();
      if (r.count && r.fired >= r.count) r.nextAt = null;
      finish('disparada');
    } catch (e) {
      finish(`pulado (${e.message})`);
    }
  }

  debug(ctx) {
    return [
      `servidor: ok (pid ${process.pid})`,
      `você: ${ctx.node.name} (${ctx.node.id})`,
      `workspace: ${ctx.ws.name} (${ctx.ws.dir})`,
      `maestro: ${ctx.node.maestro ? 'sim' : 'não'}`,
    ].join('\n');
  }
}

function runPreRun(script, ws, r) {
  return new Promise((resolve, reject) => {
    exec(
      script,
      {
        cwd: ws.dir,
        timeout: 120_000,
        env: { ...process.env, MAESTRO_WORKSPACE_NAME: ws.name, MAESTRO_WORKSPACE_DIR: ws.dir, MAESTRO_ROUTINE_NAME: r.name },
      },
      (err, stdout) => (err ? reject(new Error(`pre-run falhou: ${err.message.split('\n')[0]}`)) : resolve(stdout)),
    );
  });
}
