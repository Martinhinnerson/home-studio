// energy.set (#959): the house file's own `energy:`, what is the grid, the panels and the batteries in Home Assistant.
import { OpError } from '../edit-ops.ts';
import type { HouseDocument } from '../document.ts';
import { energySettingsOf, solarGroups } from '../energy-model.ts';

export const ENERGY_FIELDS = ['grid', 'solar', 'battery'] as const;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `grid`: keys merge into what is there, null removes one. `solar` and `battery`: whole lists. null removes any of the three. */
export function setEnergy(doc: HouseDocument, fields: Record<string, unknown>): Record<string, unknown> {
  const given = Object.keys(fields).filter((k) => fields[k] !== undefined), other = given.find((k) => !(ENERGY_FIELDS as readonly string[]).includes(k));
  if (other) throw new OpError(`energy.set has no key '${other}'; use ${ENERGY_FIELDS.join(', ')}`, other);
  if (!given.length) throw new OpError(`give a key to set: ${ENERGY_FIELDS.join(', ')}`, 'grid');
  const raw = doc.raw(), was = raw.energy;
  if (was !== undefined && was !== null && !isObj(was)) throw new OpError('energy is not a mapping', 'grid');
  for (const k of given) {
    let v = fields[k];
    if (k === 'grid' && isObj(v)) v = Object.fromEntries(Object.entries({ ...(isObj(was?.grid) ? was.grid : {}), ...v }).filter(([, x]) => x !== null));
    const gone = v === null || (k === 'grid' && isObj(v) && !Object.keys(v).length);
    const checked = gone ? undefined : energySettingsOf({ [k]: v }, (m) => { throw new OpError(m, k); })[k as 'grid'];
    if (k === 'solar' && !gone) {
      const groups = solarGroups(raw);
      for (const s of checked as unknown as { roof?: string }[]) if (s.roof && !groups.some((g) => g.id === s.roof || g.name === s.roof)) throw new OpError(`there are no solar panels ${s.roof}`, k);
    }
    if (gone) { if (isObj(was) && was[k] !== undefined) doc.remove(['energy', k]); }
    else if (!isObj(doc.raw().energy)) { if (doc.raw().energy === null) doc.remove(['energy']); doc.set(['energy'], { [k]: checked }); }
    else if (k === 'grid' && isObj(was?.grid)) {          // key by key: its comments stay
      for (const [n, x] of Object.entries(checked as object)) if (was.grid[n] !== x) doc.set(['energy', 'grid', n], x);
      for (const n of Object.keys(was.grid)) if (!Object.hasOwn(checked as object, n)) doc.remove(['energy', 'grid', n]);
    } else doc.set(['energy', k], checked);
  }
  if (isObj(doc.raw().energy) && !Object.keys(doc.raw().energy).length) doc.remove(['energy']);
  return { energy: doc.raw().energy ?? null };
}

export const ENERGY_COMMANDS = [
  { op: 'energy.set', fields: [...ENERGY_FIELDS], summary: 'which Home Assistant sensors are the home\'s energy, for a home without the Energy dashboard or to say it otherwise (what is left out comes from its settings): grid {power (plus in, minus out), export (a sensor of its own for what goes out), price, inverted}, keys merge; solar [{entity (watts now), roof ("Roof.solar[0]"), name}]; battery [{power (plus while charging), soc (percent), device, name, inverted: true when the sensor is plus while it gives}], whole lists; null removes', example: '{"op":"energy.set","grid":{"power":"sensor.grid_power"},"solar":[{"entity":"sensor.solar_power"}],"battery":[{"power":"sensor.battery_power","soc":"sensor.battery_level"}]}' },
];
