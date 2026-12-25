// Walls that go where the measurements say, straight and square as they were (#613). A measured length says how far
// apart two lines of walls are. Along each direction of a floor, what must keep the same place along it is one group:
// the two ends of a wall across it, ends that meet, and ends that stand on such a wall. Each measured length ties two
// groups; so does each confirmed length, as it is now. Then every group's new place follows, one group staying put
// (a wall's `from`, a room's west or south side), and whole lines of walls move across themselves.
// Readings that cannot all be true (the opposite sides of a rectangle measured differently) are all held back and
// named: nothing is averaged and nothing chosen. Pure: gives the moves, changes nothing.
import type { MeasureOp } from './measure-session.ts';
import { JOINT, offWall, type WallL } from './measure-spans.ts';
import type { P2 } from './spec.ts';

/** One measured distance. `by`: how much longer it must be (0: it agrees). */
export interface Tie<T> { item: T; name: string; by: number; agrees: boolean; u: P2; from: End[]; to: End[]; stay?: 'from' | 'to' }
export interface End { wi: number; end: 0 | 1 }
export interface Held<T> { item: T; why: 'disagrees' | 'tied' | 'confirmed'; with: string[] }
export interface Move<T> { items: T[]; ops: MeasureOp[] }

const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const cross = (a: P2, b: P2) => a[0] * b[1] - a[1] * b[0];
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const at = (w: WallL, e: 0 | 1) => (e ? w.b : w.a);
const LINE = 0.01;

interface Link<T> { a: number; b: number; L: number; tie: Tie<T> | null; name: string }

/** The moves of one floor along one direction `u`. `fixedLength`, `fixedPlace`: walls whose length or place is confirmed. */
export function solveAlong<T>(walls: WallL[], u: P2, ties: Tie<T>[], fixedLength: Set<number>, fixedPlace: Set<number>, tolerance: number): { moves: Move<T>[]; held: Held<T>[] } {
  const node = (e: End) => e.wi * 2 + e.end, place = (n: number) => dot(at(walls[n >> 1]!, (n & 1) as 0 | 1), u);
  const up = walls.flatMap((_, i) => [2 * i, 2 * i + 1]);
  const find = (n: number): number => { while (up[n] !== n) n = up[n] = up[up[n]!]!; return n; };
  const join = (a: number, b: number) => { up[find(a)] = find(b); };
  const across = walls.map((w) => !w.arc && Math.abs(dot(w.u, u)) < LINE);
  walls.forEach((w, i) => {
    if (across[i]) join(2 * i, 2 * i + 1);
    for (const e of [0, 1] as const) walls.forEach((o, k) => {
      if (k === i) return;
      const p = at(w, e);
      for (const f of [0, 1] as const) if (Math.hypot(p[0] - at(o, f)[0], p[1] - at(o, f)[1]) < JOINT) join(node({ wi: i, end: e }), node({ wi: k, end: f }));
      if (across[k] && offWall(p, o) < JOINT) join(node({ wi: i, end: e }), 2 * k);
    });
  });
  for (const t of ties) for (const side of [t.from, t.to]) for (const e of side) join(node(e), node(side[0]!));

  const WORLD = -1;
  const id = (n: number) => (n === WORLD ? WORLD : find(n));
  const gap = (a: number, b: number) => place(b) - place(a);     // between the groups' own marks
  const fixed: Link<T>[] = [];
  walls.forEach((w, i) => {
    if (fixedLength.has(i) && Math.abs(cross(w.u, u)) < LINE) fixed.push({ a: id(2 * i), b: id(2 * i + 1), L: gap(id(2 * i), id(2 * i + 1)), tie: null, name: w.name });
    if (fixedPlace.has(i)) for (const e of [0, 1] as const) fixed.push({ a: WORLD, b: id(2 * i + e), L: place(id(2 * i + e)), tie: null, name: w.name });
  });
  const held: Held<T>[] = [];
  let live: Link<T>[] = [];
  for (const t of ties) {
    const a = id(node(t.from[0]!)), b = id(node(t.to[0]!)), now = place(node(t.to[0]!)) - place(node(t.from[0]!));
    if (a === b) { if (!t.agrees) held.push({ item: t.item, why: 'tied', with: [] }); continue; }
    live.push({ a, b, L: gap(a, b) + (now < 0 ? -t.by : t.by), tie: t, name: t.name });
  }

  /** The way from a to b over the links: how far apart they put them. */
  const walk = (links: Link<T>[], a: number, b: number): { sum: number; over: Link<T>[] } | null => {
    const seen = new Map<number, { sum: number; over: Link<T>[] }>([[a, { sum: 0, over: [] }]]), queue = [a];
    for (const n of queue) {
      const here = seen.get(n)!;
      if (n === b) return here;
      for (const l of links) for (const [p, q, L] of [[l.a, l.b, l.L], [l.b, l.a, -l.L]] as const) if (p === n && !seen.has(q)) { seen.set(q, { sum: here.sum + L, over: [...here.over, l] }); queue.push(q); }
    }
    return null;
  };
  const out: Link<T>[] = [], clash = new Map<Link<T>, Set<string>>();
  let tree: Link<T>[] = [];
  for (;;) {
    tree = [...fixed];
    const bad = new Set<Link<T>>();
    const blame = (l: Link<T>, over: Link<T>[]) => {
      const all = [l, ...over];
      for (const x of all) if (x.tie) { bad.add(x); const s = clash.get(x) ?? new Set(); for (const y of all) if (y !== x) s.add(y.name); clash.set(x, s); }
    };
    for (const l of live) {
      const way = walk(tree, l.a, l.b);
      if (!way) tree.push(l);
      else if (Math.abs(way.sum - l.L) > tolerance + 1e-6) blame(l, way.over);
    }
    // what is held back still speaks against the rest
    for (const l of out) { const way = walk(tree, l.a, l.b); if (way && way.over.some((x) => x.tie) && Math.abs(way.sum - l.L) > tolerance + 1e-6) blame(l, way.over); }
    const drop = live.filter((l) => bad.has(l));
    if (!drop.length) break;
    out.push(...drop);
    live = live.filter((l) => !bad.has(l));
  }
  for (const l of out) held.push({ item: l.tie!.item, why: fixed.some((f) => clash.get(l)!.has(f.name)) && [...clash.get(l)!].every((n) => fixed.some((f) => f.name === n)) ? 'confirmed' : 'disagrees', with: [...clash.get(l)!] });

  // each connected part that has something to change
  const moves: Move<T>[] = [], done = new Set<number>();
  for (const first of live.filter((l) => !l.tie!.agrees)) {
    if (done.has(first.a)) continue;
    const anchor = walk(tree, first.a, WORLD) ? WORLD : first.tie!.stay === 'to' ? first.b : first.a;
    const next = new Map<number, number>([[anchor, anchor === WORLD ? 0 : place(anchor)]]), queue = [anchor];
    for (const n of queue) for (const l of tree) for (const [p, q, L] of [[l.a, l.b, l.L], [l.b, l.a, -l.L]] as const) if (p === n && !next.has(q)) { next.set(q, next.get(n)! + L); queue.push(q); }
    for (const n of next.keys()) if (n !== WORLD) done.add(n);
    const part = live.filter((l) => next.has(l.a)), ops: MeasureOp[] = [];
    for (const [n, to] of next) {
      if (n === WORLD) continue;
      const by = to - place(n);
      if (Math.abs(by) < 0.0004) continue;
      const shift: P2 = Math.abs(u[0]) > 0.99999 || Math.abs(u[1]) > 0.99999 ? [r3(u[0] * by), r3(u[1] * by)] : [Math.round(u[0] * by * 1e6) / 1e6, Math.round(u[1] * by * 1e6) / 1e6];
      const line = walls.filter((w, i) => across[i] && find(2 * i) === n);
      if (line.length === 1) ops.push({ op: 'wall.move', wall: line[0]!.name, by: shift });
      else if (line.length) ops.push({ op: 'group.move', refs: line.map((w) => w.name), by: shift });
      else {                                          // no wall across it there: a free end, or a joint of walls in line
        const ends = up.map((_, k) => k).filter((k) => find(k) === n);
        const own = ends.find((k) => part.some((l) => [...l.tie!.from, ...l.tie!.to].some((e) => node(e) === k))) ?? ends[0]!;
        const w = walls[own >> 1]!, p = at(w, (own & 1) as 0 | 1);
        // one wall slants away from there: it moves across itself, and the joint slides along the measured wall
        const askew = [...new Set(ends.map((k) => k >> 1))].map((i) => walls[i]!).filter((o) => o.arc || Math.abs(cross(o.u, u)) > LINE);
        const m: P2 | null = askew.length === 1 && !askew[0]!.arc ? [-askew[0]!.u[1], askew[0]!.u[0]] : null;
        if (m && Math.abs(dot(u, m)) > 0.1) {
          const k = by * dot(u, m);
          ops.push({ op: 'wall.move', wall: askew[0]!.name, by: [Math.round(m[0] * k * 1e6) / 1e6, Math.round(m[1] * k * 1e6) / 1e6] });
        } else ops.push({ op: 'wall.move-end', wall: w.name, end: own & 1 ? 'to' : 'from', at: [r3(p[0] + shift[0]), r3(p[1] + shift[1])] });
      }
    }
    moves.push({ items: part.map((l) => l.tie!.item), ops });
  }
  return { moves, held };
}
