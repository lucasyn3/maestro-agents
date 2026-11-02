// Installs what an agent needs to find its way around: the `maestro` CLI shims (put on the PATH of every
// terminal) and the agent skills that explain the CLI to Claude Code.
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, BIN_DIR, CLI_PATH, IS_WIN, SKILL_DIRS, writeFileAtomic } from './config.mjs';

const SKILLS = ['maestro-agents', 'maestro-agents-manager'];

// Git Bash (used by Claude Code on Windows) wants /c/Users/... paths.
function toPosix(p) {
  if (!IS_WIN) return p;
  return p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
}

export function installShims() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const node = process.execPath;
  const sh = `#!/bin/sh\nexec "${toPosix(node)}" "${toPosix(CLI_PATH)}" "$@"\n`;
  writeFileAtomic(path.join(BIN_DIR, 'maestro'), sh);
  if (IS_WIN) {
    writeFileAtomic(path.join(BIN_DIR, 'maestro.cmd'), `@echo off\r\n"${node}" "${CLI_PATH}" %*\r\n`);
  } else {
    fs.chmodSync(path.join(BIN_DIR, 'maestro'), 0o755);
  }
}

export function installSkills() {
  const installed = [];
  for (const dir of SKILL_DIRS) {
    for (const name of SKILLS) {
      const source = fs.readFileSync(path.join(APP_ROOT, 'server', 'skills', name, 'SKILL.md'), 'utf8');
      const target = path.join(dir, name, 'SKILL.md');
      let current = null;
      try {
        current = fs.readFileSync(target, 'utf8');
      } catch {}
      if (current !== source) writeFileAtomic(target, source);
      installed.push(target);
    }
  }
  return installed;
}
