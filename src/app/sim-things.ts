// Live, simulated (#836): the house as it is built for Live, where lamps, TVs and speakers with no entity have a
// made-up one (core/sim-ids.ts), so that they can be switched in the picture. The house itself is not touched and
// nothing here is written anywhere: it is a shallow copy that only the preview's build sees.

import type { House, Item } from '../core/spec.ts';
import { SIM_PREFIX } from '../core/sim-ids.ts';
import { roomAt } from '../ha/match.ts';
import { t } from './i18n.ts';
import { withSimPerson } from './sim-walker.ts';

const names = new Map<string, string>();
/** What a made-up entity is called in the panel; undefined for a real one. */
export const simName = (entity: string): string | undefined => names.get(entity);

/** A TV or a speaker by what the house calls it; null for anything else. */
function player(it: Item): 'screen' | 'speaker' | null {
  const x = it as Item & { kind?: string; model?: string };
  if (x.kind === 'screen' || x.type === 'tv' || /television/i.test(String(x.model ?? ''))) return 'screen';
  return x.kind === 'speaker' || x.type === 'speaker' ? 'speaker' : null;
}

export function withSimThings(house: House): House {
  names.clear();
  const ids = new Set<string>(), labels = new Map<string, number>();
  let changed = false;
  const entity = (domain: string, key: string, label: string): string => {
    const base = `${domain}.${SIM_PREFIX}${key.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}_${n}`;
    ids.add(id);
    const k = (labels.get(label) ?? 0) + 1;
    labels.set(label, k);
    names.set(id, k > 1 ? `${label} ${k}` : label);
    changed = true;
    return id;
  };
  const floors = house.floors.map((floor) => {
    const place = (it: Item): string => {
      const at = (it as any).at ?? (it as any).points?.[0];
      const room = roomAt(floor, at) as { name?: string } | null;
      return room?.name ?? floor.name ?? '';
    };
    const things = (list: Item[]) => list.map((it) => {
      const kind = player(it);
      if ((it as any).entity || !kind) return it;
      const where = place(it), what = kind === 'screen' ? t('TV') : t('Speaker');
      const id = entity('media_player', `${it.uid}`, (it.name ?? (where ? `${what}, ${where}` : what)) as string);
      return { ...it, entity: id, kind } as Item;
    });
    const lamps = floor.lamps.map((it) => {
      if ((it as any).entity) return it;
      const where = place(it), label = it.name ?? (where ? `${t('Lamp')}, ${where}` : t('Lamp'));
      const id = entity('light', `${it.uid}`, label);
      return { ...it, entity: id, name: label } as Item;
    });
    return { ...floor, lamps, furniture: things(floor.furniture), devices: things(floor.devices) };
  });
  return withSimPerson(changed ? { ...house, floors } : house);      // somebody to see, also without a radar (#967)
}
