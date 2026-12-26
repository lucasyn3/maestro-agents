import { useEffect, useState } from 'react';
import { getNav, goHome, openDialog, openView, recall, remember, useNav } from '../nav';
import { Icon } from '../ui/Icon';
import { Home } from './Home';
import { isAdvanced } from '../mode';
import { ProjectView, viewsFor } from './Project';
import { Sidebar } from './Sidebar';

const SIDEBAR = 'maestro.sidebar';

// Alt+1 to 5 change how the project is seen, Alt+0 goes home and Ctrl+K searches, from anywhere, terminals included.
function useShortcuts(inProject: boolean) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (!getNav().dialog) openDialog({ kind: 'search' });
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const view = inProject && viewsFor(isAdvanced())[Number(e.key) - 1];
      if (!view && e.key !== '0') return;
      e.preventDefault();
      e.stopPropagation();
      if (view) openView(view.id);
      else goHome();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [inProject]);
}

export function Desktop() {
  const { project } = useNav();
  const [side, setSide] = useState(() => recall(SIDEBAR) !== '0');
  useShortcuts(project !== null);
  const show = (on: boolean) => {
    setSide(on);
    remember(SIDEBAR, on ? '1' : '0');
  };
  const lead = !side && (
    <button className="icon-btn" title="Mostrar a barra lateral" onClick={() => show(true)}>
      <Icon name="sidebar" size={18} />
    </button>
  );
  return (
    <div className={`desktop ${side ? '' : 'no-side'}`}>
      {side && <Sidebar onHide={() => show(false)} />}
      <main className="main">{project ? <ProjectView key={project} id={project} lead={lead} /> : <Home lead={lead} />}</main>
    </div>
  );
}
