import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent } from 'react';
import { CopyButton } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { readable, tidyTerminalText } from './text';
import { useTerminalText } from './useTerminalText';

// The terminal as plain text that updates live, to read, select and copy. While something is selected in it,
// updates wait, so the selection is not pulled from under the pointer.
export function TerminalText({ id }: { id: string }) {
  const { text, cols } = useTerminalText(id);
  const pre = useRef<HTMLPreElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(text);
  const stick = useRef(true);
  const [shown, setShown] = useState(text);
  const [paused, setPaused] = useState(false);
  const [away, setAway] = useState(false);
  latest.current = text;

  const selecting = () => {
    const sel = document.getSelection();
    return Boolean(sel && !sel.isCollapsed && pre.current?.contains(sel.anchorNode));
  };

  useEffect(() => {
    if (selecting()) setPaused(true);
    else setShown(text);
  }, [text]);

  useEffect(() => {
    const onChange = () => {
      if (selecting()) return;
      setPaused(false);
      setShown(latest.current);
    };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, []);

  const toEnd = () => {
    stick.current = true;
    setAway(false);
    box.current!.scrollTop = box.current!.scrollHeight;
  };
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown]);

  const onCopy = (e: ClipboardEvent<HTMLPreElement>) => {
    const sel = document.getSelection()?.toString();
    if (!sel) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', tidyTerminalText(sel, cols));
  };

  return (
    <div className="transcript">
      <div className="transcript-tools">
        <span>{paused ? 'Parado enquanto há texto selecionado' : 'Atualiza sozinho'}</span>
        <CopyButton className="btn small ghost" text={() => tidyTerminalText(latest.current, cols)} label="Copiar tudo" />
      </div>
      <div
        className="transcript-scroll"
        ref={box}
        onScroll={() => {
          const el = box.current!;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setAway(!stick.current);
        }}
      >
        <pre ref={pre} onCopy={onCopy}>
          {shown ? readable(shown, cols) : 'Carregando…'}
        </pre>
      </div>
      {away && (
        <button className="jump-btn" onClick={toEnd}>
          <Icon name="down" size={14} /> Ir para o fim
        </button>
      )}
    </div>
  );
}
