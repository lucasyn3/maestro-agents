import { useState, type CSSProperties, type ReactNode } from 'react';
import { Icon, type IconName } from '../ui/Icon';

// A small staged picture of each lesson: parts of the interface that come in one by one. Nothing in it works.
export type SceneName = 'comeco' | 'pedir' | 'arquivos' | 'perguntas' | 'avaliar' | 'acompanhar' | 'achar' | 'celular' | 'equipe' | 'aplicativos' | 'socorro';

const at = (s: number, more: CSSProperties = {}): CSSProperties => ({ animationDelay: `${s}s`, ...more });
const Me = ({ t, children }: { t: number; children: ReactNode }) => (
  <p className="sc-say me" style={at(t)}>
    {children}
  </p>
);
const It = ({ t, children }: { t: number; children: ReactNode }) => (
  <p className="sc-say" style={at(t)}>
    <img src="/favicon.svg" alt="" /> <span>{children}</span>
  </p>
);
// The button that gets pressed, with the pointer that comes to it.
const Press = ({ t, children, main }: { t: number; children: ReactNode; main?: boolean }) => (
  <span className={`sc-btn press ${main ? 'main' : ''}`} style={at(t + 0.6)}>
    {children}
    <svg className="sc-hand" style={at(t)} viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      <path d="M5 3l14 8-6.2 1.6L9.5 19z" />
    </svg>
  </span>
);
const Chip = ({ t, icon, children }: { t: number; icon: IconName; children: ReactNode }) => (
  <span className="sc-chip" style={at(t)}>
    <Icon name={icon} size={14} /> {children}
  </span>
);

const SCENES: Record<SceneName, () => ReactNode> = {
  comeco: () => (
    <div className="sc-flow">
      {(
        [
          ['chat', 'Você pede'],
          ['crown', 'O Maestro faz'],
          ['check', 'Você avalia'],
        ] as [IconName, string][]
      ).map(([icon, label], i) => (
        <span key={label} className="sc-tile" style={at(0.2 + i * 0.7)}>
          <i>
            <Icon name={icon} size={24} />
          </i>
          {label}
        </span>
      ))}
    </div>
  ),
  pedir: () => (
    <div className="sc-pair">
      <div>
        <small className="sc-tag" style={at(0.2)}>
          Vago
        </small>
        <Me t={0.4}>Faz um texto aí</Me>
      </div>
      <div>
        <small className="sc-tag good" style={at(1.2)}>
          Claro
        </small>
        <Me t={1.4}>Escreva um aviso curto para meus clientes: na sexta fecho às 14h. É para o WhatsApp, com um tom simpático.</Me>
      </div>
    </div>
  ),
  arquivos: () => (
    <>
      <div className="sc-box">
        <div className="sc-chips">
          <Chip t={0.3} icon="mic">
            áudio, 0:42
          </Chip>
          <Chip t={0.8} icon="image">
            foto.jpg
          </Chip>
          <Chip t={1.3} icon="file">
            clientes.xlsx
          </Chip>
        </div>
        <span className="sc-typed" style={at(1.8)}>
          Me diga quem ainda não pagou
        </span>
      </div>
      <It t={2.7}>Ouvi o áudio e li a planilha. Três clientes ainda não pagaram.</It>
    </>
  ),
  perguntas: () => (
    <>
      <div className="sc-card ask" style={at(0.2)}>
        <small>Permissão</small>
        <b>Posso criar este arquivo?</b>
        <span className="sc-dim">orçamento-carla.docx</span>
        <div className="sc-row">
          <Press t={1.2} main>
            Sim
          </Press>
          <span className="sc-btn">Não</span>
        </div>
      </div>
      <It t={2.5}>Pronto, o orçamento está em Arquivos prontos.</It>
    </>
  ),
  avaliar: () => (
    <div className="sc-card" style={at(0.2)}>
      <small>Respostas prontas</small>
      <b>Resposta para a Carla</b>
      <span className="sc-dim">Oi, Carla! O seu pedido fica pronto na quinta…</span>
      <div className="sc-row">
        <span className="sc-btn main">Aprovar</span>
        <Press t={1.1}>Pedir ajuste</Press>
        <span className="sc-btn">Recusar</span>
      </div>
      <span className="sc-note" style={at(2.3)}>
        Você disse: deixe mais curto
      </span>
    </div>
  ),
  acompanhar: () => (
    <div className="sc-card" style={at(0.1)}>
      <div className="sc-lanes">
        {[
          ['Maestro', 0, 34, 0.4],
          ['Pesquisa', 30, 40, 0.9],
          ['Revisão', 66, 34, 1.4],
        ].map(([name, left, width, t]) => (
          <div key={name}>
            <span>{name}</span>
            <em>
              <i style={at(Number(t), { left: `${left}%`, width: `${width}%` })} />
            </em>
          </div>
        ))}
      </div>
      <div className="sc-doing" style={at(2)}>
        <span className="spinner small" /> Escrevendo o relatório…
        <span className="sc-btn">
          <Icon name="stop" size={12} /> Parar
        </span>
      </div>
    </div>
  ),
  achar: () => (
    <div className="sc-card flat" style={at(0.1)}>
      <div className="sc-find">
        <Icon name="search" size={16} />
        <span className="sc-typed" style={at(0.5)}>
          orçamento carla
        </span>
      </div>
      {(
        [
          ['money', 'Orçamento da Carla', 'Orçamentos e contas · ontem'],
          ['chat', '“a Carla pediu desconto”', 'Conversa · segunda'],
        ] as [IconName, string, string][]
      ).map(([icon, title, where], i) => (
        <div key={title} className="sc-hit" style={at(1.5 + i * 0.4)}>
          <Icon name={icon} size={16} />
          <span>
            <b>{title}</b>
            <small>{where}</small>
          </span>
        </div>
      ))}
    </div>
  ),
  celular: () => (
    <div className="sc-devices">
      <div className="sc-screen" style={at(0.1)}>
        <Icon name="grid" size={46} />
        <small>código</small>
      </div>
      <span className="sc-wave" style={at(0.9)}>
        <Icon name="remote" size={26} />
      </span>
      <div className="sc-phone" style={at(1.3)}>
        <It t={2}>Terminei! Quer ver?</It>
        <Me t={2.8}>Aprovado</Me>
      </div>
    </div>
  ),
  equipe: () => (
    <div className="sc-team">
      <svg viewBox="0 0 300 130" aria-hidden>
        <path d="M150 34 C120 60 80 60 52 92" style={at(0.8)} pathLength={1} />
        <path d="M150 34 C150 60 150 70 150 92" style={at(1.1)} pathLength={1} />
        <path d="M150 34 C180 60 220 60 248 92" style={at(1.4)} pathLength={1} />
      </svg>
      <span className="lead" style={at(0.2)}>
        <Icon name="crown" size={15} /> Maestro
      </span>
      <span style={at(1.2, { left: '17%' })}>Pesquisa</span>
      <span style={at(1.5, { left: '50%' })}>Texto</span>
      <span style={at(1.8, { left: '83%' })}>Revisão</span>
    </div>
  ),
  aplicativos: () => (
    <>
      <Me t={0.2}>Pegue a planilha no Drive e faça a arte no Canva.</Me>
      <div className="sc-card ask" style={at(1.2)}>
        <b>Posso usar o Canva?</b>
        <div className="sc-row">
          <Press t={2.1} main>
            Sim
          </Press>
        </div>
      </div>
      <It t={3}>Pronto, a arte está no seu Canva.</It>
    </>
  ),
  socorro: () => (
    <>
      <div className="sc-card ask" style={at(0.2)}>
        <b>Parou no meio</b>
        <span className="sc-dim">Maestro foi fechado antes de terminar este pedido.</span>
        <div className="sc-row">
          <Press t={1.1} main>
            Continuar de onde parou
          </Press>
        </div>
      </div>
      <It t={2.4}>Voltei. Faltavam duas respostas, já estou terminando.</It>
    </>
  ),
};

export function Scene({ name }: { name: SceneName }) {
  const [run, setRun] = useState(0);
  return (
    <div className="scene">
      <div key={run} className="scene-stage" aria-hidden>
        {SCENES[name]()}
      </div>
      <button className="icon-btn scene-again" title="Ver a animação de novo" onClick={() => setRun(run + 1)}>
        <Icon name="refresh" size={15} />
      </button>
    </div>
  );
}
