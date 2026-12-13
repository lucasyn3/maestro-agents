export interface Bootstrap {
  token: string;
  platform: string;
  home: string;
  suggestedDir: string;
}

let boot: Bootstrap;

export async function bootstrap(): Promise<Bootstrap> {
  const res = await fetch('/api/bootstrap');
  if (!res.ok) throw new Error('Servidor do Maestro Agents indisponível');
  boot = await res.json();
  return boot;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/ui${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-maestro-token': boot.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json as T;
}

export interface Upload {
  file: string;
  path: string;
  size: number;
}

// Saves a pasted or dropped image in the workspace (server/uploads.mjs).
export async function uploadImage(wsId: string, image: Blob): Promise<Upload> {
  const res = await fetch(`/api/ui/workspaces/${encodeURIComponent(wsId)}/uploads`, {
    method: 'POST',
    headers: { 'content-type': image.type, 'x-maestro-token': boot.token },
    body: image,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json as Upload;
}

export function uploadUrl(wsId: string, file: string): string {
  return `/api/uploads/${encodeURIComponent(wsId)}/${encodeURIComponent(file)}?token=${boot.token}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Message = { t: string; [key: string]: any };
type Handler = (msg: Message) => void;

// One WebSocket carries the canvas snapshots and every terminal stream; it reconnects on its own.
class Connection {
  private socket: WebSocket | null = null;
  private queue: string[] = [];
  private handlers = new Map<string, Set<Handler>>();
  private termHandlers = new Map<string, Set<Handler>>();
  // How many views on this page show each terminal: the stream stays attached while at least one does.
  private attached = new Map<string, number>();
  private wsId: string | null = null;
  // Size of each PTY as the server last reported it.
  readonly sizes = new Map<string, { cols: number; rows: number }>();
  open = false;

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${proto}://${location.host}/ws?token=${boot.token}`);
    this.socket = socket;
    socket.onopen = () => {
      this.open = true;
      if (this.wsId) socket.send(JSON.stringify({ t: 'ws:open', wsId: this.wsId }));
      for (const m of this.queue.splice(0)) socket.send(m);
      for (const id of this.attached.keys()) socket.send(JSON.stringify({ t: 'term:attach', id }));
      this.emit({ t: 'open' });
    };
    socket.onmessage = (ev) => {
      const msg: Message = JSON.parse(ev.data);
      if ((msg.t === 'term:replay' || msg.t === 'term:size') && msg.cols) this.sizes.set(msg.id, { cols: msg.cols, rows: msg.rows });
      if (msg.t.startsWith('term:') && msg.id) this.termHandlers.get(msg.id)?.forEach((h) => h(msg));
      this.emit(msg);
    };
    socket.onclose = () => {
      const wasOpen = this.open;
      this.open = false;
      if (wasOpen) this.emit({ t: 'close' });
      setTimeout(() => this.connect(), 1000);
    };
  }

  private emit(msg: Message) {
    this.handlers.get(msg.t)?.forEach((h) => h(msg));
  }

  send(msg: Message) {
    const raw = JSON.stringify(msg);
    if (this.open && this.socket) this.socket.send(raw);
    else this.queue.push(raw);
  }

  openWorkspace(id: string) {
    this.wsId = id;
    if (this.open) this.send({ t: 'ws:open', wsId: id });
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
