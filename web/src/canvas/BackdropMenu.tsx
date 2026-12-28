import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { BACKGROUNDS, setBackground, setPattern, useBackdrop, type Pattern } from './backgrounds';

// Picks what is behind the team; the canvas changes at once, and the menu stays open to try another.
export function BackdropMenu() {
  const { id, pattern } = useBackdrop();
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
          <div className="backdrop-list">
            {BACKGROUNDS.map((b) => (
              <button key={b.id} type="button" role="menuitemradio" aria-checked={b.id === id} className={b.id === id ? 'on' : ''} onClick={() => setBackground(b.id)}>
                <span className={`backdrop-sample ${b.id === id ? pattern : b.pattern}`} data-bg={b.id} />
                {b.name}
              </button>
            ))}
          </div>
          <Segmented<Pattern>
            label="Desenho do fundo"
            value={pattern}
            onChange={setPattern}
            options={[
              { id: 'squares', label: 'Quadradinhos' },
              { id: 'dots', label: 'Pontinhos' },
              { id: 'plain', label: 'Liso' },
            ]}
          />
        </div>
      )}
    </Menu>
  );
}
