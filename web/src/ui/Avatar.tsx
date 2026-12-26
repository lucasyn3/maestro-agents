import type { CSSProperties } from 'react';
import { NEED_LABEL, colorOf, initials, needOf, type Need } from '../agents';
import type { AgentInfo } from '../types';
import { Icon } from './Icon';

// The state of an agent as a mark that differs in shape, not only in color.
export function Mark({ need }: { need: Need }) {
  return (
    <span className={`mark ${need}`} role="img" aria-label={NEED_LABEL[need]} title={NEED_LABEL[need]}>
      {need === 'attention' || need === 'failed' ? '!' : null}
    </span>
  );
}

export function Avatar({ agent, size = 34, mark = true }: { agent: Pick<AgentInfo, 'name' | 'color' | 'kind' | 'maestro' | 'status'>; size?: number; mark?: boolean }) {
  return (
    <span className="avatar" style={{ '--who': colorOf(agent), '--size': `${size}px` } as CSSProperties}>
      <span className="avatar-face">{initials(agent.name)}</span>
      {agent.maestro && (
        <span className="avatar-crown" title="Modo Maestro: pode montar e comandar a equipe">
          <Icon name="crown" size={Math.round(size * 0.36)} />
        </span>
      )}
      {mark && <Mark need={needOf(agent.status)} />}
    </span>
  );
}
