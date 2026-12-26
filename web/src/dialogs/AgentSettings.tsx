import { useState } from 'react';
import { conn } from '../api';
import { openDialog } from '../nav';
import { useProject } from '../store';
import type { TerminalModel, WorkspaceState } from '../types';
import { Avatar } from '../ui/Avatar';
import { Row, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { ask, leaving } from '../ui/Confirm';

export function AgentSettings({ workspace, node, onClose }: { workspace: WorkspaceState; node: TerminalModel; onClose: () => void }) {
  const { snapshot, roles } = workspace;
  const [name, setName] = useState(node.name);
  const [roleId, setRoleId] = useState(node.roleId ?? '');
  const [command, setCommand] = useState(node.command ?? '');
  const [cwd, setCwd] = useState(node.cwd ?? '');
  const team = useProject(snapshot.id)?.agents ?? [];
  const a = team.find((x) => x.id === node.id);
  const others = snapshot.nodes.filter((n) => n.id !== node.id && (n.type === 'terminal' || n.type === 'note'));
  const linkTo = (id: string) => snapshot.edges.find((e) => (e.a === node.id && e.b === id) || (e.b === node.id && e.a === id));
  const restarts = roleId !== (node.roleId ?? '') || command !== (node.command ?? '') || cwd.trim() !== (node.cwd ?? '');

  const save = () => {
    const patch: Record<string, unknown> = {};
    if (name.trim() && name.trim() !== node.name) patch.name = name.trim();
    if (restarts) Object.assign(patch, { roleId: roleId || null, command, cwd: cwd.trim() || null });
    if (Object.keys(patch).length) conn.send({ t: 'node:update', id: node.id, patch });
    onClose();
  };
  const remove = async () => {
    if (!(await ask(leaving(node.name)))) return;
    conn.send({ t: 'node:remove', id: node.id });
    onClose();
  };

  return (
    <Modal
      title="Ajustes do agente"
      onClose={onClose}
      footer={
        <>
          <button className="btn danger" onClick={remove}>
            <Icon name="trash" size={15} /> Remover
          </button>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={save}>
            Salvar
          </button>
        </>
      }
    >
      <div className="two">
        <label className="field">
          <span>Nome</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Papel</span>
          <select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="">Sem papel definido</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button className="text-btn" onClick={() => openDialog({ kind: 'roles' })}>
        Criar ou editar papéis
      </button>

      <h3 className="form-title">Com quem ele conversa</h3>
      {others.length ? (
        <div className="rows">
          {others.map((n) => {
            const link = linkTo(n.id);
            const other = team.find((x) => x.id === n.id);
            return (
              <Row
                key={n.id}
                icon={
                  other ? (
                    <Avatar agent={other} size={32} mark={false} />
                  ) : (
                    <span className="row-icon">
                      <Icon name="note" size={16} />
                    </span>
                  )
                }
                title={n.name}
                note={n.type === 'note' ? 'Nota: ele pode ler e escrever' : other?.role !== n.name && other?.role}
              >
                <Switch on={Boolean(link)} label={`Conversar com ${n.name}`} onChange={(on) => conn.send(on ? { t: 'edge:add', a: node.id, b: n.id } : { t: 'edge:remove', id: link!.id })} />
              </Row>
            );
          })}
        </div>
      ) : (
        <p className="muted">Quando houver outros agentes ou notas no projeto, escolha aqui com quem ele pode falar.</p>
      )}

      <div className="rows">
        <Row title="Modo Maestro" note="Ele pode chamar outros agentes, dar papéis a eles e dispensá-los.">
          <Switch on={Boolean(node.maestro)} label="Modo Maestro" onChange={(maestro) => conn.send({ t: 'node:update', id: node.id, patch: { maestro } })} />
        </Row>
      </div>

      <details className="advanced">
        <summary>Avançado</summary>
        <label className="field">
          <span>Comando</span>
          <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="vazio abre um terminal comum" spellCheck={false} />
        </label>
        <label className="field">
          <span>Pasta de trabalho</span>
          <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={snapshot.dir} spellCheck={false} />
        </label>
      </details>
      {restarts && a && (
        <p className="note">
          <Avatar agent={a} size={20} mark={false} /> Ao salvar, {node.name} reinicia{a.status.talk ? ' e volta na mesma conversa' : ''}.
        </p>
      )}
    </Modal>
  );
}
