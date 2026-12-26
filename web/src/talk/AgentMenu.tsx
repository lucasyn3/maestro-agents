import { needOf } from '../agents';
import { isAdvanced } from '../mode';
import { go, openDialog } from '../nav';
import { agent } from '../store';
import type { AgentInfo } from '../types';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { toast } from '../ui/Toasts';

export function newTalk(wsId: string, a: AgentInfo) {
  agent.fresh(wsId, a.id);
  if (a.status.talk?.lastPromptAt) toast({ title: 'Conversa nova', message: 'A anterior ficou guardada em Conversas anteriores.' });
}

// What can be done with an agent, besides talking to it.
export function AgentMenu({ wsId, a, phone = false }: { wsId: string; a: AgentInfo; phone?: boolean }) {
  const { status } = a;
  const talks = status.talk !== null;
  const closed = status.state === 'off';
  return (
    <Menu label={<Icon name="more" size={18} />} title="Mais opções" align="right">
      {(close) => {
        const item = (icon: Parameters<typeof Icon>[0]['name'], label: string, run: () => void, disabled = false) => (
          <button role="menuitem" disabled={disabled} onClick={() => (close(), run())}>
            <Icon name={icon} size={16} /> {label}
          </button>
        );
        return (
          <>
            {talks && Boolean(status.talk?.lastPromptAt) && item('renew', 'Limpar sem perder o contexto', () => openDialog({ kind: 'handoff', id: a.id }))}
            {talks && item('plus', 'Nova conversa, do zero', () => newTalk(wsId, a))}
            {talks && item('history', 'Conversas anteriores', () => openDialog({ kind: 'past', id: a.id }))}
            {phone && status.remote && item('remote', 'Controle remoto', () => openDialog({ kind: 'remote', id: a.id }))}
            {phone && item('terminal', 'Ver o terminal', () => openDialog({ kind: 'screen', id: a.id }))}
            <hr />
            {closed ? item('power', 'Abrir', () => agent.open(wsId, a.id)) : item('power', 'Fechar', () => agent.close(wsId, a.id), needOf(status) === 'starting')}
            {item('refresh', 'Reiniciar', () => agent.restart(a.id))}
            {!phone && isAdvanced() && item('canvas', 'Ver no canvas', () => go({ view: 'canvas', focus: a.id }))}
            <hr />
            {item('gear', 'Ajustes do agente', () => openDialog({ kind: 'agent', id: a.id }))}
          </>
        );
      }}
    </Menu>
  );
}
