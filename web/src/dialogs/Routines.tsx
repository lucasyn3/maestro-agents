import { useState } from 'react';
import { conn } from '../api';
import type { Routine, Schedule, WorkspaceState } from '../types';
import { Row, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { ask } from '../ui/Confirm';

const DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const EVERY = [
  { id: '15m', label: 'A cada 15 minutos' },
  { id: '30m', label: 'A cada 30 minutos' },
  { id: '1h', label: 'A cada hora' },
  { id: '3h', label: 'A cada 3 horas' },
  { id: '6h', label: 'A cada 6 horas' },
  { id: '12h', label: 'A cada 12 horas' },
];

const moment = (t: number | string) => new Date(t).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(/\./g, '');

function describe(s: Schedule) {
  if (s.type === 'every') return s.ms % 3_600_000 === 0 ? `a cada ${s.ms / 3_600_000} h` : `a cada ${Math.round(s.ms / 60_000)} min`;
  if (s.type === 'daily') return `todo dia às ${s.time}`;
  if (s.type === 'weekly') return `${s.days.map((d) => DAYS[d]).join(', ')} às ${s.time}`;
  return `uma vez, ${moment(s.at)}`;
}

function Form({ workspace, onDone }: { workspace: WorkspaceState; onDone: () => void }) {
  const terminals = workspace.snapshot.nodes.filter((n) => n.type === 'terminal');
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [kind, setKind] = useState<'every' | 'daily' | 'weekly' | 'once'>('daily');
  const [every, setEvery] = useState('1h');
  const [time, setTime] = useState('09:00');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [once, setOnce] = useState('');
  const [target, setTarget] = useState(terminals[0]?.id ?? 'reminder');
  const reminder = target === 'reminder';
  const ready = command.trim() && (kind !== 'once' || once) && (kind !== 'weekly' || days.length);

  const create = () => {
    const schedule =
      kind === 'every'
        ? { every }
        : kind === 'daily'
          ? { daily: time }
          : kind === 'weekly'
            ? { weekly: `${days.map((d) => DAY_KEYS[d]).join(',')}@${time}` }
            : { once: once.replace('T', ' ') };
    const title = name.trim() || command.trim().split('\n')[0].slice(0, 40);
    conn.send({ t: 'routine:create', routine: { name: title, command, ...schedule, ...(reminder ? { reminder: true } : { terminalId: target }) } });
    onDone();
  };

  return (
    <section className="panel">
      <h3 className="form-title">Nova rotina</h3>
      <div className="two">
        <label className="field">
          <span>Quem faz</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {terminals.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            <option value="reminder">Ninguém, é só um lembrete para mim</option>
          </select>
        </label>
        <label className="field">
          <span>Nome (opcional)</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="ex.: Resumo da manhã" />
        </label>
      </div>
      <label className="field">
        <span>{reminder ? 'O que lembrar' : 'O que pedir'}</span>
        <textarea rows={3} value={command} onChange={(e) => setCommand(e.target.value)} placeholder={reminder ? 'Conferir os pedidos do dia' : 'Olhe o que mudou desde ontem e me faça um resumo curto'} />
      </label>
      <div className="two">
        <label className="field">
          <span>Quando</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="daily">Todo dia</option>
            <option value="weekly">Em alguns dias da semana</option>
            <option value="every">De tempos em tempos</option>
            <option value="once">Uma vez só</option>
          </select>
        </label>
        {kind === 'every' && (
          <label className="field">
            <span>Intervalo</span>
            <select value={every} onChange={(e) => setEvery(e.target.value)}>
              {EVERY.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {(kind === 'daily' || kind === 'weekly') && (
          <label className="field">
            <span>Horário</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        )}
        {kind === 'once' && (
          <label className="field">
            <span>Dia e hora</span>
            <input type="datetime-local" value={once} onChange={(e) => setOnce(e.target.value)} />
          </label>
        )}
      </div>
      {kind === 'weekly' && (
        <div className="days">
          {DAYS.map((d, i) => (
            <button key={d} type="button" className={`day ${days.includes(i) ? 'on' : ''}`} aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}>
              {d}
            </button>
          ))}
        </div>
      )}
      <div className="card-actions">
        <button className="btn primary" disabled={!ready} onClick={create}>
          Criar rotina
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </section>
  );
}

export function Routines({ workspace, onClose }: { workspace: WorkspaceState; onClose: () => void }) {
  const { snapshot } = workspace;
  const [creating, setCreating] = useState(false);
  const whom = (r: Routine) => (r.target.type === 'reminder' ? 'lembrete' : (snapshot.nodes.find((n) => n.id === (r.target as { terminalId: string }).terminalId)?.name ?? 'agente removido'));

  return (
    <Modal title="Rotinas" size="wide" onClose={onClose}>
      <p className="muted">Pedidos que se repetem sozinhos no horário marcado, enquanto o Maestro estiver aberto.</p>
      {snapshot.routines.length > 0 && (
        <div className="rows">
          {snapshot.routines.map((r) => (
            <Row
              key={r.id}
              className="routine"
              icon={
                <span className="row-icon">
                  <Icon name={r.target.type === 'reminder' ? 'bell' : 'clock'} size={16} />
                </span>
              }
              title={r.name}
              note={
                <>
                  <span>
                    {whom(r)} · {describe(r.schedule)}
                    {!r.enabled ? ' · pausada' : r.nextAt ? ` · próxima: ${moment(r.nextAt)}` : ''}
                  </span>
                  {r.command.trim() !== r.name && <span className="row-quote">{r.command}</span>}
                  {r.lastResult && <span>Última vez: {r.lastResult}</span>}
                </>
              }
            >
              <button className="icon-btn" title="Fazer agora" onClick={() => conn.send({ t: 'routine:run', id: r.id })}>
                <Icon name="play" size={15} />
              </button>
              <button className="icon-btn danger" title="Apagar" onClick={async () => (await ask({ title: 'Apagar esta rotina?', text: r.name, yes: 'Apagar', danger: true })) && conn.send({ t: 'routine:delete', id: r.id })}>
                <Icon name="trash" size={15} />
              </button>
              <Switch on={r.enabled} label={r.enabled ? 'Pausar a rotina' : 'Ativar a rotina'} onChange={(enabled) => conn.send({ t: 'routine:update', id: r.id, patch: { enabled } })} />
            </Row>
          ))}
        </div>
      )}
      {creating ? (
        <Form workspace={workspace} onDone={() => setCreating(false)} />
      ) : (
        <button className="btn" onClick={() => setCreating(true)}>
          <Icon name="plus" size={15} /> Nova rotina
        </button>
      )}
    </Modal>
  );
}
