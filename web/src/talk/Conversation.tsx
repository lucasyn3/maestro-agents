import { useEffect, useMemo, type ReactNode } from 'react';
import { byNeed, jobOf, needOf, roleOf } from '../agents';
import { openAgent, openDialog } from '../nav';
import { agent, inTalk, loadOlder, useAgent, useEntries, useProject, useStore, useWorkspace } from '../store';
import type { AgentInfo, ChatEntry } from '../types';
import { Avatar } from '../ui/Avatar';
import { Composer, refill } from '../ui/Composer';
import { ContextMeter } from './ContextMeter';
import { ClosedCard, Doing, InterruptedCard, Later, Opening, QuestionCard, SuggestionCard } from './Cards';
import { Feed } from './Feed';
import { Thinking } from './Thinking';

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
      {!a.maestro && a.does && <p className="muted">{a.does}.</p>}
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

// Only what was said about a category, or about one item of it, with a box of its own.
interface TopicOf {
  area: string;
  entries: ChatEntry[];
  older: () => Promise<boolean>;
  box: string; // the name of the box
  over: ReactNode; // above it
  hello: ReactNode; // shown while nothing was said
  send: (text: string, files: string[]) => void;
}

// The agents whose questions are on the screen in some conversation: nobody has to be called to see them.
const inView = new Map<string, number>();
export const isInView = (id: string) => (inView.get(id) ?? 0) > 0;

// Everything about one agent in one place: what was said, what it is doing or waiting for, and the box to
// write to it. The same on the computer and on the phone.
export function Conversation({ wsId, id, topic, beside, onTerminal }: { wsId: string; id: string; topic?: TopicOf; beside?: string | null; onTerminal: () => void }) {
  const project = useProject(wsId);
  const a = useAgent(wsId, id);
  const workspace = useWorkspace(wsId);
  const all = useEntries(wsId);
  const loaded = useStore((s) => s.chat.wsId === wsId);
  const talk = a?.status.talk ?? null;
  const key = talk?.key;
  const area = topic?.area;
  const main = useMemo(() => (area ? [] : all.filter((e) => e.kind !== 'file' && inTalk(e, id, key))), [all, id, key, area]);
  const entries = topic?.entries ?? main;

  // An answer on the screen is an answer read.
  const answered = talk?.unread ? talk.lastAnswerAt : 0;
  const unread = !area || entries.some((e) => e.at === answered) ? answered : 0;
  useEffect(() => {
    if (!unread) return;
    const seen = () => {
      if (document.visibilityState === 'visible') agent.seen(wsId, id);
    };
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [unread, wsId, id]);

  // What it is doing or asking shows up where it was asked: in the conversation about a category or in the main one,
  // which also has it when that other one is not on the screen (`beside`: the category whose conversation is).
  const lastAsked = area || beside ? all.filter((e) => e.to === id && (e.kind === 'prompt' || e.kind === 'ask' || e.kind === 'routine')).at(-1) : null;
  const askedAbout = lastAsked?.meta?.about?.area;
  const here = area ? askedAbout === area : !beside || askedAbout !== beside;
  // Beside a category, a question that has no answer yet while the agent is busy with something else.
  const unanswered = Boolean(area && !here && entries.filter((e) => e.kind === 'prompt' || e.kind === 'output' || e.kind === 'system').at(-1)?.kind === 'prompt');
  useEffect(() => {
    if (!here) return;
    inView.set(id, (inView.get(id) ?? 0) + 1);
    return () => void inView.set(id, inView.get(id)! - 1);
  }, [here, id]);

  if (!a || !project || !workspace || !loaded) return <Loading />;
  const { status } = a;
  const need = needOf(status);

  return (
    <div className="conversation">
      <Feed key={topic?.box ?? `${id}/${key}`} wsId={wsId} entries={entries} agents={project.agents} focus={id} lead={a.maestro && !area} box={topic?.box} older={topic?.older ?? (() => loadOlder(wsId, id, key))}>
        {!entries.length && (topic ? topic.hello : <Beginning a={a} />)}
        {!entries.length && !topic && talk?.suggestion && <SuggestionCard wsId={wsId} a={a} talk={talk.suggestion} onOthers={() => openDialog({ kind: 'past', id })} />}
        {(here || unanswered) && status.menu && <QuestionCard key={status.menu.id} wsId={wsId} id={id} q={status.menu} onTerminal={onTerminal} />}
        {here && need === 'working' && <Doing wsId={wsId} a={a} />}
        {unanswered && need === 'working' && <Later name={a.name} />}
        {here && need === 'interrupted' && <InterruptedCard wsId={wsId} a={a} />}
        {status.state === 'starting' && <Opening a={a} />}
        {status.state === 'off' && <ClosedCard wsId={wsId} a={a} onTerminal={onTerminal} />}
      </Feed>
      <div className="dock">
        {topic ? (
          topic.over
        ) : (
          <div className="dock-line">
            <Thinking wsId={wsId} a={a} up />
            <ContextMeter a={a} />
          </div>
        )}
        <Composer
          key={topic?.box ?? id}
          id={topic?.box ?? id}
          onSend={topic?.send}
          snapshot={workspace.snapshot}
          variant="inline"
          placeholder={topic ? 'Pergunte ou peça uma mudança…' : here && status.menu ? 'Responda acima ou escreva o que ele deve fazer…' : `Mensagem para ${a.name}…`}
          onStop={here && need === 'working' ? () => agent.stop(wsId, id) : undefined}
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
            {roleOf(a) && <span className="muted">{roleOf(a)}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
