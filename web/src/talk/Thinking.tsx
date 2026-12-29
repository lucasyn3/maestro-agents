import { agent } from '../store';
import type { AgentInfo, Level } from '../types';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';

const LEVELS: { id: Level; name: string; hint: string }[] = [
  { id: 'low', name: 'Baixo', hint: 'Mais rápido e gasta menos. Para coisas simples' },
  { id: 'medium', name: 'Médio', hint: 'Para o dia a dia' },
  { id: 'high', name: 'Alto', hint: 'Confere mais. Para o que não pode sair errado' },
  { id: 'xhigh', name: 'Muito alto', hint: 'Pensa bem mais e gasta mais' },
  { id: 'max', name: 'Máximo', hint: 'Para problemas difíceis. Demora e gasta muito' },
];

// "claude-opus-5-6" as people call it.
export function modelName(id: string | null): string | null {
  if (!id) return null;
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}` : id;
}

// How much the agent thinks before it answers: always in view, and changed with a click. Only for this agent; what
// the person uses outside Maestro stays as it is.
export function Thinking({ wsId, a, short = false, up = false }: { wsId: string; a: AgentInfo; short?: boolean; up?: boolean }) {
  const { thinking } = a.status;
  if (!thinking) return null;
  const now = LEVELS.find((l) => l.id === thinking.level);
  const model = modelName(thinking.model);
  return (
    <Menu
      className={`thinking ${thinking.pending ? 'pending' : ''}`}
      up={up}
      align={short ? 'right' : 'left'}
      title={thinking.pending ? 'Vai valer assim que ele puder mudar' : 'O quanto ele pensa antes de responder'}
      label={
        <>
          <Icon name="gauge" size={14} />
          <span>
            {!short && 'Raciocínio: '}
            <b>{now?.name ?? (short ? 'Raciocínio' : 'escolher')}</b>
            {!short && model && <span className="thinking-model"> · {model}</span>}
          </span>
        </>
      }
    >
      {(close) => (
        <div className="thinking-list">
          <p>O quanto {a.name} pensa antes de responder</p>
          {LEVELS.map((l) => (
            <button key={l.id} role="menuitemradio" aria-checked={l.id === now?.id} className={l.id === now?.id ? 'on' : ''} onClick={() => (close(), l.id !== now?.id && agent.think(wsId, a.id, l.id))}>
              <span>
                <b>{l.name}</b>
                <small>{l.hint}</small>
              </span>
              {l.id === now?.id && <Icon name="check" size={15} />}
            </button>
          ))}
          {a.status.running && (
            <>
              <hr />
              <button role="menuitem" onClick={() => (close(), agent.models(wsId, a.id))}>
                <span>
                  <b>Trocar o modelo…</b>
                  {model && <small>Agora: {model}</small>}
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </Menu>
  );
}
