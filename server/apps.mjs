// The apps the agents can use (Canva, Google Drive…). The person connects them to their own Claude account, on
// Claude's site, and Claude Code finds them there: no password or key ever comes through Maestro. What Maestro does
// is open the right page, show what is connected and say, agent by agent, who may use each one.
import path from 'node:path';
import { MAESTRO_HOME, config, readJson, writeFileAtomic } from './config.mjs';
import { runClaude } from './claude-limits.mjs';

// `names`: how Claude Code calls it once connected. `ask`: from the start, every use needs the person's yes, for what
// spends money or changes the business. `about`: what to know before connecting.
export const APPS = [
  { id: 'canva', name: 'Canva', color: '#00a3ad', does: 'Criar e ajustar artes, posts e apresentações', url: 'https://mcp.canva.com/mcp', names: ['claude.ai Canva'], about: 'Algumas funções pedem um plano pago do Canva.' },
  { id: 'drive', name: 'Google Drive', color: '#2f8f5b', does: 'Achar, ler e criar arquivos do seu Drive', url: 'https://drivemcp.googleapis.com/mcp/v1', names: ['claude.ai Google Drive'], about: 'Ele passa a poder ler o que está no seu Drive.' },
  { id: 'elevenlabs', name: 'ElevenLabs', color: '#7a5cd6', does: 'Criar vozes, narrações e áudios', url: 'https://api.elevenlabs.io/v1/mcp', names: ['claude.ai ElevenLabs'], ask: true, about: 'Cada áudio gasta créditos da sua conta do ElevenLabs. O plano grátis não permite uso comercial.' },
  { id: 'bling', name: 'Bling', color: '#3f7d2a', does: 'Ver produtos, estoque, pedidos e clientes', url: 'https://mcp.bling.com.br/mcp', names: ['claude.ai Bling MCP', 'claude.ai Bling'], ask: true, about: 'Ele pode mudar dados da sua loja, por isso cada uso pede a sua confirmação.' },
  { id: 'tripo', name: 'Tripo', color: '#b98500', does: 'Criar modelos 3D a partir de texto ou desenho', url: 'https://msapi.tripo3d.ai/mcp', names: ['claude.ai Tripo', 'claude.ai tripo', 'tripo'], ask: true, about: 'Cada modelo gasta créditos da sua conta do Tripo. Na página do Claude, confira o endereço, deixe Client ID e Client Secret vazios e confirme.' },
];

const FILE = path.join(MAESTRO_HOME, 'aplicativos.json');
const FRESH = 20_000;
const MANAGE = 'https://claude.ai/customize/connectors';
const BUILT_IN = ['claude.ai Claude Docs']; // comes with Claude Code, there is nothing to connect

let known = readJson(FILE, null); // { at, servers: [{ name, url, state }] }
let looking = null;

const plainUrl = (url) => String(url ?? '').split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase();

// What `claude mcp list` prints, one per line: "claude.ai Canva: https://mcp.canva.com/mcp - ✔ Connected". For a program
// of this computer the middle is its command, which may carry a key: it goes no further than here.
export function readServers(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^(\S.*?): (.*?) - ([✔✓!✘✗⏸⊘]|Not checked)/.exec(line);
    if (!m || BUILT_IN.includes(m[1])) continue;
    const url = /^https?:\/\/\S+/.exec(m[2])?.[0];
    out.push({ name: m[1], url: url ? plainUrl(url) : null, state: /[✔✓]/.test(m[3]) ? 'on' : m[3] === '!' ? 'login' : m[3] === 'Not checked' ? 'local' : 'off' });
  }
  return out;
}

// The page of Claude where the app is connected, out of what `claude mcp add --web` says.
export function readLink(text) {
  const link = /https:\/\/claude\.ai\/\S+/.exec(String(text ?? ''))?.[0] ?? null;
  return { link, already: !link && /already connected|needs no sign-in/i.test(String(text ?? '')) };
}

// Asks Claude Code what is connected. It takes some seconds, so whoever comes meanwhile waits for the same answer.
export function lookAtApps({ force = false } = {}) {
  if (!force && known && Date.now() - known.at < FRESH) return Promise.resolve();
  looking ??= runClaude(['mcp', 'list'])
    .then((out) => {
      if (out === null) throw new Error('Os aplicativos funcionam com o Claude Code, e ele não está instalado neste computador.');
      if (!/MCP server/i.test(out)) throw new Error('O Claude Code não respondeu. Confira se ele abre e se você entrou na sua conta.');
      known = { at: Date.now(), servers: readServers(out) };
      writeFileAtomic(FILE, JSON.stringify(known, null, 2));
    })
    .finally(() => (looking = null));
  return looking;
}

const matches = (app, s) => s.url === plainUrl(app.url) || app.names.includes(s.name);
const wantsAsk = (key, fallback = false) => config.settings.appsAsk?.[key] ?? fallback;

export function describeApps() {
  const servers = known?.servers ?? [];
  const order = ['on', 'login', 'local', 'off'];
  const best = (list) => [...list].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))[0];
  const listed = APPS.map(({ url, names, ask, ...app }) => {
    const s = best(servers.filter((x) => matches({ url, names }, x)));
    return { ...app, key: app.id, state: s?.state ?? 'none', ask: wantsAsk(app.id, ask) };
  });
  const others = servers
    .filter((s) => !APPS.some((app) => matches(app, s)))
    .map((s) => ({ id: s.name, key: s.name, name: s.name.replace(/^claude\.ai /, ''), color: '#6f6a60', does: s.url ? 'Ligado na sua conta do Claude ou no Claude Code' : 'Programa deste computador, ligado no Claude Code', about: null, state: s.state, ask: wantsAsk(s.name) }));
  return { at: known?.at ?? null, apps: listed, others };
}

async function pageFor(name, url) {
  const out = await runClaude(['mcp', 'add', '--web', name, url]);
  if (out === null) throw new Error('Os aplicativos funcionam com o Claude Code, e ele não está instalado neste computador.');
  const { link, already } = readLink(out);
  if (!link && !already) throw new Error('O Claude Code não conseguiu abrir a página para conectar. Atualize o Claude Code e confira se você entrou com uma conta paga do Claude.');
  return link;
}

export async function connectApp(id) {
  const app = APPS.find((a) => a.id === id);
  if (!app) throw new Error('Aplicativo desconhecido.');
  const link = await pageFor(app.name.replace(/\s+/g, '-'), app.url);
  // Already in the account but not working: the person goes to the page of what is connected, to enter again.
  const on = describeApps().apps.find((a) => a.id === id).state === 'on';
  return { link: link ?? (on ? null : MANAGE) };
}

// Any other one, by its address. Both go into a command line, so only what an address and a name need gets through.
export async function connectOther(name, url) {
  const called = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!called) throw new Error('Dê um nome ao aplicativo, com letras ou números.');
  const address = String(url ?? '').trim();
  let host = '';
  try {
    const u = new URL(address);
    if (u.protocol === 'https:' && !u.username && !u.password) host = u.hostname;
  } catch {}
  if (!host.includes('.') || address.length > 500 || !/^https:\/\/[\w\-.~:/?=&]+$/i.test(address)) throw new Error('Cole o endereço MCP do aplicativo. Ele começa com https:// e está na página de ajuda do próprio aplicativo.');
  return { link: (await pageFor(called, address)) ?? MANAGE };
}

export function askForApp(key, on) {
  config.settings.appsAsk = { ...config.settings.appsAsk, [String(key).slice(0, 200)]: Boolean(on) };
  config.save();
}

// Every name an app may go by in Claude Code: the key is the id of one of the list above, or the name itself.
function namesOf(key) {
  const app = APPS.find((a) => a.id === key);
  if (!app) return [key];
  return [...new Set([...app.names, ...(known?.servers ?? []).filter((s) => matches(app, s)).map((s) => s.name)])];
}
const rule = (name) => `mcp__${name.replace(/[^a-zA-Z0-9_-]/g, '_')}__*`;

// The rules an agent opens with: the apps it may not use, and those that need a yes every time.
export function appRules(node) {
  const off = Array.isArray(node.appsOff) ? node.appsOff : [];
  const asks = [...new Set([...APPS.filter((a) => a.ask).map((a) => a.id), ...Object.keys(config.settings.appsAsk ?? {})])].filter((key) => !off.includes(key) && wantsAsk(key, APPS.find((a) => a.id === key)?.ask));
  const rules = (keys) => [...new Set(keys.flatMap(namesOf).map(rule))].sort();
  return { deny: rules(off), ask: rules(asks) };
}
