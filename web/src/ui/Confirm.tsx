import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Modal } from './Modal';

export interface Question {
  title: string;
  text?: string;
  yes: string; // says what will happen: "Apagar", never "OK"
  no?: string;
  danger?: boolean;
}

type Open = Question & { answer: (yes: boolean) => void };

let open: Open | null = null;
const listeners = new Set<() => void>();
const publish = (next: Open | null) => {
  open = next;
  listeners.forEach((l) => l());
};

// Asks in a window of Maestro itself. The browser's own boxes show the address of the page and stop everything.
export function ask(q: Question): Promise<boolean> {
  open?.answer(false);
  return new Promise((resolve) =>
    publish({
      ...q,
      answer: (yes) => {
        publish(null);
        resolve(yes);
      },
    }),
  );
}

// The same question wherever an agent can be removed.
export const leaving = (name: string): Question => ({
  title: `Remover ${name} do projeto?`,
  text: 'O programa dele é encerrado e as mensagens deixam de aparecer aqui.',
  yes: 'Remover',
  danger: true,
});

export function Confirm() {
  const q = useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => open,
  );
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!q) return;
    first.current?.focus();
    const back = () => q.answer(false);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [q]);
  if (!q) return null;
  // Enter answers what is focused: the way out when something would be lost.
  return (
    <Modal
      title={q.title}
      size="small"
      onClose={() => q.answer(false)}
      footer={
        <>
          <button ref={q.danger ? first : undefined} className="btn" onClick={() => q.answer(false)}>
            {q.no ?? 'Cancelar'}
          </button>
          <button ref={q.danger ? undefined : first} className={`btn ${q.danger ? 'danger-fill' : 'primary'}`} onClick={() => q.answer(true)}>
            {q.yes}
          </button>
        </>
      }
    >
      {q.text && <p className="confirm-text">{q.text}</p>}
    </Modal>
  );
}
