import type { Preset, TermStatus, TerminalModel } from '../types';

export type TermState = 'starting' | 'off' | 'busy' | 'idle';

export const STATE_LABEL: Record<TermState, string> = { starting: 'Iniciando', off: 'Encerrado', busy: 'Trabalhando', idle: 'Livre' };

export function termState(status: TermStatus | undefined): TermState {
  if (!status) return 'starting';
  if (!status.running) return 'off';
  return status.busy ? 'busy' : 'idle';
}

export function termAccent(m: TerminalModel, presets: Preset[]): string {
  return m.color ?? presets.find((p) => p.id === m.presetId)?.color ?? '#7c5cff';
}
