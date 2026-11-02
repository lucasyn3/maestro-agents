import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { conn } from '../api';

const THEME = {
  background: '#0c0c12',
  foreground: '#e4e4ef',
  cursor: '#c4b5fd',
  cursorAccent: '#0c0c12',
  selectionBackground: '#7c5cff55',
  black: '#1c1c26',
  red: '#ff6b81',
  green: '#5ee6a0',
  yellow: '#ffd166',
  blue: '#7aa2ff',
  magenta: '#c792ea',
  cyan: '#5fd7ff',
  white: '#d9d9e3',
  brightBlack: '#5c5c70',
  brightRed: '#ff8fa0',
  brightGreen: '#8bf0c0',
  brightYellow: '#ffe08a',
  brightBlue: '#a4bfff',
  brightMagenta: '#dab2ff',
  brightCyan: '#9be7ff',
  brightWhite: '#ffffff',
};

// Renders one PTY living on the server. The server mirrors the screen, so attaching (or re-attaching after a
// reconnect) starts with an exact replay and continues with the live stream.
export function TerminalView({ id }: { id: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "JetBrains Mono", Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);

    // Ctrl+C copies when there is a selection; otherwise it goes to the program as usual.
    term.attachCustomKeyEventHandler((e) => {
      const copy = e.type === 'keydown' && e.ctrlKey && (e.key === 'c' || e.key === 'C') && (e.shiftKey || term.hasSelection());
      if (copy) {
        void navigator.clipboard?.writeText(term.getSelection());
        term.clearSelection();
        return false;
      }
      return true;
    });

    const fitNow = () => {
      try {
        fit.fit();
      } catch {
        // The host can be detached for a frame while React Flow re-renders.
      }
    };
    const sendSize = () => conn.send({ t: 'term:resize', id, cols: term.cols, rows: term.rows });
    const attach = () => {
      fitNow();
      sendSize();
      conn.send({ t: 'term:attach', id });
    };

    const offTerm = conn.onTerm(id, (msg) => {
      if (msg.t === 'term:data') term.write(msg.d);
      else if (msg.t === 'term:replay') {
        term.reset();
        term.write(msg.data);
      } else if (msg.t === 'term:reset') term.reset();
    });
    const offOpen = conn.on('open', attach);
    const input = term.onData((d) => conn.send({ t: 'term:input', id, d }));
    const resize = term.onResize(sendSize);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitNow);
    });
    observer.observe(host.current!);
    attach();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      input.dispose();
      resize.dispose();
      offTerm();
      offOpen();
      conn.send({ t: 'term:detach', id });
      term.dispose();
    };
  }, [id]);

  return <div ref={host} className="xterm-host" />;
}
