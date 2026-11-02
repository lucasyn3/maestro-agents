#!/usr/bin/env node
// `maestro`: the command agents run inside their terminals to talk to each other through the canvas.
// It has no dependencies on purpose; it only forwards the command to the local server.
import http from 'node:http';

const HELP = `maestro — conversa entre agentes no canvas do Maestro Agents

Comunicação
  maestro list                                   quem é você, agentes, notas e portais conectados
  maestro ask "Agente" "prompt" [--timeout s]    envia um prompt e espera a resposta (padrão 600s)
  maestro ask --batch '{"A":"...","B":"..."}'    pergunta a vários em paralelo
  maestro ask "Agente" --raw "2\\n"               envia teclas cruas (\\n \\t \\e \\xNN)
  maestro check "Agente"                         lê a tela atual do agente

Notas
  maestro note create ["conteúdo"] [--name "Nome"]
  maestro note read "Nota" [linha] [quantidade]
  maestro note write "Nota" "conteúdo"           (use - para ler do stdin)
  maestro note edit "Nota" "antigo" "novo"
  maestro note delete "Nota"

Portais
  maestro portal create URL ["Nome"] [--size LxA]
  maestro portal info "Portal"
  maestro portal navigate "Portal" URL
  maestro portal close "Portal"

Modo Maestro (equipe)
  maestro recruit "Codinome" [--preset P] [--role R] [--dir D] [--command C]
  maestro dismiss "Nome"
  maestro connect "A" "B"
  maestro preset list
  maestro role list | show "N" | create "N" "prompt" [--scope current|global] [--color #hex]
  maestro role edit "N" "antigo" "novo" | write "N" "prompt" | assign "Recruta" "Papel"|--none | delete "N"
  maestro notify "mensagem"
  maestro routine list | show "N" | run "N" | enable "N" | disable "N" | delete "N"
  maestro routine create "N" --command "..." (--every 30m | --daily 09:00 | --weekly mon,wed@09:00 | --once "AAAA-MM-DD HH:MM")
                 [--terminal "Nome" | --reminder] [--count N] [--until AAAA-MM-DD] [--pre-run "script"]
                 [--no-skip-if-busy] [--no-notify] [--disabled]
  maestro routine edit "N" [--name "Novo"] [--command ...] [agendamento] [--pre-run ...]

Diagnóstico
  maestro debug`;

const BOOLEAN_FLAGS = new Set(['reminder', 'no-skip-if-busy', 'no-notify', 'disabled', 'none', 'help']);

function parse(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) flags[key] = a.slice(eq + 1);
      else if (BOOLEAN_FLAGS.has(key)) flags[key] = true;
      else flags[key] = argv[++i] ?? '';
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data));
  });
}

function call(cmd, body) {
  const base = process.env.MAESTRO_URL;
  const token = process.env.MAESTRO_TOKEN;
  if (!base || !token) {
    return Promise.reject(new Error('Este comando só funciona dentro de um terminal do Maestro Agents (MAESTRO_URL/MAESTRO_TOKEN ausentes).'));
  }
  const url = new URL(`/api/cli/${cmd}`, base);
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        method: 'POST',
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let json;
          try {
            json = JSON.parse(data);
          } catch {
            return reject(new Error(`Resposta inválida do servidor (HTTP ${res.statusCode})`));
          }
          if (res.statusCode >= 400) reject(new Error(json.error ?? `HTTP ${res.statusCode}`));
          else resolve(json.text ?? '');
        });
      },
    );
    req.on('error', (e) =>
      reject(new Error(`Não consegui falar com o Maestro Agents em ${base} (${e.code ?? e.message}). O app está aberto?`)),
    );
    req.end(payload);
  });
}

function routineBody(sub, pos, flags) {
  return {
    sub,
    name: pos[2],
    id: flags.id,
    newName: sub === 'edit' ? flags.name : undefined,
    command: flags.command,
    every: flags.every,
    daily: flags.daily,
    weekly: flags.weekly,
    once: flags.once,
    terminal: flags.terminal,
    reminder: flags.reminder,
    count: flags.count,
    until: flags.until,
    preRun: flags['pre-run'],
    skipIfBusy: flags['no-skip-if-busy'] ? false : undefined,
    notify: flags['no-notify'] ? false : undefined,
    disabled: flags.disabled,
  };
}

async function main() {
  const { pos, flags } = parse(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd || cmd === 'help' || flags.help) {
    console.log(HELP);
    return;
  }
  let body;
  switch (cmd) {
    case 'list':
    case 'debug':
      body = {};
      break;
    case 'ask':
      body = { name: pos[1], prompt: pos.slice(2).join(' '), batch: flags.batch, raw: flags.raw, timeout: flags.timeout };
      break;
    case 'check':
    case 'dismiss':
      body = { name: pos[1] };
      break;
    case 'note': {
      const sub = pos[1];
      if (sub === 'create') body = { sub, content: pos[2] ?? '', name: flags.name };
      else if (sub === 'read') body = { sub, name: pos[2], start: pos[3], count: pos[4] };
      else if (sub === 'write') body = { sub, name: pos[2], content: pos[3] === '-' ? await readStdin() : pos[3] ?? '' };
      else if (sub === 'edit') body = { sub, name: pos[2], old: pos[3], new: pos[4] ?? '' };
      else body = { sub, name: pos[2] };
      break;
    }
    case 'recruit':
      body = { name: pos[1], preset: flags.preset, role: flags.role, command: flags.command, dir: flags.dir };
      break;
    case 'connect':
      body = { from: pos[1], to: pos[2] };
      break;
    case 'role': {
      const sub = pos[1] ?? 'list';
      if (sub === 'create' || sub === 'write') body = { sub, name: pos[2], prompt: pos[3], scope: flags.scope, color: flags.color };
      else if (sub === 'edit') body = { sub, name: pos[2], old: pos[3], new: pos[4], scope: flags.scope };
      else if (sub === 'assign') body = { sub, name: pos[2], role: pos[3], none: flags.none };
      else body = { sub, name: pos[2] };
      break;
    }
    case 'preset':
      body = { sub: pos[1] ?? 'list' };
      break;
    case 'notify':
      body = { message: pos.slice(1).join(' ') };
      break;
    case 'routine':
      body = routineBody(pos[1] ?? 'list', pos, flags);
      break;
    case 'portal': {
      const sub = pos[1];
      if (sub === 'create') body = { sub, url: pos[2], name: pos[3], size: flags.size };
      else if (sub === 'navigate') body = { sub, name: pos[2], url: pos[3] };
      else body = { sub, name: pos[2], url: flags.url };
      break;
    }
    default:
      throw new Error(`Comando desconhecido: ${cmd}. Rode \`maestro help\`.`);
  }
  const text = await call(cmd, body);
  if (text) console.log(text);
}

main().catch((e) => {
  console.error(`maestro: ${e.message}`);
  process.exit(1);
});
