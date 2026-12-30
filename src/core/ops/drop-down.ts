// item.drop-down (#1001): a piece that hangs in the air, or has sunk in, is put on what is under it: a floor, a
// balcony, a deck or terrace, a table's top, a solid block, or the ground. What stands on it comes along. Heights are
// worked out from the house as written, so it does the same in the editor, from the command line and for an agent.
import { deckTop, shapeOf } from '../../geom/site-features.ts';
import { standing } from '../../geom/outdoor-level.ts';
import { riseAt } from '../../geom/terrain-drape.ts';
import { inside } from '../../geom/site-shape.ts';
import { inRoom } from '../coverage.ts';
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { normalize } from '../normalize.ts';
import type { House, P2 } from '../spec.ts';
import { flatTop, spread, standingOn } from './rest.ts';

export const DROP_COMMAND = {
  op: 'item.drop-down', fields: ['id'],
  summary: 'put a piece of furniture or a garden thing on what is under it (#1001): a floor, balcony, deck, terrace, table top or the ground; sets its z, and what stands on it comes along',
  example: '{"op":"item.drop-down","id":"cabinet"}',
};

export type DropOn = 'floor' | 'balcony' | 'deck' | 'item' | 'block' | 'ground';
export interface Drop {
  /** the `z` that puts it there, as the file counts it: from its floor, or from the ground at its middle */
  z: number;
  /** how far it goes, metres: below 0 is down */
  by: number;
  on: DropOn;
  /** the name of the thing, deck or floor, when it has one */
  name?: string;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
/** A floor, deck or the ground up to this far over a piece's foot is one it has sunk into; higher, it stands below it. */
const SUNK = 0.6;
/** The same for a table's top or a block: what is put in one from above is never far in. */
const SUNK_IN = 0.05;
/** A deck or balcony under this share of a piece carries it, also when its middle is just over the edge. */
const SHARE = 0.25;
/** A piece in a doorway or half into a wall still has the floor of the room beside it under it. */
const BESIDE = 0.25;

const fail = (message: string): never => { throw new OpError(message, 'id'); };

/** Where the piece at `floors[i].furniture[k]` or `site.outdoor[k]` comes to stand. Throws OpError with the reason. */
export function dropPlan(raw: any, path: readonly (string | number)[], house: House = normalize(structuredClone(raw))): Drop {
  const outdoor = path.length === 3 && path[0] === 'site' && path[1] === 'outdoor', k = Number(path[path.length - 1]);
  if (!outdoor && !(path.length === 4 && path[0] === 'floors' && path[2] === 'furniture')) fail('only furniture and garden things can be put down');
  const home = outdoor ? null : house.floors.find((f) => f.id === String(raw.floors[Number(path[1])]?.id)) ?? fail('its floor is not in the house');
  const it = outdoor ? standing(house, house.site.outdoor[k]!) : home!.furniture[k]!;
  if (!it || it.type === 'import') fail('an imported model has its own heights');
  const rect = it.at ? null : (it.rect ?? []).map(Number);
  const at: P2 = rect ? [(rect[0]! + rect[2]!) / 2, (rect[1]! + rect[3]!) / 2] : [Number(it.at![0]), Number(it.at![1])];
  if (!at.every(Number.isFinite)) fail('it has no place of its own');

  const ground = house.site.grade + (riseAt(house.site, at[0], at[1]) ?? 0);
  const datum = home ? home.z : ground, foot = datum + Number(it.z ?? 0);
  const all: { top: number; on: DropOn; name?: string; sunk: number }[] = [];
  const add = (top: number, on: DropOn, name?: unknown, sunk = SUNK) => { if (Number.isFinite(top)) all.push({ top, on, sunk, ...(name ? { name: String(name) } : {}) }); };

  const points = spread({ ...it, at, rect: undefined, ...(rect && !it.size ? { size: [Math.abs(rect[2]! - rect[0]!), Math.abs(rect[3]! - rect[1]!), 1] } : {}) });
  const carried = (on: (p: P2) => boolean) => on(at) || points.filter(on).length >= points.length * SHARE;

  let indoors = false;
  for (const f of house.floors) {
    if ((f.wells ?? []).some((w) => w.rects.some((r) => inBox(at, r)))) continue;       // over a stairwell or a void: the floor below
    const near = f === home && (!f.rooms.length || AROUND.some(([x, y]) => f.rooms.some((r) => inRoom([at[0] + x * BESIDE, at[1] + y * BESIDE], r))));
    if (near || f.rooms.some((r) => inRoom(at, r))) { indoors = true; add(f.z, 'floor', f.name); }
    for (const b of f.balconies ?? []) if (carried((p) => inBox(p, b.rect))) add(f.z, 'balcony', b.name);
    for (const b of f.blocks ?? []) if (b.height != null && inside(at, b.points as P2[])) add(f.z + b.height, 'block', b.name, SUNK_IN);
  }
  for (const d of house.site.features ?? []) if (d.type === 'deck' || d.type === 'terrace') {
    const shape = shapeOf(d) as P2[];
    if (shape.length > 2 && carried((p) => inside(p, shape))) add(deckTop(house, d), 'deck', d.name);
  }
  if (!indoors) add(ground, 'ground');
  // the tops of other things: those of its floor, and the garden's
  const tops = (list: any[] | undefined, kind: string, base: (o: any, i: number) => number, own: boolean) => (list ?? []).forEach((o, i) => {
    if (own && i === k) return;
    const top = flatTop(o, kind, at);
    if (top !== null) add(base(o, i) + top, 'item', o.name, SUNK_IN);
  });
  if (home) {
    const f = raw.floors[Number(path[1])];
    tops(f.furniture, 'furniture', () => home.z, true);
    tops(f.devices, 'devices', () => home.z, false);
  }
  tops(raw.site?.outdoor, 'furniture', (o, i) => {
    const s = house.site.outdoor[i];
    if (!s) return NaN;
    const c: P2 | null = s.at ? [Number(s.at[0]), Number(s.at[1])] : s.rect ? [(Number(s.rect[0]) + Number(s.rect[2])) / 2, (Number(s.rect[1]) + Number(s.rect[3])) / 2] : null;
    return c ? house.site.grade + (riseAt(house.site, c[0], c[1]) ?? 0) + Number(standing(house, s).z ?? 0) - Number(o.z ?? 0) : NaN;
  }, outdoor);

  if (!all.length) fail('there is nothing under it to stand on');
  const under = all.filter((s) => s.top <= foot + s.sunk + 1e-6);
  const to = under.length ? under.reduce((a, b) => (b.top > a.top + 1e-6 ? b : a)) : all.reduce((a, b) => (b.top < a.top ? b : a));
  return { z: r3(to.top - datum), by: r3(to.top - foot), on: to.on, ...(to.name ? { name: to.name } : {}) };
}

const AROUND: P2[] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
const inBox = (p: P2, b: readonly number[]) => p[0] >= Math.min(b[0]!, b[2]!) && p[0] <= Math.max(b[0]!, b[2]!) && p[1] >= Math.min(b[1]!, b[3]!) && p[1] <= Math.max(b[1]!, b[3]!);

/** Puts it down in the file; with nothing to do, nothing is written. */
export function dropDown(doc: HouseDocument, id: string): Drop & { carried: string[] } {
  const hit = doc.findItem(id) ?? fail('unknown item'), raw = doc.raw(), plan = dropPlan(raw, hit.path), carried: string[] = [];
  if (!plan.by) return { ...plan, carried };
  if (hit.path[0] === 'floors') for (const other of standingOn(raw, [id])) {
    const o = doc.findItem(other);
    if (!o) continue;
    const light = o.path[2] === 'lamps' && typeof o.item.points?.[0]?.[2] === 'number';
    const z = Number(light ? o.item.points[0][2] : o.item.z ?? 0);
    doc.set(light ? [...o.path, 'points', 0, 2] : [...o.path, 'z'], r3(z + plan.by));
    carried.push(other);
  }
  doc.set([...hit.path, 'z'], plan.z);
  return { ...plan, carried };
}
