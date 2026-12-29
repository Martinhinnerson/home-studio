// Confirmed vs guessed measurements (#362): what each marked quantity measures, the guard every edit batch
// passes through, and the report of what is left to measure. The marks themselves and the quantity table
// are in certainty-format.ts.
//
// The guard (certaintyGuard / certaintyCheck) measures every confirmed quantity before an edit and again
// after it, geometrically, so an indirect change counts too: moving a wall end that is joined to a
// confirmed wall changes that wall's length; moving a wall keeps its openings' offsets. A confirmed
// quantity that moved by more than 1 mm (0.1° for angles) refuses the whole batch unless it is unlocked:
//   {"op":"unlock","quantities":["w1:length"]}            the change is allowed; w1's length drops to unmarked
//   {"op":"unlock","quantities":["w1:length"],"reconfirm":true}   ... and stays confirmed with the new value
// Taking a mark off a confirmed quantity (guess, unmark, or removing it by hand) needs the same unlock.
// Deleting an element is allowed: the result lists the confirmed quantities that went with it.
// Guessed and unmarked quantities change freely.
import { areaRaw, imperial, pairText, showLength } from './display-units.ts';
import type { HouseDocument, Path } from './document.ts';
import { defaultOpeningWidth, normalize, uids } from './normalize.ts';
import type { House } from './spec.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { angle, at as framed, odd, type Frame } from './rigid.ts';
import { movedPoint, type SiteMove } from '../geom/turn-outline.ts';
import { compareRuns, dropRunMarks, hiddenRuns } from './hidden-certainty.ts';
import { KEY_QUANTITIES, MARK_KEYS, marksOf, markValue, QUANTITIES, markablePlaces, type CertaintyKind, type Mark } from './certainty-format.ts';
import { wallTop } from './wall-top.ts';

export { QUANTITIES, KEY_QUANTITIES, type CertaintyKind, type Mark } from './certainty-format.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
type P2 = [number, number];

/** One element that can carry marks. `id` is how ops and reports name it: its durable id, its uid, a floor's id,
 *  else its position ("main.walls[2]"); `refs` are every name that finds it. */
export interface MarkedElement {
  kind: CertaintyKind;
  path: Path;
  id: string;
  refs: string[];
  key: string;               // identity across an edit: "wall#w1", or a position when it has no id
  positional: boolean;
  floor: string;             // the floor's id, or "site"
  value: any;                // its raw value
  confirmed: Set<string>;
  guessed: Set<string>;
}

export function markOf(el: Pick<MarkedElement, 'confirmed' | 'guessed'>, q: string): Mark {
  return el.confirmed.has(q) ? 'confirmed' : el.guessed.has(q) ? 'guessed' : 'unmarked';
}
/** {quantity: mark} for the marked quantities only (undefined when none): the JSON `certainty` field. */
export function certaintyField(el: Pick<MarkedElement, 'confirmed' | 'guessed'> | undefined): Record<string, Mark> | undefined {
  if (!el || (!el.confirmed.size && !el.guessed.size)) return undefined;
  const out: Record<string, Mark> = {};
  for (const q of el.confirmed) out[q] = 'confirmed';
  for (const q of el.guessed) out[q] = 'guessed';
  return out;
}

/** Every element of a raw house that can carry marks. */
export function markedElements(raw: any): MarkedElement[] {
  const ids = (() => { try { return uids(raw); } catch { return new Map<string, string>(); } })();
  const out: MarkedElement[] = [];
  for (const p of markablePlaces(raw)) {
    const { confirmed, guessed } = marksOf(p.value, p.kind, p.where);
    const v = p.value;
    const floor = p.path[0] === 'site' ? 'site' : String(raw.floors[p.path[1] as number].id);
    let id = p.where, positional = false, refs: string[] = [p.where];
    if (p.kind === 'floor') { id = floor; refs = [floor]; }
    else if (p.kind === 'parcel') { id = 'parcel'; refs = ['parcel', p.where]; }
    else if (p.kind === 'room') {
      const own = typeof v.id === 'string' && v.id ? v.id : null, key = v.key !== undefined ? String(v.key) : null;
      id = own ?? key ?? p.where; refs = [...new Set([id, ...(key ? [key, `${floor}/${key}`] : []), p.where])];
      positional = !own && !key;
    }
    else if (p.kind === 'wall' || p.kind === 'opening') {
      const own = typeof v.id === 'string' && v.id ? v.id : null;
      if (own) { id = own; refs = [own, p.where]; }
      else if (p.kind === 'opening') {
        const w = raw.floors[p.path[1] as number].walls[p.path[3] as number];
        const wid = isObj(w) && typeof w.id === 'string' && w.id ? w.id : null;
        id = wid ? `${wid}.openings[${p.path[5]}]` : p.where;
        refs = [...new Set([id, p.where])];
        positional = true;
      } else positional = true;
    } else {
      const sec = p.path[0] === 'site' ? 'site' : floor;
      const lst = String(p.path[p.path.length - 2]), i = p.path[p.path.length - 1] as number;
      const uid = ids.get(`${sec}|${lst}|${i}`);
      if (uid) { id = uid; refs = [uid, p.where]; } else positional = true;
    }
    const key = positional ? `${p.kind}@${p.where}` : p.kind === 'room' && !(typeof v.id === 'string' && v.id) ? `room#${floor}/${id}` : `${p.kind}#${id}`;
    out.push({ kind: p.kind, path: p.path, id, refs, key, positional, floor, value: v, confirmed, guessed });
  }
  return out;
}

/** The element a reference names: its id, uid or position. Null when none. */
export function findMarked(raw: any, ref: string): MarkedElement | null {
  const all = markedElements(raw);
  return all.find((e) => e.id === ref) ?? all.find((e) => e.refs.includes(ref)) ?? null;
}

// ---- measuring ----------------------------------------------------------------------------------

type Values = Record<string, number[]>;

function wallLine(w: any): [P2, P2] {
  return Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
}
function centre(e: any): number[] {
  if (Array.isArray(e.at)) return [+e.at[0], +e.at[1]];
  if (Array.isArray(e.rect)) return [(+e.rect[0] + +e.rect[2]) / 2, (+e.rect[1] + +e.rect[3]) / 2];
  if (Array.isArray(e.points) && e.points.length) return e.points.flatMap((p: number[]) => [+p[0], +p[1]]);
  return [];
}

/** Every quantity of one element, as numbers (a position is several). Needs the normalized house for defaults. */
export function measureElement(raw: any, h: House, el: MarkedElement): Values {
  const v = el.value;
  switch (el.kind) {
    case 'floor': {
      // h.floors leaves the roof level out (it has no z or height of its own: it sits on top of the floors), so look the floor up by id, never by its raw index
      const f = h.floors.find((x) => x.id === String(el.value?.id));
      return f ? { z: [f.z], height: [f.height] } : {};
    }
    case 'wall': {
      const fi = el.path[1] as number, wi = el.path[3] as number;
      const [a, b] = wallLine(v);
      const nw = h.floors[fi].walls[wi];
      const thickness = nw?.line?.[2] ?? nw?.thickness ?? (typeof v.thickness === 'number' ? v.thickness : 0);
      const ang = ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 360) % 180;
      return { length: [Math.hypot(b[0] - a[0], b[1] - a[1])], height: [nw ? wallTop(nw, h.floors[fi]) : h.floors[fi].height], thickness: [thickness], position: [a[0], a[1], b[0], b[1]], angle: [ang] };
    }
    case 'opening': {
      const f = h.floors[el.path[1] as number];
      const d = { ...h.defaults } as any;
      const kind = v.type ?? 'window';
      let width: number, sill: number, height: number;
      if (Array.isArray(v.points) && v.points.length) {
        width = Math.max(...v.points.map((p: number[]) => +p[0]));
        sill = Math.min(...v.points.map((p: number[]) => +p[1]));
        height = Math.max(...v.points.map((p: number[]) => +p[1])) - sill;
      } else {
        width = typeof v.width === 'number' ? v.width : defaultOpeningWidth(raw, raw.floors[el.path[1] as number], kind);
        if (kind === 'door') { sill = 0; height = isObj(v.door) && typeof v.door.height === 'number' ? v.door.height : f.door_height; }
        else if (kind === 'open' && !(typeof v.sill === 'number' || typeof v.head === 'number')) { sill = 0; height = f.height; }
        else { sill = typeof v.sill === 'number' ? v.sill : f.sill; height = (typeof v.head === 'number' ? v.head : f.head) - sill; }
      }
      return { width: [width], height: [height], sill: [sill], offset: [+v.offset] };
    }
    case 'room': {
      try {
        const g = roomGeometry({ rects: Array.isArray(v.rects) ? v.rects : undefined, points: Array.isArray(v.points) ? v.points : undefined } as any);
        return { size: [g.bounds[2] - g.bounds[0], g.bounds[3] - g.bounds[1]], area: [g.area] };
      } catch { return { size: [], area: [NaN] }; }
    }
    case 'item': {
      const size = Array.isArray(v.size) ? v.size.map(Number) : Array.isArray(v.rect) ? [Math.abs(v.rect[2] - v.rect[0]), Math.abs(v.rect[3] - v.rect[1])] : [];
      return { size, position: [...centre(v), typeof v.z === 'number' ? v.z : 0], rot: [typeof v.rot === 'number' ? v.rot : 0] };
    }
    case 'parcel': {
      const p = h.site.parcel;
      if (!p) return {};
      const n = p.outline.length;
      return {
        position: p.outline.flatMap((q) => [q[0], q[1]]),
        length: p.outline.map((a, i) => Math.hypot(p.outline[(i + 1) % n][0] - a[0], p.outline[(i + 1) % n][1] - a[1])),
        setback: [...p.outline.map((_, i) => p.setbacks.edges[i] ?? p.setbacks.default), p.setbacks.count_eaves ? 1 : 0],
      };
    }
    case 'feature': {
      return { position: centre(v), width: [typeof v.width === 'number' ? v.width : NaN], height: [typeof v.height === 'number' ? v.height : NaN] };
    }
  }
}

/** measureElement as a person reads it: a room's size and area inside the walls (#712). What a mark protects stays
 *  what the file stores, the outline. */
function shownElement(raw: any, h: House, el: MarkedElement): ReturnType<typeof measureElement> {
  const v = measureElement(raw, h, el);
  if (el.kind !== 'room') return v;
  const f = h.floors[el.path[1] as number], room = el.value as any;
  const inside = f && insideOrNull(f, { rects: Array.isArray(room.rects) ? room.rects : undefined, points: Array.isArray(room.points) ? room.points : undefined } as any);
  return inside ? { size: [inside.bounds[2] - inside.bounds[0], inside.bounds[3] - inside.bounds[1]], area: [inside.area] } : v;
}

const ANGLES = new Set(['angle', 'rot']);
/** How far a quantity moved, in its unit (metres or degrees); Infinity when its shape changed (a point added). */
function moved(q: string, kind: CertaintyKind, a: number[], b: number[]): number {
  if (a.length !== b.length) return Infinity;
  if (!a.length) return 0;
  const nan = (x: number, y: number) => Number.isNaN(x) && Number.isNaN(y);
  if (ANGLES.has(q)) {
    const span = q === 'angle' ? 180 : 360;
    const d = Math.abs(a[0] - b[0]) % span;
    return Math.min(d, span - d);
  }
  const diff = (x: number[], y: number[]) => Math.max(...x.map((v, i) => (nan(v, y[i]) ? 0 : Math.abs(v - y[i]))));
  if (kind === 'wall' && q === 'position') return Math.min(diff(a, b), diff(a, [b[2], b[3], b[0], b[1]]));   // a wall drawn the other way is the same wall
  return diff(a, b);
}
const TOL: Record<string, number> = { angle: 0.1, rot: 0.1 };
const tol = (q: string) => TOL[q] ?? 0.001;

/** A value for people: "4.2 m", "90°", "[0, 0]–[6, 0]". */
export function showValue(kind: CertaintyKind, q: string, v: number[]): string {
  if (!v.length) return '—';
  if (ANGLES.has(q)) return `${r3(v[0])}°`;
  // the property line says no coordinates: a refusal must not spell out where someone lives (#384)
  if (kind === 'parcel') return q === 'position' ? `${v.length / 2} corners` : (q === 'setback' ? v.slice(0, -1) : v).map((x) => showLength(x, () => `${m2(x)} m`)).join(', ');
  if (kind === 'wall' && q === 'position') return `[${r3(v[0])}, ${r3(v[1])}]–[${r3(v[2])}, ${r3(v[3])}]`;
  if (q === 'area') return areaRaw(r3(v[0]));
  if (kind === 'room' && q === 'size') return imperial() ? pairText(v[0], v[1]) : `${m2(v[0])} × ${m2(v[1])} m`;
  if (q === 'position' || q === 'size') return `[${v.map(r3).join(', ')}]`;
  return showLength(v[0], () => `${m2(v[0])} m`);
}
/** Metres with at least two decimals and at most three: 4.20, 4.205. */
const m2 = (v: number) => { const s = String(r3(v)); const d = s.split('.')[1]?.length ?? 0; return d >= 2 ? s : r3(v).toFixed(2); };

// ---- the guard ----------------------------------------------------------------------------------

/** `frame` (never from a file or a user): the element's building was moved or turned as one rigid thing (#601), so what
 *  is confirmed is expected moved along. Such an entry unlocks nothing: any other change is still refused. */
export interface Unlock { id: string; quantity: string; reconfirm: boolean; frame?: Frame; place?: SiteMove; swapped?: true }
export interface CertaintyChange { id: string; kind: CertaintyKind | 'hidden'; quantity: string; from: string; to: string }
export interface CertaintyResult {
  violations: (CertaintyChange & { why: 'changed' | 'unmarked' })[];
  unlocked: (CertaintyChange & { now: 'confirmed' | 'unmarked' })[];
  deleted: { id: string; kind: CertaintyKind | 'hidden'; confirmed: string[] }[];
}

export class CertaintyError extends Error {
  constructor(message: string, readonly result: CertaintyResult) { super(message); }
}

/** Parses "w1:length" / "w1:all" (the last colon splits; an id may hold none). */
export function parseUnlock(s: unknown, reconfirm = false): Unlock {
  if (typeof s !== 'string') throw new CertaintyError('unlock: give "<id>:<quantity>" (e.g. "w1:length" or "w1:all")', { violations: [], unlocked: [], deleted: [] });
  const k = s.lastIndexOf(':');
  if (k <= 0 || k === s.length - 1) throw new CertaintyError(`unlock: '${s}' is not "<id>:<quantity>" (e.g. "w1:length" or "w1:all")`, { violations: [], unlocked: [], deleted: [] });
  return { id: s.slice(0, k), quantity: s.slice(k + 1), reconfirm };
}

interface Snap { el: MarkedElement; values: Values }
function snap(raw: any, h: House | null): Map<string, Snap> {
  const out = new Map<string, Snap>();
  for (const el of markedElements(raw)) {
    if (!el.confirmed.size) continue;
    out.set(el.key, { el, values: h ? measureElement(raw, h, el) : {} });
  }
  return out;
}

/** The element after the edit that `b` (before) became; null when it is gone. By its id or uid; else (no id, or an id
 *  or derived uid that changed in this edit: a rename, an id stamped by an op) its own place when that holds an element
 *  with the same marks that is no other element's continuation, else the only element of its kind on its floor with
 *  exactly its marks and no id from before. */
function follow(b: MarkedElement, after: MarkedElement[], byKey: Map<string, MarkedElement>, beforeKeys: Set<string>): MarkedElement | null {
  const hit = byKey.get(b.key);
  if (hit) return hit;
  const same = (x: MarkedElement) => x.kind === b.kind && !(beforeKeys.has(x.key) && x.key !== b.key) &&
    JSON.stringify(x.value?.confirmed ?? null) === JSON.stringify(b.value?.confirmed ?? null) && JSON.stringify(x.value?.guessed ?? null) === JSON.stringify(b.value?.guessed ?? null);
  const at = after.find((x) => x.kind === b.kind && x.path.join('/') === b.path.join('/'));
  if (at && same(at)) return at;
  const like = after.filter((x) => x.floor === b.floor && same(x));
  return like.length === 1 ? like[0] : null;
}

/** A measurement as it is after a rigid move: places turned and shifted, directions turned, lengths as they were. */
function moveAlong(kind: CertaintyKind, q: string, v: number[], f: Frame): number[] {
  const pairs = (p: number[]) => { const out = [...p]; for (let i = 0; i + 1 < p.length; i += 2) { const [x, y] = framed(f, [p[i]!, p[i + 1]!]); out[i] = x!; out[i + 1] = y!; } return out; };
  if (kind === 'wall' && q === 'position') return pairs(v);
  if (kind === 'wall' && q === 'angle') return v.map((a) => (a + f.q * 90) % 180);
  if (kind === 'item' && q === 'position') return v.length ? [...pairs(v.slice(0, -1)), v[v.length - 1]!] : v;   // the last is z
  if (kind === 'item' && q === 'rot') return v.map((a) => angle(f, a));
  if (kind === 'room' && q === 'size' && odd(f)) return [...v].reverse();
  return v;
}

/** The same for what stands on the site and belongs to a building (#857): places turned and shifted, its angle turned. */
function moveOnSite(kind: CertaintyKind, q: string, v: number[], m: SiteMove): number[] {
  const pairs = (p: number[]) => { const out = [...p]; for (let i = 0; i + 1 < p.length; i += 2) { const [x, y] = movedPoint(m, [p[i]!, p[i + 1]!]); out[i] = x; out[i + 1] = y; } return out; };
  if (kind === 'feature' && q === 'position') return pairs(v);
  if (kind === 'item' && q === 'position') return v.length ? [...pairs(v.slice(0, -1)), v[v.length - 1]!] : v;
  if (kind === 'item' && q === 'rot') return v.map((a) => (((a + m.deg) % 360) + 360) % 360);
  return v;
}

/** Compares the confirmed quantities of two states of a house. Pure: changes nothing. */
export function certaintyCheck(before: any, after: any, unlocks: Unlock[] = []): CertaintyResult {
  const res: CertaintyResult = { violations: [], unlocked: [], deleted: [] };
  const b0 = snap(before, null);
  checkRuns(before, after, unlocks, res);
  if (!b0.size) return res;
  const hb = normalize(before), ha = normalize(after);
  const afterEls = markedElements(after);
  const byKey = new Map(afterEls.map((e) => [e.key, e] as const));
  const beforeKeys = new Set(markedElements(before).map((e) => e.key));
  const unlocked = (el: MarkedElement, q: string) => unlocks.find((u) => el.refs.includes(u.id) && (u.quantity === q || u.quantity === 'all'));
  for (const { el } of b0.values()) {
    const now = follow(el, afterEls, byKey, beforeKeys);
    if (!now) { res.deleted.push({ id: el.id, kind: el.kind, confirmed: QUANTITIES[el.kind].filter((q) => el.confirmed.has(q)) }); continue; }
    const vb = measureElement(before, hb, el), va = measureElement(after, ha, now);
    const moves = unlocks.filter((u) => (u.frame || u.place) && el.refs.includes(u.id));
    for (const q of QUANTITIES[el.kind]) {
      if (!el.confirmed.has(q)) continue;
      const expected = moves.reduce((v, u) => (u.place ? moveOnSite(el.kind, q, v, u.place) : moveAlong(el.kind, q, v, u.frame!)), vb[q]);
      const change = { id: now.id, kind: el.kind, quantity: q, from: showValue(el.kind, q, vb[q]), to: showValue(el.kind, q, va[q]) };
      const u = unlocked(el, q) ?? unlocked(now, q);
      if (moved(q, el.kind, expected, va[q]) > tol(q)) {
        if (u) res.unlocked.push({ ...change, now: u.reconfirm ? 'confirmed' : 'unmarked' });
        else res.violations.push({ ...change, why: 'changed' });
      } else if (!now.confirmed.has(q) && !u) res.violations.push({ ...change, why: 'unmarked' });
    }
  }
  return res;
}

/** Confirmed hidden runs (#268, #654), which carry their own marks (hidden-certainty.ts). */
function checkRuns(before: any, after: any, unlocks: Unlock[], res: CertaintyResult): void {
  const r = compareRuns(before, after, (id) => unlocks.flatMap((u) => (u.frame && u.id === id ? [u.frame] : [])), (id) => unlocks.some((u) => u.swapped && u.id === id));
  for (const d of r.deleted) res.deleted.push({ ...d, kind: 'hidden' });
  for (const { id, quantity, changed, unmarked, from, to } of r.changes) {
    const change = { id, kind: 'hidden' as const, quantity, from, to };
    const u = unlocks.find((x) => x.id === id && (x.quantity === quantity || x.quantity === 'all'));
    if (changed) {
      if (u) res.unlocked.push({ ...change, now: u.reconfirm ? 'confirmed' : 'unmarked' });
      else res.violations.push({ ...change, why: 'changed' });
    } else if (unmarked && !u) res.violations.push({ ...change, why: 'unmarked' });
  }
}

const KIND_NAME: Record<CertaintyKind | 'hidden', string> = { hidden: 'Hidden run', wall: 'Wall', opening: 'Opening', floor: 'Floor', room: 'Room', item: 'Item', feature: 'Feature', parcel: 'Property line' };

const WOULD_CHANGE = '. Confirmed measurements would change: ';
/** The short first sentence of a refusal by the guard (for beside a field); null when `message` is some other error. */
export function confirmedRefusal(message: string): string | null {
  const at = message.indexOf(WOULD_CHANGE);
  return at < 0 ? null : message.slice(0, at);
}

/** The refusal: short first sentence for the editor ("Wall w1 length is confirmed (4.2 m); unlock to change"), then every hit and how to go on. */
export function refusalText(r: CertaintyResult): string {
  const v = r.violations;
  const first = v[0];
  const head = first.why === 'changed'
    ? `${KIND_NAME[first.kind]} ${first.id} ${first.quantity} is confirmed (${first.from}); unlock to change`
    : `${KIND_NAME[first.kind]} ${first.id} ${first.quantity} is confirmed; unlock to take its mark off`;
  const all = v.map((x) => `${x.id}:${x.quantity} ${x.why === 'changed' ? `${x.from} → ${x.to}` : 'confirmed → not confirmed'}`);
  const ids = [...new Set(v.map((x) => `${x.id}:${x.quantity}`))];
  return `${head}${WOULD_CHANGE}${all.join('; ')}. A person measured these: change them only when the owner says so, ` +
    `by adding {"op":"unlock","quantities":${JSON.stringify(ids)}} to the batch (CLI: edit --unlock ${ids.join(',')}); ` +
    `add "reconfirm":true to keep them confirmed with the new value, else they become unmarked.`;
}

/** Applies the result of an allowed edit to the document: unlocked quantities without `reconfirm` lose their `confirmed` mark. */
export function applyUnlocks(doc: HouseDocument, r: CertaintyResult): void {
  const drop = r.unlocked.filter((u) => u.now === 'unmarked');
  if (!drop.length) return;
  dropRunMarks(doc, drop.filter((u) => u.kind === 'hidden'));
  const els = markedElements(doc.raw());
  const by = new Map<string, Set<string>>();
  for (const u of drop) (by.get(u.id) ?? by.set(u.id, new Set()).get(u.id)!).add(u.quantity);
  for (const [id, qs] of by) {
    const el = els.find((e) => e.id === id);
    if (!el) continue;
    writeMarks(doc, el, [...el.confirmed].filter((q) => !qs.has(q)), [...el.guessed]);
  }
}

/** Writes an element's marks (removes a key that is left empty). */
export function writeMarks(doc: HouseDocument, el: Pick<MarkedElement, 'kind' | 'path' | 'value'>, confirmed: Iterable<string>, guessed: Iterable<string>): void {
  const lists = { confirmed: markValue(el.kind, confirmed), guessed: markValue(el.kind, guessed) };
  for (const k of MARK_KEYS) {
    const v = lists[k], cur = el.value?.[k];
    if (v === null) { if (cur !== undefined) doc.remove([...el.path, k]); }
    else if (JSON.stringify(cur) !== JSON.stringify(v)) doc.set([...el.path, k], v);
  }
}

/** Unlocks a guarded batch used on a document, kept for an outer guard on the same change (the editor's edit()
 *  wraps applyCommands and other direct changes: it checks the whole change again with these). */
const granted = new WeakMap<HouseDocument, Unlock[]>();
/** The unlocks batches on `doc` used since the last call, and forgets them. */
export function takeGrantedUnlocks(doc: HouseDocument): Unlock[] {
  const u = granted.get(doc) ?? [];
  granted.delete(doc);
  return u;
}
/** A whole change (before → after raw) allowed? For callers that change a document without applyCommands (the editor's
 *  direct doc.set paths): throws CertaintyError like a batch; `unlocks` usually takeGrantedUnlocks(doc). Pure. */
export function assertCertainty(before: any, after: any, unlocks: Unlock[] = []): CertaintyResult {
  const r = certaintyCheck(before, after, unlocks);
  if (r.violations.length) throw new CertaintyError(refusalText(r), r);
  return r;
}

/**
 * Guards one batch of edits on a document: certaintyGuard(doc) before, then finish(doc, unlocks) after.
 * finish throws CertaintyError (refusalText) when a confirmed quantity changed without an unlock; otherwise
 * it drops the marks of unlocked quantities (unless reconfirm) and returns what happened. Cheap when the
 * house has no confirmed quantity: nothing is measured.
 */
export function certaintyGuard(doc: HouseDocument) {
  const before = doc.raw();
  const any = markedElements(before).some((e) => e.confirmed.size) || [...hiddenRuns(before).values()].some((r) => r.run.confirmed?.length);
  return {
    finish(after: HouseDocument, unlocks: Unlock[] = []): CertaintyResult {
      const empty = { violations: [], unlocked: [], deleted: [] };
      if (!any) return empty;
      const r = certaintyCheck(before, after.raw(), unlocks);
      if (r.violations.length) throw new CertaintyError(refusalText(r), r);
      applyUnlocks(after, r);
      if (unlocks.length) granted.set(after, [...(granted.get(after) ?? []), ...unlocks]);
      return r;
    },
  };
}

/** The result as a change entry for an edit's `changes` (null when nothing to say). */
export function certaintyChange(r: CertaintyResult): Record<string, unknown> | null {
  if (!r.unlocked.length && !r.deleted.length) return null;
  return { op: 'certainty', ...(r.unlocked.length ? { unlocked: r.unlocked } : {}), ...(r.deleted.length ? { deleted: r.deleted } : {}) };
}

// ---- marks in compact text ----------------------------------------------------------------------

export const MARK_SIGN: Record<Mark, string> = { confirmed: '✓', guessed: '~', unmarked: '' };
export const LEGEND = 'marks: ✓ confirmed (measured by a person: do not change without the owner and unlock), ~ guessed (correct it when you know better), none: unmarked';

/** "len 4.2✓ h 2.5~ t 0.3" for a wall; the main sizes of an opening, floor or item with their marks. */
export function compactDims(raw: any, h: House, el: MarkedElement): string {
  const v = shownElement(raw, h, el);
  const n = (q: string, label: string) => v[q]?.length ? `${label} ${v[q].map(r3).join('x')}${MARK_SIGN[markOf(el, q)]}` : '';
  const parts = {
    wall: [n('length', 'len'), n('height', 'h'), n('thickness', 't')],
    opening: [n('width', 'w'), n('height', 'h'), n('sill', 'sill'), n('offset', 'off')],
    floor: [n('z', 'z'), n('height', 'h')],
    room: [n('size', 'size'), n('area', 'area')],
    item: [n('size', 'size'), el.confirmed.has('position') || el.guessed.has('position') ? `pos${MARK_SIGN[markOf(el, 'position')]}` : '', el.confirmed.has('rot') || el.guessed.has('rot') ? `rot ${r3(v.rot[0])}${MARK_SIGN[markOf(el, 'rot')]}` : ''],
    feature: [n('width', 'w'), n('height', 'h')],
    parcel: [el.confirmed.size || el.guessed.size ? (['position', 'length', 'setback'] as const).filter((q) => markOf(el, q) !== 'unmarked').map((q) => q + MARK_SIGN[markOf(el, q)]).join(' ') : ''],
  }[el.kind];
  return parts.filter(Boolean).join(' ');
}

// ---- the report ---------------------------------------------------------------------------------

export interface ReportRow { id: string; kind: CertaintyKind; quantity: string; value: string; mark: Mark }
export interface FloorReport { floor: string; confirmed: number; guessed: number; unmarked: number; guessedKey: ReportRow[]; unmarkedKey: ReportRow[] }

/** Per floor (and the site): how many quantities are confirmed, guessed and unmarked, and the key dimensions
 *  (wall lengths, opening sizes, floor heights) still guessed or unmarked: what a person should measure next. */
export function certaintyReport(raw: any, floor?: string): FloorReport[] {
  const h = normalize(raw);
  const out = new Map<string, FloorReport>();
  for (const f of h.floors) out.set(f.id, { floor: f.id, confirmed: 0, guessed: 0, unmarked: 0, guessedKey: [], unmarkedKey: [] });
  for (const el of markedElements(raw)) {
    if (floor !== undefined && el.floor !== floor) continue;
    const rep = out.get(el.floor) ?? out.set(el.floor, { floor: el.floor, confirmed: 0, guessed: 0, unmarked: 0, guessedKey: [], unmarkedKey: [] }).get(el.floor)!;
    const keys = KEY_QUANTITIES[el.kind] ?? [];
    const v = keys.length ? shownElement(raw, h, el) : {};
    for (const q of QUANTITIES[el.kind]) {
      const m = markOf(el, q);
      rep[m]++;
      if (m === 'confirmed' || !keys.includes(q)) continue;
      if (el.kind === 'opening' && q === 'sill' && (el.value.type === 'door' || el.value.type === 'open')) continue;
      (m === 'guessed' ? rep.guessedKey : rep.unmarkedKey).push({ id: el.id, kind: el.kind, quantity: q, value: showValue(el.kind, q, v[q] ?? []), mark: m });
    }
  }
  return [...out.values()].filter((r) => floor === undefined || r.floor === floor);
}
