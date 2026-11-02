import { useEffect, useState, type ReactNode } from 'react';
import { api, conn } from '../api';
import type { Preset, Role, Routine, Schedule, Snapshot } from '../types';
import { Icon } from './Icon';
import { toast } from './Toasts';

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} title="Fechar">
            <Icon name="close" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// ---- new terminal ------------------------------------------------------------------------------------------

export interface NewTerminal {
  name: string;
  presetId: string | null;
  command: string;
  kind: string;
  color: string;
  roleId: string | null;
  maestro: boolean;
  cwd?: string | null;
}

export function NewTerminalDialog({ presets, roles, onClose, onCreate }: { presets: Preset[]; roles: Role[]; onClose: () => void; onCreate: (t: NewTerminal) => void }) {
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '');
  const preset = presets.find((p) => p.id === presetId);
  const [name, setName] = useState('');
  const [command, setCommand] = useState(preset?.command ?? '');
  const [roleId, setRoleId] = useState('');
  const [maestro, setMaestro] = useState(false);
  const [cwd, setCwd] = useState('');

  const pick = (id: string) => {
    setPresetId(id);
    setCommand(presets.find((p) => p.id === id)?.command ?? '');
  };
  const create = () => {
    const role = roles.find((r) => r.id === roleId);
    onCreate({
      name: name.trim() || role?.name || preset?.name || 'Terminal',
      presetId: preset?.id ?? null,
      command,
      kind: preset && command === preset.command ? preset.kind : 'custom',
      color: preset?.color ?? '#7c5cff',
      roleId: roleId || null,
      maestro,
      cwd: cwd.trim() || null,
    });
    onClose();
  };

  return (
    <Modal title="Novo terminal" onClose={onClose}>
      <label>
        Agente
        <div className="preset-grid">
          {presets.map((p) => (
            <button key={p.id} className={`preset-card ${p.id === presetId ? 'on' : ''}`} style={{ borderColor: p.id === presetId ? p.color : undefined }} onClick={() => pick(p.id)}>
              <span className="swatch" style={{ background: p.color }} />
              {p.name}
            </button>
          ))}
        </div>
      </label>
      <label>
        Nome
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={preset?.name ?? 'Terminal'} />
      </label>
      <label>
        Papel
        <select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
          <option value="">sem papel</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} {r.scope === 'global' ? '(global)' : ''}
            </option>
          ))}
        </select>
      </label>
      <label>
        Comando
        <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="vazio = shell padrão" spellCheck={false} />
      </label>
      <label>
        Pasta de trabalho (opcional)
        <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="padrão: pasta do workspace" spellCheck={false} />
      </label>
      <label className="check">
        <input type="checkbox" checked={maestro} onChange={(e) => setMaestro(e.target.checked)} />
        Modo Maestro — este agente pode recrutar, conectar e dispensar outros agentes
      </label>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn primary" onClick={create}>
          Criar terminal
        </button>
      </div>
    </Modal>
  );
}

// ---- roles -------------------------------------------------------------------------------------------------

const ROLE_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#a855f7', '#ef4444', '#ec4899', '#14b8a6', '#eab308'];

export function RolesDialog({ wsId, roles, onClose }: { wsId: string; roles: Role[]; onClose: () => void }) {
  const blank: Role = { id: '', name: '', color: ROLE_COLORS[0], prompt: '', scope: 'workspace' };
  const [editing, setEditing] = useState<Role>(roles[0] ?? blank);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      const saved = await api<Role>('POST', '/roles', { wsId, role: editing });
      setEditing(saved);
      toast({ title: 'Papel salvo', message: `${saved.name}. Terminais com este papel recebem o novo prompt ao reiniciar.` });
    } catch (e) {
      toast({ title: 'Papel', message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!editing.id || !window.confirm(`Apagar o papel "${editing.name}"?`)) return;
    await api('DELETE', `/roles/${editing.id}?ws=${wsId}`);
    setEditing(blank);
  };

  return (
    <Modal title="Papéis" onClose={onClose} wide>
      <div className="split">
        <div className="split-list">
          <button className="btn small" onClick={() => setEditing(blank)}>
            <Icon name="plus" size={14} /> Novo papel
          </button>
          {roles.map((r) => (
            <button key={r.id} className={`list-item ${r.id === editing.id ? 'on' : ''}`} onClick={() => setEditing(r)}>
              <span className="swatch" style={{ background: r.color }} />
              <span>{r.name}</span>
              <span className="muted small">{r.scope === 'global' ? 'global' : 'workspace'}</span>
            </button>
          ))}
        </div>
        <div className="split-body">
          <label>
            Nome
            <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="ex.: Revisor de Código" />
          </label>
          <label>
            Cor do badge
            <div className="row">
              {ROLE_COLORS.map((c) => (
                <button key={c} className={`ink ${editing.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setEditing({ ...editing, color: c })} />
              ))}
            </div>
          </label>
          <label>
            Escopo
            <select value={editing.scope} onChange={(e) => setEditing({ ...editing, scope: e.target.value as Role['scope'] })}>
              <option value="workspace">Só este workspace</option>
              <option value="global">Global (todos os workspaces)</option>
            </select>
          </label>
          <label>
            Instruções (viram o CLAUDE.md / AGENTS.md do agente)
            <textarea rows={10} value={editing.prompt} onChange={(e) => setEditing({ ...editing, prompt: e.target.value })} placeholder="Você revisa código procurando..." />
          </label>
          <div className="modal-actions">
            {editing.id && (
              <button className="btn danger" onClick={remove}>
                Apagar
              </button>
            )}
            <span className="spacer" />
            <button className="btn primary" disabled={busy || !editing.name.trim()} onClick={save}>
              Salvar papel
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---- routines ----------------------------------------------------------------------------------------------

const DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function describe(s: Schedule) {
  if (s.type === 'every') return s.ms % 3_600_000 === 0 ? `a cada ${s.ms / 3_600_000}h` : `a cada ${Math.round(s.ms / 60000)}min`;
  if (s.type === 'daily') return `todo dia às ${s.time}`;
  if (s.type === 'weekly') return `${s.days.map((d) => DAYS[d]).join(', ')} às ${s.time}`;
  return `uma vez em ${new Date(s.at).toLocaleString('pt-BR')}`;
}

export function RoutinesDialog({ snapshot, onClose }: { snapshot: Snapshot; onClose: () => void }) {
  const terminals = snapshot.nodes.filter((n) => n.type === 'terminal');
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [kind, setKind] = useState<'every' | 'daily' | 'weekly' | 'once'>('every');
  const [every, setEvery] = useState('30m');
  const [time, setTime] = useState('09:00');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [once, setOnce] = useState('');
  const [target, setTarget] = useState(terminals[0]?.id ?? 'reminder');
  const [count, setCount] = useState('');

  const create = () => {
    const schedule =
      kind === 'every'
        ? { every }
        : kind === 'daily'
          ? { daily: time }
          : kind === 'weekly'
            ? { weekly: `${days.map((d) => DAY_KEYS[d]).join(',')}@${time}` }
            : { once: once.replace('T', ' ') };
    conn.send({
      t: 'routine:create',
      routine: { name, command, ...schedule, ...(target === 'reminder' ? { reminder: true } : { terminalId: target }), count: count || undefined },
    });
    setName('');
    setCommand('');
  };

  return (
    <Modal title="Rotinas" onClose={onClose} wide>
      <div className="routine-list">
        {!snapshot.routines.length && <p className="muted">Nenhuma rotina ainda. Rotinas disparam um comando ou prompt num terminal em um horário, ou mostram um lembrete.</p>}
        {snapshot.routines.map((r: Routine) => (
          <div key={r.id} className={`routine ${r.enabled ? '' : 'paused'}`}>
            <div className="routine-main">
              <strong>{r.name}</strong>
              <span className="muted small">
                {describe(r.schedule)} · {r.target.type === 'reminder' ? 'lembrete' : `→ ${snapshot.nodes.find((n) => n.id === (r.target as { terminalId: string }).terminalId)?.name ?? 'terminal removido'}`}
                {r.enabled && r.nextAt ? ` · próxima ${new Date(r.nextAt).toLocaleString('pt-BR')}` : ''}
              </span>
              <code className="small">{r.command}</code>
              {r.lastResult && <span className="muted small">último: {r.lastResult}</span>}
            </div>
            <label className="switch" title={r.enabled ? 'Pausar' : 'Ativar'}>
              <input type="checkbox" checked={r.enabled} onChange={(e) => conn.send({ t: 'routine:update', id: r.id, patch: { enabled: e.target.checked } })} />
              <span />
            </label>
            <button className="icon-btn" title="Disparar agora" onClick={() => conn.send({ t: 'routine:run', id: r.id })}>
              <Icon name="play" size={14} />
            </button>
            <button className="icon-btn danger" title="Apagar" onClick={() => window.confirm(`Apagar a rotina "${r.name}"?`) && conn.send({ t: 'routine:delete', id: r.id })}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
      </div>
      <hr />
      <h4>Nova rotina</h4>
      <div className="grid-2">
        <label>
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Auditoria noturna" />
        </label>
        <label>
          Alvo
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {terminals.map((t) => (
              <option key={t.id} value={t.id}>
                Terminal: {t.name}
              </option>
            ))}
            <option value="reminder">Só um lembrete (notificação)</option>
          </select>
        </label>
      </div>
      <label>
        Comando ou prompt
        <textarea rows={3} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Rode npm audit e resuma as vulnerabilidades novas" />
      </label>
      <div className="grid-2">
        <label>
          Quando
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="every">A cada intervalo</option>
            <option value="daily">Todo dia</option>
            <option value="weekly">Dias da semana</option>
            <option value="once">Uma vez</option>
          </select>
        </label>
        {kind === 'every' && (
          <label>
            Intervalo
            <input value={every} onChange={(e) => setEvery(e.target.value)} placeholder="30m, 2h, 1h30m" />
          </label>
        )}
        {(kind === 'daily' || kind === 'weekly') && (
          <label>
            Horário
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        )}
        {kind === 'once' && (
          <label>
            Data e hora
            <input type="datetime-local" value={once} onChange={(e) => setOnce(e.target.value)} />
          </label>
        )}
      </div>
      {kind === 'weekly' && (
        <div className="row days">
          {DAYS.map((d, i) => (
            <button key={d} className={`chip-btn ${days.includes(i) ? 'on' : ''}`} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}>
              {d}
            </button>
          ))}
        </div>
      )}
      <label>
        Parar depois de (disparos, opcional)
        <input value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} placeholder="sem limite" />
      </label>
      <div className="modal-actions">
        <button className="btn primary" disabled={!name.trim() || !command.trim()} onClick={create}>
          Criar rotina
        </button>
      </div>
    </Modal>
  );
}

// ---- settings ----------------------------------------------------------------------------------------------

export function SettingsDialog({ presets, onClose }: { presets: Preset[]; onClose: () => void }) {
  const [list, setList] = useState<Preset[]>(presets);
  const [shell, setShell] = useState('');
  useEffect(() => {
    void api<{ shell: string | null }>('GET', '/settings').then((s) => setShell(s.shell ?? ''));
  }, []);

  const patch = (i: number, p: Partial<Preset>) => setList(list.map((x, j) => (i === j ? { ...x, ...p } : x)));
  const save = async () => {
    try {
      await api('PUT', '/presets', list.filter((p) => p.name.trim()));
      await api('PUT', '/settings', { shell: shell.trim() || null });
      toast({ title: 'Configurações salvas', message: 'Valem para os próximos terminais.' });
      onClose();
    } catch (e) {
      toast({ title: 'Configurações', message: (e as Error).message, tone: 'error' });
    }
  };
  const askNotifications = async () => {
    if (!('Notification' in window)) return toast({ title: 'Notificações', message: 'Este navegador não suporta.' });
    const r = await Notification.requestPermission();
    toast({ title: 'Notificações', message: r === 'granted' ? 'Ativadas.' : 'Permissão negada.' });
  };

  return (
    <Modal title="Configurações" onClose={onClose} wide>
      <h4>Agentes (presets)</h4>
      <p className="muted small">O comando roda num terminal novo, exatamente como digitado. Deixe vazio para um shell comum.</p>
      <div className="preset-table">
        {list.map((p, i) => (
          <div key={i} className="preset-row">
            <input type="color" value={p.color} onChange={(e) => patch(i, { color: e.target.value })} />
            <input value={p.name} onChange={(e) => patch(i, { name: e.target.value })} placeholder="Nome" />
            <input value={p.command} onChange={(e) => patch(i, { command: e.target.value })} placeholder="comando (ex.: claude --model opus)" spellCheck={false} />
            <select value={p.kind} onChange={(e) => patch(i, { kind: e.target.value })} title="Tipo (ajusta como prompts são digitados)">
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
              <option value="opencode">OpenCode</option>
              <option value="shell">Shell</option>
              <option value="custom">Outro</option>
            </select>
            <button className="icon-btn danger" onClick={() => setList(list.filter((_, j) => j !== i))} title="Remover">
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
        <button className="btn small" onClick={() => setList([...list, { id: '', name: '', command: '', kind: 'custom', color: '#7c5cff' }])}>
          <Icon name="plus" size={14} /> Adicionar preset
        </button>
      </div>
      <hr />
      <label>
        Shell dos terminais
        <input value={shell} onChange={(e) => setShell(e.target.value)} placeholder="padrão: powershell.exe (Windows) ou $SHELL" spellCheck={false} />
      </label>
      <button className="btn small" onClick={askNotifications}>
        <Icon name="bell" size={14} /> Ativar notificações do sistema
      </button>
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose}>
          Cancelar
        </button>
        <button className="btn primary" onClick={save}>
          Salvar
        </button>
      </div>
    </Modal>
  );
}
