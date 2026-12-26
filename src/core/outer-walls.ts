// Which walls of a floor have the outside on one side (#678): for a Live Home 3D project, a traced plan and a scan. The
// floor is flooded from outside on a grid; what the flood does not reach is inside. A plan or a scan may show only a part
// of the house, so there a wall is marked only when nothing speaks against it, and what is left unmarked is said. Pure.
import { arcFrame, arcOf } from '../geom/arc.ts';
import type { CaptureSet, Suggestion } from './capture-suggest.ts';
import { inPoly } from './capture-rooms.ts';
import { floorDefaults } from './normalize.ts';

type P2 = [number, number];
/** A straight wall: its centre line and thickness, metres. */
export interface PlanWall { a: P2; b: P2; t: number }
export interface Outside {
  cell: number;
  /** is the point outside? */ at: (p: P2) => boolean;
  /** in a wall, outside or closed in */ what: (p: P2) => 'wall' | 'out' | 'in';
  /** the walls close in more than a square metre */ closed: boolean;
}

const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Where p is along the wall, and how far beside it. */
const along = (w: PlanWall, p: P2): [number, number] => {
  const L = dist(w.a, w.b), ux = (w.b[0] - w.a[0]) / L, uy = (w.b[1] - w.a[1]) / L, dx = p[0] - w.a[0], dy = p[1] - w.a[1];
  return [dx * ux + dy * uy, Math.abs(dx * uy - dy * ux)];
};
/** The point `u` metres along the wall, `d` to its left. */
const beside = (w: PlanWall, u: number, d: number): P2 => {
  const L = dist(w.a, w.b), ux = (w.b[0] - w.a[0]) / L, uy = (w.b[1] - w.a[1]) / L;
  return [w.a[0] + ux * u - uy * d, w.a[1] + uy * u + ux * d];
};

/** What can be reached from outside without going through a wall (or a gap of a few centimetres): a grid over the floor. */
export function outsideOf(walls: PlanWall[]): Outside {
  const xs = walls.flatMap((w) => [w.a[0], w.b[0]]), ys = walls.flatMap((w) => [w.a[1], w.b[1]]), pad = 1.5;
  const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
  let cell = Math.max(0.05, Math.max(b[2] - b[0], b[3] - b[1]) / 1500);
  // a file full of long slanting walls gets a coarser grid, not minutes of work
  const work = walls.reduce((n, w) => n + (Math.abs(w.a[0] - w.b[0]) + w.t) * (Math.abs(w.a[1] - w.b[1]) + w.t), 0);
  cell = Math.max(cell, Math.sqrt(work / 2e7));
  const nx = Math.ceil((b[2] - b[0] + 2 * pad) / cell), ny = Math.ceil((b[3] - b[1] + 2 * pad) / cell), x0 = b[0] - pad, y0 = b[1] - pad;
  const grid = new Uint8Array(nx * ny);                               // 1 a wall, 2 outside
  for (const w of walls) {
    const L = dist(w.a, w.b), h = w.t / 2 + cell * 0.75;
    const wx = [Math.min(w.a[0], w.b[0]), Math.max(w.a[0], w.b[0])] as const, wy = [Math.min(w.a[1], w.b[1]), Math.max(w.a[1], w.b[1])] as const;
    for (let j = Math.max(0, Math.floor((wy[0] - h - y0) / cell)); j <= Math.min(ny - 1, (wy[1] + h - y0) / cell); j++) {
      for (let i = Math.max(0, Math.floor((wx[0] - h - x0) / cell)); i <= Math.min(nx - 1, (wx[1] + h - x0) / cell); i++) {
        const [u, d] = along(w, [x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell]);
        if (d <= h && u >= -h && u <= L + h) grid[j * nx + i] = 1;
      }
    }
  }
  const todo = [0];
  grid[0] = 2;
  while (todo.length) {
    const k = todo.pop()!, i = k % nx;
    for (const n of [i ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (n >= 0 && n < grid.length && !grid[n]) { grid[n] = 2; todo.push(n); }
  }
  const what = (p: P2) => { const i = Math.floor((p[0] - x0) / cell), j = Math.floor((p[1] - y0) / cell), v = i < 0 || j < 0 || i >= nx || j >= ny ? 2 : grid[j * nx + i]; return v === 2 ? 'out' : v ? 'wall' : 'in'; };
  return { cell, closed: grid.reduce((n, v) => n + (v ? 0 : 1), 0) * cell * cell > 1, what, at: (p) => what(p) === 'out' };
}

/** How far from a wall's centre line its two sides are looked at. */
const off = (w: PlanWall, out: Outside) => w.t / 2 + out.cell * 2.5;
/** Outside on one side and inside on the other, at most of five places along the wall. */
export function facesOut(out: Outside, w: PlanWall): boolean {
  const L = dist(w.a, w.b), d = off(w, out);
  return [0.1, 0.3, 0.5, 0.7, 0.9].filter((u) => out.at(beside(w, u * L, d)) !== out.at(beside(w, u * L, -d))).length >= 3;
}

// ---- a plan or a scan that may show only a part ----------------------------------------------------------------------

/** Why a wall that may be outer is not marked: `open` the walls close nothing in; `beyond` an area with no closed walls
 *  lies beyond it; `mixed` it has the outside along a part of it only, up to or from `at` metres along; `edge` the picture
 *  ends beside it; `unseen` a scan sees only the inside, and no window in it shows the outside. */
export interface Unmarked { id: string; why: 'open' | 'beyond' | 'mixed' | 'edge' | 'unseen'; at?: number }
export interface OuterMarks { marked: number; unmarked: Unmarked[]; /** the middles of closed areas ringed by outer-thick walls: courtyards? */ courts: P2[] }

const STEP = 0.2;
type Side = 'wall' | 'out' | 'in';
interface Station { u: number; sides: [Side, Side] }

/** Marks the new walls in `set` that have the outside on one side (`data.outer`), and says which may be outer but are left
 *  (`set.outside`). Only suggestions that `use` accepts count as walls; the house's own walls and rooms count too and are
 *  never changed. Can be run again when the choice of walls changes. */
export function markOuter(raw: any, set: CaptureSet, use: (s: Suggestion) => boolean = () => true): void {
  const total: OuterMarks = { marked: 0, unmarked: [], courts: [] };
  for (const floor of new Set(set.suggestions.filter((s) => s.kind === 'wall').map((s) => String(s.data.floor)))) {
    const all = set.suggestions.filter((s) => s.kind === 'wall' && String(s.data.floor) === floor);
    for (const s of all) { delete s.data.outer; delete s.data.usual; }
    const r = floorMarks(raw, set, floor, all.filter(use));
    total.marked += r.marked; total.unmarked.push(...r.unmarked); total.courts.push(...r.courts);
  }
  if (total.marked || total.unmarked.length || total.courts.length) set.outside = total; else delete set.outside;
}

function floorMarks(raw: any, set: CaptureSet, floor: string, walls: Suggestion[]): OuterMarks {
  const none: OuterMarks = { marked: 0, unmarked: [], courts: [] }, fl = (raw?.floors ?? []).find((f: any) => String(f?.id) === floor), d = floorDefaults(raw ?? {}, fl ?? {});
  if (!walls.some((s) => s.action === 'new')) return none;
  const long = (w: PlanWall) => dist(w.a, w.b) > 0.05;
  const asked = walls.map((s): PlanWall => ({ a: s.data.from, b: s.data.to, t: Number(s.data.thickness) || d.wall }));
  const stand = new Set(walls.map((s) => s.data.ref).filter(Boolean));       // house walls the capture shows again
  const own = (fl?.walls ?? []).flatMap((w: any, i: number) => (stand.has(w?.id) || stand.has(`${floor}.walls[${i}]`) ? [] : wallLines(w).map(([a, b]): PlanWall => ({ a, b, t: Number(w?.thickness) || (w?.outer ? d.outer_wall : d.wall) }))));
  const every = [...asked, ...own].filter(long), out = outsideOf([...every, ...bridges(every)]);
  const names = walls.map((s) => s.id), fresh = walls.map((s, i) => (s.action === 'new' && long(asked[i]!) ? i : -1)).filter((i) => i >= 0);
  if (!out.closed) return { ...none, unmarked: fresh.map((i) => ({ id: names[i]!, why: 'open' })) };
  const rooms = roomOutlines(fl), what = (p: P2): Side => { const v = out.what(p); return v === 'out' && rooms.some((r) => inPoly(p, r)) ? 'in' : v; };

  const looked = every.map((w): Station[] => {
    const L = dist(w.a, w.b), end = Math.min(0.25, L / 4), n = Math.max(3, Math.round((L - 2 * end) / STEP)), by = off(w, out);
    return Array.from({ length: n }, (_, k) => { const u = end + (L - 2 * end) * (k + 0.5) / n; return { u, sides: [what(beside(w, u, by)), what(beside(w, u, -by))] }; });
  });
  // walls with the outside on both sides close nothing in: where one stands before a wall, the plan goes on there
  const loose = looked.flatMap((st, i) => { const both = st.filter((x) => x.sides[0] === 'out' && x.sides[1] === 'out'); return both.length * STEP >= 0.6 ? both.map((x) => ({ p: beside(every[i]!, x.u, 0), by: every[i]!.t / 2 + STEP })) : []; });
  const goesOn = (w: PlanWall, x: Station): boolean => {
    const side = x.sides[0] === 'out' ? 1 : -1, from = beside(w, x.u, side * off(w, out)), L = dist(w.a, w.b), nx = -(w.b[1] - w.a[1]) / L * side, ny = (w.b[0] - w.a[0]) / L * side;
    for (let deg = -60; deg <= 60; deg += 15) {
      const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), dx = nx * c - ny * s, dy = nx * s + ny * c;
      for (let r = 0; r <= 6; r += out.cell) {
        const p: P2 = [from[0] + dx * r, from[1] + dy * r];
        if (out.what(p) !== 'wall') continue;
        // straight across a narrow gap another wall: a passage that is open at its end, or a niche
        if ((!deg && r < 3) || loose.some((q) => dist(q.p, p) < q.by + 2 * out.cell)) return true;
        break;
      }
    }
    return false;
  };
  const view = set.view, offPicture = (w: PlanWall, x: Station) => { const side = x.sides[0] === 'out' ? 1 : -1; return !!view && !inPoly(beside(w, x.u, side * (off(w, out) + 0.15)), view); };

  const marks: OuterMarks = { marked: 0, unmarked: [], courts: [] }, outer: number[] = [];
  for (const i of fresh) {
    const w = asked[i]!, st = looked[every.indexOf(w)]!.filter((x) => !x.sides.includes('wall'));
    if (!st.length) continue;
    const edge = (x: Station) => x.sides[0] !== x.sides[1], part = st.filter(edge).length / st.length, inner = st.filter((x) => x.sides[0] === 'in' && x.sides[1] === 'in').length;
    const say = (why: Unmarked['why'], at?: number) => marks.unmarked.push({ id: names[i]!, why, ...(at === undefined ? {} : { at: Math.round(at * 100) / 100 }) });
    if (part < 0.1) { if (st.every((x) => x.sides[0] === 'out' && x.sides[1] === 'out')) say('beyond'); continue; }
    if (part < 0.9) {
      const turn = st.findIndex((x, k) => k > 0 && edge(x) !== edge(st[k - 1]!));
      say(inner ? 'mixed' : 'beyond', inner ? (st[turn - 1]!.u + st[turn]!.u) / 2 : undefined);
      continue;
    }
    const on = st.filter(edge);
    if (on.filter((x) => offPicture(w, x)).length >= 0.4 * on.length) say('edge');
    else if (on.filter((x) => goesOn(w, x)).length >= 0.4 * on.length) say('beyond');
    else outer.push(i);
  }
  // a scan sees rooms from inside: only a window shows that the outside is behind the wall, and along the same line
  const scanned = set.scanned === true, windows = new Set(set.suggestions.filter((s) => s.kind === 'opening' && s.data.kind === 'window' && String(s.data.floor) === floor).map((s) => String(s.data.wall)));
  const lit = new Set(outer.filter((i) => windows.has(String(walls[i]!.data.id))));
  if (scanned) for (let more = true; more;) {
    more = false;
    for (const i of outer) if (!lit.has(i) && [...lit].some((k) => inLine(asked[i]!, asked[k]!) && gapOf(asked[i]!, asked[k]!) < 0.3)) { lit.add(i); more = true; }
  }
  for (const i of outer) if (!scanned || lit.has(i)) {
    const D = walls[i]!.data;
    D.outer = true; marks.marked++;
    // a mark moves nothing: a wall nobody gave a thickness keeps the usual one of an unmarked wall, for the house's thicker
    // outer wall round the same line would stand further into the room that was scanned
    if (!D.thickness) D.usual = d.wall;
  } else marks.unmarked.push({ id: names[i]!, why: 'unseen' });
  marks.courts = scanned ? [] : courtyards(out, asked.filter((_, i) => walls[i]!.data.outer), every, rooms);
  return marks;
}

const inLine = (p: PlanWall, q: PlanWall) => {
  const L = dist(p.a, p.b), M = dist(q.a, q.b), dot = Math.abs((p.b[0] - p.a[0]) * (q.b[0] - q.a[0]) + (p.b[1] - p.a[1]) * (q.b[1] - q.a[1])) / (L * M);
  return dot > 0.998 && Math.max(along(p, q.a)[1], along(p, q.b)[1]) <= Math.max(0.05, Math.min(p.t, q.t) / 2);
};
/** Between two walls in line, metres; negative where they overlap. */
const gapOf = (p: PlanWall, q: PlanWall): number => { const u = along(p, q.a)[0], v = along(p, q.b)[0]; return Math.max(Math.min(u, v) - dist(p.a, p.b), -Math.max(u, v)); };
/** Gaps between walls in line, up to 3 m: doors and windows nobody has put in yet. */
function bridges(walls: PlanWall[]): PlanWall[] {
  const made: PlanWall[] = [];
  for (const [i, p] of walls.entries()) for (const [way, end] of [[1, p.b], [-1, p.a]] as const) {
    let best: P2 | null = null, near = 3;
    for (const [k, q] of walls.entries()) {
      if (k === i || !inLine(p, q)) continue;
      for (const e of [q.a, q.b]) { const u = along(p, e)[0], g = way > 0 ? u - dist(p.a, p.b) : -u; if (g > 0.02 && g < near) { near = g; best = e; } }
    }
    if (best) made.push({ a: end, b: best, t: p.t });
  }
  return made;
}

/** Closed areas with no outer wall round them but walls as thick as the outer ones, in a plan that has thinner ones too. */
function courtyards(out: Outside, outer: PlanWall[], all: PlanWall[], rooms: P2[][]): P2[] {
  if (!outer.length) return [];
  const thick = [...outer.map((w) => w.t)].sort((a, b) => a - b)[outer.length >> 1]!, isThick = (w: PlanWall) => w.t >= 0.9 * thick && w.t >= 0.2;
  if (all.every(isThick)) return [];
  const step = 0.2, xs = all.flatMap((w) => [w.a[0], w.b[0]]), ys = all.flatMap((w) => [w.a[1], w.b[1]]), x0 = Math.min(...xs), y0 = Math.min(...ys), nx = Math.ceil((Math.max(...xs) - x0) / step), ny = Math.ceil((Math.max(...ys) - y0) / step);
  if (nx * ny > 250000) return [];
  const point = (k: number): P2 => [x0 + (k % nx + 0.5) * step, y0 + (Math.floor(k / nx) + 0.5) * step], seen = new Uint8Array(nx * ny), found: P2[] = [];
  for (let s = 0; s < nx * ny; s++) {
    if (seen[s] || out.what(point(s)) !== 'in') continue;
    const members = [s];
    seen[s] = 1;
    for (let m = 0; m < members.length; m++) { const k = members[m]!, i = k % nx; for (const n of [i ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (n >= 0 && n < nx * ny && !seen[n] && out.what(point(n)) === 'in') { seen[n] = 1; members.push(n); } }
    if (members.length * step * step < 4) continue;
    const pts = members.map(point), mid: P2 = [pts.reduce((n, p) => n + p[0], 0) / pts.length, pts.reduce((n, p) => n + p[1], 0) / pts.length];
    const round = all.filter((w) => pts.some((p) => { const [u, v] = along(w, p); return u > 0.2 && u < dist(w.a, w.b) - 0.2 && v < w.t / 2 + 2 * step; }));
    if (round.length >= 3 && round.every((w) => isThick(w) && !outer.includes(w)) && !rooms.some((r) => inPoly(mid, r))) found.push([Math.round(mid[0] * 10) / 10, Math.round(mid[1] * 10) / 10]);
  }
  return found;
}

/** A house wall's centre line as straight pieces (a curved one as short ones). */
export function wallLines(w: any): [P2, P2][] {
  if (Array.isArray(w)) return [[[+w[0], +w[1]], [+w[2], +w[3]]]];
  if (!Array.isArray(w?.from) || !Array.isArray(w?.to)) return [];
  const a: P2 = [+w.from[0], +w.from[1]], b: P2 = [+w.to[0], +w.to[1]];
  if (!(Math.abs(Number(w.bulge)) > 0.001)) return [[a, b]];
  const arc = arcOf(a, b, Number(w.bulge)), n = 24, pts = Array.from({ length: n + 1 }, (_, i) => arcFrame(arc, arc.length * i / n).p as P2);
  return pts.slice(1).map((p, i) => [pts[i]!, p]);
}

function roomOutlines(fl: any): P2[][] {
  return (fl?.rooms ?? []).flatMap((r: any): P2[][] => {
    if (Array.isArray(r?.points) && r.points.length >= 3) return [r.points.map((p: any) => [+p[0], +p[1]] as P2)];
    return (Array.isArray(r?.rects) ? r.rects : Array.isArray(r?.rect) ? [r.rect] : []).filter((q: any) => Array.isArray(q) && q.length === 4).map(([x0, y0, x1, y1]: number[]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]);
  });
}

/** Why a wall was left unmarked, for a list in English. */
export const unmarkedWords = (u: Unmarked): string => ({
  open: 'the walls do not close', beyond: 'an area that is not closed lies beyond it', edge: 'the picture ends beside it', unseen: 'no window shows what is behind it',
  mixed: `it has a room on both sides from about ${u.at} m along it: split it there (wall.split) and mark the outer part`,
})[u.why];
