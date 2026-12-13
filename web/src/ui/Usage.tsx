import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';

interface LimitWindow {
  used: number;
  resetsAt: number | null;
  reset?: boolean;
}
interface Limits {
  fiveHour: LimitWindow | null;
  week: LimitWindow | null;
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
  claude: { limits: Limits | null; tokens: { fiveHour: Tokens; week: Tokens }; bridge: 'on' | 'off' | 'other'; installed: boolean };
  codex: { limits: Limits | null; plan: string | null; installed: boolean };
}

const REFRESH_MS = 60_000;
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

function useNow(stepMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function resetText(w: LimitWindow, now: number) {
  if (w.reset) return 'renovou';
  if (!w.resetsAt) return '';
  const min = Math.max(1, Math.round((w.resetsAt - now) / 60_000));
  if (min < 60) return `renova em ${min} min`;
  if (min < 24 * 60) return `renova em ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
  return `renova ${WEEKDAYS[new Date(w.resetsAt).getDay()]} ${hhmm(w.resetsAt)}`;
}

function ago(t: number, now: number) {
  const min = Math.round((now - t) / 60_000);
  if (min < 2) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} d`;
}

export function Clock({ compact: small = false }: { compact?: boolean }) {
  const now = useNow(1000);
  const time = hhmm(now);
  if (small) return <div className="mini-clock">{time}</div>;
  return (
    <div className="clock">
      <div className="clock-time">{time}</div>
      <div className="clock-date">{new Date(now).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
    </div>
  );
}

function LimitBar({ label, w, now }: { label: string; w: LimitWindow | null; now: number }) {
  if (!w) return null;
  const pct = Math.min(100, Math.max(0, w.used));
  const tone = pct >= 90 ? 'danger' : pct >= 70 ? 'warn' : 'ok';
  const reset = resetText(w, now);
  return (
    <div className={`usage-row ${tone}`} title={w.resetsAt ? `Renova em ${new Date(w.resetsAt).toLocaleString('pt-BR')}` : undefined}>
      <div className="usage-line">
        <span>{label}</span>
        {reset && <span className="usage-reset">{reset}</span>}
        <b>{Math.round(w.used)}%</b>
      </div>
      <div className="usage-bar">
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function TokenRow({ label, t }: { label: string; t: Tokens }) {
  const detail = `${t.responses} respostas · entrada ${compact.format(t.input)} · cache ${compact.format(t.cached)} · saída ${compact.format(t.output)}`;
  return (
    <div className="usage-line token-line" title={detail}>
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
        <span className="usage-name">{name}</span>
        {note && <span className="usage-note">{note}</span>}
      </div>
      {children}
    </div>
  );
}

export function UsagePanel() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const now = useNow(30_000);

  const load = useCallback(() => {
    api<Usage>('GET', '/usage')
      .then((u) => (setUsage(u), setError('')))
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(load, REFRESH_MS);
    const onFocus = () => document.visibilityState === 'visible' && load();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [load]);

  const setBridge = async (enable: boolean) => {
    setBusy(true);
    try {
      setUsage(await api<Usage>('POST', '/usage/claude-bridge', { enable }));
      setError('');
      setAsking(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!usage) return error ? <div className="usage-panel usage-error">{error}</div> : null;
  const { claude, codex } = usage;
  if (!claude.installed && !codex.installed) return null;

  return (
    <div className="usage-panel">
      <div className="section-title">Uso</div>
      {claude.installed && (
        <Provider
          name="Claude Code"
          color="#d97757"
          note={
            claude.bridge === 'on' && (
              <>
                {claude.limits && <span title={`Lido em ${new Date(claude.limits.updatedAt).toLocaleString('pt-BR')}`}>{ago(claude.limits.updatedAt, now)}</span>}
                <button className="link-btn usage-off" disabled={busy} onClick={() => void setBridge(false)} title="Tirar a linha de status do Maestro do Claude Code">
                  desligar
                </button>
              </>
            )
          }
        >
          {claude.limits ? (
            <>
              <LimitBar label="5 horas" w={claude.limits.fiveHour} now={now} />
              <LimitBar label="Semana" w={claude.limits.week} now={now} />
            </>
          ) : (
            <>
              <TokenRow label="Últimas 5 h" t={claude.tokens.fiveHour} />
              <TokenRow label="Últimos 7 dias" t={claude.tokens.week} />
              {claude.bridge === 'on' && <p className="usage-hint">A % oficial aparece depois da próxima resposta do Claude Code.</p>}
              {claude.bridge === 'other' && <p className="usage-hint">Seu Claude Code tem uma linha de status própria, então a % oficial não chega ao Maestro.</p>}
              {claude.bridge === 'off' &&
                (asking ? (
                  <div className="usage-ask">
                    <p>
                      O Maestro adiciona uma linha de status no Claude Code (em <code>.claude/settings.json</code>). Ela mostra o seu uso embaixo da caixa de texto e repassa a %
                      oficial para cá. Não mexe no seu login.
                    </p>
                    <div className="row">
                      <button className="btn ghost small" onClick={() => setAsking(false)}>
                        Cancelar
                      </button>
                      <button className="btn primary small" disabled={busy} onClick={() => void setBridge(true)}>
                        Ativar
                      </button>
                    </div>
                  </div>
                ) : (
                  <button className="link-btn" onClick={() => setAsking(true)}>
                    Mostrar % oficial do limite
                  </button>
                ))}
            </>
          )}
        </Provider>
      )}
      {codex.installed && (
        <Provider
          name="Codex"
          color="#10a37f"
          note={codex.limits && <span title={`Lido em ${new Date(codex.limits.updatedAt).toLocaleString('pt-BR')}`}>{ago(codex.limits.updatedAt, now)}</span>}
        >
          {codex.limits ? (
            <>
              <LimitBar label="5 horas" w={codex.limits.fiveHour} now={now} />
              <LimitBar label="Semana" w={codex.limits.week} now={now} />
            </>
          ) : (
            <p className="usage-hint">Nenhum uso do Codex nos últimos 7 dias.</p>
          )}
        </Provider>
      )}
      {error && <div className="usage-error">{error}</div>}
    </div>
  );
}
