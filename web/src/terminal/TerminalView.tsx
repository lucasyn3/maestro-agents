import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { conn, isPhone } from '../api';
import { ContextMenu } from '../ui/ContextMenu';
import { copyText, readClipboard } from './clipboard';
import { bufferLines, tidyTerminalText } from './text';

const THEME = {
  background: '#191816',
  foreground: '#ebe7de',
  cursor: '#f2b196',
  cursorAccent: '#191816',
  selectionBackground: '#e0845f66',
  selectionInactiveBackground: '#e0845f33',
  black: '#2c2b28',
  red: '#ff6b81',
  green: '#5ee6a0',
  yellow: '#ffd166',
  blue: '#7aa2ff',
  magenta: '#c792ea',
  cyan: '#5fd7ff',
  white: '#dcd6cb',
  brightBlack: '#7a756a',
  brightRed: '#ff8fa0',
  brightGreen: '#8bf0c0',
  brightYellow: '#ffe08a',
  brightBlue: '#a4bfff',
  brightMagenta: '#dab2ff',
  brightCyan: '#9be7ff',
  brightWhite: '#ffffff',
};

interface Actions {
  copy: (exact?: boolean) => void;
  copyAll: () => void;
  paste: () => void;
  selectAll: () => void;
  hasSelection: () => boolean;
}

// xterm.js measures the mouse against its unscaled layout, so on a zoomed canvas (a CSS transform) clicks
// and selections land on the wrong cells. Mouse events headed for the terminal are re-dispatched with
// coordinates mapped back into the unscaled space before xterm sees them.
function compensateZoom(host: HTMLElement, onPress: () => void) {
  const synthetic = new WeakSet<Event>();
  let dragging = false;

  const handle = (e: MouseEvent) => {
    if (synthetic.has(e)) return;
    const inside = host.contains(e.target as Node);
    if (!inside && !dragging) return;
    if (e.type === 'mouseup') dragging = false;
    const screen = host.querySelector<HTMLElement>('.xterm-screen');
    if (!screen?.offsetWidth || !screen.offsetHeight) return;
    const r = screen.getBoundingClientRect();
    const sx = r.width / screen.offsetWidth;
    const sy = r.height / screen.offsetHeight;
    if (Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return;
    if (e.type === 'mousedown') dragging = true;
    e.stopImmediatePropagation();
    e.preventDefault();
    const clone = new MouseEvent(e.type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail: e.detail,
      screenX: e.screenX,
      screenY: e.screenY,
      clientX: r.left + (e.clientX - r.left) / sx,
      clientY: r.top + (e.clientY - r.top) / sy,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      button: e.button,
      buttons: e.buttons,
      relatedTarget: e.relatedTarget,
    });
    synthetic.add(clone);
    e.target?.dispatchEvent(clone);
    if (e.type === 'mousedown') onPress();
  };

  const types = ['mousedown', 'mousemove', 'mouseup'] as const;
  for (const t of types) window.addEventListener(t, handle, true);
  return () => {
    for (const t of types) window.removeEventListener(t, handle, true);
  };
}

// Renders one PTY living on the server. The server mirrors the screen, so attaching (or re-attaching after a
// reconnect) starts with an exact replay and continues with the live stream.
//
// Copy & paste: Ctrl+C copies when something is selected (otherwise it interrupts, as usual), Ctrl+Shift+C
// always copies, Ctrl+V / Ctrl+Shift+V / Shift+Insert paste, and the right button opens a menu. Copied text
// is tidied up (see tidyTerminalText); "Copiar exatamente" keeps it as drawn.
//
// On the computer the terminal takes the size of the space it is given. On a phone it is the other way around:
// it is drawn at the size it has on the computer.
export function TerminalView({ id, fontSize = 13, autoFocus = false }: { id: string; fontSize?: number; autoFocus?: boolean }) {
  const mirror = isPhone();
  const host = useRef<HTMLDivElement>(null);
  const actions = useRef<Actions | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const focusOnMount = useRef(autoFocus);
  const [selected, setSelected] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef(0);

  const showFlash = useCallback((text: string) => {
    setFlash(text);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 1400);
  }, []);

  useEffect(() => {
    const el = host.current!;
    const term = new Terminal({
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "JetBrains Mono", Menlo, monospace',
      fontSize,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: true,
      rightClickSelectsWord: false,
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    termRef.current = term;

    const copy = async (exact = false) => {
      if (!term.hasSelection()) return;
      const raw = term.getSelection();
      const ok = await copyText(exact ? raw : tidyTerminalText(raw, term.cols));
      term.clearSelection();
      term.focus();
      showFlash(ok ? 'Copiado' : 'Não consegui copiar');
    };
    const copyAll = async () => {
      const ok = await copyText(tidyTerminalText(bufferLines(term).join('\n'), term.cols));
      showFlash(ok ? 'Histórico copiado' : 'Não consegui copiar');
    };
    const paste = async () => {
      const text = await readClipboard();
      if (text == null) return showFlash('Use Ctrl+V para colar');
      if (text) term.paste(text);
      term.focus();
    };
    actions.current = { copy, copyAll, paste, selectAll: () => term.selectAll(), hasSelection: () => term.hasSelection() };

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && key === 'c' && (e.shiftKey || term.hasSelection())) {
        e.preventDefault();
        void copy();
        return false;
      }
      // Let the browser paste: xterm then receives a paste event and sends the text as a bracketed paste,
      // instead of a bare ^V the program would have to deal with.
      if ((mod && key === 'v') || (e.shiftKey && e.key === 'Insert')) return false;
      if (mod && e.shiftKey && key === 'a') {
        e.preventDefault();
        term.selectAll();
        return false;
      }
      return true;
    });

    // A clipboard holding only an image (a screenshot): agents such as Claude Code read it themselves on ^V.
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data || data.getData('text/plain')) return;
      if (![...data.items].some((i) => i.kind === 'file' || i.type.startsWith('image/'))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      conn.send({ t: 'term:input', id, d: '\x16' });
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setMenu({ x: e.clientX, y: e.clientY });
    };
    el.addEventListener('paste', onPaste, true);
    el.addEventListener('contextmenu', onContextMenu);
    const stopZoomFix = compensateZoom(el, () => term.focus());
    const selection = term.onSelectionChange(() => setSelected(term.hasSelection()));

    const follow = () => {
      const size = conn.sizes.get(id);
      if (size && (size.cols !== term.cols || size.rows !== term.rows)) term.resize(size.cols, size.rows);
    };
    const fitNow = () => {
      if (mirror) return follow();
      try {
        fit.fit();
      } catch {
        // The host can be detached for a frame while the layout changes.
      }
    };
    const sendSize = () => {
      if (!mirror) conn.send({ t: 'term:resize', id, cols: term.cols, rows: term.rows });
    };

    const offTerm = conn.onTerm(id, (msg) => {
      if (msg.t === 'term:data') term.write(msg.d);
      else if (msg.t === 'term:size' && mirror) follow();
      else if (msg.t === 'term:replay') {
        if (mirror) follow();
        term.reset();
        term.write(msg.data);
      } else if (msg.t === 'term:reset') term.reset();
    });
    const offOpen = conn.on('open', () => {
      fitNow();
      sendSize();
    });
    const input = term.onData((d) => conn.send({ t: 'term:input', id, d }));
    const resize = term.onResize(sendSize);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitNow);
    });
    observer.observe(el);
    fitNow();
    sendSize();
    const detach = conn.attach(id);
    if (focusOnMount.current) term.focus();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('paste', onPaste, true);
      el.removeEventListener('contextmenu', onContextMenu);
      stopZoomFix();
      selection.dispose();
      input.dispose();
      resize.dispose();
      offTerm();
      offOpen();
      detach();
      actions.current = null;
      termRef.current = null;
      term.dispose();
    };
  }, [id, fontSize, mirror, showFlash]);

  useEffect(() => {
    focusOnMount.current = autoFocus;
    if (autoFocus) termRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const a = actions.current;
  return (
    <div className="xterm-wrap">
      <div ref={host} className="xterm-host" />
      {selected && (
        <button className="copy-pill" onMouseDown={(e) => e.preventDefault()} onClick={() => actions.current?.copy()} title="Copiar a seleção (Ctrl+C)">
          Copiar seleção
        </button>
      )}
      {flash && <div className="copy-flash">{flash}</div>}
      {menu && a && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Copiar', hint: 'Ctrl+C', disabled: !a.hasSelection(), onSelect: () => a.copy() },
            { label: 'Copiar exatamente como está', disabled: !a.hasSelection(), onSelect: () => a.copy(true) },
            { label: 'Colar', hint: 'Ctrl+V', onSelect: () => a.paste() },
            'sep',
            { label: 'Selecionar tudo', hint: 'Ctrl+Shift+A', onSelect: () => a.selectAll() },
            { label: 'Copiar todo o histórico', onSelect: () => a.copyAll() },
          ]}
        />
      )}
    </div>
  );
}
