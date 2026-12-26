import { useAdvanced } from '../mode';
import { openDialog } from '../nav';
import type { AgentInfo } from '../types';
import { Icon } from '../ui/Icon';

const LONG = 120_000; // tokens; from about here on agents start to forget and to slow down

export const thousands = (n: number) => (n < 1000 ? String(n) : `${Math.round(n / 1000).toLocaleString('pt-BR')} mil`);
export const isLongTalk = (a: AgentInfo) => {
  const c = a.status.talk?.context;
  return Boolean(c && (c.tokens >= LONG || (c.window && c.tokens / c.window >= 0.6)));
};

// How big the conversation got and, when that starts to get in the way, the way out.
export function ContextMeter({ a }: { a: AgentInfo }) {
  const advanced = useAdvanced();
  const { talk } = a.status;
  const { context, handoff } = talk ?? {};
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
  return (
    <button className="context-meter call long" onClick={open}>
      <Icon name="renew" size={14} />
      <span>Conversa longa{advanced ? ` (${size})` : ''}: o agente pode ficar mais lento e esquecer coisas</span>
      <b>Limpar sem perder o contexto</b>
    </button>
  );
}
