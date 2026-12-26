import { useState, type ReactNode } from 'react';
import { copyText } from '../terminal/clipboard';
import { Icon, type IconName } from './Icon';

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} title={label} disabled={disabled} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; icon?: IconName; hint?: string }[]; onChange: (id: T) => void; label: string }) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="tab" data-id={o.id} aria-selected={value === o.id} className={value === o.id ? 'on' : ''} title={o.hint} onClick={() => onChange(o.id)}>
          {o.icon && <Icon name={o.icon} size={15} />}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function CopyButton({ text, label, className = 'quiet-btn' }: { text: string | (() => string); label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      title="Copiar"
      onClick={async () => {
        if (!(await copyText(typeof text === 'string' ? text : text()))) return;
        setDone(true);
        window.setTimeout(() => setDone(false), 1200);
      }}
    >
      <Icon name={done ? 'check' : 'copy'} size={14} />
      {label && <span>{done ? 'Copiado' : label}</span>}
    </button>
  );
}

// A row of settings: what it is, a word about it, and the control.
export function Row({ title, note, children, icon, className = '' }: { title: ReactNode; note?: ReactNode; children?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={`row-item ${className}`}>
      {icon}
      <div className="row-text">
        <div className="row-title">{title}</div>
        {note && <div className="row-note">{note}</div>}
      </div>
      {children}
    </div>
  );
}
