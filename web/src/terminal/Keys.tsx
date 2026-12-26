import { agent } from '../store';

const KEYS = [
  { label: '↑', d: '\x1b[A', title: 'Seta para cima' },
  { label: '↓', d: '\x1b[B', title: 'Seta para baixo' },
  { label: '←', d: '\x1b[D', title: 'Seta para a esquerda' },
  { label: '→', d: '\x1b[C', title: 'Seta para a direita' },
  { label: 'Enter', d: '\r', title: 'Confirmar' },
  { label: 'Esc', d: '\x1b', title: 'Cancelar ou interromper' },
  { label: 'Tab', d: '\t', title: 'Tab' },
  { label: '⇧Tab', d: '\x1b[Z', title: 'Shift+Tab (no Claude Code, muda o modo de permissão)' },
  { label: 'Espaço', d: ' ', title: 'Marcar uma opção' },
  { label: 'Ctrl+C', d: '\x03', title: 'Interromper o programa' },
];

// The keys a terminal menu needs, for whoever has no keyboard at hand.
export const Keys = ({ id }: { id: string }) => (
  <div className="keys">
    {KEYS.map((k) => (
      <button key={k.label} title={k.title} onClick={() => agent.keys(id, k.d)}>
        {k.label}
      </button>
    ))}
  </div>
);
