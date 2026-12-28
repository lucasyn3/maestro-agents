import catalog from '../../server/roles-catalog.json';
import type { Role } from './types';

// The ready-made roles, by profession.
const READY = catalog.groups.map((g) => ({ name: g.name, roles: g.roles.map((r): Role => ({ ...r, prompt: `${r.prompt}\n\n${catalog.common}`, scope: 'ready' })) }));
export const isReady = (id: string) => READY.some((g) => g.roles.some((r) => r.id === id));

// The ones of the person, and after them the ready-made ones they did not change.
export const withReady = (own: Role[]): Role[] => [...own, ...READY.flatMap((g) => g.roles).filter((r) => !own.some((o) => o.id === r.id))];

// How they are shown to choose from. A ready-made one gives way to one of the person with the same name.
export function grouped(roles: Role[]): { name: string; roles: Role[] }[] {
  const own = roles.filter((r) => r.scope !== 'ready');
  const taken = new Set(own.flatMap((r) => [r.id, r.name.toLowerCase()]));
  const ready = READY.map((g) => ({ name: g.name, roles: g.roles.filter((r) => !taken.has(r.id) && !taken.has(r.name.toLowerCase())) }));
  return [{ name: 'Seus papéis', roles: own }, ...ready].filter((g) => g.roles.length);
}

export function RoleSelect({ roles, value, onChange }: { roles: Role[]; value: string; onChange: (id: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Sem papel definido</option>
      {grouped(roles).map((g) => (
        <optgroup key={g.name} label={g.name}>
          {g.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
