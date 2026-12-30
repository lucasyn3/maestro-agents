import { useEffect, useRef, useState } from 'react';
import { everyone } from '../agents';
import { api } from '../api';
import { agent, useStore } from '../store';
import type { AgentInfo } from '../types';
import { Avatar } from '../ui/Avatar';
import { ask } from '../ui/Confirm';
import { Row, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

// Something the agents can use, connected on Claude's site (server/apps.mjs).
interface App {
  id: string;
  key: string; // how an agent's list of what it may not use calls it
  name: string;
  color: string;
  does: string;
  about: string | null; // what to know before connecting
  state: 'none' | 'on' | 'login' | 'local' | 'off';
  ask: boolean; // every use needs the person's yes
}
interface AppList {
  at: number | null; // when Claude Code was last asked
  apps: App[];
  others: App[];
}

const MANAGE = 'https://claude.ai/customize/connectors';
const WAIT = 5 * 60_000; // how long to look for an app being connected before asking the person to say when
const usable = (a: App) => a.state === 'on' || a.state === 'local';

const TOLD: Record<App['state'], string> = {
  none: 'Não conectado',
  on: 'Conectado',
  login: 'Falta entrar na conta',
  local: 'Ligado no Claude Code',
  off: 'Não respondeu',
};

// What is known comes at once; what Claude Code says now takes some seconds.
function useApps() {
  const [list, setList] = useState<AppList | null>(null);
  const [looking, setLooking] = useState(true);
  const [problem, setProblem] = useState('');
  const alive = useRef(true);
  const look = async (force = false) => {
    setLooking(true);
    try {
      const next = await api<AppList>('POST', '/apps/look', { force });
      if (alive.current) (setList(next), setProblem(''));
      return next;
    } catch (e) {
      if (alive.current) setProblem((e as Error).message);
      return null;
    } finally {
      if (alive.current) setLooking(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    api<AppList>('GET', '/apps').then((known) => alive.current && setList((now) => now ?? known), () => {});
    void look();
    return () => void (alive.current = false);
  }, []);
  return { list, setList, looking, problem, setProblem, look };
}

const Face = ({ app }: { app: App }) => (
  <span className="app-face" style={{ background: app.color }} aria-hidden>
    {app.name[0].toUpperCase()}
  </span>
);

async function reopen(wsId: string, a: AgentInfo) {
  if (a.status.busy && !(await ask({ title: `Reabrir ${a.name} agora?`, text: 'Ele está trabalhando. O que está fazendo para no meio, e a conversa continua guardada.', yes: 'Reabrir' }))) return;
  agent.reopen(wsId, a.id);
}

// Says that a change waits for the agent to open again, and offers to do it.
function Late({ wsId, a }: { wsId: string; a: AgentInfo }) {
  if (!a.apps?.late) return null;
  return (
    <button className="btn small" title="A mudança vale quando ele reabrir. A conversa continua." onClick={() => void reopen(wsId, a)}>
      Reabrir agora
    </button>
  );
}

function Who({ app }: { app: App }) {
  const projects = useStore((s) => s.projects) ?? [];
  const all = everyone(projects).filter((w) => w.agent.apps);
  if (!all.length) return <p className="muted">Nenhum agente do Claude Code por enquanto.</p>;
  const may = all.filter((w) => !w.agent.apps!.off.includes(app.key)).length;
  return (
    <details className="app-who">
      <summary>
        Quem pode usar <span>{may === all.length ? 'todos' : may ? `${may} de ${all.length}` : 'ninguém'}</span>
      </summary>
      <div className="rows">
        {all.map(({ project, agent: a }) => {
          const on = !a.apps!.off.includes(app.key);
          return (
            <Row key={a.id} icon={<Avatar agent={a} size={28} mark={false} />} title={a.name} note={[projects.length > 1 && project.name, a.apps!.late && 'Vale quando ele reabrir', on && app.ask && a.apps!.loose && 'O comando dele não aceita a confirmação obrigatória'].filter(Boolean).join(' · ')}>
              <Late wsId={project.id} a={a} />
              <Switch on={on} label={`${a.name} pode usar ${app.name}`} onChange={(next) => agent.apps(project.id, a.id, app.key, next)} />
            </Row>
          );
        })}
      </div>
    </details>
  );
}

function Card({ app, waiting, busy, onConnect, onAsk, children }: { app: App; waiting: boolean; busy: boolean; onConnect?: () => void; onAsk: (on: boolean) => void; children?: React.ReactNode }) {
  const on = usable(app);
  return (
    <section className={`app-card ${on ? 'on' : ''}`} data-app={app.id}>
      <div className="app-head">
        <Face app={app} />
        <div className="row-text">
          <div className="row-title">{app.name}</div>
          <div className="row-note">{app.does}</div>
        </div>
        <span className={`app-state ${app.state}`}>{waiting ? 'Esperando você conectar…' : TOLD[app.state]}</span>
        {!on && onConnect && (
          <button className="btn small primary" disabled={busy} onClick={onConnect}>
            {busy ? 'Abrindo…' : waiting ? 'Abrir de novo' : 'Conectar'}
          </button>
        )}
      </div>
      {!on && app.about && <p className="app-about">{app.about}</p>}
      {children}
      {on && (
        <>
          <Row title="Sempre pedir a sua confirmação" note={app.ask ? 'Antes de cada uso, ele para e espera o seu sim.' : 'Ele segue o modo de permissão de cada agente.'}>
            <Switch on={app.ask} label={`Sempre pedir confirmação para usar ${app.name}`} onChange={onAsk} />
          </Row>
          <Who app={app} />
        </>
      )}
    </section>
  );
}

export function Apps({ onClose }: { onClose: () => void }) {
  const { list, setList, looking, problem, setProblem, look } = useApps();
  const [opening, setOpening] = useState<string | null>(null);
  // `id`: the one being connected; null: another one, which is whatever shows up that was not there `before`.
  const [waiting, setWaiting] = useState<{ id: string | null; before: string[]; link: string; until: number } | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [joined, setJoined] = useState<string | null>(null);

  const connect = async (id: string | null) => {
    setOpening(id ?? 'other');
    setProblem('');
    setJoined(null);
    try {
      const { link } = await (id ? api<{ link: string | null }>('POST', `/apps/${id}/connect`) : api<{ link: string | null }>('POST', '/apps/other', { name, url }));
      if (link) {
        window.open(link, '_blank', 'noopener');
        setWaiting({ id, before: (list?.others ?? []).filter(usable).map((a) => a.key), link, until: Date.now() + WAIT });
      } else void look(true);
    } catch (e) {
      setProblem((e as Error).message);
    }
    setOpening(null);
  };

  // While the person connects it on the site, asks again until it shows up here.
  useEffect(() => {
    if (!waiting) return;
    let on = true;
    let timer = 0;
    const again = async () => {
      const next = await look(true);
      if (!on) return;
      const app = waiting.id ? next?.apps.find((a) => a.id === waiting.id) : next?.others.find((a) => usable(a) && !waiting.before.includes(a.key));
      if (app && usable(app)) {
        // Nobody knows whether this one spends money, so it starts by asking.
        if (!waiting.id) (setAsk(app, true), setName(''), setUrl(''));
        setJoined(app.name);
        setWaiting(null);
      } else if (Date.now() > waiting.until) setWaiting(null);
      else timer = window.setTimeout(again, 6000);
    };
    timer = window.setTimeout(again, 6000);
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [waiting]);

  const setAsk = (app: App, on: boolean) => void api<AppList>('PUT', '/apps/ask', { key: app.key, on }).then(setList, (e) => setProblem(e.message));
  const opened = waiting && (
    <p className="app-about">
      Abri a página do Claude no navegador. Entre na sua conta por lá e volte: aqui muda sozinho.{' '}
      <a href={waiting.link} target="_blank" rel="noreferrer">
        Não abriu? Clique aqui
      </a>
    </p>
  );
  const card = (app: App, own: boolean) => (
    <Card key={app.key} app={app} waiting={waiting?.id === app.id} busy={opening === app.id} onConnect={own ? () => void connect(app.id) : undefined} onAsk={(on) => setAsk(app, on)}>
      {waiting?.id === app.id && opened}
    </Card>
  );

  return (
    <Modal title="Aplicativos" size="wide" onClose={onClose}>
      <p className="muted">Conecte os programas que você já usa e os agentes passam a trabalhar neles. Você entra em cada conta no site do Claude: o Maestro não vê nem guarda a sua senha.</p>
      {problem && <p className="form-error">{problem}</p>}
      {joined && (
        <p className="note">
          <Icon name="check" size={16} /> <span>{joined} conectado. Quem já estava aberto só passa a usar depois de reabrir: no menu ⋯ da conversa, escolha Reiniciar.</span>
        </p>
      )}
      <div className="app-list">{list?.apps.map((app) => card(app, true))}</div>
      {list && list.others.length > 0 && (
        <>
          <h3 className="form-title">Também ligados no seu Claude</h3>
          <div className="app-list">{list.others.map((app) => card(app, false))}</div>
        </>
      )}
      <details className="app-card app-other">
        <summary>
          <Icon name="plus" size={15} /> Adicionar outro
        </summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void connect(null);
          }}
        >
          <p className="muted">Serve para qualquer aplicativo que tenha conexão MCP pela internet. O endereço fica na página de ajuda dele. Só adicione os que você conhece e confia: os agentes vão poder usar.</p>
          <div className="two">
            <label className="field">
              <span>Nome</span>
              <input value={name} maxLength={40} required onChange={(e) => setName(e.target.value)} placeholder="Notion" />
            </label>
            <label className="field">
              <span>Endereço MCP</span>
              <input value={url} required onChange={(e) => setUrl(e.target.value)} placeholder="https://…" spellCheck={false} />
            </label>
          </div>
          <button className="btn primary" disabled={opening === 'other'}>
            {opening === 'other' ? 'Abrindo…' : 'Conectar'}
          </button>
        </form>
        {waiting && !waiting.id && opened}
      </details>
      <div className="app-foot">
        <button className="btn small" disabled={looking} onClick={() => void look(true)}>
          {looking ? <span className="spinner small" /> : <Icon name="refresh" size={14} />} {looking ? 'Conferindo…' : 'Conferir agora'}
        </button>
        <a className="btn small" href={MANAGE} target="_blank" rel="noreferrer">
          <Icon name="external" size={14} /> Gerenciar no site do Claude
        </a>
      </div>
      <p className="muted">Por enquanto funciona com os agentes do Claude Code. A escolha de quem pode usar é um limite de trabalho, para cada um ficar na sua função.</p>
    </Modal>
  );
}

// The same choice from the side of the agent, in its settings.
export function AgentApps({ wsId, agent: a }: { wsId: string; agent: AgentInfo }) {
  const [list, setList] = useState<AppList | null>(null);
  useEffect(() => {
    api<AppList>('GET', '/apps').then(setList, () => {});
  }, []);
  const mine = [...(list?.apps ?? []), ...(list?.others ?? [])].filter((app) => usable(app) || a.apps?.off.includes(app.key));
  if (!a.apps || !mine.length) return null;
  return (
    <>
      <h3 className="form-title">Aplicativos que ele pode usar</h3>
      <div className="rows">
        {mine.map((app) => (
          <Row key={app.key} icon={<Face app={app} />} title={app.name} note={app.does}>
            <Switch on={!a.apps!.off.includes(app.key)} label={`Usar ${app.name}`} onChange={(on) => agent.apps(wsId, a.id, app.key, on)} />
          </Row>
        ))}
      </div>
      {a.apps.late && (
        <p className="note">
          <span>A mudança vale quando {a.name} reabrir. A conversa continua.</span>
          <Late wsId={wsId} a={a} />
        </p>
      )}
    </>
  );
}
