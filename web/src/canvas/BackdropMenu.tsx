import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { BACKGROUNDS, chosen, setBackdrop, useBackdrop, type Backdrop, type Pattern } from './backgrounds';

export function BackdropPicker({ value, onChange, dim = false }: { value: Backdrop; onChange: (next: Backdrop) => void; dim?: boolean }) {
  const { id, pattern } = value;
  const on = (b: { id: string }) => !dim && b.id === id;
  return (
    <>
      <div className="backdrop-list">
        {BACKGROUNDS.map((b) => (
          <button key={b.id} type="button" role="menuitemradio" aria-checked={on(b)} className={on(b) ? 'on' : ''} onClick={() => onChange(chosen(b.id))}>
            <span className={`backdrop-sample ${on(b) ? pattern : b.pattern}`} data-bg={b.id} />
            {b.name}
          </button>
        ))}
      </div>
      <Segmented<Pattern>
        label="Desenho do fundo"
        value={pattern}
        onChange={(next) => onChange({ id, pattern: next })}
        options={[
          { id: 'squares', label: 'Quadradinhos' },
          { id: 'dots', label: 'Pontinhos' },
          { id: 'plain', label: 'Liso' },
        ]}
      />
    </>
  );
}

// Picks what is behind the team; the canvas changes at once, and the menu stays open to try another.
export function BackdropMenu() {
  const value = useBackdrop();
  return (
    <Menu
      className="tb-btn"
      align="right"
      title="Mudar o fundo do canvas"
      label={
        <>
          <Icon name="palette" /> <span>Fundo</span>
        </>
      }
    >
      {() => (
        <div className="backdrops">
          <BackdropPicker value={value} onChange={setBackdrop} />
        </div>
      )}
    </Menu>
  );
}
