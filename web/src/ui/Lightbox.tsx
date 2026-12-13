import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

// An image at full size over everything; Esc or a click outside it closes.
export function Lightbox({ src, name, onClose }: { src: string; name?: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return createPortal(
    <div className="lightbox" onMouseDown={onClose}>
      <img src={src} alt={name ?? 'imagem'} onMouseDown={(e) => e.stopPropagation()} />
      <div className="lightbox-bar" onMouseDown={(e) => e.stopPropagation()}>
        {name && <span className="muted small">{name}</span>}
        <a className="btn small ghost" href={src} target="_blank" rel="noreferrer">
          <Icon name="external" size={14} /> Abrir em outra aba
        </a>
        <button className="btn small" onClick={onClose}>
          <Icon name="close" size={14} /> Fechar
        </button>
      </div>
    </div>,
    document.body,
  );
}
