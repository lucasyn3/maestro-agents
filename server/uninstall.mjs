// Run by the uninstaller, before the files go away: takes back what Maestro left outside its own folder.
// The conversations, notes and settings in ~/.maestro-agents stay, for whoever installs it again.
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR, HOOKS_DIR, SKILL_DIRS } from './config.mjs';
import { setClaudeBridge } from './usage.mjs';

const attempt = (fn) => {
  try {
    fn();
  } catch (e) {
    console.warn(e.message);
  }
};
const drop = (dir) => attempt(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

attempt(() => setClaudeBridge(false)); // or Claude Code would keep calling a program that is gone
for (const dir of SKILL_DIRS) for (const name of ['maestro-agents', 'maestro-agents-manager']) drop(path.join(dir, name));
drop(BIN_DIR);
drop(HOOKS_DIR);
const appData = process.env.MAESTRO_APPDATA || (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'MaestroAgents'));
if (appData) drop(appData); // the window's cache and the log
