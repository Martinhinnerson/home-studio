// Random series of everyday edits through the editor (Editor.edit + applyCommands, as the tools and the
// inspector make them), with what must always hold checked after every step (#943):
//   - a refused edit changes nothing, and never throws past the editor;
//   - an edit that is made saves and loads as the same house, and the saved text is stable;
//   - the house still reads (normalize) and has no number that is not a number;
//   - undo gives back the identical text and redo the edit's, also many steps at once;
//   - comments stay unless something was deleted or rewritten whole, ids are never doubled;
//   - a measurement marked confirmed keeps its value;
//   - strict editing (the setting that refuses breaks) lets through nothing that adds a broken design rule;
//   - now and then: the house builds in 3D, and what the editor's worker keeps between builds gives the same model as a fresh build.
// Fixed seeds, so a failure repeats: `bun run fuzz:edits --seed N --steps M --house name` (tools/fuzz-edits.ts).
// test/edit-fuzz.test.ts runs a short version with the unit tests.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { applyCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { setRefuseBreaks } from '../src/app/work-hints.ts';
import { hashWire, toWire } from '../src/app/wire.ts';
import { build } from '../src/build.ts';
import { markedElements } from '../src/core/certainty.ts';
import { HouseDocument } from '../src/core/document.ts';
import { uids } from '../src/core/normalize.ts';
import { freeBreaks, newBreaks } from '../src/core/rule-check.ts';
import { BuildKeep } from '../src/geom/keep.ts';

export interface FuzzOptions {
  /** the house file's text */ text: string; seed: number; steps: number;
  /** refuse edits that break a design rule (Rules and limits), and hold that none gets through */ strict?: boolean;
  /** build in 3D every this many made edits (0: never) and hold the kept build against a fresh one */ buildEvery?: number;
  /** only these ops (default: all of GENERATORS) */ only?: string[];
  /** told of every step */ trace?: (line: string) => void;
}
export interface Failure { step: number; seed: number; op: string; command: unknown; what: string; before?: string }
export interface FuzzResult { made: number; refused: number; failures: Failure[]; byOp: Record<string, { made: number; refused: number; ms: number }>; refusals: Record<string, number>; /** the house file after the last step */ text: string }

export function mulberry(seed: number): () => number {
  let s = seed | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** An editor without a page: no 3D, no drawing. The edit path (rules, confirmed measurements, the check against a full parse, undo) is the real one. */
export function headlessEditor(text: string): Editor {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    (ed as unknown as { runBuild: () => Promise<void> }).runBuild = async () => {};
    (ed as unknown as { tellBreaks: () => void }).tellBreaks = () => {};      // a timer per edit; free-edit.test.ts covers it
    ed.toast = () => {};
    ed.load(text, null);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

type Rnd = () => number;
type Cmd = Record<string, unknown> & { op: string };
const pick = <T>(r: Rnd, xs: readonly T[]): T | undefined => xs[Math.floor(r() * xs.length)];
const grid = (v: number, g = 0.05) => Math.round(v / g) * g;
const r2 = (v: number) => Math.round(v * 100) / 100;
/** A length as a person types it: a number, or text with a unit. */
const typed = (r: Rnd, m: number): number | string => { const k = r(); return k < 0.6 ? r2(m) : k < 0.8 ? `${Math.round(m * 100)} cm` : k < 0.9 ? `${String(r2(m)).replace('.', ',')} m` : `${Math.round(m * 1000)} mm`; };
const step = (r: Rnd): [number, number] => { const d = grid((r() - 0.5) * (r() < 0.2 ? 6 : 1.2)); return r() < 0.5 ? [d, 0] : [0, d]; };

interface Seen { raw: any; floors: any[]; walls: { ref: string; w: any; f: any }[]; openings: { ref: string; o: any; w: any }[]; rooms: { key: string; floor: string; r: any }[]; items: string[]; box: [number, number, number, number] }
export const seeFor = (raw: any): Seen => see(raw);
function see(raw: any): Seen {
  const floors = (raw.floors ?? []).filter((f: any) => Array.isArray(f.walls));
  const walls = floors.flatMap((f: any) => f.walls.map((w: any, i: number) => ({ ref: `${f.id}.walls[${i}]`, w, f })));
  const openings = walls.flatMap(({ ref, w }: { ref: string; w: any }) => (w.openings ?? []).map((o: any, j: number) => ({ ref: `${ref}.openings[${j}]`, o, w })));
  const rooms = floors.flatMap((f: any) => (f.rooms ?? []).map((r: any) => ({ key: String(r.key), floor: String(f.id), r })));
  const items = [...uids(raw)].filter(([k]) => /\|furniture\|/.test(k)).map(([, u]) => u);
  let box: [number, number, number, number] = [0, 0, 8, 6];
  const pts = walls.flatMap(({ w }: { w: any }) => [w.from, w.to]).filter((p: unknown) => Array.isArray(p)) as number[][];
  if (pts.length) box = [Math.min(...pts.map((p) => p[0]!)), Math.min(...pts.map((p) => p[1]!)), Math.max(...pts.map((p) => p[0]!)), Math.max(...pts.map((p) => p[1]!))];
  return { raw, floors, walls, openings, rooms, items, box };
}
const inBox = (r: Rnd, s: Seen, pad = 0): [number, number] => [grid(s.box[0] - pad + r() * (s.box[2] - s.box[0] + 2 * pad)), grid(s.box[1] - pad + r() * (s.box[3] - s.box[1] + 2 * pad))];
const len = (w: any) => (Array.isArray(w.from) && Array.isArray(w.to) ? Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) : 3);

/** Two walls that are not parallel. */
const skew = (a: any, b: any): boolean => Array.isArray(a.from) && Array.isArray(b.from) && Math.abs((a.to[0] - a.from[0]) * (b.to[1] - b.from[1]) - (a.to[1] - a.from[1]) * (b.to[0] - b.from[0])) > 0.01;
/** One random command of each everyday kind, from what the house holds now; null when it holds nothing to do it to. */
export const GENERATORS: Record<string, (r: Rnd, s: Seen) => Cmd | null> = {
  'wall.add': (r, s) => {
    const f = pick(r, s.floors); if (!f) return null;
    const ends = s.walls.filter((x) => x.f === f).flatMap((x) => [x.w.from, x.w.to]).filter(Array.isArray);
    const a = r() < 0.6 && ends.length ? pick(r, ends)! : inBox(r, s, 1);
    const d = grid(0.5 + r() * 4), b: [number, number] = r() < 0.8 ? (r() < 0.5 ? [r2(a[0] + d), a[1]] : [a[0], r2(a[1] + d)]) : inBox(r, s, 1);
    return r() < 0.25
      ? { op: 'wall.add', floor: f.id, points: [a, b, [b[0], r2(b[1] + grid(1 + r() * 3))]], ...(r() < 0.5 ? { split: true } : {}) }
      : { op: 'wall.add', floor: f.id, from: a, to: b, ...(r() < 0.5 ? { split: true } : {}), ...(r() < 0.2 ? { thickness: typed(r, 0.1 + r() * 0.2) } : {}) };
  },
  'wall.move': (r, s) => { const w = pick(r, s.walls); return w ? { op: 'wall.move', wall: w.ref, by: step(r), ...(r() < 0.15 ? { detach: true } : r() < 0.15 ? { keep_rooms: true } : {}) } : null; },
  'wall.move-end': (r, s) => {
    const w = pick(r, s.walls); if (!w || !Array.isArray(w.w.from)) return null;
    const end = r() < 0.5 ? 'from' : 'to', p = w.w[end], d = step(r);
    return { op: 'wall.move-end', wall: w.ref, end, at: [r2(p[0] + d[0]), r2(p[1] + d[1])], ...(r() < 0.15 ? { detach: true } : {}) };
  },
  'wall.split': (r, s) => { const w = pick(r, s.walls); return w ? { op: 'wall.split', wall: w.ref, at: typed(r, grid(len(w.w) * (0.1 + r() * 0.8))) } : null; },
  'wall.split-joints': (r, s) => { const w = pick(r, s.walls); return w ? (r() < 0.5 ? { op: 'wall.split-joints', wall: w.ref } : { op: 'wall.split-joints', floor: w.f.id }) : null; },
  'wall.delete': (r, s) => { const w = pick(r, s.walls); return w ? { op: 'wall.delete', wall: w.ref, ...(r() < 0.7 ? { drop_refs: true } : {}) } : null; },
  'wall.set': (r, s) => { const w = pick(r, s.walls); return w ? { op: 'wall.set', wall: w.ref, thickness: typed(r, grid(0.08 + r() * 0.3, 0.01)) } : null; },
  'opening.add': (r, s) => {
    const w = pick(r, s.walls); if (!w) return null;
    const width = grid(0.5 + r() * 1.4), at = grid(r() * Math.max(0.1, len(w.w) - width)), k = r();
    return { op: 'opening.add', wall: w.ref, kind: pick(r, ['window', 'door', 'open'])!, width: typed(r, width), ...(k < 0.5 ? { from_start: typed(r, at) } : k < 0.8 ? { centre: r2(at + width / 2) } : { from_end: at }) };
  },
  'opening.move': (r, s) => { const o = pick(r, s.openings); return o ? { op: 'opening.move', opening: o.ref, ...(r() < 0.7 ? { by: grid((r() - 0.5) * 2) } : { from_start: typed(r, grid(r() * len(o.w)))} ) } : null; },
  'opening.set': (r, s) => { const o = pick(r, s.openings); return o ? { op: 'opening.set', opening: o.ref, width: typed(r, grid(0.4 + r() * 2)), ...(r() < 0.4 ? { anchor: pick(r, ['start', 'centre', 'end']) } : {}) } : null; },
  'opening.delete': (r, s) => { const o = pick(r, s.openings); return o ? { op: 'opening.delete', opening: o.ref, ...(r() < 0.7 ? { drop_refs: true } : {}) } : null; },
  'room.add': (r, s) => { const f = pick(r, s.floors); return f ? (r() < 0.6 ? { op: 'room.add', floor: f.id, name: `Room ${Math.floor(r() * 1000)}`, from_click: inBox(r, s) } : { op: 'room.add', floor: f.id, name: `Room ${Math.floor(r() * 1000)}`, rect: (() => { const p = inBox(r, s); return [p[0], p[1], r2(p[0] + grid(1 + r() * 3)), r2(p[1] + grid(1 + r() * 3))]; })() }) : null; },
  'room.move-side': (r, s) => { const m = pick(r, s.rooms); return m ? { op: 'room.move-side', room: m.key, floor: m.floor, side: pick(r, ['n', 'e', 's', 'w'])!, by: typed(r, grid((r() - 0.4) * 1.5) || 0.1), ...(r() < 0.2 ? { keep_walls: true } : {}) } : null; },
  'room.reshape': (r, s) => { const m = pick(r, s.rooms); if (!m) return null; const p = inBox(r, s); return { op: 'room.reshape', room: m.key, floor: m.floor, rect: [p[0], p[1], r2(p[0] + grid(1 + r() * 4)), r2(p[1] + grid(1 + r() * 4))] }; },
  'room.rename': (r, s) => { const m = pick(r, s.rooms); return m ? { op: 'room.rename', room: m.key, floor: m.floor, name: pick(r, ['Study', 'Hallen', 'Room: north', 'Kök, stora', "Kids' room", '#7'])! } : null; },
  'room.delete': (r, s) => { const m = pick(r, s.rooms); return m ? { op: 'room.delete', room: m.key, floor: m.floor, ...(r() < 0.7 ? { drop_refs: true } : {}) } : null; },
  'move': (r, s) => { const id = pick(r, s.items); return id ? { op: 'move', id, at: inBox(r, s) } : null; },
  'turn': (r, s) => { const id = pick(r, s.items); return id ? { op: 'turn', id, deg: pick(r, [90, -90, 45, 180, 15])! } : null; },
  'item.add': (r, s) => { const f = pick(r, s.floors); return f ? { op: 'item.add', floor: f.id, type: pick(r, ['chair', 'table', 'sofa', 'bed', 'box'])!, at: inBox(r, s), ...(r() < 0.5 ? { rot: pick(r, [0, 90, 180, 270]) } : {}), ...(r() < 0.3 ? { name: `Thing ${Math.floor(r() * 100)}` } : {}) } : null; },
  'item.copy': (r, s) => { const id = pick(r, s.items); return id ? { op: 'item.copy', id, by: step(r), ...(r() < 0.7 ? { drop_refs: true } : {}) } : null; },
  'item.set': (r, s) => { const id = pick(r, s.items); return id ? { op: 'item.set', id, size: [typed(r, grid(0.3 + r() * 2)), typed(r, grid(0.3 + r() * 2)), r2(0.3 + r())] } : null; },
  'item.delete': (r, s) => { const id = pick(r, s.items); return id ? { op: 'item.delete', id, ...(r() < 0.7 ? { drop_refs: true } : {}) } : null; },
  'group.move': (r, s) => { const refs = group(r, s); return refs.length ? { op: 'group.move', refs, by: step(r) } : null; },
  'group.copy': (r, s) => { const refs = group(r, s), f = pick(r, s.floors); return refs.length && f ? { op: 'group.copy', refs, floor: f.id, by: step(r) } : null; },
  'group.delete': (r, s) => { const refs = group(r, s); return refs.length ? { op: 'group.delete', refs, ...(r() < 0.7 ? { drop_refs: true } : {}) } : null; },
  // a selection lined up, spread, mirrored and moved (#210), as the buttons over a selection do
  'select.align': (r, s) => { const ids = some(r, s, 2); return ids.length > 1 ? { op: 'select.align', ids, edge: pick(r, ['left', 'right', 'top', 'bottom', 'centre-x', 'centre-y'])!, ...(r() < 0.3 ? { to: pick(r, ['first', 'last'])! } : {}) } : null; },
  'select.distribute': (r, s) => { const ids = some(r, s, 3); return ids.length > 2 ? { op: 'select.distribute', ids, axis: pick(r, ['x', 'y'])!, ...(r() < 0.3 ? { gap: typed(r, 0.3) } : {}) } : null; },
  'select.mirror': (r, s) => { const ids = some(r, s, 1); return ids.length ? { op: 'select.mirror', ids, axis: pick(r, ['x', 'y'])!, ...(r() < 0.5 ? { copy: true } : {}) } : null; },
  'select.move': (r, s) => { const ids = some(r, s, 1), by = step(r); return ids.length ? { op: 'select.move', ids, dx: by[0], dy: by[1] } : null; },
  // a wall run on to another, cut back at one, and a parallel copy (#212)
  'wall.extend': (r, s) => { const w = pick(r, s.walls), to = w && pick(r, s.walls.filter((x) => x.f === w.f && skew(x.w, w.w))); return w && to ? { op: 'wall.extend', wall: w.ref, end: pick(r, ['from', 'to'])!, to: r() < 0.7 ? to.ref : inBox(r, s) } : null; },
  'wall.trim': (r, s) => { const w = pick(r, s.walls), at = w && pick(r, s.walls.filter((x) => x.f === w.f && skew(x.w, w.w))); return w && at ? { op: 'wall.trim', wall: w.ref, at: at.ref, keep: pick(r, ['from', 'to'])!, ...(r() < 0.5 ? { drop_openings: true, drop_refs: true } : {}) } : null; },
  'wall.offset': (r, s) => { const w = pick(r, s.walls); return w ? { op: 'wall.offset', wall: w.ref, distance: typed(r, grid(0.4 + r() * 2)), side: pick(r, ['left', 'right', 'n', 's', 'e', 'w'])!, ...(r() < 0.3 ? { chain: true } : {}), ...(r() < 0.3 ? { copy: false } : {}) } : null; },
  // a door or window made another kind, with a sill and a head, held by one end or its middle while its width changes
  'opening.kind': (r, s) => { const o = pick(r, s.openings); return o ? { op: 'opening.set', opening: o.ref, ...(r() < 0.5 ? { kind: pick(r, ['door', 'window', 'open'])! } : {}), ...(r() < 0.5 ? { sill: typed(r, grid(r() * 1.2)) } : {}), ...(r() < 0.4 ? { head: typed(r, grid(1.9 + r() * 0.5)) } : {}), ...(r() < 0.5 ? { width: typed(r, grid(0.5 + r() * 1.5)), anchor: pick(r, ['start', 'centre', 'end'])! } : {}) } : null; },
  'room.set': (r, s) => { const m = pick(r, s.rooms); return m ? { op: 'room.set', room: m.key, floor: m.floor, ...(r() < 0.6 ? { name: pick(r, ['Kitchen', 'Bedroom 2', 'Tvättstuga', 'WC'])! } : {}), ...(r() < 0.5 ? { counts_as: pick(r, ['living', 'secondary', 'none', null])! } : {}) } : null; },
  'item.replace': (r, s) => { const id = pick(r, s.items); return id ? { op: 'item.replace', id, type: pick(r, ['chair', 'table', 'sofa', 'bed', 'desk'])! } : null; },
  'electrical.add': (r, s) => { const w = pick(r, s.walls); return w ? { op: 'electrical.add', wall: w.ref, type: pick(r, ['outlet', 'switch', 'data'])!, offset: typed(r, grid(len(w.w) * r())) } : null; },
  'stair.add': (r, s) => { const f = pick(r, s.floors), at = inBox(r, s); return f ? { op: 'stair.add', floor: f.id, rect: [at[0], at[1], r2(at[0] + 1), r2(at[1] + 2.6)], up: pick(r, ['n', 's'])! } : null; },
  'floor.copy': (r, s) => { const f = pick(r, s.floors); return f && s.floors.length < 5 ? { op: 'floor.copy', from: f.id, what: pick(r, ['outer', 'walls', 'all'])!, ...(r() < 0.3 ? { below: f.id } : {}) } : null; },
  'floor.delete': (r, s) => { const f = pick(r, s.floors); return f && s.floors.length > 1 ? { op: 'floor.delete', floor: f.id, ...(r() < 0.7 ? { force: true } : {}) } : null; },
  'floor.set': (r, s) => { const f = pick(r, s.floors); return f ? { op: 'floor.set', floor: f.id, height: typed(r, grid(2.2 + r() * 0.8)) } : null; },
};
/** Several things of one floor: walls, rooms and furniture, as a square drawn over them would take. */
function group(r: Rnd, s: Seen): string[] {
  const f = pick(r, s.floors); if (!f) return [];
  const all = [...s.walls.filter((x) => x.f === f).map((x) => x.ref), ...(f.rooms ?? []).map((_: unknown, i: number) => `${f.id}.rooms[${i}]`), ...s.items.filter((u) => u.startsWith(`${f.id}:`))];
  return [...new Set(Array.from({ length: 1 + Math.floor(r() * 4) }, () => pick(r, all)).filter((x): x is string => !!x))];
}
/** Several things of one floor a selection's buttons take: furniture, and now and then a door or window. */
function some(r: Rnd, s: Seen, least: number): string[] {
  const f = pick(r, s.floors); if (!f) return [];
  const all = s.items.filter((u) => u.startsWith(`${f.id}:`));
  const ids = [...new Set(Array.from({ length: least + Math.floor(r() * 3) }, () => pick(r, all)).filter((x): x is string => !!x))];
  return ids.length >= least ? ids : [];
}
/** How often each kind is tried: what a person does most comes most often. */
const WEIGHT: Record<string, number> = { 'wall.move': 5, 'wall.move-end': 4, 'wall.add': 4, 'opening.add': 4, 'opening.move': 4, 'move': 5, 'room.move-side': 3, 'floor.copy': 0.3, 'floor.delete': 0.3, 'group.delete': 0.6, 'wall.delete': 1.5, 'room.delete': 1 };

/** The edits a person makes by dragging. */
const DRAGGED = new Set(['wall.move', 'wall.move-end', 'move', 'opening.move', 'group.move', 'room.move-side', 'select.move']);
/** The command part of the way there (`k` of 1), where it says how far. */
function part(c: Cmd, k: number): Cmd {
  const cut = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * k * 1000) / 1000 : Array.isArray(v) && v.every((x) => typeof x === 'number') ? v.map((x) => Math.round(x * k * 1000) / 1000) : v);
  const out: Cmd = { ...c };
  for (const key of ['by', 'dx', 'dy']) if (key in out) out[key] = cut(out[key]);
  return out;
}

/** Rules an edit breaks also when breaks are refused: the setting refuses what an operation itself guards (a door or window
 *  off its wall or over another, a rule of House settings that no longer holds). A room added or reshaped over another, and
 *  a wall deleted, copied or moved free of its corner (an open corner), are made either way; so is a wall end moved or a
 *  wall cut to less than the wall a door needs beside it, and walls copied onto a wall with a door in it: the setting is
 *  held by each operation for what it places itself, not by a look at the house after the edit. A question for the owner (#943). */
const STRICT_LETS: string[] = (process.env.FUZZ_ALL_RULES ? [] : ['room-overlap', 'wall-joint', 'opening-clearance', 'opening-host']);
const comments = (text: string): string[] => [...text.matchAll(/(?:^|\s)#\s?(.*)$/gm)].map((m) => m[1]!.trim()).filter(Boolean);
function badNumber(v: unknown, path = ''): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? null : path;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const b = badNumber(v[i], `${path}[${i}]`); if (b) return b; } return null; }
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { const b = badNumber(x, `${path}.${k}`); if (b) return b; }
  return null;
}
function doubledIds(raw: any): string[] {
  const seen = new Map<string, number>();
  const walk = (v: any, top: boolean): void => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, false));
    if (!v || typeof v !== 'object') return;
    if (!top && typeof v.id === 'string') seen.set(v.id, (seen.get(v.id) ?? 0) + 1);
    for (const [k, x] of Object.entries(v)) if (k !== 'components' && k !== 'materials') walk(x, false);
  };
  walk({ floors: raw.floors, site: raw.site }, true);
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id);
}
/** The confirmed measurements that can be read straight off the file, by the element's own id: [key, value]. */
function confirmedValues(raw: any): Map<string, string> {
  const out = new Map<string, string>();
  for (const el of markedElements(raw)) {
    if (el.positional || !el.confirmed.size) continue;
    const v = el.value;
    for (const q of el.confirmed) {
      const val = el.kind === 'wall' && q === 'length' && Array.isArray(v.from) && Array.isArray(v.to) ? r2(Math.hypot(v.to[0] - v.from[0], v.to[1] - v.from[1]) * 10) / 10
        : el.kind === 'wall' && q === 'position' ? JSON.stringify([v.from, v.to])
        : el.kind === 'opening' && q === 'width' ? v.width : el.kind === 'opening' && q === 'offset' ? v.offset
        : el.kind === 'item' && q === 'position' ? JSON.stringify(v.at) : undefined;
      if (val !== undefined) out.set(`${el.key}:${q}`, String(val));
    }
  }
  return out;
}

/** Marks a few measurements confirmed before the series, on things given an id of their own, so the guard has something to keep. */
function confirmSome(ed: Editor, r: Rnd): void {
  const s = see(ed.doc!.raw());
  for (let i = 0; i < 4; i++) {
    const w = pick(r, s.walls); if (!w) break;
    const id = `fz-w${i}`;
    ed.edit((d) => { applyCommands(d, [...(w.w.id ? [] : [{ op: 'id.set', id: w.ref, to: id }]), { op: 'confirm', id: w.w.id ?? id, quantities: ['length'] }] as never); });
  }
  const s2 = see(ed.doc!.raw());
  for (let i = 0; i < 3; i++) {
    const o = pick(r, s2.openings); if (!o) break;
    const id = `fz-o${i}`;
    ed.edit((d) => { applyCommands(d, [...(o.o.id ? [] : [{ op: 'id.set', id: o.ref, to: id }]), { op: 'confirm', id: o.o.id ?? id, quantities: ['width'] }] as never); });
  }
}

const LIBRARY = join(import.meta.dir, '..', 'library');
const files = async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : p));
const modelOf = async (doc: HouseDocument, keep?: BuildKeep) => (await build(doc.house(), { readFile: files, lenient: true, now: new Date(0), keep })).nodes.map((n) => hashWire(toWire(n)));

export async function fuzz(o: FuzzOptions): Promise<FuzzResult> {
  const r = mulberry(o.seed), ed = headlessEditor(o.text), keep = new BuildKeep();
  const res: FuzzResult = { made: 0, refused: 0, failures: [], byOp: {}, refusals: {}, text: o.text };
  const names = (o.only ?? Object.keys(GENERATORS)).filter((n) => GENERATORS[n]);
  const bag = names.flatMap((n) => Array(Math.max(1, Math.round((WEIGHT[n] ?? 2) * 10))).fill(n) as string[]);
  setRefuseBreaks(!!o.strict);
  try {
    confirmSome(ed, r);
    const trail: string[] = [ed.doc!.toString()];       // the texts the undo list should hold, oldest first
    for (let i = 0; i < o.steps && res.failures.length < 20; i++) {
      // now and then: walk back and forth in the undo list
      if (r() < 0.04 && trail.length > 2) {
        const n = 1 + Math.floor(r() * Math.min(5, trail.length - 1));
        ed.undo(n);
        if (ed.doc!.toString() !== trail[trail.length - 1 - n]) res.failures.push({ step: i, seed: o.seed, op: 'undo', command: { undo: n }, what: `undo of ${n} steps did not give the text from ${n} edits ago` });
        const m = Math.floor(r() * (n + 1));
        ed.redo(m);
        if (ed.doc!.toString() !== trail[trail.length - 1 - n + m]) res.failures.push({ step: i, seed: o.seed, op: 'redo', command: { undo: n, redo: m }, what: `redo of ${m} steps after undo of ${n} did not give that edit's text` });
        trail.length = trail.length - n + m;
        continue;
      }
      const op = pick(r, bag)!, cmd = GENERATORS[op]!(r, see(ed.doc!.raw()));
      if (!cmd) continue;
      const before = ed.doc!.toString(), stat = (res.byOp[op] ??= { made: 0, refused: 0, ms: 0 });
      const fail = (what: string) => { res.failures.push({ step: i, seed: o.seed, op, command: cmd, what, before }); };
      const confirmed = confirmedValues(ed.doc!.raw()), comm = comments(before);
      const breaks = o.strict ? freeBreaks(ed.doc!) : [];
      // dragged there first: every step on the way is tried on a copy, as a pointer move does, and none of it changes the house
      let dropped: string | null | undefined;
      if (DRAGGED.has(op)) {
        const tryOut = (c: Cmd[]): { doc: HouseDocument } | null => (ed as unknown as { tryOut(c: Cmd[]): { doc: HouseDocument } | null }).tryOut(c);
        try {
          for (const k of [0.3, 0.7]) tryOut([part(cmd, k)]);
          dropped = tryOut([cmd])?.doc.toString() ?? null;
        } catch (e) { fail(`trying a drag step threw: ${(e as Error).stack ?? e}`); }
        if (ed.doc!.toString() !== before) { fail('a drag step that was only tried changed the house'); ed.load(before, null); }
      }
      let ok = false;
      const t0 = performance.now();
      try { ok = ed.edit((d) => { applyCommands(d, [cmd] as never); }); }
      catch (e) { fail(`the editor threw: ${(e as Error).stack ?? e}`); if (ed.doc!.toString() !== before) ed.load(before, null); continue; }
      stat.ms += performance.now() - t0;
      const after = ed.doc!.toString();
      o.trace?.(`${i} ${ok ? (after === before ? 'same  ' : 'made  ') : 'refuse'} ${JSON.stringify(cmd)}${ok ? '' : `  -> ${ed.refusal}`}`);
      if (!ok) {
        stat.refused++; res.refused++;
        const why = String(ed.refusal ?? '').replace(/[\d.,-]+/g, 'N').slice(0, 70);
        res.refusals[`${op}: ${why}`] = (res.refusals[`${op}: ${why}`] ?? 0) + 1;
        if (after !== before) fail('a refused edit changed the file');
        if (/undefined|NaN|\[object|is not a function|Cannot read|null \(/.test(String(ed.refusal))) fail(`a refusal that is no sentence for a person: ${ed.refusal}`);
        continue;
      }
      if (dropped !== undefined && !o.strict && dropped !== after) fail(dropped === null ? 'the drag showed nothing at its last step, and the drop was made' : 'the drop gave another file than the last step of the drag showed');
      if (after === before) continue;
      stat.made++; res.made++;
      trail.push(after);
      try {
        // saved and loaded: the same house, and the same text when saved again
        const again = HouseDocument.parse(after);
        if (JSON.stringify(again.raw()) !== JSON.stringify(ed.doc!.raw())) fail('the saved file loads as another house than the one held');
        if (again.toString() !== after) fail('the saved file changes when loaded and saved again');
        const bad = badNumber(ed.doc!.raw()); if (bad) fail(`a number that is not a number at ${bad}`);
        try { const bn = badNumber(ed.doc!.house().floors.map((f) => f.walls.map((w) => [w.rect, w.ops.map((p) => [p.a, p.b])]))); if (bn) fail(`the read house has a wall or opening place that is not a number: ${bn}`); }
        catch (e) { fail(`the house no longer reads: ${(e as Error).message}`); }
        const dup = /: \*\w/.test(after) ? [] : doubledIds(ed.doc!.raw()).filter((id) => !doubledIds(HouseDocument.parse(before).raw()).includes(id)); if (dup.length) fail(`an id is now carried by two things: ${dup.join(', ')}`);
        // comments: gone only with what was deleted
        if (!/delete|reshape/.test(op)) { const now = comments(after), lost = comm.filter((c) => { const k = now.indexOf(c); if (k < 0) return true; now.splice(k, 1); return false; }); if (lost.length) fail(`comments lost: ${lost.map((c) => JSON.stringify(c)).join(', ')}`); }
        // confirmed measurements
        const conf = confirmedValues(ed.doc!.raw());
        for (const [k, v] of confirmed) if (conf.has(k) ? conf.get(k) !== v : !/delete/.test(op)) fail(`confirmed ${k} was ${v}, is ${conf.get(k) ?? 'no longer marked or gone'}`);
        if (o.strict) { const added = newBreaks(breaks, freeBreaks(ed.doc!)).filter((v) => !STRICT_LETS.includes(v.rule)); if (added.length) fail(`strict editing let through: ${added.map((v) => `${v.rule} ${v.ref ?? ''} ${v.text}`).join('; ').slice(0, 400)}`); }
        // undo and redo of this one edit
        ed.undo();
        if (ed.doc!.toString() !== before) fail('undo did not give back the identical text');
        ed.redo();
        if (ed.doc!.toString() !== after) fail('redo did not give the edit back');
        if (o.buildEvery && res.made % o.buildEvery === 0) {
          const [kept, fresh] = [await modelOf(ed.doc!, keep), await modelOf(HouseDocument.parse(after))];
          if (JSON.stringify(kept) !== JSON.stringify(fresh)) fail('the model built with what was kept differs from a fresh build');
        }
      } catch (e) { fail(`a check threw: ${(e as Error).stack ?? e}`); }
      if (ed.doc!.toString() !== after) { ed.load(after, null); trail.length = 0; trail.push(after); }
    }
    res.text = ed.doc!.toString();
  } finally { setRefuseBreaks(false); }
  return res;
}

/** The same house written other ways a file can come: line endings, JSON, block style, comments on every other line ... */
export function styleVariants(text: string): Record<string, string> {
  const raw = HouseDocument.parse(text).raw(), lines = text.split('\n');
  return {
    'crlf': text.replace(/\n/g, '\r\n'),
    'no final newline': text.replace(/\n+$/, ''),
    'json': JSON.stringify(raw),
    'json, indented': JSON.stringify(raw, null, 2),
    'block': stringify(raw),
    'block, lists not indented': stringify(raw, { indentSeq: false }),
    'four spaces': stringify(raw, { indent: 4 }),
    'byte order mark': '\ufeff' + text,
    'document markers': `---\n${text}...\n`,
    'tab after colon': text.replace(/^(\s*(?:- )?[\w-]+): (?=\S)/gm, '$1:\t'),
    'comments above': lines.flatMap((l, i) => (i % 3 === 0 && l.trim() && !/^\s*#/.test(l) ? [`${/^\s*/.exec(l)![0]}# note ${i}`, l] : [l])).join('\n'),
  };
}
