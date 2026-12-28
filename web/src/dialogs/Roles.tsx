import { Fragment, useState } from 'react';
import { api, conn } from '../api';
import { openDialog } from '../nav';
import { grouped, isReady } from '../roles';
import { plural } from '../agents';
import type { Role, WorkspaceState } from '../types';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { ask } from '../ui/Confirm';

const COLORS = ['#3b82f6', '#14b8a6', '#10b981', '#eab308', '#f59e0b', '#ef4444', '#ec4899', '#a855f7'];

export function Roles({ workspace, onClose }: { workspace: WorkspaceState; onClose: () => void }) {
  const { roles, snapshot } = workspace;
  const blank: Role = { id: '', name: '', color: COLORS[roles.length % COLORS.length], prompt: '', scope: 'workspace' };
  const [editing, setEditing] = useState<Role>(roles[0] ?? blank);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const ready = editing.scope === 'ready';
  const mine = Boolean(editing.id) && !ready; // saved by the person
  const changed = mine && isReady(editing.id); // from a ready-made one
  const users = snapshot.nodes.filter((n) => n.type === 'terminal' && n.roleId === editing.id && editing.id);

  const attempt = async (run: () => Promise<void>) => {
    setBusy(true);
    setProblem('');
    try {
      await run();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    attempt(async () => {
      setEditing(await api<Role>('POST', '/roles', { wsId: snapshot.id, role: { ...editing, scope: ready ? 'global' : editing.scope } }));
      if (!users.length) return toast({ title: 'Papel salvo', message: 'Escolha este papel ao criar um agente ou nos ajustes dele.' });
      if (await ask({ title: 'Papel salvo. Reiniciar quem usa?', text: `${plural(users.length, 'agente precisa', 'agentes precisam')} reiniciar para seguir as novas instruções. Cada um volta na mesma conversa.`, yes: 'Reiniciar agora', no: 'Depois' }))
        for (const n of users) conn.send({ t: 'term:restart', id: n.id });
    });
  const remove = async () => {
    if (!(await ask({ ...(changed ? { title: 'Voltar ao original?', text: 'As suas mudanças neste papel serão apagadas.', yes: 'Voltar ao original' } : { title: 'Apagar este papel?', text: `${editing.name}${users.length ? `. ${plural(users.length, 'agente fica', 'agentes ficam')} sem papel definido.` : ''}`, yes: 'Apagar' }), danger: true }))) return;
    void attempt(async () => {
      await api('DELETE', `/roles/${editing.id}?ws=${snapshot.id}`);
      setEditing(roles.find((r) => r.id !== editing.id) ?? blank);
    });
  };

  return (
    <Modal
      title="Papéis"
      size="wide"
      onClose={onClose}
      footer={
        <>
          {mine && (
            <button className="btn danger" disabled={busy} onClick={remove}>
              {!changed && <Icon name="trash" size={15} />} {changed ? 'Voltar ao original' : 'Apagar'}
            </button>
          )}
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Fechar
          </button>
          <button className={`btn ${editing.id ? '' : 'primary'}`} disabled={busy || !editing.name.trim()} onClick={() => void save()}>
            Salvar papel
          </button>
          {editing.id && (
            <button className="btn primary" disabled={busy} onClick={() => openDialog({ kind: 'new-agent', id: editing.id })}>
              Criar agente
            </button>
          )}
        </>
      }
    >
      <p className="muted">Um papel é o que você quer que o agente seja: o que ele faz, como trabalha e o que entrega. Escolha um pronto para a sua profissão ou escreva o seu.</p>
      <div className="split">
        <div className="split-list roles-list">
          <button className={`list-item new ${editing.id ? '' : 'on'}`} onClick={() => setEditing(blank)}>
            <Icon name="plus" size={14} /> <span>Novo papel</span>
          </button>
          {grouped(roles).map((g) => (
            <Fragment key={g.name}>
              <h4 className="list-group">{g.name}</h4>
              {g.roles.map((r) => (
                <button key={`${r.scope}/${r.id}`} className={`list-item ${r.id === editing.id ? 'on' : ''}`} title={r.what} onClick={() => setEditing(r)}>
                  <span className="swatch" style={{ background: r.color }} />
                  <span>{r.name}</span>
                </button>
              ))}
            </Fragment>
          ))}
        </div>
        <div className="split-body">
          {ready && <p className="muted">{editing.what}. Já dá para usar. Se você mudar algo e salvar, fica a sua versão, e o original continua guardado.</p>}
          <div className="two">
            <label className="field">
              <span>Nome</span>
              <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="ex.: Designer da loja" />
            </label>
            <label className="field">
              <span>Onde aparece</span>
              <select value={ready ? 'global' : editing.scope} onChange={(e) => setEditing({ ...editing, scope: e.target.value as Role['scope'] })}>
                <option value="workspace">Só neste projeto</option>
                <option value="global">Em todos os projetos</option>
              </select>
            </label>
          </div>
          <div className="field">
            <span>Cor</span>
            <div className="inks">
              {COLORS.map((c) => (
                <button key={c} type="button" className={`ink ${editing.color === c ? 'on' : ''}`} style={{ background: c }} title="Usar esta cor" onClick={() => setEditing({ ...editing, color: c })} />
              ))}
            </div>
          </div>
          <label className="field">
            <span>Instruções</span>
            <textarea rows={14} value={editing.prompt} onChange={(e) => setEditing({ ...editing, prompt: e.target.value })} placeholder="Você cria as artes da loja. Use sempre as cores da marca e textos curtos. Antes de terminar, mostre o resultado e espere aprovação." />
          </label>
          {problem && <p className="form-error">{problem}</p>}
        </div>
      </div>
    </Modal>
  );
}
