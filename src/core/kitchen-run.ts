// A kitchen put together from standard cabinets (#939): the `kitchen_unit` entries of one floor that carry the same
// `run: <name>` stand in a row along a wall, as a flat-pack kitchen does. The run has two rows: the floor row (base and
// tall cabinets, cover panels) and the wall row (wall cabinets). Each row is packed from the run's start, the back
// corner at its left end as seen from the front (the units' +x end), towards the right, backs in line, so that the
// worktop and plinth follow whatever is added, removed, swapped, moved or made wider: every base cabinet has its own
// piece of worktop and plinth (src/geom/kitchen-unit.ts), and packed side by side they make one. Wall cabinets skip the
// stretch a tall cabinet takes. Pure, on the raw (or normalized) house; the commands are core/ops/kitchen.ts.
import type { P2 } from './spec.ts';
import { uidKey, uids } from './normalize.ts';
import { KITCHEN_UNITS, UNIT_SIZES, unitOf, type KitchenUnitName } from '../geom/kitchen-unit.ts';

/** The widths a run's cabinets are sold in, metres (a corner cabinet and a cover panel have their own). */
export const RUN_WIDTHS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.8] as const;
/** The cabinets a run can hold: all but the loose worktop and plinth, which the run gives itself. */
export const RUN_UNITS = KITCHEN_UNITS.filter((u) => u !== 'worktop' && u !== 'plinth');

export type RunRow = 'floor' | 'wall';
export const rowOf = (unit: string): RunRow => (unit.startsWith('wall_') ? 'wall' : 'floor');

export interface RunUnit {
  /** Its index in the floor's furniture. */
  i: number;
  uid: string;
  unit: KitchenUnitName;
  w: number; d: number; h: number;
  /** Its middle and turn now. */
  at: P2; rot: number;
}
export interface KitchenRun {
  name: string;
  /** The floor's index and id. */
  fi: number; floor: string;
  /** The turn of the run's cabinets (the first one's). */
  rot: number;
  /** The back corner at its left end seen from the front, where both rows start. */
  start: P2;
  /** Left to right as seen from the front. */
  floorRow: RunUnit[]; wallRow: RunUnit[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const axes = (rot: number): [P2, P2] => { const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [[c, s], [-s, c]]; };
const dot = (p: P2, v: P2) => p[0] * v[0] + p[1] * v[1];

/** A cabinet's size, its own or its kind's. */
export function unitSize(it: Record<string, any>): [number, number, number] {
  const s = Array.isArray(it.size) ? it.size : [];
  return UNIT_SIZES[unitOf(it)].map((v, k) => (Number(s[k]) > 0 ? Number(s[k]) : v)) as [number, number, number];
}

/** Every kitchen run of a house, by floor and name. */
export function kitchenRuns(raw: any): KitchenRun[] {
  const ids = uids(raw), out: KitchenRun[] = [];
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((f: any, fi: number) => {
    const byName = new Map<string, RunUnit[]>();
    (Array.isArray(f?.furniture) ? f.furniture : []).forEach((it: any, i: number) => {
      if (!isObj(it) || it.type !== 'kitchen_unit' || typeof it.run !== 'string' || !it.run || !Array.isArray(it.at)) return;
      const [w, d, h] = unitSize(it);
      const u: RunUnit = { i, uid: ids.get(uidKey(String(f.id), 'furniture', i))!, unit: unitOf(it), w, d, h, at: [Number(it.at[0]), Number(it.at[1])], rot: Number(it.rot ?? 0) || 0 };
      byName.set(it.run, [...(byName.get(it.run) ?? []), u]);
    });
    for (const [name, units] of byName) {
      const rot = units[0]!.rot, [ex, ey] = axes(rot);
      let sx = -Infinity, sy = Infinity;
      for (const u of units) { sx = Math.max(sx, dot(u.at, ex) + u.w / 2); sy = Math.min(sy, dot(u.at, ey) - u.d / 2); }
      const start: P2 = [r3(ex[0] * sx + ey[0] * sy), r3(ex[1] * sx + ey[1] * sy)];
      const order = (row: RunRow) => units.filter((u) => rowOf(u.unit) === row).sort((a, b) => dot(b.at, ex) - dot(a.at, ex) || a.i - b.i);
      out.push({ name, fi, floor: String(f.id), rot, start, floorRow: order('floor'), wallRow: order('wall') });
    }
  });
  return out;
}

export interface Placed { i: number; at: P2; rot: number; from: number; to: number }
/** Where each cabinet of the rows goes: packed from `start` to the right, backs on the back line; a wall cabinet that
 *  would hang in front of a tall one goes past it. `from`/`to` is its stretch along the run, metres from the start. */
export function layRun(start: P2, rot: number, floorRow: readonly RunUnit[], wallRow: readonly RunUnit[]): Placed[] {
  const [ex, ey] = axes(rot), out: Placed[] = [], tall: [number, number][] = [];
  const put = (u: RunUnit, off: number) => {
    const x = -(off + u.w / 2), y = u.d / 2;
    out.push({ i: u.i, at: [r3(start[0] + ex[0] * x + ey[0] * y), r3(start[1] + ex[1] * x + ey[1] * y)], rot, from: r3(off), to: r3(off + u.w) });
  };
  let off = 0;
  for (const u of floorRow) { put(u, off); if (u.unit.startsWith('tall_')) tall.push([off, off + u.w]); off += u.w; }
  off = 0;
  for (const u of wallRow) {
    for (let moved = true; moved;) {
      moved = false;
      for (const [a, b] of tall) if (off < b - 1e-6 && off + u.w > a + 1e-6) { off = b; moved = true; }
    }
    put(u, off); off += u.w;
  }
  return out;
}

// ---- what a run consists of ---------------------------------------------------------------------

export interface PartLine { pos: number; id: string; unit: KitchenUnitName; row: RunRow; w: number; d: number; h: number; standard: boolean; options: string[] }
export interface Stretch { from: number; to: number; length: number }
export interface KitchenParts {
  run: string; floor: string;
  /** The floor row's and the wall row's length. */
  length: number; wallLength: number;
  cabinets: PartLine[];
  /** The same kind at the same width counted: "2 × base_door 0.6 m". */
  counts: { unit: KitchenUnitName; w: number; n: number }[];
  /** Worktop: over the base cabinets that have one, one piece per stretch between tall cabinets and panels. */
  worktop: Stretch[]; worktopLength: number;
  /** Plinth (toe kick): under the base and tall cabinets that have one. */
  plinth: Stretch[]; plinthLength: number;
  notes: string[];
}

const usual = (unit: KitchenUnitName, w: number) => (unit === 'base_corner' || unit === 'wall_corner' || unit === 'panel'
  ? Math.abs(w - UNIT_SIZES[unit][0]) < 0.0005 : RUN_WIDTHS.some((s) => Math.abs(s - w) < 0.0005));

function stretches(placed: Placed[], has: (k: number) => boolean): Stretch[] {
  const out: Stretch[] = [];
  placed.forEach((p, k) => {
    if (!has(k)) return;
    const last = out[out.length - 1];
    if (last && Math.abs(last.to - p.from) < 1e-6 && has(k - 1)) { last.to = p.to; last.length = r3(last.to - last.from); } else out.push({ from: p.from, to: p.to, length: r3(p.to - p.from) });
  });
  return out;
}

/** What a run consists of: its cabinets left to right, counted, and the worktop and plinth they need. */
export function kitchenParts(raw: any, run: KitchenRun): KitchenParts {
  const items: any[] = raw.floors[run.fi].furniture;
  const placed = layRun(run.start, run.rot, run.floorRow, run.wallRow);
  const at = new Map(placed.map((p) => [p.i, p]));
  const notes: string[] = [];
  const line = (u: RunUnit, k: number, row: RunRow): PartLine => {
    const it = items[u.i], o: string[] = [];
    if (u.unit === 'base_drawers') o.push(`${it.drawers ?? 3} drawers`);
    if (it.sink === true) o.push('sink');
    if (it.hob === true) o.push('hob');
    if (it.worktop === 'none') o.push('no worktop');
    return { pos: k + 1, id: u.uid, unit: u.unit, row, w: r3(u.w), d: r3(u.d), h: r3(u.h), standard: usual(u.unit, u.w), options: o };
  };
  const cabinets = [...run.floorRow.map((u, k) => line(u, k, 'floor')), ...run.wallRow.map((u, k) => line(u, k, 'wall'))];
  const counts: KitchenParts['counts'] = [];
  for (const c of cabinets) {
    const same = counts.find((x) => x.unit === c.unit && Math.abs(x.w - c.w) < 0.0005);
    if (same) same.n++; else counts.push({ unit: c.unit, w: c.w, n: 1 });
  }
  const floorPlaced = run.floorRow.map((u) => at.get(u.i)!);
  const base = (k: number) => k >= 0 && run.floorRow[k]!.unit.startsWith('base_');
  const worktop = stretches(floorPlaced, (k) => base(k) && items[run.floorRow[k]!.i].worktop !== 'none');
  const plinth = stretches(floorPlaced, (k) => k >= 0 && run.floorRow[k]!.unit !== 'panel' && items[run.floorRow[k]!.i].plinth !== 0);
  for (const c of cabinets) if (!c.standard) notes.push(`${c.id} (${c.unit}) is ${Math.round(c.w * 1000) / 10} cm wide, not a standard width (${RUN_WIDTHS.map((w) => w * 100).join(', ')} cm)`);
  const off = [...run.floorRow, ...run.wallRow].filter((u) => { const p = at.get(u.i)!; return Math.hypot(p.at[0] - u.at[0], p.at[1] - u.at[1]) > 0.002 || Math.abs(((u.rot - run.rot) % 360 + 540) % 360 - 180) > 0.01; });
  if (off.length) notes.push(`${off.map((u) => u.uid).join(', ')} ${off.length > 1 ? 'are' : 'is'} out of line with the run; kitchen.layout puts ${off.length > 1 ? 'them' : 'it'} back`);
  const sum = (s: Stretch[]) => r3(s.reduce((a, x) => a + x.length, 0));
  const wallEnd = placed.filter((p) => run.wallRow.some((u) => u.i === p.i)).reduce((a, p) => Math.max(a, p.to), 0);
  return { run: run.name, floor: run.floor, length: r3(run.floorRow.reduce((a, u) => a + u.w, 0)), wallLength: r3(wallEnd), cabinets, counts,
    worktop, worktopLength: sum(worktop), plinth, plinthLength: sum(plinth), notes };
}

const cm = (m: number) => `${Math.round(m * 1000) / 10} cm`;
/** The parts list as text. */
export function kitchenPartsText(p: KitchenParts): string {
  const out = [`kitchen run '${p.run}' on ${p.floor}: ${cm(p.length)} long${p.wallLength ? `, wall cabinets over ${cm(p.wallLength)}` : ''}`];
  for (const row of ['floor', 'wall'] as const) {
    const list = p.cabinets.filter((c) => c.row === row);
    if (!list.length) continue;
    out.push(row === 'floor' ? '  base and tall cabinets, left to right seen from the front:' : '  wall cabinets, left to right:');
    for (const c of list) out.push(`    ${String(c.pos).padStart(2)}. ${c.unit.padEnd(16)} ${cm(c.w).padStart(8)}${c.standard ? '' : ' (not standard)'}${c.options.length ? `  ${c.options.join(', ')}` : ''}  [${c.id}]`);
  }
  out.push('  counted:');
  for (const c of p.counts) out.push(`    ${c.n} × ${c.unit} ${cm(c.w)}`);
  out.push(`  worktop: ${cm(p.worktopLength)}${p.worktop.length > 1 ? ` in ${p.worktop.length} pieces (${p.worktop.map((s) => cm(s.length)).join(' + ')})` : ''}`);
  out.push(`  plinth: ${cm(p.plinthLength)}${p.plinth.length > 1 ? ` in ${p.plinth.length} pieces (${p.plinth.map((s) => cm(s.length)).join(' + ')})` : ''}`);
  for (const n of p.notes) out.push(`  note: ${n}`);
  return out.join('\n');
}

// ---- a new run against a wall (#945) -------------------------------------------------------------

/** A straight wall's centre line and thickness. */
export type WallLine = [P2, P2, number];

/** A normalized floor's straight walls (a curved one has no straight face to stand against). */
export function floorWallLines(floor: { walls?: readonly any[] } | undefined): WallLine[] {
  const out: WallLine[] = [];
  for (const w of floor?.walls ?? []) {
    if (w?.arc || w?.arcPiece) continue;
    if (Array.isArray(w?.line)) { out.push([w.line[0], w.line[1], Number(w.line[2])]); continue; }
    if (w?.origin && w.angle !== undefined && w.length !== undefined && w.thickness !== undefined) {
      const r = (w.angle * Math.PI) / 180;
      out.push([w.origin, [w.origin[0] + Math.cos(r) * w.length, w.origin[1] + Math.sin(r) * w.length], Number(w.thickness)]);
    }
  }
  return out;
}

/** A run's start (its back corner at the left end) moved onto the inner face of the wall it stands in or just in front
 *  of: a start on a wall's centre line would sink the cabinets into the wall. Only a wall along the run's back counts,
 *  and only from inside the wall to `reach` in front of its face. Null when no wall is there. */
export function onWallFace(walls: readonly WallLine[], start: P2, rot: number, reach = 0.3): { start: P2; wall: number } | null {
  const [, ey] = axes(rot);
  let best: { start: P2; wall: number } | null = null, least = Infinity;
  walls.forEach(([a, b, t], k) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 1e-6) || !(t > 0)) return;
    const dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], rel: P2 = [start[0] - a[0], start[1] - a[1]];
    if (Math.abs(dot(dir, ey)) > 0.035) return;               // not along the run's back
    const along = dot(rel, dir);
    if (along < -t / 2 - 0.05 || along > len + t / 2 + 0.05) return;
    const s = dot(rel, ey), move = t / 2 - s;                 // the face towards the cabinets is half the thickness in front
    if (s < -t / 2 - 1e-6 || s > t / 2 + reach + 1e-6 || Math.abs(move) >= least) return;
    least = Math.abs(move);
    best = { start: [r3(start[0] + ey[0] * move), r3(start[1] + ey[1] * move)], wall: k };
  });
  return best;
}

/** A run name no floor uses yet: `kitchen`, then `kitchen-2`, …. */
export function freshRunName(raw: any, base = 'kitchen'): string {
  const used = new Set(kitchenRuns(raw).map((r) => r.name));
  for (const f of Array.isArray(raw?.floors) ? raw.floors : []) for (const it of Array.isArray(f?.furniture) ? f.furniture : []) if (typeof it?.run === 'string') used.add(it.run);
  if (!used.has(base)) return base;
  for (let k = 2; ; k++) if (!used.has(`${base}-${k}`)) return `${base}-${k}`;
}
