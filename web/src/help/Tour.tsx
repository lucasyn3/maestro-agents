import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { startingAgent } from '../agents';
import { getNav, go, lastAgent, LAST_PROJECT, recall, remember, setNav, useNav, type View } from '../nav';
import { getStore } from '../store';
import { Scene } from './Scene';

// The guided tour: goes over the real screen, lighting one part at a time. It starts by itself once, right after
// someone creates their first project, and again whenever it is asked for in "Como usar".
interface Step {
  title: string;
  text: string;
  target?: string; // what to light; without it, or when it is not on the screen, the text comes in the middle
  view?: View;
  picture?: ReactNode;
}

const STEPS: Step[] = [
  { title: 'Bem-vindo ao Maestro', text: 'Em 1 minuto eu mostro onde fica cada coisa. Dá para sair quando quiser.', view: 'talk' },
  { title: 'Peça aqui', text: 'Escreva o que você precisa, do seu jeito, e aperte Enter. Pode pedir várias coisas de uma vez.', target: '.dock .composer', view: 'talk' },
  { title: 'Ou mande um áudio, uma foto, um arquivo', text: 'O clipe anexa qualquer arquivo e o microfone grava a sua voz. Também dá para arrastar o arquivo para cá.', target: '.dock .composer-actions > .icon-btn', view: 'talk' },
  { title: 'Às vezes ele pergunta', text: 'Antes de mexer em algo, aparece um cartão assim na conversa. Ele espera a sua resposta.', picture: <Scene name="perguntas" />, view: 'talk' },
  { title: 'O que fica pronto vem para cá', text: 'Em Categorias ficam as mensagens, os textos, as tarefas e os arquivos. Você aprova, pede um ajuste ou recusa.', target: '.head [data-id="areas"]', view: 'areas' },
  { title: 'Veja o andamento', text: 'Acompanhar mostra quem está trabalhando e o que já foi feito.', target: '.head [data-id="activity"]', view: 'activity' },
  { title: 'Seus projetos', text: 'Use um para cada trabalho ou cliente. Clique num nome para abrir a conversa.', target: '.side-scroll .group, .side-scroll > .side-link', view: 'talk' },
  { title: 'Ache qualquer coisa', text: 'Procura em todas as conversas, categorias e notas. O atalho é Ctrl+K.', target: '[data-tour="search"]', view: 'talk' },
  { title: 'Leve no bolso', text: 'Conecte o celular para pedir e aprovar longe do computador.', target: '[data-tour="phone"]', view: 'talk' },
  { title: 'Ficou com dúvida?', text: 'As lições estão aqui, com exemplos prontos para usar. Agora é a sua vez: faça o primeiro pedido.', target: '[data-tour="help"]', view: 'talk' },
];

const DONE = 'maestro.passeio';
const PATIENCE = 1500; // for the lit part to show up
const GAP = 14;
const PAD = 6;

let running = false;
const listeners = new Set<() => void>();
const set = (on: boolean) => {
  running = on;
  listeners.forEach((l) => l());
};

export function startTour() {
  const projects = (getStore().projects ?? []).filter((p) => !p.missing && p.agents.length);
  const here = getNav();
  const project = projects.find((p) => p.id === here.project) ?? projects.find((p) => p.id === recall(LAST_PROJECT)) ?? projects[0];
  if (project) go({ project: project.id, agent: (project.id === here.project && here.agent) || startingAgent(project, lastAgent(project.id)), view: 'talk' });
  set(true);
}
export const startFirstTour = () => void (recall(DONE) === null && set(true));

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Around everything the selector finds, or null when nothing of it is on the screen.
function around(selector: string): Box | null {
  const all = [...document.querySelectorAll<HTMLElement>(selector)].map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
  if (!all.length) return null;
  const x = Math.max(4, Math.min(...all.map((r) => r.left)) - PAD);
  const y = Math.max(4, Math.min(...all.map((r) => r.top)) - PAD);
  const right = Math.min(window.innerWidth - 4, Math.max(...all.map((r) => r.right)) + PAD);
  const bottom = Math.min(window.innerHeight - 4, Math.max(...all.map((r) => r.bottom)) + PAD);
  return { x, y, w: right - x, h: bottom - y };
}

// Next to the lit part, on the first side with room, and always whole on the screen.
function place(b: Box | null, w: number, h: number) {
  const [W, H] = [window.innerWidth, window.innerHeight];
  const inside = (v: number, max: number) => Math.max(12, Math.min(v, max - 12));
  if (!b) return { left: (W - w) / 2, top: (H - h) / 2 };
  const [cx, cy] = [b.x + b.w / 2 - w / 2, b.y + b.h / 2 - h / 2];
  const spot =
    b.y - GAP - h > 12 && b.w > w / 2
      ? { left: cx, top: b.y - GAP - h }
      : b.x + b.w + GAP + w < W - 12
        ? { left: b.x + b.w + GAP, top: cy }
        : b.y + b.h + GAP + h < H - 12
          ? { left: cx, top: b.y + b.h + GAP }
          : { left: b.x - GAP - w, top: cy };
  return { left: inside(spot.left, W - w), top: inside(spot.top, H - h) };
}

function Show() {
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [ready, setReady] = useState(false);
  const [spot, setSpot] = useState({ left: 0, top: 0 });
  const card = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const { dialog } = useNav();
  const step = STEPS[at];
  const last = at === STEPS.length - 1;

  const end = () => {
    remember(DONE, '1');
    if (getNav().project) setNav({ view: 'talk' });
    set(false);
    // The box to write in is where to go from here.
    window.setTimeout(() => document.querySelector<HTMLElement>('.dock textarea')?.focus(), 50);
  };
  const move = (by: number) => (at + by >= STEPS.length ? end() : setAt(Math.max(0, at + by)));
  const act = useRef({ end, move });
  act.current = { end, move };

  // Something else was opened over it, such as the question before closing the program.
  useEffect(() => {
    if (dialog) act.current.end();
  }, [dialog]);

  // The lit part may take a moment to be there, and moves with the window.
  useEffect(() => {
    if (step.view && getNav().project && getNav().view !== step.view) setNav({ view: step.view });
    const since = Date.now();
    setReady(!step.target);
    const look = () => {
      const found = step.target ? around(step.target) : null;
      if (found || !step.target || Date.now() - since > PATIENCE) {
        setBox((b) => (JSON.stringify(b) === JSON.stringify(found) ? b : found));
        setReady(true);
      }
    };
    look();
    const id = window.setInterval(look, 120);
    window.addEventListener('resize', look);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', look);
    };
  }, [step]);

  useLayoutEffect(() => {
    const el = card.current;
    if (el) setSpot(place(box, el.offsetWidth, el.offsetHeight));
  }, [box, at, ready]);
  useEffect(() => {
    if (ready) main.current?.focus();
  }, [at, ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') act.current.end();
      else if (e.key === 'ArrowRight') act.current.move(1);
      else if (e.key === 'ArrowLeft') act.current.move(-1);
      else if (e.key === 'Tab') {
        const stops = [...(card.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const i = stops.indexOf(document.activeElement as HTMLElement);
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return createPortal(
    <div className={`tour ${box ? '' : 'no-light'}`}>
      {box && <div className="tour-light" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
      <div ref={card} className={`tour-card ${ready ? '' : 'waiting'}`} style={spot} role="dialog" aria-modal aria-labelledby="tour-title" aria-describedby="tour-text">
        {step.picture}
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-text">{step.text}</p>
        <footer>
          <span className="tour-count">
            {at + 1} de {STEPS.length}
          </span>
          <span className="spacer" />
          {!last && (
            <button className="btn small ghost" onClick={end}>
              Sair
            </button>
          )}
          {at > 0 && (
            <button className="btn small" onClick={() => move(-1)}>
              Voltar
            </button>
          )}
          <button ref={main} className="btn small primary" onClick={() => move(1)}>
            {at === 0 ? 'Vamos lá' : last ? 'Fazer meu pedido' : 'Próximo'}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

export function Tour() {
  const on = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => running,
  );
  return on ? <Show /> : null;
}
