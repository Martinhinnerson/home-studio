// Everything on a floor and in a roof that holds a position or a direction, moved rigidly (#601). The functions
// take plain copies of the raw entries and change them in place; src/core/ops/building-move.ts writes the
// difference back into the file. What holds neither (lengths, heights above the floor, offsets along a wall,
// left and right, a model's own `facing: n|s|e|w`) is left alone.
//
//   floor      z (by the caller's dz), ceiling {across, from, to, flat}, underlay {at, rot}, buildup_zones,
//              dimensions {hide/adjust keys with sides, adjust at and offset, chains}, plan_dimensions
//   wall       from, to (or the short [x0, y0, x1, y1]), out, finish sides; a door's `opens` (also the implied one)
//   room       rects, points
//   stair      rect, up
//   void       rect, points          block  rect, points, cuts (side, top cuts)          balcony  rect, against
//   item       at, rect (sides kept, turned by rot), points, rot, numeric facing
//   lamp       at, points, out, aim          motion, leaks, power  at, facing          hidden runs  path
//   roof       rect, ridge, low, against, chimney {at, size}, dormers and windows {side, at}, posts
// Nothing else on a floor holds one: openings, finish bands, electrical points and hidden runs in a wall are
// measured along their wall, and curved walls keep their `bulge` (+ left of from to to).
import { angle, at, axis, box, odd, side, type Frame } from './rigid.ts';
import type { P2, Rect } from './spec.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPt = (p: unknown): p is number[] => Array.isArray(p) && num(p[0]) && num(p[1]);
const isRect = (r: unknown): r is number[] => Array.isArray(r) && r.length === 4 && r.every(num);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

/** `at`, `rect`, `rects`, `points`, `path` of one entry. */
function places(e: any, f: Frame): void {
  if (!isObj(e)) return;
  if (isPt(e.at)) e.at = at(f, e.at);
  if (isRect(e.rect)) e.rect = box(f, e.rect);
  if (Array.isArray(e.rects)) e.rects = e.rects.map((r: unknown) => (isRect(r) ? box(f, r) : r));
  for (const k of ['points', 'path']) if (Array.isArray(e[k]) && e[k].every(isPt)) e[k] = e[k].map((p: number[]) => at(f, p));
}

function wall(w: any, f: Frame): any {
  if (Array.isArray(w)) return [...at(f, w.slice(0, 2)), ...at(f, w.slice(2, 4)), ...w.slice(4)];
  if (!isObj(w)) return w;
  const [a, b] = [w.from, w.to];
  const straight = isPt(a) && isPt(b) && !num(w.bulge) ? (Math.abs(a[1]! - b[1]!) < 1e-6 ? 'h' : Math.abs(a[0]! - b[0]!) < 1e-6 ? 'v' : null) : null;
  if (isPt(a)) w.from = at(f, a);
  if (isPt(b)) w.to = at(f, b);
  if (w.out !== undefined) w.out = side(f, w.out);
  if (isObj(w.finish)) w.finish = Object.fromEntries(Object.entries(w.finish).map(([k, v]) => [side(f, k), v]));
  // a door in a straight wall along x or y that says no side opens n or e: written out when the turn changes that
  if (straight && f.q) for (const o of list(w.openings)) {
    if (!isObj(o) || o.type !== 'door' || o.leaf === false) continue;
    const given = isObj(o.door) ? o.door.opens : undefined;
    const now = side(f, given ?? (straight === 'h' ? 'n' : 'e'));
    const implied = (straight === 'h') !== odd(f) ? 'n' : 'e';
    if (given !== undefined || now !== implied) o.door = { ...(isObj(o.door) ? o.door : {}), opens: now };
  }
  return w;
}

/** A thing on a floor. false: it has no position of its own to move (an imported model at its file's coordinates). */
function item(e: any, f: Frame): boolean {
  if (!isObj(e)) return true;
  if (e.type === 'import' && !isPt(e.at)) return false;
  const turns = isPt(e.at) || isRect(e.rect);
  if (isRect(e.rect) && !isPt(e.at)) {
    // a rect keeps its sides and turns by `rot`, so what has a front keeps it
    const [x0, y0, x1, y1] = e.rect, w = Math.abs(x1 - x0), d = Math.abs(y1 - y0);
    const [cx, cy] = at(f, [(x0 + x1) / 2, (y0 + y1) / 2]);
    e.rect = [r6(cx! - w / 2), r6(cy! - d / 2), r6(cx! + w / 2), r6(cy! + d / 2)];
    if (isPt(e.points)) e.points = at(f, e.points);
  } else places(e, f);
  if (turns && f.q) turnKey(e, 'rot', f);
  if (num(e.facing)) e.facing = angle(f, e.facing);
  return true;
}
function turnKey(e: Record<string, any>, k: string, f: Frame): void {
  if (!f.q) return;
  const v = angle(f, Number(e[k] ?? 0));
  if (v === 0) delete e[k]; else e[k] = v;
}

function lamp(e: any, f: Frame): void {
  if (!isObj(e)) return;
  places(e, f);
  if (f.q && (e.out !== undefined || ['wall', 'lantern', 'candles'].includes(e.kind))) {
    const now = side(f, e.out ?? 's');
    if (now === 's') delete e.out; else e.out = now;
  }
  if (isPt(e.aim)) e.aim = at({ q: f.q, k: [0, 0] }, e.aim);       // a direction, not a place
  if (num(e.facing)) e.facing = angle(f, e.facing);
}

function ceiling(c: any, f: Frame): void {
  if (!isObj(c)) return;
  if (Array.isArray(c.flat)) c.flat = c.flat.map((r: unknown) => (isRect(r) ? box(f, r) : r));
  if (!num(c.from) && !num(c.to) && c.across === undefined) return;
  const was: 'x' | 'y' = c.across === 'x' ? 'x' : 'y', now = axis(f, was);
  const move = (u: number) => at(f, was === 'x' ? [u, 0] : [0, u])[now === 'x' ? 0 : 1]!;
  const ends = [num(c.from) ? move(c.from) : undefined, num(c.to) ? move(c.to) : undefined];
  if (ends[0] !== undefined && ends[1] !== undefined && ends[0] > ends[1]) ends.reverse();
  if (ends[0] !== undefined) c.from = ends[0];
  if (ends[1] !== undefined) c.to = ends[1];
  if (now !== was || c.across !== undefined) c.across = now;
}

/** The plan dimensions' settings: keys that name a side or a room's width or depth, and places across a chain. */
function dimensions(d: any, f: Frame): void {
  if (!isObj(d)) return;
  const axisOf = (pts: number[][]): 'x' | 'y' => {
    const xs = pts.map((p) => p[0]!), ys = pts.map((p) => p[1]!);
    return Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 'x' : 'y';
  };
  const chains = new Map<string, 'x' | 'y'>(list(d.chains).filter((c) => isObj(c) && list(c.points).every(isPt))
    .map((c, i) => [String(c.key ?? `manual:${i + 1}`), axisOf(c.points)]));
  const key = (k: string): string => {
    const s = /^(ext|overall):([nsew])$/.exec(k);
    if (s) return `${s[1]}:${side(f, s[2])}`;
    const r = /^(room:.+):([wd])$/.exec(k);
    return r && odd(f) ? `${r[1]}:${r[2] === 'w' ? 'd' : 'w'}` : k;
  };
  /** The axis an inside chain runs along (its `at` is across it). */
  const along = (k: string): 'x' | 'y' | null => (/^room:.+:w$/.test(k) ? 'x' : /^room:.+:d$/.test(k) ? 'y' : chains.get(k) ?? null);
  // `offset` on an inside chain is added to `at`: it changes sign when the direction across turns round
  const flips = (a: 'x' | 'y') => { const [dx, dy] = at({ q: f.q, k: [0, 0] }, a === 'x' ? [0, 1] : [1, 0]); return dx! + dy! < 0; };
  const across = (a: 'x' | 'y', v: number) => at(f, a === 'x' ? [0, v] : [v, 0])[axis(f, a) === 'x' ? 1 : 0]!;
  if (Array.isArray(d.hide)) d.hide = d.hide.map((k: unknown) => key(String(k)));
  if (isObj(d.adjust)) d.adjust = Object.fromEntries(Object.entries(d.adjust).map(([k, a]) => {
    const along_ = along(k);
    if (isObj(a) && along_) {
      if (num(a.at)) a.at = across(along_, a.at);
      if (num(a.offset) && flips(along_)) a.offset = -a.offset;
    }
    return [key(k), a];
  }));
  for (const [i, c] of list(d.chains).entries()) {
    if (!isObj(c)) continue;
    const a = chains.get(String(c.key ?? `manual:${i + 1}`));
    if (c.side !== undefined) c.side = side(f, c.side);
    else if (num(c.offset) && a && flips(a)) c.offset = -c.offset;
    places(c, f);
  }
}

function block(b: any, f: Frame): void {
  if (!isObj(b)) return;
  const old = isRect(b.rect) ? box({ q: 0, k: [0, 0] }, b.rect) : null;
  places(b, f);
  for (const c of list(b.cuts)) {
    if (!isObj(c)) continue;
    if (typeof c.side === 'string') c.side = side(f, c.side);      // 'top' is no side
    // a rect's sides and top are counted from its south-west corner, which is another corner after a turn
    if (old && typeof c.side === 'number') c.side = (c.side + f.q) % 4;
    if (old && c.side === 'top' && isPt(c.at) && isPt(c.size)) {
      const foot = box(f, [old[0] + c.at[0]!, old[1] + c.at[1]!, old[0] + c.at[0]! + c.size[0]!, old[1] + c.at[1]! + c.size[1]!]);
      c.at = [r6(foot[0] - b.rect[0]), r6(foot[1] - b.rect[1])];
      c.size = [r6(foot[2] - foot[0]), r6(foot[3] - foot[1])];
    }
  }
}

/** Moves a raw floor entry. Returns what could not move, as "furniture[2]". */
export function shiftFloor(fl: Record<string, any>, f: Frame, dz: number): string[] {
  const stayed: string[] = [];
  if (dz) fl.z = r6(Number(fl.z ?? 0) + dz);
  if (Array.isArray(fl.walls)) fl.walls = fl.walls.map((w: unknown) => wall(w, f));
  for (const k of ['rooms', 'voids', 'buildup_zones', 'hidden', 'plan_dimensions'] as const) for (const e of list(fl[k])) {
    places(e, f);
    if (k === 'plan_dimensions') for (const end of ['a', 'b']) if (isPt(e?.[end])) e[end] = at(f, e[end]);
  }
  for (const s of list(fl.stairs)) {
    if (!isObj(s)) continue;
    places(s, f);
    const up = side(f, s.up ?? 'n');
    if (s.up !== undefined || up !== 'n') s.up = up;
  }
  for (const b of list(fl.blocks)) block(b, f);
  for (const c of list(fl.chimneys)) if (isObj(c)) {
    places(c, f);
    if (odd(f) && isPt(c.size)) c.size = [c.size[1], c.size[0]];
    for (const o of list(c.openings)) if (isObj(o)) o.side = side(f, o.side);
  }
  for (const b of list(fl.balconies)) if (isObj(b)) { places(b, f); b.against = side(f, b.against); }
  for (const k of ['furniture', 'devices'] as const) list(fl[k]).forEach((e, i) => { if (!item(e, f)) stayed.push(`${k}[${i}]`); });
  for (const e of list(fl.lamps)) lamp(e, f);
  for (const k of ['motion', 'leaks', 'power'] as const) for (const e of list(fl[k])) {
    places(e, f);
    if (num(e?.facing)) e.facing = angle(f, e.facing);
  }
  ceiling(fl.ceiling, f);
  if (isObj(fl.underlay)) {
    if (isPt(fl.underlay.at) || fl.underlay.at === undefined) fl.underlay.at = at(f, fl.underlay.at ?? [0, 0]);
    turnKey(fl.underlay, 'rot', f);
  }
  dimensions(fl.dimensions, f);
  return stayed;
}

/** Moves a raw roof. `covers`: the walls' box of its floor before the move, for a roof without a rect of its own. */
export function shiftRoof(r: Record<string, any>, f: Frame, covers: Rect | null): void {
  const over: Rect | null = isRect(r.rect) ? (r.rect as Rect) : covers;
  if (isRect(r.rect)) r.rect = box(f, r.rect);
  // the ridge runs along the longer side when not written: write it when that would no longer give the turned roof
  if (f.q && (r.type ?? 'gable') !== 'flat') {
    const implied = (b: readonly number[]) => (Math.abs(b[2]! - b[0]!) >= Math.abs(b[3]! - b[1]!) - 1e-6 ? 'x' : 'y');
    if (r.ridge === 'x' || r.ridge === 'y') r.ridge = axis(f, r.ridge);
    else if (over) { const want = axis(f, implied(over)); if (implied(box(f, over)) !== want) r.ridge = want; }
  }
  if (f.q && (r.low !== undefined && r.low !== null || r.type === 'shed')) {
    const now = side(f, r.low ?? 's');
    if (r.low !== undefined || now !== 's') r.low = now;
  }
  if (Array.isArray(r.against)) r.against = r.against.map((s: unknown) => side(f, s));
  else if (typeof r.against === 'string') r.against = side(f, r.against);
  if (isObj(r.chimney)) {
    if (isPt(r.chimney.at)) r.chimney.at = at(f, r.chimney.at);
    if (odd(f) && isPt(r.chimney.size)) r.chimney.size = [r.chimney.size[1], r.chimney.size[0]];
    else if (odd(f) && !r.chimney.size) { /* the default is square */ }
  }
  for (const k of ['dormers', 'windows', 'solar'] as const) for (const d of list(r[k])) {
    if (!isObj(d)) continue;
    const was = d.side, now = side(f, was);
    // `at` is the coordinate along the ridge: x on a slope facing n or s, y on one facing e or w
    if (num(d.at)) d.at = at(f, was === 'n' || was === 's' ? [d.at, 0] : [0, d.at])[now === 'n' || now === 's' ? 0 : 1]!;
    d.side = now;
  }
  if (Array.isArray(r.posts)) r.posts = r.posts.map((p: unknown) => (isPt(p) ? at(f, p) : p));
  else if (isObj(r.posts) && Array.isArray(r.posts.at)) r.posts.at = r.posts.at.map((p: unknown) => (isPt(p) ? at(f, p as P2) : p));
}
