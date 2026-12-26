import { useEffect, useRef, useState } from 'react';
import { startLead } from '../home/lead';
import { closeDialog, getNav, go, goHome, LAST_PROJECT, openAgent, openDialog, recall, remember, setNav } from '../nav';
import { useSmall } from '../small';
import { getStore, useStore } from '../store';
import { suggest } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { LESSONS, type Lesson } from './lessons';
import { Scene } from './Scene';
import { startTour } from './Tour';

const SEEN = 'maestro.aulas';
const seenLessons = () => (recall(SEEN) ?? '').split(' ').filter(Boolean);

// Leaves a request written in the conversation with the Maestro, for the person to read, change and send.
async function tryIt(text: string) {
  const usable = (getStore().projects ?? []).filter((p) => !p.missing && !p.problem);
  const project = usable.find((p) => p.id === getNav().project) ?? usable.find((p) => p.id === recall(LAST_PROJECT)) ?? usable[0];
  if (!project) {
    goHome();
    return toast({ title: 'Primeiro, dê um nome ao seu trabalho', message: 'Depois é só voltar em Como usar e escolher um exemplo.' });
  }
  try {
    const lead = project.agents.find((a) => a.maestro)?.id ?? (await startLead(project.id));
    suggest(lead, text);
    openAgent(project.id, lead);
  } catch (e) {
    toast({ title: 'Não consegui abrir a conversa', message: (e as Error).message });
  }
}

function Page({ lesson: l, small }: { lesson: Lesson; small: boolean }) {
  return (
    <article className="lesson">
      <Scene key={l.id} name={l.id} />
      <h3>{l.title}</h3>
      <p className="lesson-lead">{l.lead}</p>
      <ol>
        {l.steps.map((s) => (
          <li key={s.title}>
            <b>{s.title}</b>
            <span>{(small && s.phone) || s.text}</span>
          </li>
        ))}
      </ol>
      {l.tip && <p className="lesson-tip">{(small && l.phoneTip) || l.tip}</p>}
      {l.tries && (
        <div className="lesson-tries">
          <h4>Experimente agora</h4>
          <p className="muted">O texto vai para a caixa de mensagem. Você muda o que quiser antes de enviar.</p>
          <div className="examples">
            {l.tries.map((t) => (
              <button key={t} onClick={() => void tryIt(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
      {l.open && (
        <button className="btn" onClick={() => openDialog({ kind: l.open!.dialog })}>
          {l.open.label}
        </button>
      )}
    </article>
  );
}

// "Como usar": short lessons, open at any time. On a small screen the list comes first and each lesson replaces it.
export function Help({ id }: { id?: string }) {
  const small = useSmall();
  const lessons = LESSONS.filter((l) => !small || !l.computerOnly);
  const [seen, setSeen] = useState(seenLessons);
  const [first] = useState(() => lessons.find((l) => !seenLessons().includes(l.id)) ?? lessons[0]);
  const team = useStore((s) => s.projects)?.some((p) => !p.missing && p.agents.length > 0);
  const lesson = lessons.find((l) => l.id === id) ?? (small ? null : first);
  const page = useRef<HTMLDivElement>(null);
  const show = (next?: string) => setNav({ dialog: { kind: 'help', id: next } });

  useEffect(() => {
    if (!lesson) return;
    page.current?.scrollTo(0, 0);
    const all = [...new Set([...seenLessons(), lesson.id])];
    remember(SEEN, all.join(' '));
    setSeen(all);
  }, [lesson?.id]);

  const index = lesson ? lessons.indexOf(lesson) : -1;
  const next = lessons[index + 1];
  const count = lessons.filter((l) => seen.includes(l.id)).length;
  return (
    <Modal
      title="Como usar o Maestro"
      size="full"
      onClose={closeDialog}
      footer={
        lesson && (
          <>
            {small ? (
              <button className="btn ghost" onClick={() => show()}>
                Todas as lições
              </button>
            ) : (
              index > 0 && (
                <button className="btn ghost" onClick={() => show(lessons[index - 1].id)}>
                  Anterior
                </button>
              )
            )}
            <span className="spacer" />
            <button className="btn primary" onClick={() => (next ? show(next.id) : closeDialog())}>
              {!next ? 'Concluir' : small ? 'Próxima' : `Próxima: ${next.title}`}
            </button>
          </>
        )
      }
    >
      <div className="help">
        {(!small || !lesson) && (
          <nav className="help-list" aria-label="Lições">
            {!small && team && (
              <button className="help-tour" onClick={startTour}>
                <Icon name="play" size={15} />
                <span>
                  <b>Passeio guiado</b>
                  <small>1 minuto, na própria tela</small>
                </span>
              </button>
            )}
            <p className="help-count">
              {count === lessons.length ? 'Você já viu todas as lições' : `${count} de ${lessons.length} lições vistas`}
              <progress value={count} max={lessons.length} />
            </p>
            {lessons.map((l) => (
              <button key={l.id} className={l === lesson ? 'on' : ''} aria-current={l === lesson ? 'page' : undefined} onClick={() => show(l.id)}>
                <Icon name={l.icon} size={17} />
                <span>{l.title}</span>
                {seen.includes(l.id) && (
                  <span className="help-seen" title="Já vista">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
            ))}
          </nav>
        )}
        {lesson && (
          <div className="help-page" ref={page}>
            <Page lesson={lesson} small={small} />
          </div>
        )}
      </div>
    </Modal>
  );
}

export const openHelp = (id?: string) => go({ dialog: { kind: 'help', id } });
