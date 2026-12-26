#!/usr/bin/env node
// Claude Code status line installed by Maestro Agents (painel de uso → "Mostrar % oficial").
// Claude Code pipes the session JSON on stdin; for subscribers it includes rate_limits.five_hour and
// rate_limits.seven_day (used_percentage + resets_at). We save those next to this script for the Maestro
// usage panel and print a short status line. No login or token is read: the numbers come from Claude Code.
// This file is copied to the Maestro home, so it must not import anything from the app.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'claude-limits.json');

function pct(w) {
  return `${Math.round(w.used_percentage)}%`;
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (raw += c));
process.stdin.on('end', () => {
  let input = {};
  try {
    input = JSON.parse(raw);
  } catch {
    // Not JSON: still print something so Claude Code shows a line.
  }
  const limits = input.rate_limits;
  const parts = [];
  if (limits && typeof limits === 'object') {
    try {
      // A session that has not used the plan yet comes without some limit: the one known before stays.
      let before = {};
      try {
        before = JSON.parse(fs.readFileSync(OUT, 'utf8'));
      } catch {
        // First time.
      }
      const tmp = `${OUT}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ ...before, ...limits, updatedAt: Date.now() }));
      fs.renameSync(tmp, OUT);
    } catch {
      // Another session writing at the same time: the next refresh saves it.
    }
    if (limits.five_hour) parts.push(`5h ${pct(limits.five_hour)}`);
    if (limits.seven_day) parts.push(`semana ${pct(limits.seven_day)}`);
  }
  const model = input.model?.display_name;
  process.stdout.write([model, parts.length ? `uso ${parts.join(' · ')}` : null].filter(Boolean).join('  ·  '));
});
