// Access from a phone on the same network. Maestro starts programs on this computer, so this second door is
// closed until the user opens it, and then only lets in phones that were paired with a code shown here.
//
// The door is its own HTTP server, on its own port. It answers only to this computer's own addresses, only
// to private networks, and only the pages of the interface itself. A paired phone holds a random secret in a
// cookie that scripts cannot read; here we keep just its hash, so the device list is useless if copied.
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { MAESTRO_HOME, PORT, newId, readState, writeFileAtomic } from './config.mjs';

export const PHONE_PORT = Number(process.env.MAESTRO_PHONE_PORT) || PORT + 10;

const FILE = path.join(MAESTRO_HOME, 'celular.json');
const COOKIE = 'maestro_celular';
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // without the ones people mix up
const CODE_MS = 5 * 60_000;
const CODE_TRIES = 8;

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

function sameHash(a, b) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const plainIp = (ip) => String(ip ?? '').replace(/^::ffff:/i, '');

// Home and office networks, this computer itself, and Tailscale (100.64.0.0/10).
function isPrivate(address) {
  const ip = plainIp(address);
  if (ip === '::1' || /^127\./.test(ip)) return true;
  if (/^(10|192\.168|169\.254)\./.test(ip)) return true;
  const m = /^(\d+)\.(\d+)\./.exec(ip);
  if (m) return (+m[1] === 172 && +m[2] >= 16 && +m[2] <= 31) || (+m[1] === 100 && +m[2] >= 64 && +m[2] <= 127);
  return /^(fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):/i.test(ip);
}

const VIRTUAL = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|bluetooth/i;

// The address this computer uses to go out. Connecting a UDP socket picks it without sending anything.
function mainAddress() {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const finish = (ip) => {
      try {
        socket.close();
      } catch {}
      resolve(ip);
    };
    socket.on('error', () => finish(null));
    socket.connect(53, '192.0.2.1', () => finish(socket.address().address));
  });
}

class Phone extends EventEmitter {
  constructor() {
    super();
    const data = readState(FILE, {});
    this.enabled = Boolean(data.enabled);
    this.devices = data.devices ?? [];
    this.code = null; // { value, expiresAt, tries }
    this.problem = null;
    this.savedAt = 0;
  }

  save() {
    this.savedAt = Date.now();
    writeFileAtomic(FILE, JSON.stringify({ enabled: this.enabled, devices: this.devices }, null, 2));
  }

  // [{ ip, kind: 'rede' | 'tailscale' }], the most likely one first.
  async addresses() {
    const main = await mainAddress();
    const out = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || a.internal || !isPrivate(a.address) || /^169\.254\./.test(a.address)) continue;
        const tailscale = /^100\./.test(a.address);
        out.push({ ip: a.address, kind: tailscale ? 'tailscale' : 'rede', rank: a.address === main ? 0 : tailscale ? 1 : VIRTUAL.test(name) ? 9 : 2 });
      }
    }
    return out
      .sort((a, b) => a.rank - b.rank)
      .filter((a) => a.rank < 9 || out.length === 1)
      .map(({ ip, kind }) => ({ ip, kind }));
  }

  async describe() {
    const addresses = await this.addresses();
    return {
      enabled: this.enabled,
      problem: this.problem,
      port: PHONE_PORT,
      addresses: addresses.map((a) => ({ ...a, url: `http://${a.ip}:${PHONE_PORT}` })),
      code: this.enabled && this.code && this.code.expiresAt > Date.now() ? { value: this.code.value, expiresAt: this.code.expiresAt } : null,
      devices: this.devices.map(({ id, name, createdAt, lastSeenAt }) => ({ id, name, createdAt, lastSeenAt })),
    };
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    this.code = null;
    this.emit('enabled', this.enabled); // before saving: a full disk must not keep the door open
    this.save();
  }

  newCode() {
    const bytes = crypto.randomBytes(8);
    this.code = { value: [...bytes].map((b) => LETTERS[b % LETTERS.length]).join(''), expiresAt: Date.now() + CODE_MS, tries: 0 };
    return this.code;
  }

  // Trades the code for a cookie. The code works once.
  pair(given, name) {
    const code = this.code;
    if (!code || code.expiresAt < Date.now()) throw new Error('Esse código venceu. Peça outro no computador.');
    code.tries++;
    const clean = String(given ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!sameHash(sha256(clean), sha256(code.value))) {
      if (code.tries >= CODE_TRIES) this.code = null;
      throw new Error('Código errado. Confira no computador.');
    }
    this.code = null;
    const secret = crypto.randomBytes(32).toString('hex');
    const device = { id: newId('cel-'), name: String(name || 'Celular').replace(/\s+/g, ' ').trim().slice(0, 40), hash: sha256(secret), createdAt: Date.now(), lastSeenAt: Date.now() };
    this.devices.push(device);
    try {
      this.save();
    } catch (e) {
      this.devices.pop();
      throw e;
    }
    this.emit('paired', device);
    return `${COOKIE}=${device.id}.${secret}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict`;
  }

  // The paired phone behind a request, or null.
  device(req) {
    const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie ?? '');
    const device = cookie && this.devices.find((d) => d.id === cookie[1]);
    if (!device || !sameHash(device.hash, sha256(cookie[2]))) return null;
    device.lastSeenAt = Date.now();
    if (Date.now() - this.savedAt > 10 * 60_000) {
      try {
        this.save();
      } catch {} // only the time of the last visit
    }
    return device;
  }

  revoke(id) {
    this.devices = this.devices.filter((d) => d.id !== id);
    this.emit('revoked', id); // before saving, for the same reason
    this.save();
  }

  // Refuses anything that did not come straight from a private network to one of this computer's addresses:
  // a page on the internet cannot reach the door through the phone's browser (DNS rebinding), and no other
  // site can make requests in the phone's name.
  allows(req) {
    if (!isPrivate(req.socket.remoteAddress)) return false;
    const host = String(req.headers.host ?? '').toLowerCase();
    const m = /^(\d+\.\d+\.\d+\.\d+|[a-z0-9-]+(?:\.local)?):(\d+)$/.exec(host);
    if (!m || Number(m[2]) !== PHONE_PORT) return false;
    const mine = new Set(['127.0.0.1', 'localhost', os.hostname().toLowerCase(), `${os.hostname().toLowerCase()}.local`]);
    for (const list of Object.values(os.networkInterfaces())) for (const a of list ?? []) mine.add(a.address);
    if (!mine.has(m[1])) return false;
    const origin = req.headers.origin;
    return !origin || origin.toLowerCase() === `http://${host}`;
  }
}

export const phone = new Phone();
