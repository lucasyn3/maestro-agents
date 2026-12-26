// Turns speech into text on this computer, so that a voice message, a song or a video can be read by agents that
// only take text and images. It uses whisper.cpp, downloaded once when the person asks for it and checked
// against the fingerprints below; no audio ever leaves the machine.
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import { IS_WIN, MAESTRO_HOME, plainError } from './config.mjs';
import { findOnPath } from './agents/command.mjs';

const DIR = path.join(MAESTRO_HOME, 'voz');
const MODEL = {
  file: 'ggml-small-q5_1.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin',
  size: 190085487,
  sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
};
const PROGRAM = {
  file: 'whisper-bin-x64.zip',
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
  size: 9168428,
  sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
};
const PROGRAM_DIR = path.join(DIR, 'whisper-b5907');
const TOO_LONG = 40 * 60_000;

function findProgram() {
  if (process.env.MAESTRO_WHISPER) return process.env.MAESTRO_WHISPER;
  if (IS_WIN) {
    const found = [path.join(PROGRAM_DIR, 'Release', 'whisper-cli.exe'), path.join(PROGRAM_DIR, 'whisper-cli.exe')].find((f) => fs.existsSync(f));
    if (found) return found;
  }
  return findOnPath('whisper-cli');
}

async function download({ url, file, sha256 }, onBytes) {
  const target = path.join(DIR, file);
  if (fs.existsSync(target)) return target;
  const part = `${target}.parte`;
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`O servidor respondeu ${res.status}`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      onBytes(chunk.length);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((resolve, reject) => (out.on('error', reject), out.end(resolve)));
    if (hash.digest('hex') !== sha256) throw new Error('O arquivo baixado não confere com o original');
    fs.renameSync(part, target);
  } finally {
    out.destroy();
    fs.rmSync(part, { force: true });
  }
  return target;
}

class Voice extends EventEmitter {
  constructor() {
    super();
    this.progress = null; // 0 to 1 while downloading
    this.problem = null;
    this.last = Promise.resolve();
  }

  status() {
    const program = findProgram();
    return {
      ready: Boolean(program) && (Boolean(process.env.MAESTRO_WHISPER) || fs.existsSync(path.join(DIR, MODEL.file))),
      possible: Boolean(program) || (IS_WIN && process.arch === 'x64'),
      progress: this.progress,
      problem: this.problem,
      megabytes: Math.round((MODEL.size + (program ? 0 : PROGRAM.size)) / 1e6),
    };
  }

  async install() {
    if (this.progress !== null || this.status().ready) return;
    this.problem = null;
    const needsProgram = !findProgram();
    const total = MODEL.size + (needsProgram ? PROGRAM.size : 0);
    let got = 0;
    let told = 0;
    const tell = (progress) => {
      this.progress = progress;
      this.emit('change');
    };
    const onBytes = (n) => {
      got += n;
      if (got / total - told < 0.01) return;
      told = got / total;
      tell(Math.min(0.99, told));
    };
    tell(0);
    try {
      fs.mkdirSync(DIR, { recursive: true });
      const { bavail, bsize } = fs.statfsSync(DIR);
      if (bavail * bsize < total * 1.5) throw Object.assign(new Error(), { code: 'ENOSPC' });
      if (needsProgram) {
        const zip = await download(PROGRAM, onBytes);
        fs.mkdirSync(PROGRAM_DIR, { recursive: true });
        await promisify(execFile)(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', PROGRAM_DIR], { windowsHide: true });
        fs.rmSync(zip, { force: true });
        if (!findProgram()) throw new Error('O programa de transcrição veio incompleto');
      }
      await download(MODEL, onBytes);
    } catch (e) {
      this.problem = e.code === 'ENOSPC' ? plainError(e) : `Não consegui baixar a transcrição (${e.cause?.code ?? e.message}). Confira a internet e tente de novo.`;
    }
    tell(null);
  }

  // `wav`: 16 kHz, one channel (the interface converts whatever was sent). One at a time: each uses half the
  // processor.
  transcribe(wav, lang = 'auto') {
    const job = this.last.then(() => this.run(wav, lang));
    this.last = job.catch(() => {});
    return job;
  }

  async run(wav, lang) {
    if (!this.status().ready) throw new Error('A transcrição ainda não foi ativada.');
    const file = path.join(os.tmpdir(), `maestro-voz-${crypto.randomBytes(6).toString('hex')}.wav`);
    fs.writeFileSync(file, wav);
    try {
      const args = ['-m', path.join(DIR, MODEL.file), '-f', file, '-l', /^(auto|[a-z]{2})$/.test(lang) ? lang : 'auto', '-nt', '-np', '-t', String(Math.max(2, Math.floor(os.cpus().length / 2)))];
      const text = await new Promise((resolve, reject) => {
        const p = spawn(findProgram(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: TOO_LONG });
        const [out, err] = [[], []];
        p.stdout.on('data', (d) => out.push(d));
        p.stderr.on('data', (d) => err.push(d));
        p.on('error', reject);
        p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(`A transcrição falhou. ${Buffer.concat(err).toString('utf8').trim().split('\n').at(-1) ?? ''}`.trim()))));
      });
      // Without the names of sounds, such as [Music] or (bell), which is all it writes when nobody is talking.
      const words = text.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, '').replace(/[ \t]*\n[ \t]*/g, '\n').trim();
      return /[\p{L}\p{N}]/u.test(words) ? words : '';
    } finally {
      fs.rmSync(file, { force: true });
    }
  }
}

export const voice = new Voice();
