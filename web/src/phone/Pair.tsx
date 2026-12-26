import { useCallback, useEffect, useState } from 'react';
import { pair, type Bootstrap } from '../api';

const CODE_LENGTH = 8;

// The code comes in the address when the person points the camera at the computer's screen.
const linked = /^#parear=(\w+)/.exec(location.hash)?.[1] ?? null;
// It works only once: it does not stay in the address, to be tried again when the page reloads.
if (linked) history.replaceState(history.state, '', location.pathname);

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Celular Android' : 'Tablet Android';
  return 'Navegador';
}

export function Pair({ boot, onDone }: { boot: Bootstrap; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState(deviceName);
  const [busy, setBusy] = useState(linked !== null);
  const [problem, setProblem] = useState('');

  const enter = useCallback(
    async (value: string, as: string) => {
      setBusy(true);
      setProblem('');
      try {
        await pair(value, as);
        onDone();
      } catch (e) {
        setProblem((e as Error).message);
        setBusy(false);
      }
    },
    [onDone],
  );
  useEffect(() => {
    if (linked) void enter(linked, deviceName());
  }, [enter]);

  const clean = code.replace(/[^a-z0-9]/gi, '');
  return (
    <div className="gate">
      <img src="/favicon.svg" alt="" />
      <h1>Maestro no celular</h1>
      <p>
        Para entrar no Maestro de <b>{boot.computer}</b>, abra <b>Celular</b> no computador e digite o código que aparece lá.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void enter(clean, name);
        }}
      >
        <input
          className="code-input"
          value={code}
          disabled={busy}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABCD 2345"
          aria-label="Código"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={CODE_LENGTH + 1}
        />
        <label className="field">
          <span>Nome deste aparelho</span>
          <input value={name} disabled={busy} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>
        {problem && <p className="form-error">{problem}</p>}
        <button className="btn primary big" disabled={busy || clean.length !== CODE_LENGTH}>
          {busy && <span className="spinner small" />} Conectar
        </button>
      </form>
    </div>
  );
}
