// The agent CLIs whose conversations Maestro can keep, reopen and read. Any other command still runs in a
// terminal, just without those extras.
import { claude } from './claude.mjs';
import { codex } from './codex.mjs';

export const PROVIDERS = [claude, codex];
export const providerOf = (node) => PROVIDERS.find((p) => p.owns(node)) ?? null;
export const providerById = (id) => PROVIDERS.find((p) => p.id === id) ?? null;
