import { useEffect, useState } from 'react';
import { api, type Bootstrap } from '../api';
import { openDialog } from '../nav';
import type { Preset } from '../types';
import { setAdvanced, useAdvanced } from '../mode';
import { setTheme, useTheme } from '../theme';
import { Row, Segmented, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { toast } from '../ui/Toasts';
import { checkUpdate, hasUpdate, useUpdate } from '../update';

const KINDS = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'codex', label: 'Codex' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'grok', label: 'Grok' },
  { id: 'copilot', label: 'GitHub Copilot' },
  { id: 'qwen', label: 'Qwen Code' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'shell', label: 'Terminal comum' },
  { id: 'custom', label: 'Outro programa' },
];

function Notices() {
  const able = 'Notification' in window;
  const [state, setState] = useState(() => (able ? Notification.permission : 'denied'));
  const note = !able
    ? 'Este navegador não mostra avisos do sistema.'
    : state === 'granted'
      ? 'Ligados. Você é avisado quando um agente termina ou precisa de você e o Maestro não está na tela.'
      : state === 'denied'
        ? 'Bloqueados neste navegador. Para ligar, libere as notificações deste endereço nas configurações dele.'
        : 'Seja avisado quando um agente terminar ou precisar de você e o Maestro não estiver na tela.';
  return (
    <Row
      icon={
        <span className="row-icon">
          <Icon name="bell" size={16} />
        </span>
      }
      title="Avisos do sistema"
      note={note}
    >
      {able && state === 'default' && (
        <button className="btn small" onClick={() => void Notification.requestPermission().then(setState)}>
          Ligar
        </button>
      )}
    </Row>
  );
}

function Version() {
  const update = useUpdate();
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState('');
  if (!update?.current) return null;
  const { version, date } = update.current;
  const found = hasUpdate(update);
  const look = async () => {
    setLooking(true);
    setSaid('');
    try {
      if (!hasUpdate(await checkUpdate())) setSaid('Você já está na versão mais nova.');
    } catch (e) {
      setSaid((e as Error).message);
    }
    setLooking(false);
  };
  return (
    <Row
      icon={
        <span className="row-icon">
          <Icon name="down" size={16} />
        </span>
      }
      title={`Versão ${version}${date ? `, de ${date.split('-').reverse().join('/')}` : ''}`}
      note={found ? 'Há uma atualização nova.' : said || 'O Maestro procura atualizações sozinho e avisa quando houver.'}
    >
      <button className="btn small" disabled={looking} onClick={() => (found ? openDialog({ kind: 'update' }) : void look())}>
        {found ? 'Atualizar' : looking ? 'Procurando…' : 'Procurar agora'}
      </button>
    </Row>
  );
}

export function Settings({ boot, onClose }: { boot: Bootstrap; onClose: () => void }) {
  const advanced = useAdvanced();
  const theme = useTheme();
  const [list, setList] = useState<Preset[] | null>(null);
  const [shell, setShell] = useState('');
  const [changed, setChanged] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    Promise.all([api<Preset[]>('GET', '/presets'), api<{ shell: string | null }>('GET', '/settings')]).then(
      ([presets, settings]) => {
        setList(presets);
        setShell(settings.shell ?? '');
      },
      (e) => setProblem(e.message),
    );
  }, []);

  const edit = (next: Preset[]) => {
    setList(next);
    setChanged(true);
  };
  const patch = (i: number, p: Partial<Preset>) => edit(list!.map((x, j) => (i === j ? { ...x, ...p } : x)));
  const save = async () => {
    try {
      await api(
        'PUT',
        '/presets',
        list!.filter((p) => p.name.trim()),
      );
      await api('PUT', '/settings', { shell: shell.trim() || null });
      toast({ title: 'Ajustes salvos', message: 'Valem para os próximos agentes que você criar.' });
      onClose();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  return (
    <Modal
      title="Ajustes"
      size="wide"
      onClose={onClose}
      footer={
        changed && (
          <>
            <button className="btn ghost" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn primary" onClick={() => void save()}>
              Salvar
            </button>
          </>
        )
      }
    >
      <div className={`rows ${advanced || boot.phone ? '' : 'simple-settings'}`}>
        <Row
          icon={
            <span className="row-icon">
              <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={16} />
            </span>
          }
          title="Aparência"
          note="Vale só para este aparelho. Os terminais continuam escuros."
        >
          <Segmented
            label="Aparência"
            value={theme}
            onChange={setTheme}
            options={[
              { id: 'dark', label: 'Escuro', icon: 'moon' },
              { id: 'light', label: 'Claro', icon: 'sun' },
            ]}
          />
        </Row>
        {!boot.phone && (
          <Row
            icon={
              <span className="row-icon">
                <Icon name="terminal" size={16} />
              </span>
            }
            title="Modo avançado"
            note="Mostra os terminais, o canvas, o controle remoto e o consumo. Desligado, ficam a conversa, as categorias e o acompanhamento."
          >
            <Switch on={advanced} label="Modo avançado" onChange={setAdvanced} />
          </Row>
        )}
        {!boot.phone && (
          <Row
            icon={
              <span className="row-icon">
                <Icon name="phone" size={16} />
              </span>
            }
            title="Maestro no celular"
            note="Acompanhe e comande os agentes pelo celular."
          >
            <button className="btn small" onClick={() => openDialog({ kind: 'phone' })}>
              Abrir
            </button>
          </Row>
        )}
        {boot.phone ? (
          <Row
            icon={
              <span className="row-icon">
                <Icon name="bell" size={16} />
              </span>
            }
            title="Avisos com a tela bloqueada"
            note="Chegam pelo app do Claude, para os agentes com o controle remoto ligado."
          >
            <button className="btn small" onClick={() => openDialog({ kind: 'remote' })}>
              Ver
            </button>
          </Row>
        ) : (
          <Notices />
        )}
        {!boot.phone && <Version />}
      </div>

      <h3 className="form-title">Quem aparece ao criar um agente</h3>
      <p className="muted">Cada linha é um programa que o Maestro sabe abrir. O comando roda como se você o digitasse em um terminal.</p>
      {list && (
        <div className="preset-table">
          {list.map((p, i) => (
            <div key={i} className="preset-row">
              <input type="color" value={p.color} aria-label="Cor" onChange={(e) => patch(i, { color: e.target.value })} />
              <input value={p.name} aria-label="Nome" onChange={(e) => patch(i, { name: e.target.value })} placeholder="Nome" />
              <input value={p.command} aria-label="Comando" onChange={(e) => patch(i, { command: e.target.value })} placeholder="comando (ex.: claude --model opus)" spellCheck={false} />
              <select value={p.kind} aria-label="Programa" title="Como conversar com este programa" onChange={(e) => patch(i, { kind: e.target.value })}>
                {KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              <button className="icon-btn danger" title="Tirar da lista" onClick={() => edit(list.filter((_, j) => j !== i))}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
          <button className="btn small" onClick={() => edit([...list, { id: '', name: '', command: '', kind: 'custom', color: '#5c84ff' }])}>
            <Icon name="plus" size={14} /> Adicionar
          </button>
        </div>
      )}

      <details className="advanced">
        <summary>Avançado</summary>
        <label className="field">
          <span>Terminal usado para abrir os programas</span>
          <input
            value={shell}
            onChange={(e) => {
              setShell(e.target.value);
              setChanged(true);
            }}
            placeholder={boot.platform === 'win32' ? 'o padrão é o powershell.exe' : 'o padrão é o do seu usuário ($SHELL)'}
            spellCheck={false}
          />
        </label>
      </details>
      {problem && <p className="form-error">{problem}</p>}
    </Modal>
  );
}
