import { useState } from 'react';
import { conn } from '../api';
import { openAgent } from '../nav';
import type { WorkspaceState } from '../types';
import { Row, Switch } from '../ui/controls';
import { Modal } from '../ui/Modal';

export interface NewTerminal {
  name: string;
  presetId: string | null;
  command: string;
  kind: string;
  color: string;
  roleId: string | null;
  maestro: boolean;
  cwd: string | null;
}

// Without `onCreate` the agent takes the first free place on the canvas and its conversation opens.
export function NewAgent({ workspace, onClose, onCreate }: { workspace: WorkspaceState; onClose: () => void; onCreate?: (t: NewTerminal) => void }) {
  const { presets, roles, snapshot } = workspace;
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '');
  const preset = presets.find((p) => p.id === presetId);
  const [name, setName] = useState('');
  const [command, setCommand] = useState(preset?.command ?? '');
  const [roleId, setRoleId] = useState('');
  const [maestro, setMaestro] = useState(false);
  const [cwd, setCwd] = useState('');
  const role = roles.find((r) => r.id === roleId);

  const create = () => {
    const node: NewTerminal = {
      name: name.trim() || role?.name || preset?.name || 'Agente',
      presetId: preset?.id ?? null,
      command,
      kind: preset && command === preset.command ? preset.kind : 'custom',
      color: preset?.color ?? '#5c84ff',
      roleId: roleId || null,
      maestro,
      cwd: cwd.trim() || null,
    };
    if (onCreate) {
      onCreate(node);
      return onClose();
    }
    const reqId = Math.random().toString(36).slice(2);
    const off = conn.on('node:added', (m) => {
      if (m.reqId !== reqId) return;
      off();
      openAgent(snapshot.id, m.id);
    });
    conn.send({ t: 'node:add', reqId, node: { type: 'terminal', ...node } });
  };

  return (
    <Modal
      title="Novo agente"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" onClick={create}>
            Criar agente
          </button>
        </>
      }
    >
      <div className="field">
        <span>Quem vai trabalhar</span>
        <div className="choices">
          {presets.map((p) => (
            <button
              key={p.id}
              className={`choice ${p.id === presetId ? 'on' : ''}`}
              onClick={() => {
                setPresetId(p.id);
                setCommand(p.command);
              }}
            >
              <span className="swatch" style={{ background: p.color }} />
              {p.name}
            </button>
          ))}
        </div>
      </div>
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
        {role && <small>{role.prompt.length > 180 ? `${role.prompt.slice(0, 180)}…` : role.prompt}</small>}
      </label>
      <label className="field">
        <span>Nome</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={role?.name ?? preset?.name ?? 'Agente'} />
      </label>
      <Row title="Modo Maestro" note="Este agente pode chamar outros, dar papéis a eles e dispensá-los.">
        <Switch on={maestro} onChange={setMaestro} label="Modo Maestro" />
      </Row>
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
    </Modal>
  );
}
