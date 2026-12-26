// The review of a room scan against the house (#389): what the scan found, floor by floor, as new, different or already the
// same, which of it is taken unless the person says otherwise, and what taking it does to the house file. The suggestions,
// their commands and their marks are those of capture-suggest.ts. Nothing here changes a house: stageScan() works on a copy
// and gives the command batches the editor then runs as one step. Pure: no DOM.
import { applyCommands, type EditCommand } from '../app/commands.ts';
import { placeCapture, type Capture, type P2 } from '../io/capture-import.ts';
import { markOpsOf, opsOf, suggestAll, type Dim, type Suggestion } from './capture-suggest.ts';
import { centroid, inPoly, polyArea } from './capture-rooms.ts';
import { certaintyCheck, findMarked, markedElements, type CertaintyChange } from './certainty.ts';
import { HouseDocument } from './document.ts';
import type { OuterMarks } from './outer-walls.ts';
import { floorStack, scanDirection, settleOnHouse, type ScanPlace } from './scan-fit.ts';

/** Differences up to this are what a scan is off by: the thing counts as the same. */
export const SAME = 0.05;
/** Below this the scan itself was unsure. */
export const SURE = 0.5;

export type ScanState = 'new' | 'differs' | 'same';
/** Why something is not taken by itself, or cannot be. */
export type ScanNote = 'unsure' | 'near-wall' | 'other-opening' | 'in-room' | 'near-item';
export interface Shown { what: 'length' | 'moved' | 'width' | 'height' | 'sill' | 'area'; now: number | null; scan: number }
export interface ScanThing {
  /** the same thing of the same scan, wherever the scan is laid */
  key: string; s: Suggestion; floor: string; state: ScanState;
  /** what differs, or a new thing's size */
  shows: Shown[];
  /** taken unless the person says otherwise */
  keep: boolean;
  notes: ScanNote[];
  /** cannot be taken: something of another kind is in its place */
  barred: boolean;
  /** confirmed in the house, and it would change */
  confirmed: string[];
  /** the new wall or floor it needs, by key */
  needs: string[];
}
export interface ScanReview { things: ScanThing[]; floors: { id: string; isNew: boolean; name: string }[]; warnings: string[]; /** which new walls are outer walls, and which may be (#678) */ outside?: OuterMarks }
export type Say = (word: string, n?: number) => string;

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const project = (a: P2, b: P2, p: P2) => {
  const L = dist(a, b) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  return { t: (p[0] - a[0]) * ux + (p[1] - a[1]) * uy, off: Math.abs(-(p[0] - a[0]) * uy + (p[1] - a[1]) * ux), L };
};
const middle = (q: number[]): P2 => [(q[0]! + q[2]!) / 2, (q[1]! + q[3]!) / 2];
const lineOf = (w: any): [P2, P2] | null => (Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] as [P2, P2] : isObj(w) && Array.isArray(w.from) && Array.isArray(w.to) ? [w.from as P2, w.to as P2] : null);

/** The scan laid at `place`, against the house, its lowest storey on `floor`. */
export function reviewScan(raw: any, cap: Capture, place: ScanPlace, floor: string, say: Say = (w) => w): ScanReview {
  const laid = settleOnHouse(raw, placeCapture(cap, place.rotate, place.dx, place.dy), floor);
  const set = suggestAll(raw, laid, { floor, threshold: 0, tolerance: SAME, part: true, offerConfirmed: true, rooms: true, stack: floorStack(raw, floor).map((f) => String(f.id)), say });
  const house = new Map<string, any>((raw?.floors ?? []).filter(isObj).map((f: any) => [String(f.id), f]));
  const newWalls = new Map<string, string>(), newFloors = new Map<string, string>(), things: ScanThing[] = [], count = new Map<string, number>();
  for (const s of set.suggestions) {
    const fl = String(s.data.floor), of = s.kind === 'floor' || s.kind === 'room' ? `${s.kind}:${set.floors?.indexOf(fl) ?? 0}` : `${s.kind}:${s.source[0]?.index}`;
    const n = count.get(of) ?? 0; count.set(of, n + 1);
    const key = n ? `${of}.${n}` : of, isNew = s.action === 'new';
    const { shows, own } = shown(s);
    const x: ScanThing = { key, s: own, floor: fl, state: isNew ? 'new' : s.action === 'update' && shows.length ? 'differs' : 'same', shows, keep: false, notes: [], barred: false, confirmed: [], needs: [] };
    if (x.state === 'same') x.s = { ...own, action: 'match' };
    if (isNew && s.kind === 'floor') newFloors.set(fl, key);
    else if (newFloors.has(fl)) x.needs.push(newFloors.get(fl)!);
    if (isNew && s.kind === 'wall') newWalls.set(s.data.id, key);
    if (isNew && s.kind === 'opening' && newWalls.has(s.data.wall)) x.needs.push(newWalls.get(s.data.wall)!);
    if (isNew) taken(x, house.get(fl), raw);
    if (s.confidence < SURE && x.state !== 'same' && s.kind !== 'floor') x.notes.unshift('unsure');
    if (x.state === 'differs') x.confirmed = locked(x.s, s.data.locked ?? []);
    x.keep = isNew && !x.notes.length;
    things.push(x);
  }
  return { things, warnings: set.warnings, ...(set.outside ? { outside: set.outside } : {}), floors: (set.floors ?? [set.floor]).map((id) => ({ id, isNew: newFloors.has(id), name: String(house.get(id)?.name ?? things.find((x) => x.key === newFloors.get(id))?.s.data.name ?? id) })) };
}

/** What differs by more than a scan is off by, and the suggestion with only that in it. */
function shown(s: Suggestion): { shows: Shown[]; own: Suggestion } {
  const D = s.data, dim = (w: Dim['what']) => s.dims.find((d) => d.what === w), shows: Shown[] = [];
  if (s.kind === 'room') return { shows: [{ what: 'area', now: D.ref ? D.houseArea : null, scan: D.area }], own: s };
  if (s.action === 'new') {
    if (s.kind === 'object') return { shows: [], own: s };
    for (const d of s.dims) shows.push({ what: d.what.split('.')[1] as Shown['what'], now: null, scan: d.value });
    return { shows, own: s };
  }
  const own: Suggestion = { ...s, data: { ...D }, dims: s.dims.map((d) => ({ ...d })) };
  if (s.kind === 'wall') {
    const L = dim('wall.length');
    if (L && Math.abs(L.delta ?? 0) > SAME) shows.push({ what: 'length', now: L.model, scan: L.value });
    if (D.houseFrom) {
      if (dist(D.from, D.houseFrom) <= SAME) own.data.from = D.houseFrom;
      if (dist(D.to, D.houseTo) <= SAME) own.data.to = D.houseTo;
      const far = Math.max(dist(own.data.from, D.houseFrom), dist(own.data.to, D.houseTo));
      if (far > SAME && !shows.length) shows.push({ what: 'moved', now: null, scan: r3(far) });
    }
    return { shows, own };
  }
  for (const d of own.dims) {
    if (Math.abs(d.delta ?? 0) > SAME) shows.push(d.what === 'opening.offset' ? { what: 'moved', now: null, scan: Math.abs(d.delta!) } : { what: d.what.split('.')[1] as Shown['what'], now: d.model, scan: d.value });
    else if (d.model !== null) { d.value = d.model; d.delta = 0; }
  }
  return { shows, own };
}

/** Which confirmed quantities the difference would change: a wall's place holds its length and angle too. */
const locked = (s: Suggestion, held: string[]): string[] => (s.kind === 'opening' ? held.filter((q) => s.dims.some((d) => d.what === `opening.${q}` && Math.abs(d.delta ?? 0) > SAME)) : held);

/** Is the place of something new taken by something else in the house? */
function taken(x: ScanThing, fl: any, raw: any): void {
  if (!fl) return;
  const s = x.s, D = s.data;
  if (s.kind === 'wall') {
    if ((fl.walls ?? []).some((w: any) => {
      const l = lineOf(w); if (!l) return false;
      const p = project(l[0], l[1], D.from), q = project(l[0], l[1], D.to), shared = Math.min(p.L, Math.max(p.t, q.t)) - Math.max(0, Math.min(p.t, q.t));
      return Math.max(p.off, q.off) < 0.35 && shared > 0.5 * Math.min(p.L, dist(D.from, D.to));
    })) x.notes.push('near-wall');
  } else if (s.kind === 'opening') {
    const half = s.dims[0]!.value / 2;
    if ((fl.walls ?? []).some((w: any) => {
      const l = lineOf(w); if (!l || !isObj(w)) return false;
      const p = project(l[0], l[1], D.at);
      return p.off < 0.35 && (w.openings ?? []).some((o: any) => isObj(o) && p.t + half > (+o.offset || 0) + SAME && p.t - half < (+o.offset || 0) + (typeof o.width === 'number' ? o.width : 0.9) - SAME);
    })) { x.notes.push('other-opening'); x.barred = true; }
  } else if (s.kind === 'room') {
    const mid: P2 = (D.points as P2[]).reduce((m: P2, p: P2): P2 => [m[0] + p[0] / D.points.length, m[1] + p[1] / D.points.length], [0, 0] as P2) as P2;
    const polys = (fl.rooms ?? []).filter(isObj).flatMap((r: any): P2[][] => (Array.isArray(r.points) ? [r.points as P2[]] : (Array.isArray(r.rects) ? r.rects : Array.isArray(r.rect) ? [r.rect] : []).map(([a, b, c, d]: number[]) => [[a, b], [c, b], [c, d], [a, d]] as P2[])));
    if (polys.some((p: P2[]) => inPoly(mid, p) || (Math.abs(polyArea(p)) < D.area && inPoly(centroid(p), D.points)))) x.notes.push('in-room');
  } else if (s.kind === 'object') {
    const near = (p: number[]) => dist(p as P2, D.at as P2) < Math.max(0.35, Math.min(D.size[0], D.size[1]) / 2);
    if ((fl.furniture ?? []).some((i: any) => isObj(i) && Array.isArray(i.at) && near(i.at)) || (fl.stairs ?? []).some((i: any) => isObj(i) && Array.isArray(i.rect) && D.type === 'stair' && near(middle(i.rect)))) x.notes.push('near-item');
  }
}

/** The things that are taken: those chosen whose new wall and floor are taken too. */
export function takenOf(things: ScanThing[], chosen: (x: ScanThing) => boolean): ScanThing[] {
  const by = new Map(things.map((x) => [x.key, x]));
  const on = (x: ScanThing): boolean => x.state !== 'same' && !x.barred && chosen(x) && x.needs.every((k) => on(by.get(k)!));
  return things.filter(on);
}

export interface Staged {
  doc: HouseDocument;
  /** what to run on the house, in this order, inside one edit */
  batches: EditCommand[][];
  /** what the house would not take */
  refused: { thing: ScanThing; why: string }[];
  /** the confirmed measurements that change; the batches are refused unless `unlock` names them */
  measured: CertaintyChange[];
}

/** Takes `things` into a copy of the house. A thing the house refuses is left out and said. */
export function stageScan(house: HouseDocument, things: ScanThing[]): Staged {
  const before = house.raw(), batches: EditCommand[][] = [], refused: Staged['refused'] = [];
  const all = markedElements(before).filter((e) => e.confirmed.size).map((e) => `${e.id}:all`);
  let doc = house.clone();
  const run = (list: ScanThing[], commands: (x: ScanThing) => EditCommand[]) => {
    const go = (some: ScanThing[]): string => {
      const cmds = some.flatMap(commands);
      if (!cmds.length) return '';
      const next = doc.clone();
      try { applyCommands(next, [...unlockOp(all, next.raw()), ...cmds], false, { maxOps: cmds.length + 1 }); } catch (e) { return (e as Error).message || String(e); }
      doc = next;
      batches.push(cmds);
      return '';
    };
    if (list.length && go(list)) for (const x of list) { const why = go([x]); if (why) refused.push({ thing: x, why }); }
  };
  const of = (kind: Suggestion['kind'], state: ScanState) => things.filter((x) => x.s.kind === kind && x.state === state && !refused.some((r) => x.needs.includes(r.thing.key)));
  const plain = (x: ScanThing) => [...opsOf(x.s), ...marks(x, doc.raw())] as unknown as EditCommand[];
  run(of('floor', 'new'), plain);
  run(of('wall', 'differs'), plain);
  run(of('wall', 'new'), plain);
  run(of('opening', 'differs'), plain);
  // a wall may start elsewhere by now: where the opening goes along it is asked of the wall as it is
  run(of('opening', 'new'), (x) => {
    const w = wallNow(doc.raw(), x.s.data.wall), centre = w ? r3(project(w[0], w[1], x.s.data.at).t) : x.s.data.centre;
    return opsOf({ ...x.s, data: { ...x.s.data, centre } }) as unknown as EditCommand[];
  });
  for (const state of ['differs', 'new'] as const) run(of('room', state), plain);
  run(of('object', 'new'), plain);
  run(of('floor', 'differs'), plain);
  const seen = new Set<string>();
  const measured = certaintyCheck(before, doc.raw()).violations.filter((v) => { const k = `${v.id}:${v.quantity}`; return !seen.has(k) && !!seen.add(k); });
  return { doc, batches, refused, measured };
}
const unlockOp = (names: string[], raw: any): EditCommand[] => {
  const there = names.filter((n) => findMarked(raw, n.slice(0, n.lastIndexOf(':'))));
  return there.length ? [{ op: 'unlock', quantities: there } as unknown as EditCommand] : [];
};
/** The staged batches on the house itself. `unlock`: the confirmed measurements the person agreed to change. */
export function runStaged(doc: HouseDocument, staged: Pick<Staged, 'batches'>, unlock: string[] = []): void {
  for (const cmds of staged.batches) applyCommands(doc, [...unlockOp(unlock, doc.raw()), ...cmds], false, { maxOps: cmds.length + 1 });
}

/** What a scan gave is an estimate from the scan; what it did not change keeps its marks. */
function marks(x: ScanThing, raw: any): Record<string, unknown>[] {
  const dims = x.s.dims.filter((d) => x.state === 'new' || Math.abs(d.delta ?? 0) > SAME).map((d) => ({ ...d, status: 'ok' as const }));
  return dims.length ? markOpsOf({ ...x.s, dims }, raw) : [];
}
function wallNow(raw: any, ref: string): [P2, P2] | null {
  for (const f of raw?.floors ?? []) for (const [i, w] of (f?.walls ?? []).entries()) if ((isObj(w) && w.id === ref) || `${f.id}.walls[${i}]` === ref) return lineOf(w);
  return null;
}

// ---- a scan as a house of its own ------------------------------------------------------------------------

export interface ScannedHouse {
  text: string;
  things: ScanThing[];
  refused: Staged['refused'];
  /** degrees the scan was turned so that its walls run straight */
  turned: number;
  /** no wall in the scan says how thick it is */
  thin: boolean;
  warnings: string[];
  outside?: OuterMarks;
}
/** A new house of all the scan holds, its walls running straight, its corner near the origin. */
export function houseOfScan(cap: Capture, name: string, say: Say = (w) => w): ScannedHouse {
  const turned = -scanDirection(cap), laid = placeCapture(cap, turned, 0, 0), all = laid.walls.flatMap((w) => [w.from, w.to]);
  const place: ScanPlace = { rotate: turned, dx: r3(-Math.min(...all.map((p) => p[0]))), dy: r3(-Math.min(...all.map((p) => p[1]))) };
  const doc = HouseDocument.parse('house: x\nfloors:\n  - id: ground\n    name: Ground floor\n    z: 0\n    walls: []\n    rooms: []\n    furniture: []\n');
  doc.set(['house'], name);
  doc.set(['floors', 0, 'name'], say('storey', 1));
  const { things, warnings, outside } = reviewScan(doc.raw(), cap, place, 'ground', say);
  const taking = things.map((x) => (x.barred ? x : { ...x, keep: true })).filter((x) => x.state !== 'same' && !x.barred), staged = stageScan(doc, taking);
  return { text: staged.doc.toString(), things: taking, refused: staged.refused, turned: r3(turned), thin: !cap.walls.some((w) => w.thickness), warnings, ...(outside ? { outside } : {}) };
}
