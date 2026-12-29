// The two states one house file can hold (#935): today's house and the planned one. A part of the house (house-parts.ts)
// may say what it `replaces`: a window that becomes a doorway, a wall that goes, a tree that is felled. Where the part is
// in the house its members are in and what it replaces is out; where a planned part is not in, it is the other way round.
//
//   today        what is built: a planned part's members are out, what it replaces is in (builtOnly)
//   as planned   every part is in, and what they replace is out (plannedHouse)
//
// A thing two parts name: it is in only where every part it is a member of is in, and out as soon as one part that is in
// replaces it. A thing a part both holds and replaces is a member (resolveParts; the rule `part-member` says so). The
// file and the normalized house keep everything; a state is made from them by leaving things out, and the places (`src`)
// in it stay those of the file. A house with no `replaces` has one state here: itself, as it always was. Pure.
import type { House } from './spec.ts';
import { PartError, partsOf, resolveParts, type ResolvedPart } from './house-parts.ts';
import type { DimRef, LinkedDim } from './linked-dims.ts';
import { onTheseWalls } from './normalize.ts';

/** A wall's opening or socket goes with its wall. */
export const hostOf = (src: string): string => src.replace(/\.(openings|electrical)\[\d+\]$/, '');

/** Does any part replace something that is there? */
export const replacesAny = (house: Pick<House, 'parts'>): boolean => !!house.parts?.some((p) => p.out);

/** The places and uids of what is not there when the parts for which `isIn` holds are in the house and the rest are not. */
export function outRefs(parts: readonly ResolvedPart[], isIn: (p: ResolvedPart) => boolean): Set<string> {
  return new Set(parts.flatMap((p) => (isIn(p) ? p.out ?? [] : p.refs)));
}

/** The house with these parts in and the others out. The house itself when that leaves nothing out. What the parts
 *  replace is dealt with then: the result has one state, and its parts say no more of it. */
export function houseWith(house: House, isIn: (p: ResolvedPart) => boolean): House {
  const gone = outRefs(house.parts ?? [], isIn);
  if (!gone.size && !replacesAny(house)) return house;
  const off = (x: { src?: string; uid?: string }) => (!!x.src && gone.has(x.src)) || (!!x.uid && gone.has(x.uid));
  const keep = <T extends { src?: string; uid?: string }>(l: T[]) => l.filter((x) => !off(x));
  const { site } = house, states = replacesAny(house);
  const floors = house.floors.map((f) => {
    const rooms = keep(f.rooms), left = new Set(rooms.map((r) => r.key));
    // a saved dimension between things that are not there goes with them
    const lost = (r: DimRef) => ('wall' in r ? gone.has(r.wall) : 'opening' in r ? gone.has(r.opening) : gone.has(r.room) || (!left.has(r.room) && f.rooms.some((x) => x.key === r.room)));
    const saved = states ? f.dimensions?.linked as LinkedDim[] | undefined : undefined;
    const inRoom = <T extends { room?: string }>(l: T[]) => l.filter((x) => !x.room || left.has(x.room) || !f.rooms.some((r) => r.key === x.room));
    return {
      ...f,
      walls: keep(f.walls).map((w) => (w.ops.some(off) ? { ...w, ops: w.ops.filter((o) => !off(o)) } : w)),
      doors: f.doors.filter((d) => !off(d) && !gone.has(hostOf(d.src))),
      rooms, stairs: keep(f.stairs), furniture: keep(f.furniture), devices: keep(f.devices), lamps: keep(f.lamps),
      ...(states && left.size < f.rooms.length ? { motion: inRoom(f.motion) } : {}),     // a room's motion sensor goes with it
      ...(saved ? { dimensions: { ...f.dimensions!, linked: saved.filter((d) => !lost(d.a) && !lost(d.b) && !d.walls.some((w) => gone.has(w))) } } : {}),
      ...(f.blocks ? { blocks: keep(f.blocks) } : {}), ...(f.chimneys ? { chimneys: keep(f.chimneys) } : {}), ...(f.balconies ? { balconies: keep(f.balconies) } : {}),
      ...(f.voids ? { voids: keep(f.voids) } : {}), ...(f.wells ? { wells: keep(f.wells) } : {}), ...(f.railings ? { railings: keep(f.railings) } : {}),
      ...(f.wells_below ? { wells_below: f.wells_below.filter((w) => !gone.has(w.spec.src) && !gone.has(hostOf(w.spec.src))) } : {}),
      ...(f.electrical ? { electrical: f.electrical.filter((p) => !gone.has(p.wall) && !off(p)) } : {}),
    };
  });
  const roofs = keep(site.roofs);
  return {
    ...house,
    ...(states ? { parts: house.parts!.map(({ out: _, ...p }) => p) } : {}),
    floors,
    site: { ...site, roofs, outdoor: keep(site.outdoor), ...(site.features ? { features: keep(site.features) } : {}), ...(site.ramps ? { ramps: keep(site.ramps) } : {}),
      ...(states && floors.some((f, i) => f.walls.length < house.floors[i]!.walls.length) ? onTheseWalls(floors, { footprint: site.footprint, roofs }) : {}) },
  };
}

/** The house as planned: every part in, and nothing of what they replace. The house itself when no part replaces
 *  anything. For what counts or draws the planned parts too; it still says which parts are planned. */
export const plannedHouse = (house: House): House => (replacesAny(house) ? houseWith(house, () => true) : house);

/** The house in each state it can be judged in, so that a check never sees two states at once: the planned house and,
 *  where it differs, today's. Just the house itself when no part replaces anything. */
export function statesOf(house: House): House[] {
  if (!replacesAny(house)) return [house];
  return [plannedHouse(house), ...(house.parts!.some((p) => p.built === false) ? [houseWith(house, (p) => p.built !== false)] : [])];
}

/** `check` for every state of the house: what it finds in either, once each (by `key`). */
export function inEveryState<T>(house: House, check: (h: House) => T[], key: (t: T) => string): T[] {
  const states = statesOf(house);
  if (states.length === 1) return check(states[0]!);
  const seen = new Set<string>();
  return states.flatMap(check).filter((t) => { const k = key(t); return !seen.has(k) && !!seen.add(k); });
}

/** Which things of a file are never in the house at once, by their places ("ground.walls[2].openings[0]"): for the edit
 *  ops, that work on the file with both states in it. Null when no part replaces anything. */
export class Apart {
  private constructor(private states: Set<string>[], private replaced: Set<string>) {}
  static of(raw: any): Apart | null {
    if (!raw?.house_parts) return null;
    let parts: ResolvedPart[];
    try { parts = resolveParts(raw, partsOf(raw)); } catch (e) { if (e instanceof PartError) return null; throw e; }     // normalize says what is wrong with it
    if (!parts.some((p) => p.out)) return null;
    return new Apart([outRefs(parts, () => true), outRefs(parts, (p) => p.built !== false)], new Set(parts.flatMap((p) => p.out ?? [])));
  }
  private static hit(set: ReadonlySet<string>, src: string): boolean { return set.has(src) || set.has(hostOf(src)); }
  /** Both are in the house in some state. */
  together(a: string, b: string): boolean { return this.states.some((out) => !Apart.hit(out, a) && !Apart.hit(out, b)); }
  /** Does `other` stand in the way of the thing at `me` (null: one being made)? Not when they are never in the house at
   *  once, and not when a part replaces `other` alone: what takes its place is drawn first and put in the part after. */
  blocks(me: string | null, other: string): boolean {
    if (Apart.hit(this.replaced, other) && !(me && Apart.hit(this.replaced, me))) return false;
    return me === null || this.together(me, other);
  }
}
