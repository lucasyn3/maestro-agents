// Opens Maestro ("npm start" and "Maestro Agents.cmd"). On Windows that is the program, made first when it is
// missing or older than its source.
// The program itself calls this with --exit-on-stdin-close: then it installs the dependencies when they are
// missing or an update changed them, rebuilds the interface when its sources are newer than the build, and runs
// the server in this same process, closing it cleanly when stdin closes. The other systems have no program: there
// the same is done and the browser opens (not with --no-open).
// To update (server/update.mjs), the program calls it with --after <its process> and closes: this waits for it to be
// gone, because Windows does not let an open program be replaced, puts the new one in place and opens it.
import { exec, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.MAESTRO_PORT || 4317;
const URL = `http://127.0.0.1:${PORT}`;
const OPEN = !process.argv.includes('--no-open');
const DESKTOP = process.argv.includes('--exit-on-stdin-close');
const AFTER = Number(process.argv[process.argv.indexOf('--after') + 1]) || 0;
const UPDATING = process.argv.includes('--after');
const PROGRAM = path.join(ROOT, 'Maestro Agents.exe');
process.chdir(ROOT);

function isRunning() {
  return new Promise((resolve) => {
    const req = http.get(URL, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function openBrowser() {
  const cmd = process.platform === 'darwin' ? `open "${URL}"` : `xdg-open "${URL}"`;
  exec(cmd, () => {});
}

function run(cmd) {
  console.log(`> ${cmd}`);
  const r = spawnSync(cmd, { stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error(`\nFalhou: ${cmd}`);
    process.exit(1);
  }
}

function newestMtime(p) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let max = 0;
  for (const name of fs.readdirSync(p)) max = Math.max(max, newestMtime(path.join(p, name)));
  return max;
}

// What npm last installed is not what package-lock.json asks for, as after updating Maestro.
function dependenciesChanged() {
  const packagesOf = (file) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).packages;
    } catch {
      return null;
    }
  };
  const wanted = packagesOf('package-lock.json');
  const installed = packagesOf('node_modules/.package-lock.json');
  if (!wanted || !installed) return !installed;
  return Object.entries(wanted).some(([name, p]) => {
    if (!name || p.link) return false; // Maestro itself
    if (!installed[name]) return !p.optional && !p.devOptional && !p.peer; // e.g. made for another system
    return installed[name].version !== p.version;
  });
}

async function gone(pid) {
  for (let i = 0; pid && i < 150; i++) {
    try {
      process.kill(pid, 0); // only asks whether it is there
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

// The setup program downloaded by the update, if it is still the one that was checked. It opens Maestro at the end.
function setupReady() {
  const dir = path.join(process.env.MAESTRO_HOME || path.join(os.homedir(), '.maestro-agents'), 'atualizacao');
  try {
    const { file, hash } = JSON.parse(fs.readFileSync(path.join(dir, 'pronto.json'), 'utf8'));
    fs.rmSync(path.join(dir, 'pronto.json')); // one try: if it fails, Maestro opens as it was
    if (path.dirname(path.resolve(file)) !== path.resolve(dir)) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === hash ? file : null;
  } catch {
    return null;
  }
}

if (UPDATING) {
  await gone(AFTER);
  const setup = setupReady();
  if (setup) {
    spawn(setup, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref();
    process.exit(0);
  }
}

if (process.platform === 'win32' && OPEN) {
  if (newestMtime(path.join(ROOT, 'desktop', 'MaestroAgents.cs')) > newestMtime(PROGRAM)) {
    // An update keeps the shortcut as it is: it already opens this program.
    const made = UPDATING
      ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'desktop', 'build.ps1'), '-Out', PROGRAM], { stdio: 'inherit', windowsHide: true }).status === 0
      : spawnSync('npm run atalho', { stdio: 'inherit', shell: true }).status === 0;
    if (!made && !fs.existsSync(PROGRAM)) {
      console.error('\nNão consegui gerar o programa do Maestro.');
      process.exit(1);
    }
  }
  spawn(PROGRAM, [], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref();
  process.exit(0);
}

if (await isRunning()) {
  console.log(`O Maestro Agents já está rodando em ${URL}.`);
  if (OPEN) openBrowser();
  process.exit(0);
}

// Installed by the setup program, everything is already in place and there is nothing to build from.
const SOURCE = fs.existsSync(path.join(ROOT, 'web', 'src'));
if (SOURCE && dependenciesChanged()) run('npm install');

const builtAt = newestMtime(path.join(ROOT, 'web', 'dist', 'index.html'));
const sources = ['web/src', 'web/public', 'web/index.html', 'vite.config.mjs'].map((p) => newestMtime(path.join(ROOT, p)));
if (SOURCE && (!builtAt || Math.max(...sources) > builtAt)) run('npm run build');

if (!DESKTOP) console.log('Feche esta janela para encerrar o Maestro Agents.\n');
await import('../server/index.mjs');
if (OPEN) setTimeout(openBrowser, 1000);

if (DESKTOP) {
  // The server's SIGTERM handler saves the canvases and stops the terminals; on Windows a real signal
  // would kill the process without running it, so the handler is invoked directly.
  const stop = () => process.emit('SIGTERM', 'SIGTERM');
  process.stdin.on('end', stop);
  process.stdin.on('error', stop);
  process.stdin.resume();
}
