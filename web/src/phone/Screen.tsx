import { useState } from 'react';
import { agent, useAgent } from '../store';
import { Keys } from '../terminal/Keys';
import { TerminalText } from '../terminal/TerminalText';
import { TerminalView } from '../terminal/TerminalView';
import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

const ENTER_MS = 500;

// The terminal of an agent on a phone: as text, which fits the screen, or as it is on the computer, plus the
// keys a phone does not have.
export function Screen({ wsId, id, onClose }: { wsId: string; id: string; onClose: () => void }) {
  const a = useAgent(wsId, id);
  const [mode, setMode] = useState<'text' | 'live'>('text');
  const [text, setText] = useState('');
  return (
    <Modal title={`Terminal de ${a?.name ?? ''}`} size="full" onClose={onClose}>
      <div className="screen">
        <Segmented
          label="Como ver o terminal"
          value={mode}
          options={[
            { id: 'text', label: 'Texto', icon: 'text' },
            { id: 'live', label: 'Tela do computador', icon: 'terminal' },
          ]}
          onChange={setMode}
        />
        <div className={mode === 'text' ? 'side-panel-text' : 'terminal-body'}>{mode === 'text' ? <TerminalText key={id} id={id} /> : <TerminalView key={id} id={id} fontSize={11} />}</div>
        <Keys id={id} />
        <form
          className="screen-type"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text) return;
            agent.keys(id, text);
            // Typed and confirmed at once would look like a pasted text to some programs.
            window.setTimeout(() => agent.keys(id, '\r'), ENTER_MS);
            setText('');
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Digitar no terminal" aria-label="Digitar no terminal" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button className="round-btn" title="Digitar e dar Enter" disabled={!text}>
            <Icon name="send" size={18} />
          </button>
        </form>
      </div>
    </Modal>
  );
}
