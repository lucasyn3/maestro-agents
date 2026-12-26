import { useEffect, useMemo } from 'react';
import { byNeed, jobOf, needOf } from '../agents';
import { openAgent, openDialog } from '../nav';
import { agent, inTalk, loadOlder, useAgent, useEntries, useProject, useStore, useWorkspace } from '../store';
import type { AgentInfo } from '../types';
import { Avatar } from '../ui/Avatar';
import { Composer, refill } from '../ui/Composer';
import { ContextMeter } from './ContextMeter';
import { ClosedCard, Doing, InterruptedCard, Opening, QuestionCard, SuggestionCard } from './Cards';
import { Feed } from './Feed';

const Loading = () => (
  <div className="center-note">
    <span className="spinner" />
  </div>
);

// To see at once what can be asked for; each goes to a different category.
const EXAMPLES = ['Preciso responder estas pessoas. Prepare as respostas e me mostre para eu aprovar: ', 'Vou mandar um áudio. Ouça o que eu digo e transforme em uma lista de tarefas com datas.', 'Olhe os arquivos que eu mandar e me diga o que é mais importante em cada um.'];

function Beginning({ a }: { a: AgentInfo }) {
  return (
    <div className="beginning">
      <Avatar agent={a} size={64} mark={false} />
      <h2>{a.name}</h2>
      <p>{jobOf(a)}</p>
      <p className="muted">{a.kind === 'shell' ? 'O que você mandar roda como um comando neste terminal.' : 'Mande a primeira mensagem para começar.'}</p>
      {a.maestro && a.kind !== 'shell' && (
        <div className="examples">
          {EXAMPLES.map((text) => (
            <button key={text} onClick={() => refill(a.id, text)}>
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Everything about one agent in one place: what was said, what it is doing or waiting for, and the box to
// write to it. The same on the computer and on the phone.
export function Conversation({ wsId, id, onTerminal }: { wsId: string; id: string; onTerminal: () => void }) {
  const project = useProject(wsId);
  const a = useAgent(wsId, id);
  const workspace = useWorkspace(wsId);
  const all = useEntries(wsId);
  const loaded = useStore((s) => s.chat.wsId === wsId);
  const talk = a?.status.talk ?? null;
  const key = talk?.key;
  const entries = useMemo(() => all.filter((e) => e.kind !== 'file' && inTalk(e, id, key)), [all, id, key]);

  // An answer on the screen is an answer read.
  const unread = talk?.unread ? talk.lastAnswerAt : 0;
  useEffect(() => {
    if (!unread) return;
    const seen = () => {
      if (document.visibilityState === 'visible') agent.seen(wsId, id);
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [unread, wsId, id]);

  if (!a || !project || !workspace || !loaded) return <Loading />;
  const { status } = a;
  const need = needOf(status);

  return (
    <div className="conversation">
      <Feed key={`${id}/${key}`} wsId={wsId} entries={entries} agents={project.agents} focus={id} older={() => loadOlder(wsId, id, key)}>
        {!entries.length && <Beginning a={a} />}
        {!entries.length && talk?.suggestion && <SuggestionCard wsId={wsId} a={a} talk={talk.suggestion} onOthers={() => openDialog({ kind: 'past', id })} />}
        {status.menu && <QuestionCard key={status.menu.id} wsId={wsId} id={id} q={status.menu} onTerminal={onTerminal} />}
        {need === 'working' && <Doing wsId={wsId} a={a} />}
        {need === 'interrupted' && <InterruptedCard wsId={wsId} a={a} />}
        {status.state === 'starting' && <Opening a={a} />}
        {status.state === 'off' && <ClosedCard wsId={wsId} a={a} onTerminal={onTerminal} />}
      </Feed>
      <div className="dock">
        <ContextMeter a={a} />
        <Composer
          key={id}
          id={id}
          snapshot={workspace.snapshot}
          variant="inline"
          placeholder={status.menu ? 'Responda acima ou escreva o que ele deve fazer…' : `Mensagem para ${a.name}…`}
          onStop={need === 'working' ? () => agent.stop(wsId, id) : undefined}
        />
      </div>
    </div>
  );
}

// What everyone in the project said, to the person and to each other.
export function TeamTalk({ wsId }: { wsId: string }) {
  const project = useProject(wsId);
  const entries = useEntries(wsId);
  const loaded = useStore((s) => s.chat.wsId === wsId);
  if (!project || !loaded) return <Loading />;
  return (
    <div className="conversation">
      <Feed wsId={wsId} entries={entries} agents={project.agents} focus={null}>
        {!entries.length && (
          <div className="beginning">
            <h2>Conversa da equipe</h2>
            <p className="muted">Aqui aparece, em ordem, tudo o que você pede e o que os agentes conversam entre si.</p>
          </div>
        )}
      </Feed>
      <div className="dock choose">
        <span className="muted">Falar com</span>
        {[...project.agents].sort(byNeed).map((a) => (
          <button key={a.id} className="person-btn" onClick={() => openAgent(wsId, a.id)}>
            <Avatar agent={a} size={24} /> {a.name}
          </button>
        ))}
      </div>
    </div>
  );
}
