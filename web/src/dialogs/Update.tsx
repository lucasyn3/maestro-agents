import { needOf, plural } from '../agents';
import { useStore } from '../store';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { opensAgain, restart, startUpdate, useUpdate } from '../update';

// The new version of Maestro: what is in it and the button that does everything.
export function Update({ onClose }: { onClose: () => void }) {
  const update = useUpdate();
  const working = useStore((s) => (s.projects ?? []).flatMap((p) => p.agents).filter((a) => needOf(a.status) === 'working').length);
  if (!update?.next || update.state === 'none')
    return (
      <Modal title="Atualização do Maestro" size="small" onClose={onClose}>
        <p>Você já está na versão mais nova.</p>
      </Modal>
    );
  const { state, next, current, problem, progress } = update;
  const bigger = next.version !== current?.version; // otherwise, only fixes to the same version
  const busy = state === 'working';
  const again = opensAgain();
  return (
    <Modal
      title={bigger ? `Maestro ${next.version}` : 'Correções do Maestro'}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {busy ? 'Continuar usando' : 'Depois'}
          </button>
          {state === 'ready' ? (
            again && (
              <button className="btn primary" onClick={restart}>
                <Icon name="refresh" size={15} /> Fechar e abrir atualizado
              </button>
            )
          ) : (
            <button className="btn primary" disabled={busy} onClick={startUpdate}>
              {busy ? <span className="spinner small" /> : <Icon name="down" size={15} />}
              {busy ? (progress ? `Baixando, ${Math.round(progress * 100)}%` : 'Atualizando…') : state === 'failed' ? 'Tentar de novo' : 'Atualizar agora'}
            </button>
          )}
        </>
      }
    >
      <div className="update">
        {current && <p className="muted">{bigger ? `Versão nova. Você está na ${current.version}.` : `Para a versão ${current.version}, a mesma que você usa.`}</p>}
        {next.changes.length > 0 && (
          <>
            <h3>{bigger ? 'O que tem de novo' : 'O que mudou'}</h3>
            <ul>
              {next.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </>
        )}
        {problem && (
          <p className="form-error" role="alert">
            {problem}
          </p>
        )}
        {state === 'ready' && !again ? (
          <p>A versão nova já está no computador. Feche o Maestro e abra de novo com npm start, na pasta dele, para começar a usar.</p>
        ) : (
          <p className="muted">
            {again ? 'O Maestro fecha e abre sozinho. Pode levar alguns minutos.' : 'Baixa a versão nova. Ela começa a valer quando você fechar e abrir o Maestro.'} Suas conversas e projetos ficam guardados.
          </p>
        )}
        {working > 0 && state !== 'ready' && again && (
          <p className="update-busy">
            <Icon name="warning" size={16} /> {plural(working, 'agente está trabalhando e vai parar', 'agentes estão trabalhando e vão parar')}. Depois, use Continuar de onde parou.
          </p>
        )}
      </div>
    </Modal>
  );
}
