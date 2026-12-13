import { useEffect, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { conn } from '../api';
import { bufferLines } from './text';

// The text of a terminal (scrollback + screen) kept up to date, for showing it as plain, selectable text.
// It feeds the same stream the visible terminals get into an xterm that is never put on screen, sized like
// the PTY, so cursor movements and redraws land exactly as they do in the real terminal.
export function useTerminalText(id: string, everyMs = 250): { text: string; cols: number } {
  const [snap, setSnap] = useState({ text: '', cols: 100 });

  useEffect(() => {
    const size = conn.sizes.get(id) ?? { cols: 100, rows: 30 };
    const term = new Terminal({ cols: size.cols, rows: size.rows, scrollback: 5000, allowProposedApi: true });
    let timer = 0;
    const render = () => {
      timer = 0;
      setSnap({ text: bufferLines(term).join('\n'), cols: term.cols });
    };
    const schedule = () => {
      if (!timer) timer = window.setTimeout(render, everyMs);
    };
    const off = conn.onTerm(id, (msg) => {
      if (msg.t === 'term:data') term.write(msg.d, schedule);
      else if (msg.t === 'term:replay') {
        if (msg.cols) term.resize(msg.cols, msg.rows);
        term.reset();
        term.write(msg.data, schedule);
      } else if (msg.t === 'term:size') {
        term.resize(msg.cols, msg.rows);
        schedule();
      } else if (msg.t === 'term:reset') {
        term.reset();
        schedule();
      }
    });
    const detach = conn.attach(id);
    return () => {
      window.clearTimeout(timer);
      off();
      detach();
      term.dispose();
    };
  }, [id, everyMs]);

  return snap;
}
