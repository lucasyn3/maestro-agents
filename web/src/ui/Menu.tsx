import { useEffect, useRef, useState, type ReactNode } from 'react';

// A button that opens a small menu; on a phone the menu comes up from the bottom of the screen.
export function Menu({ label, title, className = 'icon-btn', align = 'left', children }: { label: ReactNode; title?: string; className?: string; align?: 'left' | 'right'; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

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
          <div className={`menu-pop ${align}`} role="menu">
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}
