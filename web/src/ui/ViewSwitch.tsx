import { useEffect, type ReactNode } from 'react';
import { setNav, useNav, type View } from '../nav';
import { Icon, type IconName } from './Icon';

const VIEWS: { id: View; label: string; icon: IconName; hint: string }[] = [
  { id: 'canvas', label: 'Canvas', icon: 'canvas', hint: 'Canvas infinito com cordas (Alt+1)' },
  { id: 'overview', label: 'Visão geral', icon: 'grid', hint: 'Todos os terminais lado a lado, em tamanho real (Alt+2)' },
  { id: 'chat', label: 'Chat', icon: 'chat', hint: 'A conversa com e entre os agentes, como texto (Alt+3)' },
];

// Alt+1 / Alt+2 / Alt+3 switch views from anywhere, terminals included.
export function useViewShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const v = VIEWS[Number(e.key) - 1];
      if (!v) return;
      e.preventDefault();
      e.stopPropagation();
      setNav({ view: v.id });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

// `compact` shows only the icons (plus the active label), to fit inside the canvas toolbar.
export function ViewSwitch({ compact = false }: { compact?: boolean }) {
  const { view } = useNav();
  return (
    <div className={`view-switch ${compact ? 'compact' : ''}`} role="tablist">
      {VIEWS.map((v) => (
        <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? 'on' : ''} title={v.hint} onClick={() => setNav({ view: v.id })}>
          <Icon name={v.icon} size={15} />
          {(!compact || view === v.id) && <span>{v.label}</span>}
        </button>
      ))}
    </div>
  );
}

// Header of the overview and chat views: what is on screen at the left, the view switch in the middle
// (where the canvas toolbar keeps it), view actions at the right.
export function TopBar({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="topbar-side">{left}</div>
      <ViewSwitch />
      <div className="topbar-side end">{right}</div>
    </header>
  );
}
