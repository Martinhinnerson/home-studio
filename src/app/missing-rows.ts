// "What is missing from the twin" (#318), without DOM: core/completeness.ts as a list per category, each entry with
// its plain name, its place and the command that marks it `ha: none`. Tested in test/related-rows.test.ts.
import type { House } from '../core/spec.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { completeness, type Category } from '../core/completeness.ts';
import type { HaSnapshotV1 } from '../ha/snapshot.ts';
import { emptyCapabilities, SNAPSHOT_SCHEMA, SNAPSHOT_VERSION } from '../ha/snapshot.ts';
import type { EditCommand } from './commands.ts';
import { findUid, thingWord } from './twin-words.ts';
import { msg } from './i18n.ts';

export const CATEGORY_NAMES: Record<Category, string> = {
  lamps: msg('Lamps'), motion: msg('Motion sensors'), leak: msg('Leak sensors'), climate: msg('Heating and climate'), switches: msg('Switches'),
  media: msg('Media players'), cameras: msg('Cameras'), windows: msg('Windows'), doors: msg('Doors'), rooms: msg('Rooms'),
  areas: msg('Home Assistant areas'), devices: msg('Devices'),
};
export interface Entry {
  id: string; name: string; where: string;
  dead: boolean;                     // bound to an entity Home Assistant no longer has
  mark?: EditCommand;                // writes `ha: none` (missing) or removes it (excluded)
}
export interface MissingCategory { category: Category; linked: number; total: number; missing: Entry[]; excluded: Entry[]; onlyHa: string[] }
export interface Missing { categories: MissingCategory[]; missing: number; excluded: number; onlyHa: number; connected: boolean }

const noSnapshot = (): HaSnapshotV1 => ({ schema: SNAPSHOT_SCHEMA, version: SNAPSHOT_VERSION, instance: { id: '', url: '', haVersion: null, name: null, timeZone: null },
  revision: 0, fetchedAt: '', updatedAt: '', connection: { status: 'connected', since: '', reason: null }, stale: false, capabilities: emptyCapabilities(),
  floors: [], areas: [], labels: [], devices: [], entities: [], states: [], services: [], automations: [], cameras: [], writes: { path: 'opt-in-session', actions: [] } });

export function missingFromTwin(house: House, raw: any, snapshot: HaSnapshotV1 | null): Missing {
  const model = modelFromHouse(house, raw, ''), nodes = new Map(model.nodes.map((n) => [n.id, n]));
  const report = completeness(model, snapshot ?? noSnapshot());
  const roomOf = (id: string): string | undefined => { let n = nodes.get(id)?.parent; while (n && nodes.get(n)?.kind !== 'room') n = nodes.get(n)?.parent; return n ? nodes.get(n)!.name : undefined; };
  const floorName = (src: string) => { const id = src.split(/[.:]/)[0]!; return String(house.floors.find((f) => f.id === id)?.name ?? id); };
  const command = (id: string, ha: 'none' | null): EditCommand | undefined => {
    const n = nodes.get(id)!;
    if (n.kind === 'room') { const [floor, ...key] = id.split('/'); return { op: 'room.set', floor, room: key.join('/'), ha }; }
    if (n.kind === 'opening') return { op: 'opening.set', opening: n.src!, ha };
    if (/:(motion|leak|power):\d+$/.test(id)) return { op: 'sensor.set', sensor: n.src!, ha };
    const list = findUid(house, id)?.list;
    return list ? { op: list === 'lamps' ? 'lamp.set' : list === 'devices' ? 'device.set' : 'item.set', id, ha } as EditCommand : undefined;
  };
  const entry = (id: string, dead: boolean, ha: 'none' | null): Entry => {
    const n = nodes.get(id)!, room = n.kind === 'room' ? undefined : roomOf(id);
    const mark = dead ? undefined : command(id, ha);
    return { id, name: thingWord(house, raw, n), where: [room, floorName(n.src ?? id)].filter(Boolean).join(' · '), dead, ...(mark ? { mark } : {}) };
  };
  const entityName = new Map((snapshot?.entities ?? []).map((e) => [e.entity_id, e.name]));
  const areaName = new Map((snapshot?.areas ?? []).map((a) => [a.area_id, a.name]));
  const categories = report.categories.filter((c) => c.modelled || c.haOnly).map((c) => ({
    category: c.category, linked: c.bound, total: c.modelled,
    missing: [...c.ids.unbound.map((id) => entry(id, false, 'none')), ...c.ids.unresolved.map((id) => entry(id, true, 'none'))],
    excluded: c.ids.excluded.map((id) => entry(id, false, null)),
    onlyHa: c.ids.haOnly.map((id) => (c.category === 'areas' ? areaName.get(id) : entityName.get(id)) ?? id),
  }));
  return { categories, missing: report.total.unbound + report.total.unresolved, excluded: report.total.excluded, onlyHa: report.total.haOnly, connected: !!snapshot };
}
