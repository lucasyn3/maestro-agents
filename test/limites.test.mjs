// The limits of the Claude plan shown in the usage panel, with a stand-in for the claude command.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { boot, tempDir, until } from './bancada.mjs';
import { mergeLimits, recentEnough } from '../server/claude-limits.mjs';

const HOUR = 3_600_000;
const iso = (t) => new Date(t).toISOString();

function record(at, { session = 12, week = 64, fable = 7, resets = at + 2 * HOUR } = {}) {
  const limits = [
    { kind: 'session', group: 'session', percent: session, resets_at: iso(resets), scope: null },
    { kind: 'weekly_all', group: 'weekly', percent: week, resets_at: iso(at + 50 * HOUR), scope: null },
  ];
  if (fable !== null) limits.push({ kind: 'weekly_scoped', group: 'weekly', percent: fable, resets_at: iso(at + 50 * HOUR), scope: { model: { id: null, display_name: 'Fable' }, surface: null } });
  return {
    oauthAccount: { accountUuid: 'conta-a', emailAddress: 'alguem@exemplo.com' },
    cachedUsageUtilization: {
      fetchedAtMs: at,
      accountUuid: 'conta-a',
      utilization: { five_hour: { utilization: session, resets_at: iso(resets) }, seven_day: { utilization: week, resets_at: iso(at + 50 * HOUR) }, limits },
    },
  };
}

test('5 horas, semana e a semana do Fable, só para quem tem', () => {
  const now = Date.now();
  const all = mergeLimits(null, record(now), now);
  assert.equal(all.fiveHour.used, 12);
  assert.equal(all.week.used, 64);
  assert.deepEqual(all.models.map((m) => [m.name, m.used]), [['Fable', 7]]);
  assert.deepEqual(mergeLimits(null, record(now, { fable: null }), now).models, []);
  assert.equal(mergeLimits(null, null, now), null);
});

test('vale a leitura mais nova, completada com o que só a outra tem', () => {
  const now = Date.now();
  const line = { updatedAt: now, seven_day: { used_percentage: 70, resets_at: (now + 50 * HOUR) / 1000 } };
  const l = mergeLimits(line, record(now - HOUR), now);
  assert.equal(l.week.used, 70);
  assert.equal(l.fiveHour.used, 12);
  assert.equal(l.models[0].name, 'Fable');
  assert.equal(mergeLimits({ ...line, updatedAt: now - 2 * HOUR }, record(now - HOUR), now).week.used, 64);
});

test('janela que já renovou volta a 0; leitura de outra conta não conta', () => {
  const now = Date.now();
  assert.deepEqual(mergeLimits(null, record(now - 3 * HOUR), now).fiveHour, { used: 0, resetsAt: null, reset: true });
  const other = record(now);
  other.oauthAccount.accountUuid = 'conta-b';
  assert.equal(mergeLimits(null, other, now), null);
});

test('só pergunta a versões em que o comando não gasta o plano', () => {
  assert.equal(recentEnough('2.1.358 (Claude Code)'), true);
  assert.equal(recentEnough('2.2.0 (Claude Code)'), true);
  assert.equal(recentEnough('3.0.0'), true);
  assert.equal(recentEnough('2.1.99 (Claude Code)'), false);
  assert.equal(recentEnough('1.9.999'), false);
  assert.equal(recentEnough(''), false);
});

test('a linha de status não apaga o limite que veio antes', (t) => {
  const tmp = tempDir('linha');
  t.after(tmp.remove);
  const script = path.join(tmp.dir, 'claude-statusline.mjs');
  fs.copyFileSync(new URL('../server/claude-statusline.mjs', import.meta.url), script);
  const say = (rate_limits) => spawnSync(process.execPath, [script], { input: JSON.stringify({ rate_limits }) });
  say({ five_hour: { used_percentage: 20, resets_at: 1 }, seven_day: { used_percentage: 60, resets_at: 1 } });
  say({ seven_day: { used_percentage: 61, resets_at: 1 } });
  const saved = JSON.parse(fs.readFileSync(path.join(tmp.dir, 'claude-limits.json'), 'utf8'));
  assert.equal(saved.five_hour.used_percentage, 20);
  assert.equal(saved.seven_day.used_percentage, 61);
});

test('leitura velha: o painel recebe o que há e, logo depois, o número novo', async (t) => {
  const tmp = tempDir('limites');
  const claude = path.join(tmp.dir, 'claude');
  const bin = path.join(tmp.dir, 'bin');
  const asked = path.join(tmp.dir, 'pedidos.txt');
  fs.mkdirSync(claude);
  fs.mkdirSync(bin);
  const file = path.join(claude, '.claude.json');
  fs.writeFileSync(file, JSON.stringify(record(Date.now() - HOUR)));
  fs.writeFileSync(
    path.join(bin, 'mentira.mjs'),
    `import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(asked)}, JSON.stringify(args) + '\\n');
if (args[0] === '--version') console.log('2.1.358 (Claude Code)');
else {
  fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(JSON.stringify(record(Date.now(), { session: 33, fable: 9 })))});
  console.log(JSON.stringify({ local_command: 'usage' }));
}`,
  );
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "%~dp0mentira.mjs" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/mentira.mjs" "$@"\n`, { mode: 0o755 });
  const m = await boot(path.join(tmp.dir, 'casa'), { CLAUDE_CONFIG_DIR: claude, PATH: bin + path.delimiter + process.env.PATH });
  t.after(async () => {
    await m.close();
    tmp.remove();
  });

  const first = (await m.ui('GET', '/usage')).claude;
  assert.equal(first.refreshing, true);
  assert.equal(first.limits.fiveHour.used, 12);
  const fresh = await until(async () => {
    const { claude: c } = await m.ui('GET', '/usage');
    return !c.refreshing && c;
  }, 'número novo');
  assert.equal(fresh.limits.fiveHour.used, 33);
  assert.equal(fresh.limits.models[0].used, 9);
  assert.ok(!JSON.stringify(fresh).includes('exemplo.com'));
  const calls = fs.readFileSync(asked, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(calls.length, 2); // the version and the question, once
  assert.deepEqual(calls[1].slice(0, 2), ['-p', '/usage']);
  assert.deepEqual(calls[1].slice(-2), ['--setting-sources', '']);
});
