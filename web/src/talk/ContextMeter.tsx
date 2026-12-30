import { useSyncExternalStore } from 'react';
import { useAdvanced } from '../mode';
import { openDialog, recall, remember } from '../nav';
import type { AgentInfo } from '../types';
import { Icon } from '../ui/Icon';

const LONG = 120_000; // tokens; from about here on agents start to forget and to slow down

export const thousands = (n: number) => (n < 1000 ? String(n) : `${Math.round(n / 1000).toLocaleString('pt-BR')} mil`);
export const isLongTalk = (a: AgentInfo) => {
  const c = a.status.talk?.context;
  return Boolean(c && (c.tokens >= LONG || (c.window && c.tokens / c.window >= 0.6)));
};

// The conversations whose notice the person has closed, on this device. A new conversation starts without one.
const KEY = 'maestro.aviso-longa';
const listeners = new Set<() => void>();
const closed = () => recall(KEY) ?? '';
function close(talk: string) {
  remember(KEY, [...closed().split(' ').filter(Boolean), talk].slice(-100).join(' '));
  listeners.forEach((l) => l());
}

// How big the conversation got and, when that starts to get in the way, the way out: a notice that can be closed,
// and from then on a small button in the same place.
export function ContextMeter({ a }: { a: AgentInfo }) {
  const advanced = useAdvanced();
  const { talk } = a.status;
  const { context, handoff } = talk ?? {};
  const quiet = useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), closed);
  const open = () => openDialog({ kind: 'handoff', id: a.id });
  if (handoff)
    return (
      <button className={`context-meter call ${handoff.state}`} onClick={open}>
        {handoff.state === 'writing' ? <span className="spinner" /> : <Icon name={handoff.state === 'ready' ? 'check' : 'warning'} size={14} />}
        <span>{handoff.state === 'writing' ? `${a.name} está escrevendo o resumo…` : handoff.state === 'ready' ? 'O resumo está pronto para você conferir' : 'O resumo não saiu'}</span>
        <b>Abrir</b>
      </button>
    );
  if (!context || (!advanced && !isLongTalk(a))) return null;
  const size = context.window ? `${Math.round((context.tokens / context.window) * 100)}% da memória` : `${thousands(context.tokens)} tokens`;
  if (!isLongTalk(a))
    return (
      <button className="context-meter" title="O quanto desta conversa o agente está carregando. Clique para limpar sem perder o contexto." onClick={open}>
        Contexto: {size}
      </button>
    );
  const name = `${a.id}/${talk!.key}`;
  if (quiet.split(' ').includes(name))
    return (
      <button className="context-meter clean" title="Conversa longa. Clique para limpar sem perder o contexto." onClick={open}>
        <Icon name="renew" size={13} /> <b>Limpar</b>
        {advanced && <span> · {size}</span>}
      </button>
    );
  return (
    <div className="context-meter call long">
      <Icon name="renew" size={14} />
      <span>Conversa longa{advanced ? ` (${size})` : ''}: o agente pode ficar mais lento e esquecer coisas</span>
      <button className="link" onClick={open}>
        Limpar sem perder o contexto
      </button>
      <button className="icon-btn" title="Fechar o aviso. O botão Limpar continua aqui." onClick={() => close(name)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
