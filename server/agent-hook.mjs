#!/usr/bin/env node
// Runs inside an agent's terminal, started by the agent itself, to tell Maestro what just happened there:
//   claude: the event comes as JSON on stdin (used for SessionStart, which does not take an http hook)
//   codex:  the event is the last argument (its `notify` setting)
// It must never get in the agent's way: no output, always exit 0, give up after a few seconds.
import http from 'node:http';
import { spawn } from 'node:child_process';

const kind = process.argv[2];

function tell(body) {
  const { MAESTRO_URL, MAESTRO_TOKEN } = process.env;
  if (!MAESTRO_URL || !MAESTRO_TOKEN || !body) return process.exit(0);
  const req = http.request(
    `${MAESTRO_URL}/api/hook/${kind}`,
    { method: 'POST', timeout: 4000, headers: { 'content-type': 'application/json', authorization: `Bearer ${MAESTRO_TOKEN}` } },
    (res) => res.resume().on('end', () => process.exit(0)),
  );
  req.on('timeout', () => req.destroy());
  req.on('error', () => process.exit(0));
  req.end(body);
}

if (kind === 'codex') {
  const body = process.argv.at(-1);
  // Ours takes the place of the notify program the user may have set up, so that one is called from here.
  try {
    const [program, ...args] = JSON.parse(process.env.MAESTRO_CODEX_NOTIFY || '[]');
    if (program) spawn(program, [...args, body], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
  } catch {}
  tell(body);
} else {
  let body = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (body += c));
  process.stdin.on('end', () => tell(body));
}
