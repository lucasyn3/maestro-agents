// Opens Maestro ("npm start" and "Maestro Agents.cmd"). On Windows that is the program, made first when it is
// missing or older than its source.
// The program itself calls this with --exit-on-stdin-close: then it installs the dependencies when they are
// missing or an update changed them, rebuilds the interface when its sources are newer than the build, and runs
// the server in this same process, closing it cleanly when stdin closes. The other systems have no program: there
// the same is done and the browser opens (not with --no-open).
import { exec, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.MAESTRO_PORT || 4317;
const URL = `http://127.0.0.1:${PORT}`;
const OPEN = !process.argv.includes('--no-open');
const DESKTOP = process.argv.includes('--exit-on-stdin-close');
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

if (process.platform === 'win32' && OPEN) {
  if (newestMtime(path.join(ROOT, 'desktop', 'MaestroAgents.cs')) > newestMtime(PROGRAM)) {
    const made = spawnSync('npm run atalho', { stdio: 'inherit', shell: true }).status === 0;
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
