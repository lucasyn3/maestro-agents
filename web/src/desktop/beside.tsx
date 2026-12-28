import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { recall, remember } from '../nav';

// What stays beside the categories: a panel on each side, as wide as the person drags it.
export const NARROWEST = 290;
export const MIDDLE = 400; // the least that is left for what is being looked at

export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export function useSaved<T extends string | number>(key: string, start: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const saved = recall(key);
    if (typeof start === 'number') return (Number(saved) || start) as T;
    return (saved ?? start) as T;
  });
  return [value, (v) => (setValue(v), remember(key, String(v)))];
}

// How wide each panel ends up. In a window too small for both, the one just asked for (`right`) wins; when not
// even one fits next to the middle, it takes the whole room.
export function share(total: number, left: number | null, right: number | null) {
  const room = total - MIDDLE;
  if (right !== null && room < NARROWEST) return { left: null, right: total, middle: false };
  if (left !== null && room < NARROWEST * (right === null ? 1 : 2)) left = null;
  let l = left === null ? null : Math.max(NARROWEST, left);
  let r = right === null ? null : Math.max(NARROWEST, right);
  const over = (l ?? 0) + (r ?? 0) - room;
  if (over > 0) {
    if (l !== null && r !== null) {
      // Both give up what they have to spare, in proportion to it.
      const [a, b] = [l - NARROWEST, r - NARROWEST];
      l = Math.round(l - (over * a) / (a + b || 1));
      r = Math.round(r - (over * b) / (a + b || 1));
    } else if (l !== null) l = room;
    else r = room;
  }
  return { left: l, right: r, middle: true };
}

// The line between a panel and the middle. `side`: where the panel is.
export function Divider({ side, width, label, onChange, onReset }: { side: 'left' | 'right'; width: number; label: string; onChange: (width: number) => void; onReset: () => void }) {
  const from = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const sign = side === 'left' ? 1 : -1;
  const move = (e: PointerEvent) => {
    if (from.current) onChange(Math.max(NARROWEST, Math.round(from.current.width + sign * (e.clientX - from.current.x))));
  };
  const stop = () => {
    from.current = null;
    setDragging(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 24 : e.key === 'ArrowLeft' ? -24 : 0;
    if (!step) return;
    e.preventDefault();
    onChange(Math.max(NARROWEST, width + sign * step));
  };
  return (
    <div
      className={`divider ${dragging ? 'dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={NARROWEST}
      tabIndex={0}
      title="Arraste para mudar o tamanho. Dois cliques voltam ao normal."
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, width };
        setDragging(true);
      }}
      onPointerMove={move}
      onPointerUp={stop}
      onLostPointerCapture={stop}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
