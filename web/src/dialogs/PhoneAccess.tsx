import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useStore } from '../store';
import { lasting, useNow, when } from '../time';
import { Row, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { Qr } from '../ui/Qr';
import { RemoteList } from './Remote';

interface Door {
  enabled: boolean;
  problem: string | null;
  addresses: { ip: string; kind: 'rede' | 'tailscale'; url: string }[];
  code: { value: string; expiresAt: number } | null;
  devices: { id: string; name: string; createdAt: number; lastSeenAt: number; online: boolean }[];
}

const REFRESH_MS = 2500;

export function PhoneAccess({ onClose }: { onClose: () => void }) {
  const projects = useStore((s) => s.projects) ?? [];
  const now = useNow(1000);
  const [door, setDoor] = useState<Door | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [at, setAt] = useState(0); // which of the addresses
  const known = useRef<string[] | null>(null);

  const take = useCallback((d: Door) => {
    // A phone that has just come in: the code did its job.
    if (known.current && d.devices.some((v) => !known.current!.includes(v.id))) setAdding(false);
    known.current = d.devices.map((v) => v.id);
    setDoor(d);
    setProblem('');
  }, []);
  const ask = useCallback(
    async (method: string, path = '', body?: unknown) => {
      setBusy(true);
      try {
        const d = await api<Door>(method, `/phone${path}`, body);
        take(d);
        return d;
      } catch (e) {
        setProblem((e as Error).message);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [take],
  );
  const newCode = useCallback(() => {
    setAdding(true);
    void ask('POST', '/code');
  }, [ask]);

  useEffect(() => {
    void ask('GET').then((d) => {
      if (d?.enabled && !d.devices.length) newCode();
    });
    const id = window.setInterval(() => void api<Door>('GET', '/phone').then(take, () => {}), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [ask, newCode, take]);

  const toggle = async (on: boolean) => {
    const d = await ask('POST', '/enabled', { on });
    if (d?.enabled && !d.problem) newCode();
    else setAdding(false);
  };

  const address = door?.addresses[at] ?? door?.addresses[0];
  const code = door?.code;
  return (
    <Modal title="Maestro no celular" onClose={onClose} size="wide">
      {door && (
        <Row icon={<span className="row-icon big"><Icon name="phone" size={20} /></span>} title="Acesso pelo celular" note="Veja e comande todos os agentes pelo navegador do celular, na mesma rede Wi-Fi deste computador.">
          <Switch on={door.enabled} disabled={busy} onChange={(on) => void toggle(on)} label="Acesso pelo celular" />
        </Row>
      )}
      {(problem || door?.problem) && <p className="form-error">{problem || door?.problem}</p>}

      {door?.enabled && adding && !address && <p className="form-error">Este computador não está em nenhuma rede. Conecte ao Wi-Fi e tente de novo.</p>}
      {door?.enabled && adding && address && (
        <div className="qr-card">
          {code ? <Qr text={`${address.url}/#parear=${code.value}`} label="Código para conectar o celular" /> : <div className="qr empty" />}
          <div>
            <ol className="steps-list">
              <li>Conecte o celular {address.kind === 'tailscale' ? 'ao Tailscale' : 'no mesmo Wi-Fi do computador'}.</li>
              <li>Aponte a câmera para o código e abra o endereço que aparecer.</li>
            </ol>
            <p className="muted">
              Sem câmera, abra <b className="selectable">{address.url.replace('http://', '')}</b> no navegador do celular e digite:
            </p>
            {code ? (
              <p className="pair-code">
                <b>{`${code.value.slice(0, 4)} ${code.value.slice(4)}`}</b>
                <span className="muted">vale por {lasting(code.expiresAt - now)}</span>
              </p>
            ) : (
              <button className="btn" disabled={busy} onClick={newCode}>
                <Icon name="refresh" size={15} /> Gerar outro código
              </button>
            )}
            {door.addresses.length > 1 && (
              <label className="field inline">
                <span>Endereço</span>
                <select value={at} onChange={(e) => setAt(Number(e.target.value))}>
                  {door.addresses.map((x, i) => (
                    <option key={x.ip} value={i}>
                      {x.kind === 'tailscale' ? `Tailscale, de qualquer lugar (${x.ip})` : `Rede local (${x.ip})`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      )}

      {door && door.devices.length > 0 && (
        <>
          <h3 className="form-title">Celulares conectados</h3>
          <div className="rows">
            {door.devices.map((d) => (
              <Row key={d.id} icon={<span className={`online-dot ${d.online ? 'on' : ''}`} />} title={d.name} note={d.online ? 'Aberto agora' : `Visto por último: ${when(d.lastSeenAt)}`}>
                <button className="btn small" disabled={busy} onClick={() => void ask('DELETE', `/devices/${d.id}`)}>
                  Desconectar
                </button>
              </Row>
            ))}
          </div>
          {door.enabled && !adding && (
            <button className="btn" onClick={newCode}>
              <Icon name="plus" size={15} /> Conectar outro celular
            </button>
          )}
        </>
      )}
      {door?.enabled && (
        <p className="note">
          <Icon name="lock" size={15} /> Só entra quem usar um código daqui. A conexão não é criptografada: use em redes de confiança, como a de casa. O computador precisa ficar ligado, com o Maestro aberto.
        </p>
      )}

      <h3 className="form-title">No app do Claude</h3>
      <p className="muted">Os agentes que usam Claude Code também podem ser acompanhados pelo app do Claude, até fora de casa e com avisos na tela de bloqueio.</p>
      <RemoteList projects={projects} />
    </Modal>
  );
}
