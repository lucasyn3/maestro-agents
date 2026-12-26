import { useMemo } from 'react';
import { renderSVG } from 'uqr';

export function Qr({ text, label }: { text: string; label: string }) {
  const svg = useMemo(() => renderSVG(text, { border: 1 }), [text]);
  return <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}
