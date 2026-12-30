// What a selection of several things is made of (#209), without DOM: how a selected thing is followed
// through edits, and the floor's (or the garden's) objects with their footprints, for the selection box,
// "all of this type" and "everything in this room". Tested in test/selection-set.test.ts.
import { wallShape } from './snap.ts';
import { isPlantingPath } from './planting-logic.ts';
import type { Floor, House } from '../core/spec.ts';
import { findStable, srcOf, type StableKind } from '../core/stable-ids.ts';
import { DEVICE_SYMBOL_RADIUS, deviceSymbols } from './plan-devices.ts';
import type { HouseDocument } from './document.ts';
import type { Selection } from './editor.ts';
import { isPointPath } from './electrical-mark.ts';
import { floorWalls } from './edits.ts';
import { itemFootprint } from './plan-items.ts';
import { planScene, type PlanLayer } from './plan-pick.ts';
import { t } from './i18n.ts';

export type P = [number, number];

/** The name of a selected thing: an item's uid, else its place ("main.walls[2].openings[0]"). */
export function refOf(s: Pick<Selection, 'kind' | 'uid' | 'src' | 'wall' | 'index' | 'path'>): string {
  return s.uid ?? (s.kind === 'opening' ? `${s.wall}.openings[${s.index}]` : s.src ?? s.path.join('.'));
}

// --- following a selected thing through edits ---------------------------------------------------

// A positional src can silently change meaning when a list is reordered. Keep
// only the containing list and floor identity, never a second house document.
export interface SelectionAnchor {
  floor: unknown;
  explicit: boolean;
  durable: string | null;   // a wall's, opening's or room's own id (D5): followed wherever it moves
  lists: { index: number; values: string[] }[];
  /** `lists` also when it has an id of its own: an edit of a thing gives it its id, and undo takes it away again (#943) */
  place: { index: number; values: string[] }[];
}

export function anchor(doc: HouseDocument, s: Selection): SelectionAnchor {
  const floor = s.path[0] === 'floors' ? doc.get(['floors', s.path[1], 'id']) : null;
  const explicit = !!s.uid && doc.get([...s.path, 'id']) === s.uid;
  const own = s.kind === 'wall' || s.kind === 'opening' || s.kind === 'room' || isPointPath(s.path) ? doc.get([...s.path, 'id']) : null;
  const planted = isPlantingPath(s.path) ? doc.get([...s.path, 'id']) : null;
  const durable = typeof own === 'string' && own ? own : typeof planted === 'string' ? planted : null;
  const place: SelectionAnchor['lists'] = [];
  if (!explicit) s.path.forEach((index, i) => {
    if (typeof index !== 'number' || (i === 1 && s.path[0] === 'floors')) return;
    const path = s.path.slice(0, i);
    const list = doc.get(path);
    if (Array.isArray(list)) place.push({ index, values: list.map(v => JSON.stringify(v)) });
  });
  return { floor, explicit, durable, lists: durable ? [] : place, place };
}

/** The thing at the same place in lists of the same length, changed where it stands: not moved to or from another slot. */
function samePlace(before: SelectionAnchor['lists'], after: SelectionAnchor['lists']): boolean {
  return before.length === after.length && before.every(({ index, values }, i) => {
    const next = after[i]!;
    if (index !== next.index || values.length !== next.values.length) return false;
    const old = values[index], current = next.values[index];
    return old === current || (!next.values.includes(old!) && !values.includes(current!));
  });
}

function samePosition(before: SelectionAnchor, after: SelectionAnchor): boolean {
  if (before.floor !== after.floor || before.explicit !== after.explicit || before.durable !== after.durable || before.lists.length !== after.lists.length) return false;
  return before.lists.every(({ index, values }, i) => {
    const next = after.lists[i];
    if (index !== next.index || values.length !== next.values.length) return false;
    const old = values[index], current = next.values[index];
    if (old === current) return true;
    // Keep ordinary field edits and connected wall drags, but reject transfers
    // of either value to or from another slot (including duplicate names).
    return !next.values.includes(old) && !values.includes(current);
  });
}

function pointWith(raw: any, id: string): { path: (string | number)[]; src: string } | null {
  for (const [fi, f] of (raw.floors ?? []).entries()) for (const [wi, w] of (f?.walls ?? []).entries()) {
    const k = Array.isArray(w?.electrical) ? w.electrical.findIndex((p: any) => p?.id === id) : -1;
    if (k >= 0) return { path: ['floors', fi, 'walls', wi, 'electrical', k], src: `${f.id ?? `floor${fi}`}.walls[${wi}].electrical[${k}]` };
  }
  return null;
}

/** Where a wall, an opening or a room without an id is now, when its list became longer or shorter: the one entry that
 *  reads exactly as it did. Changed itself, or two that read alike: null, so that it is never a neighbour (#943). */
function sameEntry(doc: HouseDocument, s: Selection, previous: SelectionAnchor): (string | number)[] | null {
  if (previous.durable || previous.explicit || s.uid || !['wall', 'opening', 'room'].includes(s.kind)) return null;
  if (previous.floor !== doc.get(['floors', s.path[1]!, 'id'])) return null;
  const path = [...s.path];
  let k = 0, moved = false;
  for (let i = 2; i < path.length; i++) {
    if (typeof path[i] !== 'number') continue;
    const list = doc.get(path.slice(0, i)), was = previous.lists[k++];
    if (!was || !Array.isArray(list)) return null;
    const value = was.values[was.index]!, now = list.map((v) => JSON.stringify(v)), at = now.indexOf(value);
    if (now.length === was.values.length) {              // changed where it stands, as a wall whose windows are other; not swapped
      if (now[was.index] !== value && (at >= 0 || was.values.includes(now[was.index]!))) return null;
      continue;
    }
    if (at < 0 || now.lastIndexOf(value) !== at || was.values.indexOf(value) !== was.values.lastIndexOf(value)) return null;
    path[i] = at;
    moved = true;
  }
  return moved ? path : null;
}

/** Points `s` at the same thing in the document as it is now; false when that can't be told. */
export function follow(doc: HouseDocument, s: Selection, previous: SelectionAnchor): boolean {
  try {
    if (previous.durable && isPlantingPath(s.path)) {   // a planting, by its id
      const list = doc.get(['site', 'plantings']);
      const i = Array.isArray(list) ? list.findIndex((p: any) => p?.id === previous.durable) : -1;
      if (i < 0) return false;
      s.path = ['site', 'plantings', i];
      s.src = `site.plantings[${i}]`;
      return true;
    }
    if (previous.durable && isPointPath(s.path)) {     // an electrical point, on whichever wall it is now
      const hit = pointWith(doc.raw(), previous.durable);
      if (!hit) return false;
      s.path = hit.path;
      s.src = hit.src;
      return true;
    }
    if (previous.durable) {
      // its own id, wherever it is now; gone or on two entries (ambiguous): no selection, never a neighbour
      const hit = findStable(doc.raw(), previous.durable, s.kind as StableKind);
      if (!hit) {
        // the id itself is gone and the thing has none: an undo of the edit that gave it one. Where it stood, in lists
        // of the same length, it is the same thing; anything else is no selection
        const now = doc.get(s.path) as any;
        return !!now && typeof now === 'object' && now.id === undefined && previous.floor === (s.path[0] === 'floors' ? doc.get(['floors', s.path[1], 'id']) : null) && samePlace(previous.place, anchor(doc, s).place);
      }
      s.path = hit.path;
      const pos = srcOf(doc.raw())(hit);
      if (s.kind === 'opening') { s.wall = pos.replace(/\.openings\[\d+\]$/, ''); s.index = hit.j; s.label = s.label.replace(/ in [^ ]+$/, ` in ${s.wall}`); }
      else s.src = pos;
    }
    const entry = sameEntry(doc, s, previous);
    if (entry) {
      s.path = entry;
      const src = `${previous.floor ?? `floor${entry[1]}`}.${String(entry[2])}[${entry[3]}]`;
      if (s.kind === 'opening') { s.wall = src; s.index = entry[5] as number; s.label = s.label.replace(/ in [^ ]+$/, ` in ${src}`); }
      else s.src = src;
      return true;
    }
    if (s.uid) {
      const hit = doc.findItem(s.uid);
      if (!hit || hit.path.slice(0, -1).join('/') !== s.path.slice(0, -1).join('/')) return false;
      s.path = hit.path;
    }
    const value = doc.get(s.path) as any;
    const now = value === undefined ? null : anchor(doc, s);
    // it had no id and has one now: the edit of it gave it one. The same thing if it stands where it stood
    const named = !!now && !previous.durable && !!now.durable && !previous.explicit && !now.explicit && previous.floor === now.floor && samePlace(previous.lists, now.place);
    if (!now || !(named || samePosition(previous, now))) return false;
    if (s.kind === 'room') s.label = t('Room {name}', { name: value?.name ?? value?.key ?? '' });
    if (s.kind === 'item') s.label = String(value?.name ?? value?.type ?? value?.entity ?? t('Item'));
    return true;
  } catch {
    return false;       // Invalid or duplicate IDs cannot safely identify an edit target.
  }
}

// --- the objects of a floor or of the garden ----------------------------------------------------

export interface PlanObject {
  /** as in refOf */
  ref: string;
  layer: PlanLayer | 'site';
  /** what "all of this type" compares */
  type: string;
  /** its footprint: closed outlines */
  polys: P[][];
  centre: P;
}

const rectPoly = (r: readonly number[]): P[] => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
const ring = (c: P, r: number): P[] => Array.from({ length: 12 }, (_, i): P => [c[0] + r * Math.cos(i * Math.PI / 6), c[1] + r * Math.sin(i * Math.PI / 6)]);
function middle(polys: P[][]): P {
  const all = polys.flat(), xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
const make = (ref: string, layer: PlanObject['layer'], type: string, polys: P[][], centre = middle(polys)): PlanObject => ({ ref, layer, type, polys, centre });

function boxOf(it: any): P[] | null {
  const f = itemFootprint(it);
  if (!f) return null;
  const a = f.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as P[]).map(([u, v]): P => [f.x + u * f.w / 2 * c - v * f.d / 2 * s, f.y + u * f.w / 2 * s + v * f.d / 2 * c]);
}
const kindOf = (it: any) => String(it.model ?? it.kind ?? it.type);

/** Everything on floor fi that can be selected in the plan (raw: the house file; floor: normalized). */
export function floorObjects(raw: any, floor: Floor, fi: number): PlanObject[] {
  const out: PlanObject[] = [];
  const walls = floorWalls(raw, fi), scene = planScene(raw, floor, fi);
  for (const w of walls) {
    out.push(make(w.src, 'walls', 'wall', [wallShape(w)]));
  }
  for (const o of scene.openings) {
    const w = walls.find(x => x.src === o.wall)!;
    out.push(make(`${o.wall}.openings[${o.index}]`, 'openings', 'opening:' + o.type, [wallShape(w, w.thickness, o.a, o.b)]));
  }
  for (const r of floor.rooms) out.push(make(r.src, 'rooms', 'room', r.points?.length ? [r.points as P[]] : r.rects.map(rectPoly)));
  for (const s of floor.stairs) out.push(make(s.src, 'stairs', 'stair', [rectPoly(s.rect)]));
  for (const v of floor.voids ?? []) out.push(make(v.src, 'stairs', 'void', v.points ? [v.points as P[]] : v.rects.map(rectPoly)));
  for (const b of floor.blocks ?? []) out.push(make(b.src, 'walls', b.chimney ? 'chimney' : 'block', [b.points as P[]]));
  for (const b of floor.balconies ?? []) out.push(make(b.src, 'walls', 'balcony', [rectPoly(b.rect)]));
  for (const it of floor.furniture) { const p = boxOf(it); if (p) out.push(make(it.uid, 'items', 'item:' + kindOf(it), [p])); }
  for (const d of deviceSymbols(floor)) {
    const ref = d.uid ?? d.src!;
    const it = d.kind === 'lamp' ? floor.lamps.find(l => l.uid === ref) : d.kind === 'device' ? floor.devices.find(l => l.uid === ref) : null;
    const own = d.kind === 'device' && it ? boxOf(it) : null;
    const polys = own ? [own] : d.points.map(p => ring(p, DEVICE_SYMBOL_RADIUS));
    out.push(make(ref, 'devices', d.kind + (it ? ':' + kindOf(it) : ''), polys));
  }
  return out.filter(o => o.polys.length && o.polys.every(p => p.length > 1 && p.flat().every(Number.isFinite)));
}

/** The garden's features and things. */
export function siteObjects(house: House): PlanObject[] {
  const out: PlanObject[] = [];
  for (const f of house.site.features ?? []) out.push(make(f.uid, 'site', 'feature:' + f.type, [f.points as P[]]));
  for (const r of house.site.ramps ?? []) out.push(make(r.uid, 'site', 'ramp', [r.points as P[]]));
  for (const it of house.site.outdoor) {
    const p = boxOf(it) ?? (it.at ? ring([Number(it.at[0]), Number(it.at[1])], Number(it.r ?? 0.3)) : null);
    if (p) out.push(make(it.uid, 'site', 'item:' + kindOf(it), [p]));
  }
  return out;
}

const wallOf = (ref: string) => ref.replace(/\.openings\[\d+\]$/, '');

function cuts(a: P, b: P, [x0, y0, x1, y1]: number[]): boolean {      // a segment against a box (Liang–Barsky)
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[a[0] - b[0], a[0] - x0], [b[0] - a[0], x1 - a[0]], [a[1] - b[1], a[1] - y0], [b[1] - a[1], y1 - a[1]]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** The objects in a box. Dragged to the right, those fully inside; to the left (`touch`), those it touches too,
 *  but a room (the background) always has to be inside. A door or window counts only without its wall. */
export function inBox(objects: PlanObject[], a: P, b: P, touch: boolean): PlanObject[] {
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  const inside = ([x, y]: P) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
  const hits = objects.filter(o => o.polys.flat().every(inside)
    || (touch && o.layer !== 'rooms' && o.polys.some(p => p.some((q, i) => cuts(q, p[(i + 1) % p.length], box)) || insidePoly([box[0], box[1]], p))));
  const refs = new Set(hits.map(o => o.ref));
  return hits.filter(o => o.layer !== 'openings' || !refs.has(wallOf(o.ref)));
}

export function insidePoly(p: P, pts: P[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** What stands in a room: furniture, lamps, devices, sensors, stairs and blocks by their middle. Not the room
 *  itself, nor its walls and windows: those are shared with the next room. */
export function inRoom(objects: PlanObject[], room: PlanObject): PlanObject[] {
  return objects.filter(o => o !== room && o.type !== 'wall' && o.type !== 'balcony' && !['rooms', 'openings'].includes(o.layer) && room.polys.some(p => insidePoly(o.centre, p)));
}
/** The room an object stands in (itself, when it is a room). */
export function roomUnder(objects: PlanObject[], ref: string): PlanObject | null {
  const o = objects.find(x => x.ref === ref);
  if (!o || o.layer === 'rooms') return o ?? null;
  return o.layer === 'openings' || o.type === 'wall' ? null : objects.find(r => r.layer === 'rooms' && r.polys.some(p => insidePoly(o.centre, p))) ?? null;
}
