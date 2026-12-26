import { useEffect, useState } from 'react';
import { needOf } from '../agents';
import { agent, useAgent } from '../store';
import { thousands } from '../talk/ContextMeter';
import { Markdown } from '../talk/Markdown';
import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

// Going on in a clean conversation without losing where things stand: the agent writes a summary, the person
// checks it, and a new conversation begins from it.
export function Handoff({ wsId, id, onClose }: { wsId: string; id: string; onClose: () => void }) {
  const a = useAgent(wsId, id);
  const talk = a?.status.talk;
  const handoff = talk?.handoff ?? null;
  const [goal, setGoal] = useState(handoff?.goal ?? '');
  const [text, setText] = useState(handoff?.text ?? '');
  const [mode, setMode] = useState<'read' | 'edit'>('read');
  const written = handoff?.state === 'ready' ? handoff.text : '';
  useEffect(() => setText(written), [written]);
  if (!a || !talk) return null;

  const busy = !['ready', 'off'].includes(a.status.state);
  const title = 'Limpar sem perder o contexto';

  if (handoff?.state === 'ready')
    return (
      <Modal
        title={title}
        size="wide"
        onClose={onClose}
        footer={
          <>
            <button className="btn ghost" onClick={() => agent.cancelHandoff(wsId, id)}>
              Descartar
            </button>
            <span className="spacer" />
            <button
              className="btn primary"
              disabled={!text.trim() || busy}
              onClick={() => {
                agent.renew(wsId, id, text);
                onClose();
              }}
            >
              <Icon name="renew" size={16} /> Começar conversa limpa
            </button>
          </>
        }
      >
        <div className="handoff-head">
          <p className="muted">Confira o que {a.name} vai levar para a conversa nova e corrija o que quiser. As últimas mensagens vão junto, na íntegra, e a conversa atual fica guardada em Conversas anteriores.</p>
          <Segmented
            label="Resumo"
            value={mode}
            options={[
              { id: 'read', label: 'Ler' },
              { id: 'edit', label: 'Editar' },
            ]}
            onChange={setMode}
          />
        </div>
        {mode === 'read' ? (
          <div className="handoff-text">
            <Markdown text={text} />
          </div>
        ) : (
          <textarea autoFocus className="handoff-edit" aria-label="Resumo" value={text} onChange={(e) => setText(e.target.value)} />
        )}
      </Modal>
    );

  if (handoff?.state === 'writing')
    return (
      <Modal title={title} onClose={onClose} footer={<button className="btn ghost" onClick={() => agent.cancelHandoff(wsId, id)}>Cancelar</button>}>
        <div className="handoff-wait">
          <span className="spinner" />
          <p>{needOf(a.status) === 'attention' ? `${a.name} está com uma pergunta aberta. Responda na conversa para ele continuar.` : `${a.name} está escrevendo o resumo. Pode fechar esta janela: eu aviso na conversa quando ficar pronto.`}</p>
        </div>
      </Modal>
    );

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn primary" disabled={busy || !talk.lastPromptAt} onClick={() => agent.handoff(wsId, id, goal)}>
            Preparar o resumo
          </button>
        </>
      }
    >
      <ol className="handoff-steps">
        <li>
          <b>{a.name} escreve um resumo</b> com o objetivo, o que foi decidido, suas preferências, os arquivos e o que falta.
        </li>
        <li>
          <b>Você confere e corrige</b> antes de qualquer coisa mudar.
        </li>
        <li>
          <b>A conversa recomeça limpa</b> a partir dele. A atual fica guardada, e {a.name} sabe onde procurar um detalhe antigo.
        </li>
      </ol>
      <label className="field">
        <span>O que vem a seguir? (opcional)</span>
        <textarea rows={2} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Com isso ele já começa a trabalhar. Sem isso, ele espera você." />
      </label>
      {handoff?.state === 'failed' && <p className="form-error">O resumo não saiu. Veja a conversa e tente de novo; nada foi perdido.</p>}
      {busy && <p className="muted">Espere {a.name} terminar o que está fazendo.</p>}
      {talk.context && <p className="muted">Tamanho atual da conversa: {thousands(talk.context.tokens)} tokens.</p>}
    </Modal>
  );
}
