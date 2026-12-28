import { useState } from 'react';
import type { SentFile } from '../types';
import { sizeLabel } from './attachments';
import { Icon } from './Icon';
import { Lightbox } from './Lightbox';

export interface ShownFile {
  name: string;
  kind: SentFile['kind'];
  url: string;
  download: string;
  size?: number;
  words?: string;
}

// Files in a conversation or in a category: pictures to look at, sound and video to play, the rest to download.
// `large`: they are what is being evaluated, so they take the room there is.
export function Files({ files, large = false }: { files: ShownFile[]; large?: boolean }) {
  const [zoom, setZoom] = useState<ShownFile | null>(null);
  if (!files.length) return null;
  const images = files.filter((f) => f.kind === 'image');
  return (
    <div className={`files ${large ? 'large' : ''}`}>
      {images.length > 0 && (
        <div className={`msg-images ${large && images.length === 1 ? 'single' : ''}`}>
          {images.map((f) => (
            <img key={f.url} src={f.url} alt={f.name} loading="lazy" onClick={() => setZoom(f)} onError={(e) => e.currentTarget.classList.add('missing')} />
          ))}
        </div>
      )}
      {files
        .filter((f) => f.kind !== 'image')
        .map((f) => (
          <div key={f.url} className={`file-card ${f.kind}`}>
            <div className="file-card-head">
              <Icon name={f.kind === 'audio' ? 'score' : f.kind === 'video' ? 'video' : 'file'} size={17} />
              <b title={f.name}>{f.name}</b>
              {f.size !== undefined && <small>{sizeLabel(f.size)}</small>}
              <a className="icon-btn" href={f.download} download={f.name} title="Baixar">
                <Icon name="down" size={15} />
              </a>
            </div>
            {f.kind === 'audio' && <audio controls preload="metadata" src={f.url} />}
            {f.kind === 'video' && <video controls preload="metadata" src={f.url} />}
            {f.words && (
              <details>
                <summary>O que é dito</summary>
                <p>{f.words}</p>
              </details>
            )}
          </div>
        ))}
      {zoom && <Lightbox src={zoom.url} name={zoom.name} onClose={() => setZoom(null)} />}
    </div>
  );
}
