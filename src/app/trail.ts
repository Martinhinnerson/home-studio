// What a selected thing is in (#338): floor > room > table > lamp, or floor > wall > door. Pure (no DOM):
// test/trail.test.ts. The floor (or the site) is the root and is not listed; the trail's view is trail-view.ts.
import { uidKey, uids } from '../core/normalize.ts';
import { standingOn, surfaceUnder } from '../core/ops/rest.ts';
import type { Floor } from '../core/spec.ts';
import type { Selection } from './editor.ts';
import { floorObjects, refOf, roomUnder, type PlanObject } from './selection-set.ts';

/** The things a lamp, device or box stands on, the lowest first: [table] for a lamp on a table. */
export function standsOn(raw: any, fi: number, uid: string): string[] {
  const floor = raw?.floors?.[fi];
  if (!floor) return [];
  const ids = uids(raw), places = new Map<string, [number, number]>();
  for (const list of ['furniture', 'devices', 'lamps'] as const) (floor[list] ?? []).forEach((it: any, i: number) => {
    const id = ids.get(uidKey(String(floor.id), list, i)), at = Array.isArray(it?.at) ? it.at : it?.points?.length === 1 ? it.points[0] : null;
    if (id && at) places.set(id, [at[0], at[1]]);
  });
  const chain: string[] = [];
  for (let id = uid; chain.length < 3;) {
    const at = places.get(id), top = at && surfaceUnder(raw, floor, at, new Set([id]), ids);
    if (!top || top.id === uid || chain.includes(top.id) || !standingOn(raw, [top.id]).includes(id)) break;
    chain.unshift(id = top.id);
  }
  return chain;
}

/** The refs of what a selection on a floor is in, the outermost first. `floor`: all of it, the hidden too. */
export function ancestors(raw: any, floor: Floor, fi: number, sel: Selection, objects: PlanObject[] = floorObjects(raw, floor, fi)): string[] {
  if (sel.kind === 'opening') return [sel.wall!];
  if (sel.kind === 'wall' || sel.kind === 'room') return [];
  if (sel.path[2] === 'walls') return sel.src ? [sel.src.replace(/\.electrical\[\d+\]$/, '')] : [];   // a socket or switch
  const ref = refOf(sel), room = roomUnder(objects, ref);
  return [...(room && room.ref !== ref ? [room.ref] : []), ...(sel.uid ? standsOn(raw, fi, sel.uid) : [])];
}

/** What several things are all in: the start their trails share. */
export function shared(trails: readonly string[][]): string[] {
  const [first = [], ...rest] = trails;
  const n = first.findIndex((ref, i) => rest.some((x) => x[i] !== ref));
  return n < 0 ? first : first.slice(0, n);
}
