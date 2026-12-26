import { useSyncExternalStore } from 'react';
import { Icon } from './Icon';

export interface Toast {
  id: number;
  title: string;
  message?: string;
  tone?: 'info' | 'wait' | 'error';
  open?: () => void; // where a click takes to
}

const SHOWN_MS = { info: 6000, wait: 12_000, error: 10_000 };

let toasts: Toast[] = [];
let seq = 0;
const listeners = new Set<() => void>();

function publish(next: Toast[]) {
  toasts = next;
  listeners.forEach((l) => l());
}

const dismiss = (id: number) => publish(toasts.filter((t) => t.id !== id));

export function toast(t: Omit<Toast, 'id'>) {
  if (toasts.some((x) => x.title === t.title && x.message === t.message)) return;
  const item = { ...t, id: ++seq };
  publish([...toasts, item].slice(-4));
  window.setTimeout(() => dismiss(item.id), SHOWN_MS[t.tone ?? 'info']);
}

// A notice, which also becomes a system notification when Maestro is not on screen and the user allowed it.
export function notify(t: Omit<Toast, 'id'>) {
  toast(t);
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(t.title, { body: t.message, icon: '/favicon.svg' });
    n.onclick = () => {
      window.focus();
      t.open?.();
    };
  } catch {
    // Phones only let service workers create them.
  }
}

export function Toasts() {
  const list = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone ?? 'info'}`}>
          <button
            className="toast-body"
            onClick={() => {
              dismiss(t.id);
              t.open?.();
            }}
          >
            <strong>{t.title}</strong>
            {t.message && <span>{t.message}</span>}
          </button>
          <button className="icon-btn" title="Dispensar" onClick={() => dismiss(t.id)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
