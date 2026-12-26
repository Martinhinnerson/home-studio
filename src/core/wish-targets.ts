// Which thing of the house a wish is about (#396): the register keys wishes by the element ids of the built twin
// (door:…, window:<floor>:<room>:…, floor:<floor>:<room>, export/elements.ts); the editor's own wishes for furniture,
// lamps and devices use the item's uid. Pure: works from the house's floors and the twin's elements.
import { rawWallEnds } from './spatial-filter.ts';

export interface TwinElement { id: string; kind: string; floor: string; name: string; room?: string | null; src?: string | null; box?: number[]; rects?: number[][]; z?: number }
export interface Lookup {
  raw: any;                                    // the house as written
  elements: TwinElement[];
  findItem: (uid: string) => { path: (string | number)[]; item: any } | null;
}
export interface Target {
  id: string;                                  // the element id the wish is filed under
  floor: string;                               // 'site' for the garden
  ref: string;                                 // the editor's reference: a src path or an item's uid
  element?: TwinElement;
  item?: any;
  at: number[] | null;                         // a point on it, in metres
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const WALL = /^(.+)\.walls\[(\d+)\]$/;

/** The middle of an opening of a wall (`<floor>.walls[i]`, index), in plan. */
function openingMiddle(raw: any, wall: string, index: number): [number, number] | null {
  const m = WALL.exec(wall);
  if (!m) return null;
  const w = (raw?.floors ?? []).find((f: any) => String(f?.id) === m[1])?.walls?.[+m[2]!];
  const ends = rawWallEnds(w), o = Array.isArray(w) ? null : w?.openings?.[index];
  if (!ends || !o) return null;
  const [a, b] = ends, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const mid = Number(o.offset ?? 0) + Number(o.width ?? (o.type === 'door' ? 0.9 : 1.2)) / 2;
  return [a[0] + (b[0] - a[0]) * mid / len, a[1] + (b[1] - a[1]) * mid / len];
}
const inBox = (b: number[], p: [number, number]) => p[0] >= b[0]! - 0.05 && p[0] <= b[3]! + 0.05 && p[1] >= b[1]! - 0.05 && p[1] <= b[4]! + 0.05;

function openingsOf(raw: any, wall: string): number {
  const m = WALL.exec(wall);
  const w = m && (raw?.floors ?? []).find((f: any) => String(f?.id) === m[1])?.walls?.[+m[2]!];
  return w && !Array.isArray(w) ? w.openings?.length ?? 0 : 0;
}

function ofElement(l: Lookup, e: TwinElement): Target | null {
  const base = { id: e.id, floor: e.floor, element: e };
  if (e.kind === 'window') {
    if (!e.src || !e.box) return null;
    const b = e.box, at = [r2((b[0]! + b[3]!) / 2), r2((b[1]! + b[4]!) / 2), r2((b[2]! + b[5]!) / 2)];
    for (let i = 0; i < openingsOf(l.raw, e.src); i++) {
      const p = openingMiddle(l.raw, e.src, i);
      if (p && inBox(b, p)) return { ...base, ref: `${e.src}.openings[${i}]`, at };
    }
    return { ...base, ref: e.src, at };
  }
  if (!e.src) return null;
  if (e.kind === 'floor') {
    const rc = e.rects?.[0];
    return { ...base, ref: e.src, at: rc ? [r2((rc[0]! + rc[2]!) / 2), r2((rc[1]! + rc[3]!) / 2), r2((e.z ?? 0) + 0.02)] : null };
  }
  const m = /^(.*)\.openings\[(\d+)\]$/.exec(e.src), p = m ? openingMiddle(l.raw, m[1]!, +m[2]!) : null;
  const z = Number((l.raw?.floors ?? []).find((f: any) => String(f?.id) === e.floor)?.z ?? 0);
  return { ...base, ref: e.src, at: p ? [r2(p[0]), r2(p[1]), r2(z + 1)] : null };
}

function ofItem(l: Lookup, uid: string): Target | null {
  const hit = l.findItem(uid);
  if (!hit) return null;
  const floor = hit.path[0] === 'floors' ? l.raw?.floors?.[hit.path[1] as number] : null;
  const it = hit.item, p = Array.isArray(it?.at) ? it.at : Array.isArray(it?.rect) ? [(+it.rect[0] + +it.rect[2]) / 2, (+it.rect[1] + +it.rect[3]) / 2] : null;
  return { id: uid, floor: floor ? String(floor.id) : 'site', ref: uid, item: it, at: p ? [r2(+p[0]), r2(+p[1]), r2(Number(floor?.z ?? 0))] : null };
}

/** The thing a wish's element id names, or null when the house no longer has it. */
export function wishTarget(l: Lookup, id: string): Target | null {
  const e = l.elements.find((x) => x.id === id);
  return e ? ofElement(l, e) : ofItem(l, id);
}

/** What a new wish for a selection is filed under: a room, a door, a window, or a piece of furniture, a lamp or a
 *  device. null for anything else (a wall, a roof …). */
export function selectionTarget(l: Lookup, sel: { kind: string; src?: string; uid?: string; wall?: string; index?: number }): Target | null {
  if (sel.kind === 'item' && sel.uid) return ofItem(l, sel.uid);
  if (sel.kind === 'room') {
    const e = l.elements.find((x) => x.kind === 'floor' && x.src === sel.src);
    return e ? ofElement(l, e) : null;
  }
  if (sel.kind !== 'opening' || !sel.wall || sel.index === undefined) return null;
  const door = l.elements.find((x) => x.kind === 'door' && x.src === `${sel.wall}.openings[${sel.index}]`);
  if (door) return ofElement(l, door);
  const p = openingMiddle(l.raw, sel.wall, sel.index);
  const win = p && l.elements.find((x) => x.kind === 'window' && x.src === sel.wall && x.box && inBox(x.box, p));
  return win ? ofElement(l, win) : null;
}

/** What a new wish for a selection is filed under while a building design may be shown (#713): `shown` is what is on
 *  screen, `house` the house itself when a design is on it (else null). The wishes are the house's: the place is the one
 *  in the house, and a thing only the design has gets no wish (`designOnly`). */
export function newWishTarget(shown: Lookup, house: Lookup | null, sel: Parameters<typeof selectionTarget>[1]): { target: Target | null; designOnly: boolean } {
  const target = selectionTarget(shown, sel);
  if (!target || !house) return { target, designOnly: false };
  const there = wishTarget(house, target.id);
  return there ? { target: { ...target, at: there.at }, designOnly: false } : { target: null, designOnly: true };
}
