import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { recall, remember } from '../nav';
import { hhmm, lasting, useNow } from '../time';
import { Icon } from './Icon';

interface LimitWindow {
  used: number;
  resetsAt: number | null;
  reset?: boolean;
}
interface Limits {
  fiveHour: LimitWindow | null;
  week: LimitWindow | null;
  models?: (LimitWindow & { name: string })[]; // the week of a single model, for whoever has one
  updatedAt: number;
}
interface Tokens {
  responses: number;
  input: number;
  cached: number;
  output: number;
  total: number;
}
interface Usage {
  now: number;
  claude: { limits: Limits | null; refreshing: boolean; tokens: { fiveHour: Tokens; week: Tokens }; bridge: 'on' | 'off' | 'other'; installed: boolean };
  codex: { limits: Limits | null; plan: string | null; installed: boolean };
}

const OPEN = 'maestro.uso';
const REFRESH_MS = 60_000;
const COME_BACK_MS = 5_000;
const DAY = 24 * 3_600_000;
const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const exact = (t: number) => new Date(t).toLocaleString('pt-BR');

function resetText(w: LimitWindow, now: number) {
  if (w.reset) return 'renovou';
  if (!w.resetsAt) return '';
  if (w.resetsAt - now < DAY) return `renova em ${lasting(Math.max(60_000, w.resetsAt - now))}`;
  return `renova ${new Date(w.resetsAt).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')} ${hhmm(w.resetsAt)}`;
}

function ago(t: number, now: number) {
  const min = Math.round((now - t) / 60_000);
  if (min < 2) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} d`;
}

const toneOf = (used: number) => (used >= 90 ? 'danger' : used >= 70 ? 'warn' : 'ok');

const Bar = ({ used }: { used: number }) => (
  <span className={`usage-bar ${toneOf(used)}`}>
    <i style={{ width: `${Math.min(100, Math.max(0, used))}%` }} />
  </span>
);

// What a plan can limit, always in this order: the hours, the week and the week of each model.
const rowsOf = (l: Limits): { label: string; w: LimitWindow | null }[] => [
  { label: '5 horas', w: l.fiveHour },
  { label: 'Semana', w: l.week },
  ...(l.models ?? []).map((m) => ({ label: `Semana ${m.name}`, w: m })),
];

const LimitRows = ({ limits, now }: { limits: Limits; now: number }) => rowsOf(limits).map((r) => <Limit key={r.label} {...r} now={now} />);

function Limit({ label, w, now }: { label: string; w: LimitWindow | null; now: number }) {
  if (!w) return null;
  return (
    <div className="usage-row" title={w.resetsAt ? `Renova em ${exact(w.resetsAt)}` : undefined}>
      <div className="usage-line">
        <span>{label}</span>
        <span className="usage-reset">{resetText(w, now)}</span>
        <b>{Math.round(w.used)}%</b>
      </div>
      <Bar used={w.used} />
    </div>
  );
}

function TokenLine({ label, t }: { label: string; t: Tokens }) {
  return (
    <div className="usage-line" title={`${t.responses} respostas · entrada ${compact.format(t.input)} · cache ${compact.format(t.cached)} · saída ${compact.format(t.output)}`}>
      <span>{label}</span>
      <b>{compact.format(t.total)} tokens</b>
    </div>
  );
}

function Provider({ name, color, note, children }: { name: string; color: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="usage-provider">
      <div className="usage-head">
        <span className="swatch" style={{ background: color }} />
        <b>{name}</b>
        {note && <span className="usage-note">{note}</span>}
      </div>
      {children}
    </div>
  );
}

// One line per program: the limit closest to running out.
function Short({ name, color, limits, children }: { name: string; color: string; limits: Limits | null; children: ReactNode }) {
  const top = limits && rowsOf(limits).filter((r) => r.w).sort((a, b) => b.w!.used - a.w!.used)[0];
  const w = top?.w;
  return (
    <span className="usage-short" title={top ? `Limite mais usado: ${top.label}` : undefined}>
      <span className="swatch" style={{ background: color }} />
      <span className="usage-short-name">{name}</span>
      {w ? (
        <>
          <Bar used={w.used} />
          <b>{Math.round(w.used)}%</b>
        </>
      ) : (
        <span className="usage-reset">{children}</span>
      )}
    </span>
  );
}

// How much of the plans of Claude and Codex was used. Closed it is a line for each; open, the whole story.
export function UsagePanel() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [open, setOpen] = useState(() => recall(OPEN) === '1');
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = useNow(30_000);

  const load = useCallback(() => {
    api<Usage>('GET', '/usage').then(
      (u) => (setUsage(u), setProblem('')),
      (e) => setProblem((e as Error).message),
    );
  }, []);

  useEffect(() => {
    load();
    const back = () => document.visibilityState === 'visible' && load();
    const id = window.setInterval(back, REFRESH_MS);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', back);
    };
  }, [load]);

  // The server is looking at the plan again: the answer takes a few seconds.
  useEffect(() => {
    if (!usage?.claude.refreshing) return;
    const id = window.setTimeout(load, COME_BACK_MS);
    return () => window.clearTimeout(id);
  }, [usage, load]);

  const setBridge = async (enable: boolean) => {
    setBusy(true);
    try {
      setUsage(await api<Usage>('POST', '/usage/claude-bridge', { enable }));
      setProblem('');
      setAsking(false);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!usage) return null;
  const { claude, codex } = usage;
  if (!claude.installed && !codex.installed) return null;
  const toggle = () => {
    remember(OPEN, open ? '0' : '1');
    setOpen(!open);
  };

  if (!open) {
    return (
      <button className="usage closed" title="Ver o uso em detalhes" onClick={toggle}>
        {claude.installed && (
          <Short name="Claude" color="#d97757" limits={claude.limits}>
            {compact.format(claude.tokens.fiveHour.total)} tokens em 5 h
          </Short>
        )}
        {codex.installed && (
          <Short name="Codex" color="#10a37f" limits={codex.limits}>
            sem uso recente
          </Short>
        )}
      </button>
    );
  }

  return (
    <section className="usage" aria-label="Uso dos planos">
      <button className="usage-title" title="Recolher" onClick={toggle}>
        Uso dos planos <Icon name="chevron" size={13} />
      </button>
      {claude.installed && (
        <Provider
          name="Claude Code"
          color="#d97757"
          note={
            <>
              {claude.limits && <span title={`Lido em ${exact(claude.limits.updatedAt)}`}>{ago(claude.limits.updatedAt, now)}</span>}
              {claude.bridge === 'on' && (
                <button className="text-btn quiet" disabled={busy} title="Tirar a linha de status do Maestro do Claude Code" onClick={() => void setBridge(false)}>
                  desligar
                </button>
              )}
            </>
          }
        >
          {claude.limits ? (
            <LimitRows limits={claude.limits} now={now} />
          ) : (
            <>
              <TokenLine label="Últimas 5 h" t={claude.tokens.fiveHour} />
              <TokenLine label="Últimos 7 dias" t={claude.tokens.week} />
              {claude.bridge === 'on' && <p>A porcentagem oficial aparece depois da próxima resposta do Claude Code.</p>}
              {claude.bridge === 'other' && <p>O seu Claude Code tem uma linha de status própria, então a porcentagem oficial não chega aqui.</p>}
              {claude.bridge === 'off' &&
                (asking ? (
                  <>
                    <p>O Maestro acrescenta uma linha de status ao Claude Code (em .claude/settings.json), que mostra o seu uso e repassa a porcentagem oficial para cá. Não mexe no seu login.</p>
                    <div className="card-actions">
                      <button className="btn small primary" disabled={busy} onClick={() => void setBridge(true)}>
                        Ativar
                      </button>
                      <button className="btn small ghost" onClick={() => setAsking(false)}>
                        Cancelar
                      </button>
                    </div>
                  </>
                ) : (
                  <button className="text-btn" onClick={() => setAsking(true)}>
                    Mostrar a porcentagem oficial
                  </button>
                ))}
            </>
          )}
        </Provider>
      )}
      {codex.installed && (
        <Provider name="Codex" color="#10a37f" note={codex.limits && <span title={`Lido em ${exact(codex.limits.updatedAt)}`}>{ago(codex.limits.updatedAt, now)}</span>}>
          {codex.limits ? (
            <LimitRows limits={codex.limits} now={now} />
          ) : (
            <p>Nenhum uso do Codex nos últimos 7 dias.</p>
          )}
        </Provider>
      )}
      {problem && <p className="form-error">{problem}</p>}
    </section>
  );
}
