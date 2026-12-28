// New versions of Maestro itself. The person only sees that there is one and presses a button: here it is found and
// brought, and scripts/launch.mjs finishes the job once the program is closed (it opens again by itself).
// Two ways of having Maestro, two ways of updating it:
// - a folder cloned from GitHub: the new commits of its main branch;
// - the setup program: the one of the latest release, checked against the hash GitHub publishes for it.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, INSTALLED, MAESTRO_HOME, readJson, writeFileAtomic } from './config.mjs';

const RELEASES = 'https://api.github.com/repos/lucasyn3/maestro-agents/releases/latest';
const FIRST_MS = 10_000;
const EVERY_MS = 2 * 60 * 60_000;
const MAX_CHANGES = 12;
const MAX_SETUP = 400 * 1024 * 1024;

export class UpdateError extends Error {}

export const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

export class Updater extends EventEmitter {
  constructor({ root = APP_ROOT, installed = INSTALLED, home = MAESTRO_HOME, releases = RELEASES } = {}) {
    super();
    Object.assign(this, { root, installed, home, releases });
    this.version = readJson(path.join(root, 'package.json'), {}).version ?? '0.0.0';
    this.current = null; // { id, version, date }
    this.next = null; // { id, version, changes }
    this.state = 'none'; // none · available · working · ready (only opening again is missing) · failed
    this.problem = null;
    this.progress = null; // of the download, 0 to 1
    this.checkedAt = 0;
    this.busy = null;
  }

  status() {
    const { state, current, next, problem, progress, checkedAt } = this;
    return { state, current, next: next && { id: next.id, version: next.version, changes: next.changes }, problem, progress, checkedAt };
  }

  set(patch) {
    Object.assign(this, patch);
    this.emit('change');
  }

  watch() {
    const look = () => this.check().catch(() => {}); // without internet there is simply no news
    this.identify().then(() => this.emit('change'), () => {});
    setTimeout(look, FIRST_MS).unref();
    setInterval(look, EVERY_MS).unref();
  }

  git(...args) {
    return new Promise((resolve, reject) => {
      // It never stops to ask for a password: what cannot be reached is not offered.
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' };
      for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
      execFile('git', ['-c', 'core.quotepath=false', ...args], { cwd: this.root, env, timeout: 90_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
        error ? reject(Object.assign(new Error(stderr.trim() || error.message), { stderr })) : resolve(stdout.trim()),
      );
    });
  }

  // Which Maestro this is.
  async identify() {
    if (this.current) return this.current;
    let current = { id: this.version, version: this.version, date: null };
    if (!this.installed) {
      const [id, date] = (await this.git('log', '-1', '--format=%H %cs')).split(' ');
      current = { ...current, id, date };
    }
    return (this.current ??= current);
  }

  // Looks for a new version. One at a time; while one is being put in place, nothing else is looked for.
  check() {
    if (this.state === 'working' || this.state === 'ready') return Promise.resolve(this.status());
    this.busy ??= (async () => {
      try {
        await this.identify();
        const next = await (this.installed ? this.release() : this.commits());
        this.set({ next, state: next ? 'available' : 'none', problem: null, checkedAt: Date.now() });
        return this.status();
      } finally {
        this.busy = null;
      }
    })();
    return this.busy;
  }

  // Only a folder that follows main and has nothing of its own on top of it: anyone working on Maestro itself
  // brings the changes as they like.
  async commits() {
    if ((await this.git('rev-parse', '--show-prefix')) !== '') return null; // inside a repository of something else
    if ((await this.git('rev-parse', '--abbrev-ref', 'HEAD')) !== 'main') return null;
    await this.git('fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main');
    const [ahead, behind] = (await this.git('rev-list', '--left-right', '--count', 'HEAD...refs/remotes/origin/main')).split(/\s+/).map(Number);
    if (ahead || !behind) return null;
    const id = await this.git('rev-parse', 'refs/remotes/origin/main');
    const { version } = JSON.parse(await this.git('show', `${id}:package.json`));
    const changes = (await this.news(id)) ?? (await this.git('log', `--max-count=${MAX_CHANGES}`, '--no-merges', '--format=%s', `HEAD..${id}`)).split('\n').filter(Boolean);
    return { id, version, changes };
  }

  // What the versions after this one say about themselves; null when they say nothing, as between two versions.
  async news(id) {
    try {
      const list = JSON.parse(await this.git('show', `${id}:server/novidades.json`));
      const items = list.filter((n) => newer(n.version, this.version)).flatMap((n) => n.items.map(String));
      return items.length ? items.slice(0, MAX_CHANGES) : null;
    } catch {
      return null;
    }
  }

  async release() {
    const res = await fetch(this.releases, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Maestro-Agents' }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return null; // none was published yet
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const r = await res.json();
    const version = String(r.tag_name ?? '').replace(/^v/, '');
    const setup = (r.assets ?? []).find((a) => /Instalador.*\.exe$/i.test(a.name));
    const hash = /^sha256:([0-9a-f]{64})$/i.exec(setup?.digest ?? '')?.[1].toLowerCase();
    if (!hash || !newer(version, this.version)) return null;
    const changes = String(r.body ?? '')
      .split('\n')
      .map((l) => l.replace(/^\s*[-*#]+\s*/, '').trim())
      .filter(Boolean)
      .slice(0, MAX_CHANGES);
    return { id: version, version, changes, url: setup.browser_download_url, hash };
  }

  // Brings the new version. What is running goes on as it is until Maestro is closed.
  async start() {
    if (this.state === 'working' || this.state === 'ready') return this.status();
    await this.check(); // it may have been a while
    if (!this.next) return this.status();
    this.set({ state: 'working', problem: null, progress: null });
    try {
      await (this.installed ? this.download(this.next) : this.pull(this.next));
      this.set({ state: 'ready', progress: null });
    } catch (e) {
      console.warn(`Atualização: ${e.message}`);
      this.set({ state: 'failed', progress: null, problem: e instanceof UpdateError ? e.message : 'Não consegui baixar a atualização. Confira a internet e tente de novo.' });
    }
    return this.status();
  }

  async pull({ id }) {
    // "npm install" rewrites this list by itself, and that must not get in the way. Nobody edits it by hand.
    const touched = (await this.git('status', '--porcelain', '--untracked-files=no')).split('\n').map((l) => l.trim().replace(/^\S+\s+/, ''));
    if (touched.includes('package-lock.json') && !touched.includes('package.json')) await this.git('checkout', 'HEAD', '--', 'package-lock.json');
    try {
      await this.git('merge', '--ff-only', '--quiet', id);
    } catch (e) {
      if (!/would be overwritten/.test(e.stderr ?? '')) throw new UpdateError(`O Git não conseguiu trazer a versão nova: ${e.message}`);
      const files = e.stderr.split('\n').filter((l) => l.startsWith('\t')).map((l) => l.trim());
      throw new UpdateError(`Alguém mudou arquivos do próprio Maestro neste computador, e a atualização passaria por cima: ${files.slice(0, 5).join(', ')}. Nada foi alterado.`);
    }
  }

  async download({ version, url, hash }) {
    const dir = path.join(this.home, 'atualizacao');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `Maestro-Agents-Instalador-${version.replace(/[^\w.-]/g, '')}.exe`);
    const res = await fetch(url, { headers: { 'user-agent': 'Maestro-Agents' }, signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const sum = crypto.createHash('sha256');
    const out = await fs.promises.open(`${file}.part`, 'w');
    let size = 0;
    let told = 0;
    try {
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > MAX_SETUP) throw new Error('grande demais');
        sum.update(chunk);
        await out.writeFile(chunk);
        if (total && size / total - told >= 0.02) this.set({ progress: (told = size / total) });
      }
    } finally {
      await out.close();
    }
    if (sum.digest('hex') !== hash) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new UpdateError('O arquivo chegou diferente do que foi publicado, então não foi usado. Tente de novo.');
    }
    fs.renameSync(`${file}.part`, file);
    writeFileAtomic(path.join(dir, 'pronto.json'), JSON.stringify({ file, hash }));
  }
}

export const updater = new Updater();
