import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const EDGE = 8; // how close to the edge of the window a menu may get
const AWAY = 6; // from its button

// A button that opens a small menu, above everything else and always whole: it opens upwards when there is no room
// below. On a phone it comes up from the bottom of the screen.
export function Menu({ label, title, className = 'icon-btn', align = 'left', up = false, children }: { label: ReactNode; title?: string; className?: string; align?: 'left' | 'right'; up?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = pop.current;
    if (!open || !menu) return;
    const place = () => {
      const b = root.current!.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = menu;
      const [below, above] = [window.innerHeight - EDGE - b.bottom - AWAY, b.top - AWAY - EDGE];
      const over = up ? above >= h || above > below : below < h && above > below;
      const x = align === 'right' ? b.right - w : b.left;
      const y = over ? b.top - AWAY - h : b.bottom + AWAY;
      menu.style.setProperty('--x', `${Math.max(EDGE, Math.min(x, window.innerWidth - EDGE - w))}px`);
      menu.style.setProperty('--y', `${Math.max(EDGE, Math.min(y, window.innerHeight - EDGE - h))}px`);
    };
    menu.showPopover?.();
    place();
    const size = new ResizeObserver(place);
    size.observe(menu);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      size.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, [open, align, up]);

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="menu" ref={root}>
      <button className={`${className} ${open ? 'on' : ''}`} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && (
        <>
          <div className="menu-shade" onClick={() => setOpen(false)} />
          <div ref={pop} popover="manual" className="menu-pop" role="menu">
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}
