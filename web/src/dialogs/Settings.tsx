import { useEffect, useState } from 'react';
import { everyone } from '../agents';
import { api, type Bootstrap } from '../api';
import { openDialog } from '../nav';
import type { Preset } from '../types';
import { setAdvanced, useAdvanced } from '../mode';
import { allowAgent, allowSound, sample, setSounds, useSounds, type Volume } from '../sounds';
import { useStore } from '../store';
import type { Sound, When } from '../ring';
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

const SOUNDS: { id: Sound; label: string; note: string }[] = [
  { id: 'done', label: 'Terminou', note: 'Quando acaba uma tarefa' },
  { id: 'attention', label: 'Precisa de você', note: 'Quando para e espera a sua resposta' },
  { id: 'failed', label: 'Deu problema', note: 'Quando dá erro ou o limite de uso acaba' },
];

function Sounds() {
  const { on, volume, when, off, muted } = useSounds();
  const projects = useStore((s) => s.projects);
  const quiet = everyone(projects ?? []).filter((w) => muted.includes(w.agent.id));
  return (
    <div>
      <Row
        icon={
          <span className="row-icon">
            <Icon name={on ? 'sound' : 'mute'} size={16} />
          </span>
        }
        title="Sons"
        note={on ? 'Escolha o que você quer ouvir. Vale só para este aparelho.' : 'Desligados. O Maestro não toca nada neste aparelho.'}
      >
        <Switch
          on={on}
          label="Sons"
          onChange={(next) => {
            setSounds({ on: next });
            if (next) sample('done');
          }}
        />
      </Row>
      {on && (
        <div className="sound-options">
          {SOUNDS.map((s) => {
            const wanted = !off.includes(s.id);
            return (
              <div key={s.id} className={`sound-line ${wanted ? '' : 'off'}`}>
                <div className="sound-name">
                  <strong>{s.label}</strong>
                  <span>{s.note}</span>
                </div>
                {s.id === 'done' && wanted && (
                  <Segmented<When>
                    label="Quando termina"
                    value={when}
                    onChange={(id) => setSounds({ when: id })}
                    options={[
                      { id: 'long', label: 'Só as demoradas', hint: 'Só quando levou mais de 1 minuto' },
                      { id: 'all', label: 'Todas', hint: 'Também nas respostas rápidas' },
                    ]}
                  />
                )}
                <button className="btn small" title={`Ouvir: ${s.label}`} onClick={() => sample(s.id)}>
                  <Icon name="play" size={12} /> Ouvir
                </button>
                <Switch
                  on={wanted}
                  label={`Som de ${s.label}`}
                  onChange={(next) => {
                    allowSound(s.id, next);
                    if (next) sample(s.id);
                  }}
                />
              </div>
            );
          })}
          <div className="sound-line">
            <div className="sound-name">
              <strong>Volume</strong>
            </div>
            <Segmented<Volume>
              label="Volume"
              value={volume}
              onChange={(id) => {
                setSounds({ volume: id });
                sample('done');
              }}
              options={[
                { id: 'low', label: 'Baixo' },
                { id: 'normal', label: 'Médio' },
                { id: 'high', label: 'Alto' },
              ]}
            />
          </div>
          <div className="sound-line">
            <div className="sound-name">
              <strong>Agentes sem som</strong>
              <span>{quiet.length ? 'Clique em um para ligar de novo.' : 'Nenhum. Para tirar o som de um agente, use o menu ⋯ na conversa dele.'}</span>
            </div>
            {quiet.length > 0 && (
              <div className="sound-quiet">
                {quiet.map(({ project, agent: a }) => (
                  <button key={a.id} className="btn small" title={`Ligar o som de ${a.name} (${project.name})`} onClick={() => allowAgent(a.id, true)}>
                    <Icon name="mute" size={13} /> {a.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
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
        {!boot.phone && (
          <Row
            icon={
              <span className="row-icon">
                <Icon name="apps" size={16} />
              </span>
            }
            title="Aplicativos"
            note="Canva, Google Drive e outros programas que os agentes podem usar."
          >
            <button className="btn small" onClick={() => openDialog({ kind: 'apps' })}>
              Abrir
            </button>
          </Row>
        )}
        <Sounds />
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
