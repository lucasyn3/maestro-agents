import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { conn } from '../api';
import { KIND_NAME } from '../agents';
import { agent } from '../store';
import { hintOf, isDecision, isNo, isYes, kindOf, option, question, subject } from '../texts';
import { ago, lasting, useNow, when } from '../time';
import type { AgentInfo, Question, Talk } from '../types';
import { Icon } from '../ui/Icon';
import { Markdown } from './Markdown';

// ---- a question ----------------------------------------------------------------------------------------------

// Something long is shown in part, and says so: nobody should approve what they did not know was there.
function Fold({ more, children }: { more: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setLong(el.scrollHeight > 400);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el.firstElementChild!);
    return () => watch.disconnect();
  }, []);
  return (
    <div className={`fold ${long && !open ? 'closed' : ''}`}>
      <div ref={box} className="fold-body">
        {children}
      </div>
      {long && (
        <button className="fold-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name="chevron" size={13} /> {open ? 'Mostrar menos' : more}
        </button>
      )}
    </div>
  );
}

const TONE: Record<string, string> = { '-': 'out', '+': 'in', '@': 'gap' };

// The lines of a change in a file, with what goes out in red and what comes in in green.
const Change = ({ lines }: { lines: string[] }) =>
  lines.map((line, i) => (
    <span key={i} className={`change ${TONE[line[0]] ?? ''}`}>
      <i>{line[0] === '-' ? '−' : line[0] === '+' ? '+' : ''}</i>
      <span>{line[0] === '@' ? `⋯ ${line.slice(1)}` : line.slice(1) || ' '}</span>
    </span>
  ));

// The question an agent is stopped at, answered with a click: on the computer, on the phone, or straight from
// the home screen. Use the question's id as key: it is another card when it is another question.
export function QuestionCard({ wsId, id, q, onTerminal }: { wsId: string; id: string; q: Question; onTerminal?: () => void }) {
  const [sent, setSent] = useState<number | null>(null);
  const [checked, setChecked] = useState(() => q.options.flatMap((o, i) => (o.checked ? [i] : [])));
  const [writing, setWriting] = useState<number | null>(null);
  const [text, setText] = useState('');

  useEffect(() => {
    if (sent === null) return;
    // The card goes away when the answer goes through. Still here after a while, it did not.
    const again = () => setSent(null);
    const off = conn.on('error', again);
    const timer = window.setTimeout(again, 12_000);
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [sent]);

  const answer = (i: number, more: object = {}) => {
    setSent(i);
    agent.answer(wsId, id, { menuId: q.id, option: i, ...more });
  };
  const pick = (i: number) => (q.options[i].input ? setWriting(i) : answer(i));
  const busy = sent !== null;
  const asked = question(q);
  const { words, notes } = subject(q);
  const code = q.code.replace(/^Read\((.+)\)$/, '$1').split('\n');
  const spin = (i: number) => sent === i && <span className="spinner small" />;

  let answers: ReactNode;
  if (q.multi) {
    const submit = q.options.findIndex((o) => o.submit);
    answers = (
      <div className="options">
        {q.options.map((o, i) =>
          o.submit || o.input ? null : (
            <label key={i} className={`option check ${checked.includes(i) ? 'on' : ''}`}>
              <input type="checkbox" disabled={busy} checked={checked.includes(i)} onChange={(e) => setChecked(e.target.checked ? [...checked, i] : checked.filter((x) => x !== i))} />
              <span className="option-text">
                <b>{o.label}</b>
                {o.hint && <span>{o.hint}</span>}
              </span>
            </label>
          ),
        )}
        <div className="card-actions">
          <button className="btn primary" disabled={busy || !checked.length} onClick={() => answer(submit, { checked })}>
            {spin(submit)} Confirmar{checked.length ? ` (${checked.length})` : ''}
          </button>
        </div>
      </div>
    );
  } else if (isDecision(q)) {
    // Yes and no stand out; what makes the agent stop asking comes after, smaller.
    const order = q.options.map((o, i) => ({ o, i, said: option(o.label) }));
    const main = [order.find(({ o }) => isYes(o.label))!, order.find(({ o }) => isNo(o.label))!];
    answers = (
      <div className="decision">
        <div className="card-actions">
          {main.map(({ i, said, o }) => (
            <button key={i} className={`btn ${isYes(o.label) ? 'primary' : ''}`} disabled={busy} title={said.original} onClick={() => pick(i)}>
              {spin(i)} {said.text}
            </button>
          ))}
        </div>
        {order.length > 2 && (
          <div className="decision-more">
            {order
              .filter((x) => !main.includes(x))
              .map(({ i, said }) => (
                <button key={i} className="text-btn" disabled={busy} title={said.original} onClick={() => pick(i)}>
                  {spin(i)} {said.text}
                </button>
              ))}
          </div>
        )}
      </div>
    );
  } else {
    answers = (
      <div className="options">
        {q.options.map((o, i) => {
          const said = option(o.label);
          return (
            <button key={i} className={`option ${writing === i ? 'on' : ''}`} disabled={busy} title={said.original} onClick={() => pick(i)}>
              <span className="option-text">
                <b>{said.text}</b>
                {hintOf(o) && <span>{hintOf(o)}</span>}
              </span>
              {spin(i)}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section className="card ask" aria-label="Pergunta">
      <div className="card-over">
        <span>{kindOf(q)}</span>
      </div>
      <div className="card-title">
        <h3 title={asked.original}>{asked.text}</h3>
        {words.map((w) => (
          <p key={w}>{w}</p>
        ))}
      </div>
      {q.cut && (
        <p className="card-note">
          <Icon name="warning" size={15} />
          <span>{q.code ? 'O começo não coube na tela deste agente: aqui está só o final.' : 'O conteúdo não coube na tela deste agente.'} Confira no terminal antes de responder.</span>
        </p>
      )}
      {q.code && (
        <Fold more={`Ver tudo (${code.length} linhas)`}>
          <pre className="card-context">{q.change ? <Change lines={code} /> : code.join('\n')}</pre>
        </Fold>
      )}
      {q.plan && (
        <Fold more="Ver o plano inteiro">
          <div className="card-plan">
            <Markdown text={q.plan} />
          </div>
        </Fold>
      )}
      {notes.map((note) => (
        <p key={note} className="card-note">
          <Icon name="warning" size={15} />
          <span>{note}</span>
        </p>
      ))}
      {answers}
      {writing !== null && (
        <form
          className="card-write"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) answer(writing, { text });
          }}
        >
          <input autoFocus value={text} disabled={busy} onChange={(e) => setText(e.target.value)} placeholder="Escreva a sua resposta" />
          <button className="btn primary" disabled={busy || !text.trim()}>
            {spin(writing)} Enviar
          </button>
        </form>
      )}
      {onTerminal && (
        <button className="text-btn quiet" onClick={onTerminal}>
          Responder no terminal
        </button>
      )}
    </section>
  );
}

// ---- where the conversation stopped --------------------------------------------------------------------------

export function InterruptedCard({ wsId, a }: { wsId: string; a: AgentInfo }) {
  return (
    <section className="card stopped">
      <div className="card-title">
        <h3>Parou no meio</h3>
        <p>
          {a.name} foi fechado {ago(a.status.talk!.interrupted!.at)}, antes de terminar este pedido.
        </p>
      </div>
      <div className="card-actions">
        <button className="btn primary" onClick={() => agent.continue(wsId, a.id)}>
          <Icon name="play" size={14} /> Continuar de onde parou
        </button>
        <button className="btn ghost" onClick={() => agent.dismiss(wsId, a.id)}>
          Deixar assim
        </button>
      </div>
    </section>
  );
}

export function SuggestionCard({ wsId, a, talk, onOthers }: { wsId: string; a: AgentInfo; talk: NonNullable<Talk['suggestion']>; onOthers: () => void }) {
  return (
    <section className="card">
      <div className="card-over">
        <span>Conversa encontrada nesta pasta</span>
        <span>{when(talk.at)}</span>
      </div>
      <h3>{talk.title ?? talk.lastPrompt ?? 'Sem título'}</h3>
      {talk.title && talk.lastPrompt && <blockquote>{talk.lastPrompt}</blockquote>}
      <div className="card-actions">
        <button className="btn primary" onClick={() => agent.resume(wsId, a.id, talk.id)}>
          <Icon name="history" size={15} /> Retomar esta conversa
        </button>
        <button className="btn" onClick={onOthers}>
          Ver outras
        </button>
        <button className="btn ghost" onClick={() => agent.dismiss(wsId, a.id)}>
          Começar do zero
        </button>
      </div>
    </section>
  );
}

export function ClosedCard({ wsId, a, onTerminal }: { wsId: string; a: AgentInfo; onTerminal: () => void }) {
  const { problem, exitCode, talk } = a.status;
  const failed = Boolean(problem) || (exitCode !== null && exitCode !== 0);
  return (
    <section className={`card ${failed ? 'failed' : ''}`}>
      <h3>{failed ? `${a.name} não conseguiu abrir` : `${a.name} está fechado`}</h3>
      <p>{problem ?? (failed ? 'O programa parou com um erro. O terminal mostra o que aconteceu.' : talk?.lastPromptAt ? 'A conversa está guardada: ele volta de onde parou.' : 'Abra para começar a conversar.')}</p>
      <div className="card-actions">
        <button className="btn primary" onClick={() => agent.open(wsId, a.id)}>
          <Icon name="power" size={15} /> {failed ? 'Tentar de novo' : 'Abrir'}
        </button>
        {failed && (
          <button className="btn ghost" onClick={onTerminal}>
            Ver o terminal
          </button>
        )}
      </div>
    </section>
  );
}

// ---- what is going on ----------------------------------------------------------------------------------------

export function Doing({ wsId, a }: { wsId: string; a: AgentInfo }) {
  const now = useNow(1000);
  const { doing, since } = a.status;
  return (
    <div className="doing">
      <span className="spinner" />
      <span className="doing-text">{doing ?? 'Pensando…'}</span>
      <span className="doing-time">{lasting(now - since)}</span>
      <button className="btn small ghost" onClick={() => agent.stop(wsId, a.id)}>
        <Icon name="stop" size={13} /> Parar
      </button>
    </div>
  );
}

// The message got there, but its answer comes after what the agent is on now.
export const Later = ({ name }: { name: string }) => (
  <div className="doing">
    <span className="spinner" />
    <span className="doing-text wraps">{name} está terminando outra coisa. A resposta aparece aqui.</span>
  </div>
);

export const Opening = ({ a }: { a: AgentInfo }) => (
  <div className="doing">
    <span className="spinner" />
    <span className="doing-text">Abrindo {KIND_NAME[a.kind] && a.kind !== 'custom' ? `o ${KIND_NAME[a.kind]}` : a.name}…</span>
  </div>
);
