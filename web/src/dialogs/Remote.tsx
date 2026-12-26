import { agent, useAgent, useProject, useStore } from '../store';
import type { AgentInfo, Project } from '../types';
import { Avatar } from '../ui/Avatar';
import { CopyButton, Row, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { Qr } from '../ui/Qr';

const wants = (a: AgentInfo) => Boolean(a.status.remote && (a.status.remote.on || a.status.remote.wanted));

function told(a: AgentInfo) {
  const r = a.status.remote!;
  if (r.on) return 'Ligado';
  if (!r.wanted) return 'Desligado';
  return a.status.state === 'off' ? 'Liga quando ele abrir' : 'Ligando… (assim que ele ficar livre)';
}

// Claude's own Remote Control: the same conversation, live, in the Claude app.
export function RemoteList({ projects }: { projects: Project[] }) {
  const all = projects.flatMap((project) => project.agents.filter((a) => a.status.remote).map((a) => ({ project, a })));
  if (!all.length) return <p className="muted">Só o Claude Code tem controle remoto, e nenhum agente daqui usa ele.</p>;
  const everyOn = all.every(({ a }) => wants(a));
  return (
    <>
      <div className="rows">
        {all.map(({ project, a }) => (
          <Row key={a.id} icon={<Avatar agent={a} size={30} mark={false} />} title={a.name} note={`${projects.length > 1 ? `${project.name} · ` : ''}${told(a)}`}>
            {a.status.remote!.url && (
              <a className="btn small" href={a.status.remote!.url} target="_blank" rel="noreferrer">
                Abrir
              </a>
            )}
            <Switch on={wants(a)} label={`Controle remoto de ${a.name}`} onChange={(on) => agent.remote(project.id, a.id, on)} />
          </Row>
        ))}
      </div>
      {all.length > 1 && (
        <button className="btn" onClick={() => all.forEach(({ project, a }) => wants(a) === everyOn && agent.remote(project.id, a.id, !everyOn))}>
          <Icon name="remote" size={16} /> {everyOn ? 'Desligar em todos' : 'Ligar em todos'}
        </button>
      )}
    </>
  );
}

export function Remote({ wsId, id, onClose }: { wsId: string; id: string; onClose: () => void }) {
  const a = useAgent(wsId, id);
  const remote = a?.status.remote;
  if (!remote) return null;
  const url = remote.on ? remote.url : null;
  return (
    <Modal title="Controle remoto" onClose={onClose}>
      <Row icon={<Avatar agent={a} size={36} mark={false} />} title={a.name} note={told(a)}>
        <Switch on={wants(a)} label={`Controle remoto de ${a.name}`} onChange={(on) => agent.remote(wsId, id, on)} />
      </Row>
      <p className="muted">A mesma conversa aparece ao vivo no app do Claude, na conta que está aberta neste computador. Dá para acompanhar e responder de qualquer lugar, com o Maestro ligado aqui.</p>
      {url && (
        <div className="qr-card">
          <Qr text={url} label="Código para abrir a conversa no celular" />
          <div>
            <p>Aponte a câmera do celular para o código, ou abra pelo endereço.</p>
            <div className="card-actions">
              <a className="btn primary" href={url} target="_blank" rel="noreferrer">
                <Icon name="external" size={15} /> Abrir no app do Claude
              </a>
              <CopyButton className="btn" text={url} label="Copiar endereço" />
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// Every agent of a project, or of all of them.
export function RemoteAll({ wsId, onClose }: { wsId: string | null; onClose: () => void }) {
  const project = useProject(wsId);
  const projects = useStore((s) => s.projects) ?? [];
  return (
    <Modal title="Controle remoto" onClose={onClose}>
      <p className="muted">Com o controle remoto ligado, a conversa do agente aparece ao vivo no app do Claude, na conta que está aberta neste computador.</p>
      <RemoteList projects={project ? [project] : projects} />
    </Modal>
  );
}
