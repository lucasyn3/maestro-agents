export interface Bootstrap {
  token?: string; // the computer's own window; a phone is known by its cookie instead
  phone?: boolean;
  paired?: boolean;
  computer?: string;
  platform: string;
  home: string;
  suggestedDir: string;
}

let boot: Bootstrap;

// This page came through the phone's door: the size of the terminals is the computer's business.
export const isPhone = () => Boolean(boot?.phone);

export async function bootstrap(): Promise<Bootstrap> {
  const res = await fetch('/api/bootstrap');
  if (!res.ok) throw new Error('Servidor do Maestro Agents indisponível');
  boot = await res.json();
  return boot;
}

const auth = (): Record<string, string> => (boot.token ? { 'x-maestro-token': boot.token } : {});

async function read<T>(res: Response): Promise<T> {
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json as T;
}

export const api = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
  read<T>(await fetch(`/api/ui${path}`, { method, headers: { 'content-type': 'application/json', ...auth() }, body: body === undefined ? undefined : JSON.stringify(body) }));

export const pair = async (code: string, name: string) =>
  read<{ ok: true }>(await fetch('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name }) }));

export interface Upload {
  file: string;
  name: string;
  size: number;
}

// Saves something that goes with a message in the project (server/uploads.mjs). What it is goes in the address:
// as the type of the request, some would be opened on the way.
export const uploadFile = async (wsId: string, file: Blob, name: string, type: string): Promise<Upload> =>
  read<Upload>(await fetch(`/api/ui/workspaces/${encodeURIComponent(wsId)}/uploads?${new URLSearchParams({ name, type })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...auth() }, body: file }));

export const transcribe = async (wsId: string, file: string, wav: Blob, lang: string) =>
  read<{ text: string }>(await fetch(`/api/ui/workspaces/${encodeURIComponent(wsId)}/uploads/${encodeURIComponent(file)}/words?lang=${lang}`, { method: 'POST', headers: { 'content-type': 'audio/wav', ...auth() }, body: wav }));
export const installVoice = () => api('POST', '/voice/install');

export const getBoot = () => boot;
const withToken = (path: string, download: boolean) => {
  const query = [boot.token && `token=${boot.token}`, download && 'download'].filter(Boolean).join('&');
  return query ? `${path}?${query}` : path;
};

export const uploadUrl = (wsId: string, file: string, download = false) => withToken(`/api/uploads/${encodeURIComponent(wsId)}/${encodeURIComponent(file)}`, download);
// A file an agent left in a category.
export const itemFileUrl = (wsId: string, item: string, index: number, download = false) => withToken(`/api/items/${encodeURIComponent(wsId)}/${item}/${index}`, download);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Message = { t: string; [key: string]: any };
type Handler = (msg: Message) => void;

const RETRY_MS = 1000;
const ANSWER_MS = 3000;

// One WebSocket carries the state of every project and each terminal stream; it reconnects on its own.
class Connection {
  private socket: WebSocket | null = null;
  private queue: string[] = [];
  private handlers = new Map<string, Set<Handler>>();
  private termHandlers = new Map<string, Set<Handler>>();
  // How many views on this page show each terminal: the stream stays attached while at least one does.
  private attached = new Map<string, number>();
  private wsId: string | null = null;
  private retry = 0;
  private silence = 0;
  // Size of each PTY as the server last reported it.
  readonly sizes = new Map<string, { cols: number; rows: number }>();
  open = false;
  started = false;

  connect() {
    this.started = true;
    window.clearTimeout(this.retry);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${proto}://${location.host}/ws${boot.token ? `?token=${boot.token}` : ''}`);
    this.socket = socket;
    socket.onopen = () => {
      this.open = true;
      if (this.wsId) socket.send(JSON.stringify({ t: 'ws:open', wsId: this.wsId }));
      for (const m of this.queue.splice(0)) socket.send(m);
      for (const id of this.attached.keys()) socket.send(JSON.stringify({ t: 'term:attach', id }));
      this.emit({ t: 'open' });
    };
    socket.onmessage = (ev) => {
      window.clearTimeout(this.silence);
      const msg: Message = JSON.parse(ev.data);
      if ((msg.t === 'term:replay' || msg.t === 'term:size') && msg.cols) this.sizes.set(msg.id, { cols: msg.cols, rows: msg.rows });
      if (msg.t.startsWith('term:') && msg.id) this.termHandlers.get(msg.id)?.forEach((h) => h(msg));
      this.emit(msg);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      window.clearTimeout(this.silence);
      if (this.open) this.emit({ t: 'close' });
      // Refused from the start: Maestro was restarted (there is a new token) or this phone was disconnected.
      const again = this.open ? Promise.resolve(null) : bootstrap().catch(() => null);
      this.open = false;
      void again.then((b) => {
        if (b?.phone && !b.paired) {
          this.started = false;
          return this.emit({ t: 'unpaired' });
        }
        this.retry = window.setTimeout(() => this.connect(), RETRY_MS);
      });
    };
  }

  // A phone that slept comes back to a connection that looks open but is long gone: ask, and if nobody
  // answers, start over.
  check() {
    if (!this.open) return this.connect();
    this.send({ t: 'ping' });
    window.clearTimeout(this.silence);
    this.silence = window.setTimeout(() => {
      this.socket?.close();
      this.socket = null;
      this.open = false;
      this.emit({ t: 'close' });
      this.connect();
    }, ANSWER_MS);
  }

  private emit(msg: Message) {
    this.handlers.get(msg.t)?.forEach((h) => h(msg));
  }

  send(msg: Message) {
    const raw = JSON.stringify(msg);
    if (this.open && this.socket) this.socket.send(raw);
    else this.queue.push(raw);
  }

  // Which project this page is looking at; null for none in particular.
  watch(id: string | null) {
    if (this.wsId === id) return;
    this.wsId = id;
    if (this.open) this.send(id ? { t: 'ws:open', wsId: id } : { t: 'ws:close' });
  }

  on(type: string, handler: Handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(handler);
    return () => void this.handlers.get(type)?.delete(handler);
  }

  // Starts (or joins) the stream of a terminal. Every call asks for a fresh replay, so a second view of the
  // same terminal starts from the current screen; views already showing it just redraw the same content.
  attach(id: string) {
    this.attached.set(id, (this.attached.get(id) ?? 0) + 1);
    if (this.open) this.send({ t: 'term:attach', id });
    return () => {
      const left = (this.attached.get(id) ?? 1) - 1;
      if (left > 0) return void this.attached.set(id, left);
      this.attached.delete(id);
      if (this.open) this.send({ t: 'term:detach', id });
    };
  }

  onTerm(id: string, handler: Handler) {
    if (!this.termHandlers.has(id)) this.termHandlers.set(id, new Set());
    this.termHandlers.get(id)!.add(handler);
    return () => void this.termHandlers.get(id)?.delete(handler);
  }
}

export const conn = new Connection();
