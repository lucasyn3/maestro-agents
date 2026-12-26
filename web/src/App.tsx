import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { bootstrap, conn, type Bootstrap } from './api';
import { Alerts } from './Alerts';
import { Desktop } from './desktop/Desktop';
import { Dialogs } from './dialogs/Dialogs';
import { Pair } from './phone/Pair';
import { Phone } from './phone/Phone';
import { useStore } from './store';
import './shell';
import { Confirm } from './ui/Confirm';
import { Toasts } from './ui/Toasts';

const RETRY_MS = 2000;
const PATIENCE_MS = 1500; // a hiccup in the connection is nobody's business

const SMALL = window.matchMedia('(max-width: 819px), (max-height: 480px) and (pointer: coarse)');
const useSmall = () =>
  useSyncExternalStore(
    (l) => (SMALL.addEventListener('change', l), () => SMALL.removeEventListener('change', l)),
    () => SMALL.matches,
  );

const Splash = () => (
  <div className="gate">
    <img src="/favicon.svg" alt="" className="breathing" />
  </div>
);

function Offline({ phone }: { phone: boolean }) {
  const online = useStore((s) => s.online);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (online) return setLate(false);
    const id = window.setTimeout(() => setLate(true), PATIENCE_MS);
    return () => window.clearTimeout(id);
  }, [online]);
  if (!late) return null;
  return (
    <div className="offline-banner" role="status">
      <span className="spinner small" />
      {phone ? 'Sem contato com o computador. Confira se ele está ligado, com o Maestro aberto, e se o celular está no Wi-Fi.' : 'O Maestro parou de responder. Tentando de novo…'}
    </div>
  );
}

export default function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [failed, setFailed] = useState(false);
  const known = useStore((s) => s.projects !== null);
  const small = useSmall();

  const start = useCallback(async () => {
    try {
      const b = await bootstrap();
      setBoot(b);
      setFailed(false);
      if (!b.phone || b.paired) conn.connect();
    } catch {
      setFailed(true);
      window.setTimeout(() => void start(), RETRY_MS);
    }
  }, []);

  useEffect(() => {
    void start();
    const off = conn.on('unpaired', () => setBoot((b) => b && { ...b, paired: false }));
    // Coming back to the page: a phone that was asleep has a connection that only looks alive.
    const back = () => document.visibilityState === 'visible' && conn.started && conn.check();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('pageshow', back);
    window.addEventListener('online', back);
    return () => {
      off();
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('pageshow', back);
      window.removeEventListener('online', back);
    };
  }, [start]);

  if (failed && !boot) {
    return (
      <div className="gate">
        <img src="/favicon.svg" alt="" />
        <h1>O Maestro não está respondendo</h1>
        <p>Abra o Maestro Agents no computador. Esta página entra sozinha assim que ele voltar.</p>
        <span className="spinner" />
      </div>
    );
  }
  if (!boot) return <Splash />;
  if (boot.phone && !boot.paired) return <Pair boot={boot} onDone={start} />;
  return (
    <>
      {!known ? <Splash /> : small ? <Phone /> : <Desktop />}
      {known && <Dialogs boot={boot} />}
      <Alerts />
      <Confirm />
      <Toasts />
      <Offline phone={Boolean(boot.phone)} />
    </>
  );
}
