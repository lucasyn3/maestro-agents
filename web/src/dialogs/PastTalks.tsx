import { useEffect, useState } from 'react';
import { api } from '../api';
import { agent, useAgent } from '../store';
import { when } from '../time';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

interface Past {
  id: string;
  title: string | null;
  lastPrompt: string | null;
  at: number;
  mine: boolean; // this agent had it; the others were found in its folder
  usedBy: string | null;
}

export function PastTalks({ wsId, id, onClose }: { wsId: string; id: string; onClose: () => void }) {
  const a = useAgent(wsId, id);
  const [list, setList] = useState<Past[] | null>(null);
  const [problem, setProblem] = useState('');
  const current = a?.status.talk;

  useEffect(() => {
    api<Past[]>('GET', `/workspaces/${wsId}/agents/${id}/conversations`).then(setList, (e) => setProblem(e.message));
  }, [wsId, id]);

  const leave = (run: () => void) => {
    run();
    onClose();
  };

  return (
    <Modal title={`Conversas de ${a?.name ?? ''}`} onClose={onClose}>
      <div className="rows">
        <button className="talk-row" onClick={() => leave(() => agent.fresh(wsId, id))}>
          <span className="row-icon">
            <Icon name="plus" size={16} />
          </span>
          <span className="row-text">
            <span className="row-title">Nova conversa</span>
            <span className="row-note">Começa do zero; a atual fica guardada aqui</span>
          </span>
        </button>
        {current && current.lastPromptAt > 0 && (
          <div className="talk-row current">
            <span className="row-icon">
              <Icon name="check" size={16} />
            </span>
            <span className="row-text">
              <span className="row-title">{current.title ?? current.lastPrompt}</span>
              <span className="row-note">Aberta agora</span>
            </span>
          </div>
        )}
        {problem && <p className="form-error">{problem}</p>}
        {!list && !problem && (
          <div className="center-note small">
            <span className="spinner" />
          </div>
        )}
        {list?.map((c) => (
          <button key={c.id} className="talk-row" disabled={Boolean(c.usedBy)} onClick={() => leave(() => agent.resume(wsId, id, c.id))}>
            <span className="row-icon">
              <Icon name="history" size={16} />
            </span>
            <span className="row-text">
              <span className="row-title">{c.title ?? c.lastPrompt ?? 'Sem título'}</span>
              <span className="row-note">{c.usedBy ? `Aberta em ${c.usedBy}` : ((c.title && c.lastPrompt) || (c.mine ? 'Conversa deste agente' : 'Encontrada nesta pasta'))}</span>
            </span>
            <span className="row-time">{when(c.at)}</span>
          </button>
        ))}
        {list?.length === 0 && <p className="muted">Nenhuma outra conversa guardada.</p>}
      </div>
    </Modal>
  );
}
