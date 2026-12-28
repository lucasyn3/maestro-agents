import { useEffect, useState } from 'react';
import { openDialog } from '../nav';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { NEWS, checkUpdate, hasUpdate, sawNews, useUpdate } from '../update';

const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

// What changed in each version of Maestro, the newest first, and whether there is one after this.
export function News({ onClose }: { onClose: () => void }) {
  const update = useUpdate();
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState('');
  useEffect(sawNews, []);
  const look = async () => {
    setLooking(true);
    setSaid('');
    try {
      if (!hasUpdate(await checkUpdate())) setSaid('Você já está na versão mais nova.');
    } catch (e) {
      setSaid((e as Error).message);
    }
    setLooking(false);
  };
  return (
    <Modal
      title="Novidades"
      onClose={onClose}
      footer={
        hasUpdate(update) ? (
          <>
            <span className="news-said">Há uma versão mais nova que a sua.</span>
            <button className="btn primary" onClick={() => openDialog({ kind: 'update' })}>
              <Icon name="down" size={15} /> Ver a atualização
            </button>
          </>
        ) : (
          <>
            <span className="news-said" role="status">
              {said}
            </span>
            <button className="btn" disabled={looking} onClick={() => void look()}>
              {looking ? 'Procurando…' : 'Procurar atualização'}
            </button>
          </>
        )
      }
    >
      <div className="news">
        {NEWS.map((n, i) => (
          <section key={n.version}>
            <p className="news-when">
              <b>Versão {n.version}</b>
              <span>{day(n.date)}</span>
              {i === 0 && <span className="news-here">Você está aqui</span>}
            </p>
            <h3>{n.title}</h3>
            <ul>
              {n.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
