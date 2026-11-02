import { useEffect, useState } from 'react';

export interface Toast {
  id: number;
  title: string;
  message: string;
  tone?: 'info' | 'error';
}

let toasts: Toast[] = [];
let seq = 0;
const listeners = new Set<(list: Toast[]) => void>();

function publish(next: Toast[]) {
  toasts = next;
  listeners.forEach((l) => l(toasts));
}

export function toast(t: Omit<Toast, 'id'>) {
  const item = { ...t, id: ++seq };
  publish([...toasts, item].slice(-5));
  setTimeout(() => publish(toasts.filter((x) => x.id !== item.id)), t.tone === 'error' ? 9000 : 6000);
}

// In-app toast, plus a system notification when the tab is in the background and the user allowed it.
export function notify(title: string, message: string) {
  toast({ title, message });
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    new Notification(title, { body: message, icon: '/favicon.svg' });
  }
}

export function Toasts() {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    listeners.add(setList);
    return () => void listeners.delete(setList);
  }, []);
  return (
    <div className="toasts">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone ?? 'info'}`} onClick={() => publish(toasts.filter((x) => x.id !== t.id))}>
          <strong>{t.title}</strong>
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
