// The worktop of a kitchen run as one piece (#944). The file has only cabinets; where base cabinets of one run stand end
// to end, round a corner cabinet too, under the same worktop (material and height), they get one slab together, with a
// hole for each sink and hob, instead of a piece each. It is worked out when the kitchen is drawn, from where the
// cabinets stand, and never written: a cabinet moved away gets its own piece again. Pure; used by the 3D build
// (build.ts), the plan (plan-items.ts) and the parts list (core/kitchen-run.ts).
import type { Item } from '../core/spec.ts';
import type { Mesh, V2 } from './mesh.ts';
import type { Material } from './materials.ts';
import { cornerFront, cutOut, isCorner, KITCHEN_GRID, UNIT_SIZES, unitOf, type RunTop } from './kitchen-unit.ts';

/** What a cabinet is to the worktop: where it stands, its size and its worktop. */
export interface TopUnit { at: readonly number[]; rot: number; w: number; d: number; h: number; z: number; it: Record<string, any> }
/** Two ends this close are one (places are written in whole millimetres). */
const NEAR = 0.0021;
const far = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const quarter = (a: number) => ((a % 360) + 360) % 360;

/** A point of the cabinet's own axes in the floor's. */
export function placed(u: Pick<TopUnit, 'at' | 'rot'>, [x, y]: V2): V2 {
  const a = (u.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [Number(u.at[0]) + x * c - y * s, Number(u.at[1]) + x * s + y * c];
}

/** Its left end and its right end seen from the front, each [back, front], and which way the row goes there. */
function ends(u: TopUnit): { left: [V2, V2]; right: [V2, V2]; turn: number } {
  const X = u.w / 2, Y = u.d / 2;
  if (!isCorner(unitOf(u.it))) return { left: [placed(u, [X, -Y]), placed(u, [X, Y])], right: [placed(u, [-X, -Y]), placed(u, [-X, Y])], turn: 0 };
  const { leg } = cornerFront(u.it, u.w, u.d);
  return { left: [placed(u, [X, -Y]), placed(u, [X, -Y + leg])], right: [placed(u, [-X, Y]), placed(u, [-X + leg, Y])], turn: -90 };
}

const topped = (u: TopUnit) => unitOf(u.it).startsWith('base_') && u.it.worktop !== 'none' && u.it.worktop !== false;
const sameTop = (a: TopUnit, b: TopUnit) => (a.it.worktop ?? 'worktop') === (b.it.worktop ?? 'worktop') && Math.abs(a.z + a.h - b.z - b.h) < 0.001;

/** The base cabinets that share a worktop, each stretch left to right seen from the front (indexes of `units`). */
export function topStretches(units: readonly TopUnit[]): number[][] {
  const all = units.map((u, k) => ({ u, k })).filter((x) => topped(x.u)).map((x) => ({ ...x, e: ends(x.u) }));
  const next = new Map<number, number>(), taken = new Set<number>();
  for (const a of all) {
    const b = all.find((o) => o.k !== a.k && !taken.has(o.k) && far(a.e.right[0], o.e.left[0]) < NEAR && sameTop(a.u, o.u)
      && Math.abs(((quarter(a.u.rot + a.e.turn - o.u.rot) + 180) % 360) - 180) < 0.05);
    if (b) { next.set(a.k, b.k); taken.add(b.k); }
  }
  const out: number[][] = [];
  for (const { k } of all) {
    if (taken.has(k)) continue;
    const line = [k];
    for (let n = next.get(k); n !== undefined && !line.includes(n); n = next.get(n)) line.push(n);
    out.push(line);
  }
  return out;
}

/** The slab over a stretch, in the floor's coordinates: its outline counter-clockwise and its holes. */
export function topShape(units: readonly TopUnit[]): { outline: V2[]; cuts: { kind: 'sink' | 'hob'; ring: V2[] }[] } {
  const front: V2[] = [], back: V2[] = [];
  const push = (list: V2[], p: V2) => { if (!list.length || far(list[list.length - 1]!, p) > NEAR) list.push(p); };
  const cuts: { kind: 'sink' | 'hob'; ring: V2[] }[] = [];
  for (const u of units) {
    const e = ends(u), cut = cutOut(u.it, u.w, u.d);
    push(back, e.left[0]); push(front, e.left[1]);
    if (isCorner(unitOf(u.it))) {
      const f = cornerFront(u.it, u.w, u.d);
      push(back, placed(u, [-u.w / 2, -u.d / 2]));
      if (f.kind !== 'diagonal') push(front, placed(u, [-u.w / 2 + f.leg, -u.d / 2 + f.leg]));
    }
    push(back, e.right[0]); push(front, e.right[1]);
    if (cut) { const [x0, y0, x1, y1] = cut.box; cuts.push({ kind: cut.kind, ring: ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as V2[]).map((p) => placed(u, p)) }); }
  }
  return { outline: straightened([...front, ...back.reverse()]), cuts };
}

/** Without the points that lie on the line between their neighbours. */
function straightened(p: V2[]): V2[] {
  return p.filter((b, i) => {
    const a = p[(i + p.length - 1) % p.length]!, c = p[(i + 1) % p.length]!;
    return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 0.0006 * far(a, c);
  });
}

const topUnit = (it: Item): TopUnit => {
  const [w, d, h] = UNIT_SIZES[unitOf(it)].map((v, i) => (Number(it.size?.[i]) > 0 ? Number(it.size![i]) : v)) as [number, number, number];
  return { at: it.at!, rot: Number(it.rot ?? 0) || 0, w, d, h, z: Number(it.z ?? 0) || 0, it };
};

/** A floor's furniture as it is drawn: the cabinets of a run that share a worktop without a piece of their own, and one
 *  more thing for each such worktop (no uid of its own: `run_top.over` names the cabinets under it). The same list when
 *  there is none. */
export function withWorktops(furniture: readonly Item[]): readonly Item[] {
  const runs = new Map<string, number[]>();
  furniture.forEach((it, i) => {
    if (it.type === 'kitchen_unit' && !it.model && typeof it.run === 'string' && it.run && Array.isArray(it.at) && unitOf(it).startsWith('base_')) runs.set(it.run, [...(runs.get(it.run) ?? []), i]);
  });
  let out: Item[] | null = null;
  for (const [run, list] of runs) {
    const units = list.map((i) => topUnit(furniture[i]!));
    for (const line of topStretches(units)) {
      if (line.length < 2) continue;
      out ??= [...furniture];
      const own = line.map((k) => units[k]!), first = own[0]!, shape = topShape(own);
      // in the first cabinet's own axes, so that a kitchen moved as a whole keeps its slab
      const a = (-first.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), r = (v: number) => Math.round(v * 1e5) / 1e5 + 0;
      const local = (p: V2): V2 => { const x = p[0] - Number(first.at[0]), y = p[1] - Number(first.at[1]); return [r(x * c - y * s), r(x * s + y * c)]; };
      for (const k of line) out[list[k]!] = { ...furniture[list[k]!]!, run_top: 'shared' };
      const outline = shape.outline.map(local), xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
      const top: RunTop = { outline, cuts: shape.cuts.map((x) => ({ kind: x.kind, ring: x.ring.map(local) })), over: line.map((k) => furniture[list[k]!]!.uid) };
      const lead = furniture[list[line[0]!]!]!;
      out.push({ type: 'kitchen_unit', unit: 'worktop', name: 'Worktop', src: lead.src, uid: '', run, at: [...first.at], ...(first.rot ? { rot: first.rot } : {}),
        z: r(first.z + first.h - KITCHEN_GRID.worktop), size: [r(Math.max(...xs) - Math.min(...xs)), r(Math.max(...ys) - Math.min(...ys)), KITCHEN_GRID.worktop],
        ...(lead.worktop !== undefined ? { worktop: lead.worktop } : {}), run_top: top });
    }
  }
  return out ?? furniture;
}

// ---- the slab as a mesh ---------------------------------------------------------------------------

const cross = (a: V2, b: V2, c: V2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Triangles of a counter-clockwise outline with counter-clockwise holes in it, every corner a corner of the outline or
 *  a hole, so that no edge meets another's middle: each hole is tied to the outline by a cut of no width, then ears. */
export function holedTriangles(outline: readonly V2[], holes: readonly V2[][]): [V2, V2, V2][] {
  let ring: V2[] = [...outline];
  const crosses = (a: V2, b: V2, c: V2, d: V2) => cross(a, b, c) * cross(a, b, d) < -1e-14 && cross(c, d, a) * cross(c, d, b) < -1e-14;
  const left = holes.map((h) => [...h].reverse());
  while (left.length) {                         // the hole nearest the ring first: its tie then crosses no other
    let best: { h: number; i: number; j: number } | null = null, least = Infinity;
    left.forEach((h, k) => ring.forEach((p, i) => h.forEach((q, j) => {
      const l = far(p, q);
      if (l >= least) return;
      const prev = ring[(i + ring.length - 1) % ring.length]!, nxt = ring[(i + 1) % ring.length]!;
      const inCorner = cross(prev, p, nxt) >= 0 ? cross(prev, p, q) > 1e-12 && cross(p, nxt, q) > 1e-12 : cross(prev, p, q) > 1e-12 || cross(p, nxt, q) > 1e-12;
      if (!inCorner) return;
      for (const poly of [ring, ...left]) for (let n = 0; n < poly.length; n++) if (crosses(p, q, poly[n]!, poly[(n + 1) % poly.length]!)) return;
      least = l; best = { h: k, i, j };
    })));
    if (!best) break;
    const { h, i, j } = best as { h: number; i: number; j: number }, hole = left.splice(h, 1)[0]!;
    ring = [...ring.slice(0, i + 1), ...hole.slice(j), ...hole.slice(0, j + 1), ...ring.slice(i)];
  }
  const out: [V2, V2, V2][] = [];
  const idx = [...ring];
  const same = (a: V2, b: V2) => a[0] === b[0] && a[1] === b[1];
  while (idx.length > 3) {
    let cut = -1;
    for (let k = 0; k < idx.length && cut < 0; k++) {
      const a = idx[(k + idx.length - 1) % idx.length]!, b = idx[k]!, c = idx[(k + 1) % idx.length]!;
      if (cross(a, b, c) <= 1e-12) continue;
      if (idx.every((p) => same(p, a) || same(p, b) || same(p, c) || cross(a, b, p) < -1e-12 || cross(b, c, p) < -1e-12 || cross(c, a, p) < -1e-12)) { out.push([a, b, c]); cut = k; }
    }
    if (cut < 0) cut = idx.findIndex((b, k) => Math.abs(cross(idx[(k + idx.length - 1) % idx.length]!, b, idx[(k + 1) % idx.length]!)) <= 1e-12);
    if (cut < 0) break;
    idx.splice(cut, 1);
  }
  if (idx.length === 3 && cross(idx[0]!, idx[1]!, idx[2]!) > 1e-12) out.push([idx[0]!, idx[1]!, idx[2]!]);
  return out;
}

/** The slab from z0 to z1. A sink's bowl lines its hole, so only a hob's hole gets sides. */
export function worktopSlab(m: Mesh, top: RunTop, z0: number, z1: number, mat: Material): void {
  for (const [a, b, c] of holedTriangles(top.outline, top.cuts.map((x) => x.ring))) {
    m.tri([...a, z1], [...b, z1], [...c, z1], mat);
    m.tri([...a, z0], [...c, z0], [...b, z0], mat);
  }
  const side = (p: V2, q: V2) => m.face([[...p, z0], [...q, z0], [...q, z1], [...p, z1]], mat);
  top.outline.forEach((p, i) => side(p, top.outline[(i + 1) % top.outline.length]!));
  for (const x of top.cuts) if (x.kind === 'hob') x.ring.forEach((p, i) => side(x.ring[(i + 1) % x.ring.length]!, p));
}
