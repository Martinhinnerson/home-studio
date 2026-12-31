// How each kind of room is furnished (#977): the ways to start (where the sofa, table, bed or desk stands) and what comes
// round it, in the order a person would carry it in: the main pieces, then rug, lamps, plants and small things. Distances
// are those of the skill furnish-and-style-rooms, from a study of lived-in homes. Every place is asked of the room (site.ts).
import { frontOf, rotFacing, WALK } from './site.ts';
import type { P2 } from '../spec.ts';
import type { Body } from '../../geom/clearance.ts';
import { polyDistance, rotatedRect } from '../../geom/clearance.ts';
import { add, alongFace, blank, dist, dot, Layout, local, ray, strip, sub, turn, type Piece, type Spot } from './layout.ts';
import type { Face } from './site.ts';

export const FURNISH_KINDS = ['living', 'dining', 'bedroom', 'child', 'office', 'hall'] as const;
export type FurnishKind = (typeof FURNISH_KINDS)[number];
/** What sets one layout apart, for words of the reader's own. */
export type SchemeId = 'around' | 'sofa-facing' | 'sofa-corner' | 'sofa-chaise' | 'two-sofas' | 'sofa-side' | 'table-along' | 'table-across' | 'table-round' | 'table-bench' | 'bed-wall' | 'bed-window' | 'bed-single'
  | 'child-bed' | 'child-loft' | 'child-play' | 'desk-window' | 'desk-wall' | 'desk-room' | 'hall-bench' | 'hall-cabinet' | 'hall-wardrobe' | 'hall-console';
export interface Plan { id: SchemeId; rank: number; /** where the main piece stands, for telling two layouts apart */ at: P2; rot: number; run: (l: Layout) => boolean }
export interface Wishes { dining?: boolean }

const near = (v: number, want: number, k = 1) => -Math.abs(v - want) * k;
const closed = (l: Layout, f: Face, along: number, w: number) => (l.overRadiator(f, along, w) ? -99 : 0);
const blind = (f: Face, along: number, w: number, h: number) => f.windows.some((q) => q.from < along + w / 2 && q.to > along - w / 2 && h > q.sill);
/** Points for standing in a corner rather than in the middle of nowhere. */
const cornered = (ends: [number, number]) => (Math.min(...ends) < 0.12 ? 0.5 : Math.min(...ends) < 0.6 ? -0.25 : 0);

// ---- what comes in every room -----------------------------------------------------------------------------------------------

function pictures(l: Layout, over?: Body): void {
  if (l.has('pictures')) return;
  const p = l.piece('pictures'), base = over ? Math.max(1.15, over.z1 + 0.18) : 1.15;
  if (base + 0.7 > l.site.floor.height - 0.1) return;
  const low = l.site.bodies().filter((b) => b.z1 < 1.1 && b.z1 > 0.4 && b.z0 < 0.05 && Math.max(b.size[0], b.size[1]) > 0.75);
  l.best(p, l.alongWalls(p, ({ at, face }) => {
    const under = (b: Body) => dist(b.at, at) < Math.min(b.size[1], b.size[0]) / 2 + 0.3 || (Math.abs(alongFace(face, b.at) - alongFace(face, at)) < 0.05 && dot(sub(b.at, at), face.n) < b.size[1] / 2 + 0.3);
    if (over) return under(over) ? 1 : -99;
    return low.some(under) ? 1 : l.site.toDoor(at) < 0.9 ? -1 : -0.2 - 0.1 * dist(at, l.site.centre);
  }, { hung: true, z: base }), { z: base, value: 0.4, way: false, quiet: true });
}
function plants(l: Layout, many: number): void {
  if (l.has('plant')) return;
  const usual = l.piece('plant'), sizes = [usual, l.piece('plant', 'plant-snake')];
  for (let n = 0; n < many; n++) {
    let put: Body | null = null;
    for (const p of n ? sizes.slice(1) : sizes) {
      const spots: Spot[] = l.alongWalls(p, ({ at, ends }) => {
        const d = l.site.toWindow(at), others = l.of('plant').some((b) => dist(b.at, at) < 1.6);
        return others ? -99 : (Math.min(...ends) < 0.1 ? 0.7 : 0) - 0.35 * d - (l.site.toDoor(at) < 0.95 ? 1.5 : 0);
      }, { gap: 0.06 });
      put = l.best(p, spots, { value: n ? 0.2 : 0.5, quiet: true, least: -2.4 });
      if (put) break;
    }
    if (!put) { if (!n) l.miss('plant'); return; }
  }
}
function ceilingLamp(l: Layout, at: P2): void { if (!l.ceilingLit && !l.lamps.length) l.lamps.push({ kind: 'ceiling', at }); }
function lampOn(l: Layout, host: Body, x = 0, y = 0): Body | null { return l.onTop(l.piece('table_lamp'), host, x, y, { value: 0.25 }); }
/** Low storage dressed: a lamp at one end, books and candles, a small plant. */
function dress(l: Layout, host: Body, o: { lamp?: boolean } = {}): void {
  const w = host.size[0];
  if (o.lamp !== false && w > 0.7) lampOn(l, host, -w / 2 + 0.24, 0);
  if (w > 1.1) l.onTop(l.piece('books'), host, w / 2 - 0.45, 0, { value: 0.15 });
  l.onTop(l.piece('small_plant'), host, w > 1.1 ? w / 2 - 0.95 : w > 0.6 ? w / 2 - 0.18 : 0, 0, { value: 0.1 });
}
/** Books, a plant and a box or two on the shelves of an open bookcase, so that it does not stand empty. */
function fillShelves(l: Layout, host: Body): void {
  const model = String(l.placed.find((p) => p.body === host)?.piece.model ?? ''), w = host.size[0], h = host.size[2];
  const n = /cube-shelf-2x4|cube-shelf-4$/.test(model) ? 4 : /cube-shelf-(2x2)/.test(model) ? 2 : /cube-shelf-4x4/.test(model) ? 4 : /bookcase-(wide|narrow)/.test(model) ? 6 : /shelf-tall-black/.test(model) ? 5 : 0;
  if (!n) return;
  const cols = /2x|4x4/.test(model) ? 2 : 1, open = /cube/.test(model) ? h / n : (h - 0.08) / n;
  for (let row = 1; row < n; row++) for (let c = 0; c < cols; c++) {
    if ((row * 2 + c) % 5 === 3) continue;                      // here and there a shelf left free
    const x = (cols === 1 ? ((row % 3) - 1) * Math.max(0, w / 2 - 0.22) * 0.7 : (c - 0.5) * w / 2), z = (/cube/.test(model) ? 0.02 : 0.085) + row * open;
    const size: [number, number, number] = [Math.min(0.34, w / cols - 0.1), 0.17, Math.min(0.24, open - 0.06)];
    if ((row + c) % 4 === 2) l.put(l.piece('small_plant', undefined, [0.11, 0.12, Math.min(0.26, open - 0.05)]), local(host.at, host.rot, x, 0), host.rot, { on: [host], z, value: 0.02 });
    else l.put(l.piece('books', 'books', size), local(host.at, host.rot, x, 0), host.rot, { on: [host], z, value: 0.04 });
  }
}
function bookcases(l: Layout, many: number, away?: P2): void {
  if (l.has('bookcase')) return;
  const p = l.piece('bookcase', l.style.models.bookcase === 'bookcase-top' ? 'bookcase-wide' : l.style.models.bookcase === 'shelf-tall-black' ? 'shelving-steel' : undefined);
  const first = l.best(p, l.alongWalls(p, ({ at, face, along, ends }) => closed(l, face, along, p.size[0]) + (blind(face, along, p.size[0], p.size[2]) ? -99 : 0) + cornered(ends) - (l.site.toDoor(at) < 1 ? 0.6 : 0) - (away ? 0.6 * Math.max(0, 1.6 - dist(at, away)) : 0) + 0.15 * Math.min(3, l.site.toWindow(at))), { value: 0.6, front: 0.5 });
  if (!first) return;
  fillShelves(l, first);
  for (let n = 1, last = first; n < many; n++) for (const side of [1, -1]) {
    const b = l.put(p, local(last.at, last.rot, side * (p.size[0] + 0.005), 0), last.rot, { value: 0.3, front: 0.5 });
    if (b) { fillShelves(l, b); last = b; break; }
  }
}
/** A rug centred at `at`, its long side along the width of what it belongs to; the largest of the sizes that lies free. */
function rug(l: Layout, at: P2, rot: number, sizes: [number, number][], model?: string, off: readonly Body[] = []): Body | null {
  if (l.has('rug')) return null;
  for (const [long, short] of sizes) {
    const base = l.piece('rug', model), round = /round/.test(base.model ?? ''), p = l.piece('rug', model, round ? [Math.min(long, short) * 1.1, Math.min(long, short) * 1.1, 0.014] : [short, long, 0.014]);
    for (const [x, y] of [[0, 0], [0, 0.15], [0, -0.15], [0.2, 0], [-0.2, 0], [0.35, 0], [-0.35, 0]] as const) {
      const m = l.mark(), b = l.put(p, local(at, rot, x, y), rot + (round ? 0 : 90), { value: 0.8 });
      if (b && !off.some((o) => l.site.meets(b, o))) return b;
      l.rewind(m);
    }
  }
  l.miss('rug');
  return null;
}

// ---- living -------------------------------------------------------------------------------------------------------------------

interface Focus { at: P2; n: P2; tv?: Body; fire?: boolean; score: number }
/** What the sofa turns to: the TV or fire that is there, else where a TV would go. */
function focuses(l: Layout): Focus[] {
  const tv = l.have.get('tv')?.[0], fire = l.have.get('fireplace')?.[0], out: Focus[] = [];
  const of = (b: Body): Focus => ({ at: b.at, n: frontOf(b.rot), score: 9 });
  if (tv) return [{ ...of(tv), tv }];
  if (fire) out.push({ ...of(fire), fire: true });
  const p = l.piece('tv_bench', 'tv-bench'), sockets = (l.site.floor.electrical ?? []).filter((e) => e.type === 'tv' || (e.type === 'data' && /tv/i.test(e.name ?? '')) || (e.type === 'outlet' && /\btv\b/i.test(e.name ?? '')));
  const found: Focus[] = [];
  for (const f of l.site.faces) for (const [a, b] of blank(f, 0.4, 1.3)) {
    if (b - a < p.size[0] + 0.1) continue;
    const mid = add(f.a, f.t, (a + b) / 2), socket = sockets.find((e) => { const u = alongFace(f, [e.at[0], e.at[1]]); return Math.abs(dot(sub([e.at[0], e.at[1]], f.a), f.n)) < 0.2 && u > a && u < b; });
    const u = socket ? Math.max(a + p.size[0] / 2 + 0.03, Math.min(b - p.size[0] / 2 - 0.03, alongFace(f, [socket.at[0], socket.at[1]]))) : (a + b) / 2, at = add(add(f.a, f.t, u), f.n, 0.03 + p.size[1] / 2);
    const m = l.mark(), ok = l.put(p, at, f.rot, { way: 'any' });
    l.rewind(m);
    if (!ok) continue;
    const back = ray(l.site, add(mid, f.n, 0.6), f.n) + 0.6, glare = l.site.windows.some((w) => dot(sub(w.at, mid), f.n) > back - 0.4);
    found.push({ at: add(add(f.a, f.t, u), f.n, 0.05), n: f.n, score: (socket ? 2 : 0) - (glare ? 0.4 : 0) + near(Math.min(back, 6), 4.2, 0.35) + Math.min(b - a, 3) * 0.1 });
  }
  return [...out, ...found.sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1]).slice(0, 3)];
}

interface Seat { id: SchemeId; piece: Piece; at: P2; rot: number; score: number; focus: Focus }
function sofaSpots(l: Layout, f: Focus): Seat[] {
  const s = l.site, st = l.style.models.sofa ?? '', out: Seat[] = [], n = f.n, t: P2 = [-n[1], n[0]], deep = ray(s, add(f.at, n, 0.5), n) + 0.5;
  const three = l.piece('sofa', st === 'sofa-2-seat' && s.area < 18 ? 'sofa-2-seat' : 'sofa-3-seat'), corner = l.piece('sofa', 'sofa-corner'), chaise = l.piece('sofa', 'sofa-chaise'), two = l.piece('sofa', 'sofa-2-seat');
  const favour = (id: string) => (st === id || (id === 'sofa-corner' && st === 'sofa-module-corner') ? 0.5 : 0);
  const push = (id: SchemeId, piece: Piece, at: P2, rot: number, score: number) => out.push({ id, piece, at, rot, score, focus: f });
  /** How far behind the back there is a wall, and what that is worth: against it, or room to walk behind. */
  const behind = (at: P2, d: number) => { const g = ray(s, add(at, n, d / 2), n); return g < 0.35 ? 0.8 : g < WALK + 0.05 ? -2 : 0.1; };
  const curtain = l.curtains && s.windows.some((w) => dot(sub(w.at, f.at), n) > deep - 0.4) ? 0.14 : 0.03;
  for (const [id, piece] of [['sofa-facing', three], ['two-sofas', three], ['sofa-chaise', chaise]] as const) {
    const d = piece.size[1], w = piece.size[0], wall = deep - d / 2 - curtain;
    for (const D of new Set([wall, wall - 0.12, ...[2.5, 2.7, 2.9, 3.1, 3.3, 3.5].filter((x) => x < wall - 0.2)])) for (const lat of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8]) {
      const at = add(add(f.at, n, D), t, lat), view = D + d / 2 - 0.55;
      if (view < 1.7) continue;
      push(id, piece, at, rotFacing([-n[0], -n[1]]), near(Math.min(view, 5), 3, view > 3.6 ? 0.9 : 0.6) + behind(at, d) - Math.abs(lat) * 0.7 + favour(piece.model!.slice(4)) + (id === 'two-sofas' && w > 2 ? -0.1 : 0));
    }
  }
  // an L: its one arm looks at the TV, the other goes along a side wall or marks the edge of the group
  for (const rot of [rotFacing([-n[0], -n[1]]), rotFacing([-n[0], -n[1]]) + 90]) {
    const w = corner.size[0], arm = Math.abs(turn(rot - rotFacing([-n[0], -n[1]]))) < 1 ? 1 : -1, wall = deep - w / 2 - curtain;   // arm: on which side, along `t`, the return stands
    for (const D of new Set([wall, ...[2.3, 2.5, 2.7, 2.9].filter((x) => x < wall - 0.2)])) {
      const mid = add(f.at, n, D), side = ray(s, mid, [t[0] * arm, t[1] * arm]);
      for (const lat of new Set([side - w / 2 - 0.03, side - w / 2 - 0.14, 0.45, 0.2, 0.7])) {
        const at = add(mid, t, arm * lat), view = D + 0.55, snug = Math.abs(lat - (side - w / 2 - 0.03)) < 0.12;
        push('sofa-corner', corner, at, rot, near(view, 3.1, 0.7) + behind(at, w) + (snug ? 0.6 : 0) - Math.abs(lat - 0.45) * 0.5 + favour('sofa-corner'));
      }
    }
  }
  // at a right angle to the TV, along a side wall: for a room too shallow, or people who talk more than they watch
  for (const k of [1, -1]) for (const D of [1.7, 2, 2.3, 2.6]) {
    const mid = add(f.at, n, D), side = ray(s, mid, [t[0] * k, t[1] * k]), piece = side > 1.9 || s.area > 14 ? three : two;
    for (const lat of new Set([side - piece.size[1] / 2 - 0.03, side - piece.size[1] / 2 - 0.14, 1.7])) if (lat > 1.1 && lat < 3)
      push('sofa-side', piece, add(mid, t, k * lat), rotFacing([-t[0] * k, -t[1] * k]), -0.6 + near(D, 2, 0.4) + (side - lat < 0.7 ? 0.5 : -0.4) - Math.max(0, lat - 2) * 0.6);
  }
  return out;
}

const tableSpot = (sofa: Body, t: Piece): { at: P2; rot: number } => {
  const m = sofaKind(sofa), [w, d] = sofa.size;
  if (m === 'corner') return { at: local(sofa.at, sofa.rot, -w / 2 + 1 + 0.38 + t.size[0] / 2, -d / 2 + 1 + 0.38 + t.size[1] / 2), rot: sofa.rot };
  if (m === 'chaise') return { at: local(sofa.at, sofa.rot, -w / 2 + 1.1 + 0.3 + t.size[0] / 2, -d / 2 + 0.99 + 0.38 + t.size[1] / 2), rot: sofa.rot };
  return { at: local(sofa.at, sofa.rot, 0, d / 2 + 0.4 + t.size[1] / 2), rot: sofa.rot };
};
const sofaKind = (b: Body) => (b.size[1] > 1.9 ? 'corner' : b.size[1] > 1.3 ? 'chaise' : 'straight');

function livingRoom(l: Layout, sofa: Body, f: Focus | null, id: SchemeId, wish: Wishes): void {
  const s = l.site, u = frontOf(sofa.rot);
  // the table before it, and between it and the TV nothing tall
  if (f) {
    const mid: P2 = [(f.at[0] + sofa.at[0]) / 2, (f.at[1] + sofa.at[1]) / 2], long = dist(f.at, sofa.at) - 1.1;
    if (long > 0.3 && id !== 'sofa-side') s.zone(rotatedRect(mid, 1.1, long, rotFacing(sub(f.at, sofa.at))), 2, 'clearance', { over: 0.6 });
  }
  let table: Body | null = l.of('coffee_table')[0] ?? null;
  if (!table) {
    for (const p of [l.piece('coffee_table'), l.piece('coffee_table', 'coffee-table-round', [0.75, 0.75, 0.42]), l.piece('coffee_table', undefined, [0.9, 0.5, 0.43])]) {
      const a = tableSpot(sofa, p);
      table = l.best(p, [0, 0.2, -0.2, 0.4, -0.4].map((x) => ({ at: local(a.at, a.rot, x, 0), rot: a.rot, score: -Math.abs(x) })), { value: 1, quiet: true });
      if (table) break;
    }
    if (!table) l.miss('coffee_table');
  }
  const heart: P2 = table ? table.at : add(sofa.at, u, sofa.size[1] / 2 + 0.7);
  if (id === 'two-sofas') {
    const p = l.piece('sofa', 'sofa-2-seat'), t: P2 = [-u[1], u[0]];
    const spots: Spot[] = [1, -1].flatMap((k) => [1.35, 1.5, 1.7].flatMap((r) => [0, 0.25, -0.2].map((y) => ({ at: add(add(heart, t, k * r), u, y), rot: rotFacing([-t[0] * k, -t[1] * k]), score: 1 - (r - 1.35) - Math.abs(y) * 0.5 - (s.toDoor(add(heart, t, k * r)) < 1.3 ? 0.6 : 0) }))));
    if (!l.best(p, spots, { value: 1.6, way: 'front' })) l.score -= 3;
  }
  // dining in the same room comes before the rest: it needs the most floor
  if (wish.dining && !l.has('dining_table')) { const b = diningGroup(l, ['table-along', 'table-across', 'table-round'], heart); if (b) diningDress(l, b); }

  if (!l.has('armchair') && !(id === 'two-sofas' && s.area < 22)) {
    const p = l.piece('armchair'), many = (s.area > 24 && id === 'sofa-facing') ? 2 : 1;
    for (let k = 0; k < many; k++) {
      const spots: Spot[] = [];
      for (const deg of [90, 75, 60, 45, 30, 105, -90, -75, -60, -45, -30, -105]) for (const r of [1.2, 1.35, 1.5, 1.7]) {
        const a = (Math.atan2(u[1], u[0]) * 180 / Math.PI + deg) * Math.PI / 180, dir: P2 = [Math.cos(a), Math.sin(a)], at = add(heart, dir, r);
        spots.push({ at, rot: Math.round(rotFacing([-dir[0], -dir[1]]) / 5) * 5, score: (l.of('dining_chair').some((c) => dist(c.at, at) < 1.1) ? -99 : 1) - Math.abs(Math.abs(deg) - 70) * 0.006 - (r - 1.2) * 0.8 - 0.12 * Math.min(3, s.toWindow(at)) - (s.toDoor(at) < 1.1 ? 0.6 : 0) - (f ? 0.8 * Math.max(0, 1.3 - dist(at, f.at)) : 0) });
      }
      const b = l.best(p, spots, { value: k ? 0.6 : 1.8, way: 'front', quiet: k > 0 });
      if (!b) break;
    }
  }
  const [w, d] = sofa.size, straight = sofaKind(sofa) === 'straight';
  const depth = straight ? d : 1, big = s.area > 17;
  const inner = straight ? 0 : sofaKind(sofa) === 'corner' ? 0.45 : 0.5;
  rug(l, local(heart, sofa.rot, inner ? -0.1 : 0, -0.18), sofa.rot, big ? [[2.9, 2], [2.4, 1.7], [2, 1.4]] : [[2.4, 1.7], [2, 1.4], [1.7, 1.2]], undefined, [...l.of('dining_table'), ...l.of('dining_chair')]);

  // a floor lamp at the sofa's end or by the armchair, a small table at the other
  const chair = l.of('armchair')[0], y = -d / 2 + 0.3;
  // one for the whole group: a floor lamp that stands by it already is it (#1044)
  if (!l.of('floor_lamp').some((q) => dist(q.at, heart) < 3.5)) {
    const p = l.piece('floor_lamp'), arc = /arc/.test(p.model ?? ''), spots: Spot[] = [];
    // at the group's outer corner, never in the view of the TV or fire from the sofa and what is behind it
    const view = f ? sub(f.at, sofa.at) : null, far = view ? Math.hypot(view[0], view[1]) || 1 : 1;
    const inView = (at: P2) => { if (!view) return 0; const q = sub(at, sofa.at), along = dot(q, view) / far; return along > d / 2 && along < far ? Math.max(0, 1.6 - Math.abs(q[0] * view[1] - q[1] * view[0]) / far) : 0; };
    const spot = (at: P2, rot: number, bonus: number) => spots.push({ at, rot, score: bonus - 0.15 * Math.min(3, s.toOutlet(at)) - (s.toDoor(at) < 0.9 ? 0.7 : 0) - 0.6 * inView(at) });
    for (const k of [1, -1]) for (const g of [0.05, 0.15, 0.3]) for (const yy of [y, y + 0.25, y - 0.12]) {
      if (arc) spot(local(sofa.at, sofa.rot, k * (w / 2 + g + 0.2 - p.size[0] / 2), yy), sofa.rot + (k > 0 ? 180 : 0), 0.5);
      else spot(local(sofa.at, sofa.rot, k * (w / 2 + g + p.size[0] / 2), yy), sofa.rot, 0.5);
    }
    if (chair && !arc) for (const k of [1, -1]) for (const yy of [-0.45, -0.25, 0]) spot(local(chair.at, chair.rot, k * (chair.size[0] / 2 + 0.05 + p.size[0] / 2), yy), chair.rot, 0.7);
    if (!l.best(p, spots, { value: 0.6, quiet: true })) {
      const small = l.piece('floor_lamp', 'lamp-reading');
      l.best(small, spots.map((q) => q), { value: 0.5 });
    }
  }
  if (!l.has('side_table')) {
    const p = l.piece('side_table', l.style.models.side_table === 'nest-tables' ? 'side-table-tray' : undefined), g = p.size[0] / 2 + 0.05;
    const spots: Spot[] = [1, -1].flatMap((k) => [-d / 2 + 0.32, -d / 2 + 0.5].map((yy) => ({ at: local(sofa.at, sofa.rot, k * (w / 2 + g), yy), rot: sofa.rot, score: 0.6 })));
    if (chair) for (const k of [1, -1]) spots.push({ at: local(chair.at, chair.rot, k * (chair.size[0] / 2 + g), 0), rot: chair.rot, score: 0.5 });
    const b = l.best(p, spots, { value: 0.4, quiet: true });
    if (b) l.onTop(l.of('floor_lamp').some((q) => dist(q.at, b.at) < 1) ? l.piece('books', 'books', [0.26, 0.2, 0.1]) : l.piece('table_lamp'), b, 0, 0, { value: 0.25 });
  }
  // the sofa itself: cushions and a throw
  if (!l.has('cushions')) {
    if (straight) l.put(l.piece('cushions', undefined, w < 1.9 ? [1.1, 0.318, 0.42] : undefined), local(sofa.at, sofa.rot, w > 2 ? -0.25 : 0, -d / 2 + 0.33), sofa.rot, { on: [sofa], z: 0.45, value: 0.5 });
    else l.put(l.piece('cushions'), local(sofa.at, sofa.rot, sofaKind(sofa) === 'corner' ? 0.35 : 0.2, -d / 2 + 0.33), sofa.rot, { on: [sofa], z: 0.45, value: 0.5 });
  }
  if (!l.has('throw')) l.put(l.piece('throw'), local(sofa.at, sofa.rot, w / 2 - 0.09, -d / 2 + depth * 0.6), sofa.rot + 90, { on: [sofa], z: 0.33, value: 0.3 });
  for (const b of l.of('sofa').slice(1)) l.put(l.piece('cushions', undefined, [1.1, 0.318, 0.42]), local(b.at, b.rot, 0, -b.size[1] / 2 + 0.33), b.rot, { on: [b], z: 0.45, value: 0.2 });
  if (table && l.placed.some((p) => p.body === table)) {
    l.onTop(l.piece('books'), table, -table.size[0] * 0.12, 0.02, { value: 0.3 });
    if (table.size[0] > 1) l.onTop(l.piece('small_plant'), table, table.size[0] * 0.32, -0.05, { value: 0.1 });
  }
  const bench = l.placed.find((p) => p.piece.slot === 'tv_bench')?.body;
  if (bench) { l.onTop(l.piece('small_plant'), bench, bench.size[0] / 2 - 0.14, 0, { value: 0.15 }); l.onTop(l.piece('books', 'books', [0.28, 0.2, 0.12]), bench, -bench.size[0] / 2 + 0.2, 0, { value: 0.1 }); }
  bookcases(l, s.area > 20 ? 2 : 1, f?.at);
  if (ray(s, sofa.at, [-u[0], -u[1]]) < d / 2 + 0.3) pictures(l, sofa);
  pictures(l);
  plants(l, s.area > 16 ? 2 : 1);
  ceilingLamp(l, s.area > 26 ? heart : s.centre);
}

/** The bench under the TV (and a TV, where there is none). */
function screen(l: Layout, f: Focus): boolean {
  if (f.fire) return true;
  if (f.tv) {
    if (l.has('tv_bench') || f.tv.z0 < 0.42) return true;
    for (const w of [1.8, 1.4]) {
      const p = l.piece('tv_bench', 'tv-bench', w === 1.8 ? undefined : [w, 0.42, 0.42]);
      const b = l.best(p, l.alongWalls(p, ({ at, face }) => (dot(face.n, f.n) > 0.95 && dot(sub(at, f.at), f.n) < 0.7 && dot(sub(at, f.at), f.n) > -0.3 ? 1 - Math.abs(dot(sub(at, f.at), face.t)) * 4 : -99)).filter((q) => q.score > -0.2), { value: 0.8, quiet: true });
      if (b) return true;
    }
    l.miss('tv_bench');
    return true;
  }
  const p = l.piece('tv_bench', 'tv-bench'), rot = rotFacing(f.n), b = l.put(p, add(f.at, f.n, p.size[1] / 2 - 0.02), rot, { value: 0.8, way: 'any' });
  if (!b) return false;
  l.put(l.piece('tv'), local(b.at, b.rot, 0, -0.05), rot, { on: [b], z: b.z1, value: 0.6 });
  return true;
}

function living(l: Layout, wish: Wishes): Plan[] {
  const here = l.have.get('sofa')?.[0];
  if (here) {      // the sofa that is there stays: what is missing round it
    const f = focuses(l).find((q) => q.tv || q.fire) ?? null;
    return [{ id: 'around', rank: 0, at: here.at, rot: here.rot, run: (x) => { if (f) screen(x, f); livingRoom(x, here, f, 'around', wish); return true; } }];
  }
  const out: Plan[] = [];
  for (const f of focuses(l)) {
    const m = l.mark();
    if (!screen(l, f)) { l.rewind(m); continue; }
    const seats = sofaSpots(l, f), count = new Map<SchemeId, number>();
    for (const q of seats.sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1])) {
      const n = count.get(q.id) ?? 0;
      if (n >= 3) continue;
      if (out.some((o) => o.id === q.id && dist(o.at, q.at) < 0.3)) continue;
      const k = l.mark(), ok = l.put(q.piece, q.at, q.rot, { way: 'front' });
      l.rewind(k);
      if (!ok) continue;
      count.set(q.id, n + 1);
      out.push({ id: q.id, rank: q.score + Math.min(2, f.score) * 0.4, at: q.at, rot: q.rot, run: (x) => {
        if (!screen(x, f)) return false;
        const b = x.put(q.piece, q.at, q.rot, { way: 'front', value: 3 });
        if (!b) return false;
        livingRoom(x, b, f, q.id, wish);
        return true;
      } });
    }
    l.rewind(m);
  }
  if (out.length) return out;
  // no wall for a TV, or none a sofa can look at from here: the sofa against a wall, looking into the room
  for (const p of [l.piece('sofa', 'sofa-3-seat'), l.piece('sofa', 'sofa-2-seat')]) for (const f of l.site.faces) {
    const spots = l.alongWalls(p, ({ along, face }) => 0.5 - 0.2 * Math.abs(along - face.len / 2) + 0.1 * Math.min(4, ray(l.site, add(face.a, face.t, along), face.n)), { faces: [f] }).sort((a, b) => b.score - a.score);
    const at = spots.find((q) => { const m = l.mark(), ok = l.put(p, q.at, q.rot, { way: 'front' }); l.rewind(m); return ok; });
    if (at && !out.some((o) => dist(o.at, at.at) < 1)) out.push({ id: 'sofa-side', rank: at.score, at: at.at, rot: at.rot, run: (x) => { const b = x.put(p, at.at, at.rot, { way: 'front', value: 3 }); if (!b) return false; livingRoom(x, b, null, 'sofa-side', wish); return true; } });
  }
  return out;
}

// ---- dining -------------------------------------------------------------------------------------------------------------------

interface Table { id: SchemeId; piece: Piece; turned: number; round: boolean; bench?: boolean }
function tables(l: Layout, ids: readonly SchemeId[]): Table[] {
  const st = l.style.models.dining_table ?? 'dining-table-6', long = /round/.test(st) ? 'dining-table-6' : st, [x0, y0, x1, y1] = l.site.geom.bounds, along = x1 - x0 >= y1 - y0 ? 0 : 90, out: Table[] = [];
  const base = l.piece('dining_table', long), sizes: Piece[] = [base, ...(base.size[0] > 1.9 ? [l.piece('dining_table', 'dining-table-6')] : []), l.piece('dining_table', 'dining-table-6', [1.4, 0.8, 0.74])];
  for (const id of ids) {
    if (id === 'table-round') for (const w of [1.2, 1]) out.push({ id, piece: l.piece('dining_table', 'dining-table-round', w === 1.2 ? undefined : [w, w, 0.74]), turned: 0, round: true });
    else for (const piece of sizes) out.push({ id, piece, turned: id === 'table-across' ? along + 90 : along, round: false, bench: id === 'table-bench' });
  }
  return out;
}
/** Chairs round a table that stands there: how many found room. The seats need not all be there, but most. */
function seats(l: Layout, table: Body, t: Table): number {
  const c = l.piece('dining_chair'), [w, d] = table.size, spots: { at: P2; rot: number }[] = [], tuck = c.size[1] / 2 - 0.14;
  if (t.round) { const n = w > 1.1 ? 4 : 3; for (let i = 0; i < n; i++) { const a = 360 / n * i + 45; spots.push({ at: local(table.at, a, 0, w / 2 + tuck), rot: a + 180 }); } }
  else {
    const n = Math.max(1, Math.floor((w - 0.2) / 0.6));
    for (const k of [1, -1]) if (!(t.bench && k === -1)) for (let i = 0; i < n; i++) spots.push({ at: local(table.at, table.rot, (i - (n - 1) / 2) * Math.min(0.66, (w - 0.3) / n), k * (d / 2 + tuck)), rot: table.rot + (k > 0 ? 180 : 0) });
    if (w > 1.7 && l.site.area > 12) for (const k of [1, -1]) spots.push({ at: local(table.at, table.rot, k * (w / 2 + tuck + 0.02), 0), rot: table.rot + (k > 0 ? 90 : -90) });
  }
  let n = 0;
  if (t.bench) { const p = l.piece('bench', 'dining-bench', [Math.min(1.6, w - 0.1), 0.34, 0.45]); if (!l.put(p, local(table.at, table.rot, 0, -(d / 2 + 0.175)), table.rot, { on: [table], value: 0.6, way: false })) return 0; n += 2; }
  for (const q of spots) {
    const m = l.mark(), b = l.put(c, q.at, q.rot, { on: [table], way: false, value: 0.35 });
    if (!b) continue;
    if (!l.site.seatsFree([b], table)) { l.rewind(m); continue; }
    // the floor behind it: 0.75 m from the table's edge
    l.site.zone(rotatedRect(local(b.at, b.rot, 0, -(b.size[1] / 2 + 0.02)), c.size[0], Math.max(0.1, 0.75 - tuck - c.size[1] / 2 + 0.16), b.rot), 0.5, 'clearance', { seat: true, of: table.id });
    n++;
  }
  return n;
}
function diningGroup(l: Layout, ids: readonly SchemeId[], away?: P2, only?: { at: P2; rot: number }): Body | null {
  const s = l.site, lamp = l.have.get('pendant')?.[0]?.at ?? null, kitchen = s.bodies().filter((b) => /^(kitchen|island|kitchen_unit)/.test(b.type));
  const lounge = away ? [...l.of('sofa'), ...l.of('coffee_table'), ...l.of('armchair'), ...l.of('tv_bench')] : [];
  for (const t of tables(l, ids)) {
    const want = t.round ? (t.piece.size[0] > 1.1 ? 4 : 3) : Math.max(2, Math.floor((t.piece.size[0] - 0.2) / 0.6)) * 2;
    const spots = only ? [{ ...only, score: 1 }] : l.grid(0.2, (at) => -(lamp ? 2.2 * dist(at, lamp) : 0) - (kitchen.length ? 0.35 * Math.min(...kitchen.map((k) => dist(k.at, at))) : 0) - 0.3 * s.toWindow(at) - (away ? 0.6 * Math.max(0, 3 - dist(at, away)) : 0.5 * dist(at, s.centre)), () => t.turned);
    if (lamp && !only) spots.push({ at: lamp, rot: t.turned, score: 1 });
    if (!away && !only) spots.push({ at: s.centre, rot: t.turned, score: lamp ? -9 : 0.6 });
    if (t.bench && !only) for (const q of l.alongWalls(t.piece, ({ at, ends }) => 0.6 - 0.3 * s.toWindow(at) - (Math.min(...ends) < 0.5 ? 0.4 : 0), { gap: 0.36 })) spots.push(q);
    let tries = 0;
    for (const q of spots.sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1])) {
      if (tries > 60) break;
      const m = l.mark(), b = l.put(t.piece, q.at, q.rot, { way: false, value: 2.5 });
      if (!b) continue;
      // a table of its own, not one pushed up against the sofa: a chair and someone passing behind it
      if (away && !lounge.every((o) => polyDistance(b.shape, o.shape) > 0.85)) { l.rewind(m); continue; }
      tries++;
      if (seats(l, b, t) >= want - (t.round || t.bench ? 1 : 0)) { s.needWay([b.shape]); if (s.ways()) { l.score += Math.max(-1, q.score * 0.3); return b; } }
      l.rewind(m);
    }
  }
  l.miss('dining_table', 'room');
  return null;
}
function diningDress(l: Layout, table: Body): void {
  const s = l.site;
  l.onTop(l.piece('bowl'), table, table.size[0] > 1.3 ? 0.2 : 0.1, 0, { value: 0.3 });
  if (table.size[0] > 1.3) l.onTop(l.piece('books', 'books-candles', [0.4, 0.18, 0.26]), table, -0.35, 0, { value: 0.2 });
  if (!l.have.get('pendant')?.some((b) => dist(b.at, table.at) < 1.2) && !l.has('pendant')) {
    const p = l.piece('pendant'), h = Math.min(p.size[2] * 1.2, s.ceilingAt(table.at) - table.z1 - 0.58), q = l.piece('pendant', p.model!.slice(4), [p.size[0], p.size[1], Math.max(p.size[2] * 0.7, h)]);
    l.put(q, table.at, table.rot, { z: Math.round((s.ceilingAt(table.at) - q.size[2] - 0.012) * 1000) / 1000, on: [table], value: 0.8, way: false });
  }
}
function dining(l: Layout): Plan[] {
  const finish = (x: Layout, table: Body, woven: boolean) => {
    const s = x.site;
    diningDress(x, table);
    if (woven) rug(x, table.at, table.rot, [[Math.max(table.size[0] + 1.2, 2.3), table.size[1] + 1.3], [table.size[0] + 0.9, table.size[1] + 1]], table.size[0] === table.size[1] ? 'rug-round' : 'rug-jute');
    if (!x.has('sideboard') && !x.has('chest')) {
      for (const p of [x.piece('sideboard', 'chest-6'), x.piece('sideboard', 'chest-3')]) {
        const b = x.best(p, x.alongWalls(p, ({ at, face, along }) => closed(x, face, along, p.size[0]) + (blind(face, along, p.size[0], x.curtains ? 9 : p.size[2]) ? -1 : 0) + 0.5 - 0.15 * Math.abs(along - face.len / 2) - (s.toDoor(at) < 1 ? 0.5 : 0)), { value: 0.9, front: 0.55, quiet: p.size[0] > 1 });
        if (b) { dress(x, b); pictures(x, b); break; }
      }
    }
    pictures(x);
    if (s.area > 15) bookcases(x, 1, table.at);
    plants(x, s.area > 14 ? 2 : 1);
    if (!x.has('pendant')) ceilingLamp(x, s.centre);
  };
  const here = l.have.get('dining_table')?.[0];
  if (here) return [{ id: 'around', rank: 0, at: here.at, rot: here.rot, run: (x) => { const t: Table = { id: 'around', piece: { ...x.piece('dining_table'), size: here.size }, turned: here.rot, round: here.type === 'round_table' }; if (!x.has('dining_chair')) seats(x, here, t); finish(x, here, true); return true; } }];
  return (['table-along', 'table-across', 'table-round', 'table-bench'] as const).map((id, i) => ({ id, rank: -i * 0.1 + (/round/.test(l.style.models.dining_table ?? '') === (id === 'table-round') ? 0.3 : 0), at: l.site.centre, rot: 0, run: (x: Layout) => {
    const b = diningGroup(x, [id]);
    if (!b) return false;
    finish(x, b, id !== 'table-across');
    return true;
  } }));
}

// ---- bedroom -------------------------------------------------------------------------------------------------------------------

function wardrobes(l: Layout, want: number, models?: string[]): Body | null {
  if (l.has('wardrobe')) return null;
  const style = l.style.models.wardrobe ?? 'wardrobe-sliding';
  for (const model of models ?? [...new Set([style, 'wardrobe-sliding', 'wardrobe-100', 'wardrobe-75', 'wardrobe-50'])]) {
    const own = l.piece('wardrobe', model), h = Math.min(own.size[2], l.site.floor.height - 0.12), p = h < own.size[2] - 0.001 ? l.piece('wardrobe', model, [own.size[0], own.size[1], h]) : own;
    const first = l.best(p, l.alongWalls(p, ({ at, face, along, ends }) => closed(l, face, along, p.size[0]) + (blind(face, along, p.size[0], h) ? -99 : 0) + cornered(ends) * 1.6 + 0.2 * Math.min(3, l.site.toWindow(at)) - (face.outer ? 0.1 : 0)), { value: 1.2, front: 0.7, quiet: true });
    if (!first) continue;
    let wide = p.size[0], last = first;
    while (wide + p.size[0] <= want + 0.05) {
      let more: Body | null = null;
      for (const k of [1, -1]) { more = l.put(p, local(last.at, last.rot, k * (p.size[0] + 0.004), 0), last.rot, { value: 0.4, front: 0.7 }); if (more) break; }
      if (!more) break;
      wide += p.size[0]; last = more;
    }
    return first;
  }
  l.miss('wardrobe');
  return null;
}
function mirror(l: Layout, by?: P2): void {
  if (l.has('mirror')) return;
  const p = l.piece('mirror'), floor = /floor/.test(p.model ?? ''), z = floor ? 0 : 1.25;
  const others = l.of('pictures');
  l.best(p, l.alongWalls(p, ({ at, face, along }) => (others.some((o) => dist(o.at, at) < 1.4) ? -99 : floor ? closed(l, face, along, p.size[0]) : 0) + 0.4 - (by ? 0.4 * dist(at, by) : 0.1 * Math.abs(l.site.toDoor(at) - 1.4)) - (floor && blind(face, along, p.size[0], 1.6) ? 9 : 0), { hung: !floor, z }), { value: 0.4, ...(floor ? { front: 0.6 } : { z, way: false }), quiet: true });
}
function bedDress(l: Layout, bed: Body, double: boolean): void {
  const [w, d] = bed.size, top = 0.58;
  if (double) l.put(l.piece('cushions', undefined, [1.15, 0.3, 0.4]), local(bed.at, bed.rot, 0, -d / 2 + 0.72), bed.rot, { on: [bed], z: top, value: 0.3, way: false });
  const p = l.piece('bedside'), y = -d / 2 + p.size[1] / 2 + 0.01;
  let n = 0;
  for (const k of [1, -1]) {
    if (!double && n) break;
    const spot = local(bed.at, bed.rot, k * (w / 2 + 0.04 + p.size[0] / 2), y);
    if (l.of('bedside').some((q) => dist(q.at, spot) < 0.4)) { n++; continue; }      // one that stays, with its lamp
    let b: Body | null = null;
    for (const g of [0.04, 0.1]) { b = l.put(p, local(bed.at, bed.rot, k * (w / 2 + g + p.size[0] / 2), y), bed.rot, { value: 0.6, way: [bed.shape] }); if (b) break; }
    if (b) { n++; lampOn(l, b, 0, 0) ?? l.onTop(l.piece('books', 'books', [0.22, 0.16, 0.08]), b, 0, 0); }
  }
  if (!n) l.miss('bedside');
}
/** Half a round rug under a bed looks like a mistake. */
const flat = (l: Layout) => (/round/.test(l.style.models.rug ?? '') ? 'rug-wool' : undefined);
function bedroom(l: Layout): Plan[] {
  const s = l.site, styled = l.style.models.bed ?? 'bed-storage', finish = (x: Layout, bed: Body, double: boolean) => {
    bedDress(x, bed, double);
    wardrobes(x, s.area > 11 ? 2 : 1);
    const u = frontOf(bed.rot);
    if (double) rug(x, local(bed.at, bed.rot, 0, 0.45), bed.rot, [[2.9, 2], [2.6, 1.7]], flat(x));
    else rug(x, local(bed.at, bed.rot, ray(s, bed.at, frontOf(bed.rot + 90)) > ray(s, bed.at, frontOf(bed.rot - 90)) ? -(bed.size[0] / 2 + 0.55) : bed.size[0] / 2 + 0.55, 0.1), bed.rot + 90, [[1.7, 1.2], [1.4, 0.9]], flat(x));
    if (!x.has('chest')) for (const p of [x.piece('chest'), x.piece('chest', 'chest-3')]) {
      const b = x.best(p, x.alongWalls(p, ({ at, face, along }) => closed(x, face, along, p.size[0]) + (blind(face, along, p.size[0], p.size[2]) ? -99 : 0) + 0.4 + 0.4 * dot(sub(at, bed.at), u) / Math.max(1, dist(at, bed.at)) - (s.toDoor(at) < 0.9 ? 0.5 : 0)), { value: 0.7, front: 0.6, quiet: p.model !== 'lib:chest-3' });
      if (b) { dress(x, b, { lamp: false }); break; }
    }
    pictures(x, bed);
    if (s.area > 13 && !x.has('armchair')) {
      const p = x.piece('armchair', x.style.models.armchair === 'armchair-recliner' ? 'armchair-oak' : undefined);
      const c = x.best(p, x.site.faces.flatMap((f) => x.alongWalls(p, ({ at, ends }) => (Math.min(...ends) < 0.15 ? 0.6 : -0.2) - 0.4 * s.toWindow(at) - (s.toDoor(at) < 1 ? 1 : 0), { faces: [f], gap: 0.12 })).map((q) => ({ ...q, rot: Math.round((q.rot + (dot(sub(s.centre, q.at), frontOf(q.rot + 90)) > 0 ? 25 : -25)) / 5) * 5 })), { value: 0.5, way: 'front', quiet: true });
      if (c) {
        const lamp = x.piece('floor_lamp', /arc/.test(x.style.lamps.floor ?? '') ? 'lamp-reading' : undefined);
        x.best(lamp, [1, -1].flatMap((k) => [-0.3, 0, 0.2].map((y) => ({ at: local(c.at, c.rot, k * (c.size[0] / 2 + 0.06 + lamp.size[0] / 2), y), rot: c.rot, score: 0.4 }))), { value: 0.3, quiet: true });
      }
    }
    mirror(x);
    plants(x, 1);
    ceilingLamp(x, s.centre);
  };
  const here = l.have.get('bed')?.[0];
  if (here) return [{ id: 'around', rank: 0, at: here.at, rot: here.rot, run: (x) => { finish(x, here, here.size[0] > 1.3); return true; } }];
  // bedside tables that stay (a connected lamp stands on them): the bed between them, or beside the one, comes first
  const table = l.have.get('bedside') ?? [], out: Plan[] = [];
  const start = (p: Piece, at: P2, rot: number, id: SchemeId, rank: number): boolean => {
    const m = l.mark(), ok = l.put(p, at, rot, { way: 'any' });
    l.rewind(m);
    if (ok) out.push({ id, rank, at, rot, run: (x) => {
      const bed = x.put(p, at, rot, { way: 'any', value: 3 });
      if (!bed) return false;
      for (const k of [1, -1] as const) if (s.clear(strip(bed, 0.65, k))) s.zone(strip({ ...bed, at: local(bed.at, bed.rot, 0, 0.25), size: [bed.size[0], bed.size[1] - 0.5, 1] } as Body, 0.65, k), 0.9);
      finish(x, bed, p.size[0] > 1.4);
      return true;
    } });
    return !!ok;
  };
  beside: for (const a of table) for (const k of [1, -1]) {
    const b = table.find((q) => q !== a && Math.abs(turn(q.rot - a.rot)) < 1 && dist(q.at, a.at) < 2.7 && dot(sub(q.at, a.at), sub(local(a.at, a.rot, k, 0), a.at)) > 1.2), gap = b ? dist(a.at, b.at) - (a.size[0] + b.size[0]) / 2 - 0.04 : 9;
    if (table.length === 2 && !b && table.some((q) => q !== a && Math.abs(turn(q.rot - a.rot)) < 1 && dist(q.at, a.at) < 2.7)) continue;
    for (const w of [1.72, 1.6, 1.4, 1.2]) {
      if (w > gap || (b && gap - w > 0.5)) continue;
      const p = l.piece('bed', w > 1.3 ? 'bed-storage' : 'bed-120', w === 1.72 || w === 1.2 ? undefined : [w, 2.08, 0.95]), g = b ? gap / 2 + 0.02 : p.size[0] / 2 + 0.03;
      if (start(p, local(a.at, a.rot, k * (a.size[0] / 2 + g), (p.size[1] - a.size[1]) / 2 + 0.01), a.rot, 'bed-wall', 6)) break beside;
    }
  }
  // the head against each wall in turn; the widest bed that leaves a way beside it
  const wide = (id: string): Piece => (id === 'bed-120' && s.area >= 9.5 ? l.piece('bed', id, [1.68, 2.08, 0.9]) : l.piece('bed', id));
  const beds: Piece[] = s.area < 8 ? [l.piece('bed', 'bed-120'), l.piece('bed', 'bed-90')] : [wide(styled), l.piece('bed', 'bed-storage'), l.piece('bed', 'bed-120'), l.piece('bed', 'bed-90')];
  for (const f of s.faces) {
    if (f.len < 0.9) continue;
    let found = 0;
    for (const p of beds) {
      const double = p.size[0] > 1.4, spots = l.alongWalls(p, ({ at, rot, face, along, ends }) => {
        const free = (k: 1 | -1) => s.clear(strip({ at, rot, size: p.size } as Body, 0.65, k)), a = free(1), b = free(-1);
        if (!a && !b) return -99;
        const door = s.doors.length ? s.toDoor(at) : 3, sees = s.doors.some((q) => dot(sub(q.at, at), frontOf(rot)) > 0);
        return (double ? (a && b ? 1.2 : -0.8) : a && b ? 0 : 0.6) + (p.size[0] > 1.4 ? 0.8 : p.size[0] > 1.2 ? 0.2 : 0) - (blind(face, along, p.size[0], 1) ? 0.5 : 0) + 0.15 * Math.min(3, door) + (sees ? 0.3 : 0)
          - (double ? 0.35 * Math.abs(ends[0] - ends[1]) / Math.max(1, f.len) : Math.min(...ends) < 0.1 ? -0.3 : 0.2) + (table.length ? 1.5 - 1.2 * Math.min(...table.map((q) => Math.abs(dist(q.at, local(at, rot, 0, -p.size[1] / 2 + 0.2)) - p.size[0] / 2 - 0.27))) : 0);
      }, { faces: [f] }).sort((x, y) => y.score - x.score);
      let tries = 0;
      for (const q of spots) {
        if (q.score < -10 || tries++ > 30) break;
        if (!start(p, q.at, q.rot, double ? (blind(f, q.along!, p.size[0], 1) ? 'bed-window' : 'bed-wall') : 'bed-single', q.score)) continue;
        found++;
        break;
      }
      if (found) break;
    }
  }
  return out;
}

// ---- a child's room --------------------------------------------------------------------------------------------------------------

function deskSet(l: Layout, piece: Piece, spots: readonly Spot[], o: { screen?: boolean; value?: number } = {}): Body | null {
  const s = l.site, chair = l.piece('desk_chair');
  let tries = 0;
  for (const q of [...spots].sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1])) {
    if (q.score < -10 || tries > 40) break;
    const m = l.mark(), b = l.put(piece, q.at, q.rot, { way: false, value: o.value ?? 2 });
    if (!b) continue;
    tries++;
    const at = local(b.at, b.rot, 0, b.size[1] / 2 + chair.size[1] / 2 - 0.12), c = l.put(chair, at, b.rot + 180, { on: [b], way: 'any', value: 1 });
    if (c && s.seatsFree([c], b)) {
      s.zone(strip(b, 0.78), 0.5, 'clearance', { seat: true, of: b.id });
      const w = b.size[0];
      if (o.screen !== false) l.onTop(l.piece('monitor'), b, w > 1.3 ? 0.1 : 0, -0.08, { turned: 0, value: 0.3 });
      if (!l.has('desk_lamp')) l.onTop(l.piece('desk_lamp'), b, -w / 2 + 0.24, -0.14, { value: 0.3 });
      l.onTop(o.screen === false ? l.piece('books', 'books', [0.26, 0.18, 0.18]) : l.piece('small_plant'), b, w / 2 - 0.18, -0.16, { value: 0.15 });
      l.score += Math.max(-1, Math.min(1, q.score)) * 0.3;
      return b;
    }
    l.rewind(m);
  }
  l.miss('desk');
  return null;
}
function child(l: Layout): Plan[] {
  const s = l.site, finish = (x: Layout, bed: Body, id: SchemeId) => {
    if (id !== 'child-loft' && !x.has('desk') && id !== 'child-play') deskSet(x, x.piece('desk', 'desk-standing', [1.2, 0.6, 0.72]), x.alongWalls(x.piece('desk', 'desk-standing', [1.2, 0.6, 0.72]), ({ at, ends }) => 0.6 - 0.35 * s.toWindow(at) + (Math.min(...ends) < 0.15 ? 0.2 : 0)), { screen: false, value: 1.4 });
    if (!x.has('toys')) {
      const p = x.piece('toys'), b = x.best(p, x.alongWalls(p, ({ at, face, along, ends }) => closed(x, face, along, p.size[0]) + (blind(face, along, p.size[0], p.size[2]) ? -1 : 0) + cornered(ends) - (s.toDoor(at) < 0.9 ? 0.4 : 0)), { value: 1, front: 0.5 });
      if (b) { x.onTop(x.piece('small_plant'), b, 0.36, 0, { value: 0.1 }); x.onTop(x.piece('books', 'books', [0.3, 0.2, 0.22]), b, -0.25, 0, { value: 0.1 }); }
    }
    wardrobes(x, 1, ['wardrobe-100', 'wardrobe-75', 'wardrobe-50']);
    // play on the largest free piece of floor: a round rug, and what fits on it
    const free = x.grid(0.2, (at) => Math.min(1.3, s.toWall(at), ...s.bodies().filter((b) => !b.covering && b.z0 < 1).map((b) => dist(b.at, at) - Math.min(b.size[0], b.size[1]) / 2)) - 0.1 * dist(at, s.centre)).sort((a, b) => b.score - a.score || a.at[0] - b.at[0])[0];
    const heart = free?.at ?? s.centre;
    rug(x, heart, 0, [[1.8, 1.8], [1.5, 1.5], [1.2, 1.2], [1, 1]], 'rug-round');
    if (id === 'child-play' || (id === 'child-loft' && s.area > 9)) {
      x.best(x.piece('kids_table'), x.grid(0.2, (at) => 0.5 - 0.7 * dist(at, heart), () => 0).flatMap((q) => [q, { ...q, rot: 90 }]), { value: 0.9, way: 'any' });
      const p = x.piece('play_tent');
      if (s.area > 9) x.best(p, x.alongWalls(p, ({ ends, at }) => (Math.min(...ends) < 0.3 ? 0.6 : -0.3) - (s.toDoor(at) < 1.2 ? 1 : 0), { gap: 0.05 }), { value: 0.8, front: 0.4, quiet: true });
    }
    if (!x.has('bookcase')) { const p = x.piece('bookcase', 'cube-shelf-2x2'), b = x.best(p, x.alongWalls(p, ({ at, face, along, ends }) => closed(x, face, along, p.size[0]) + cornered(ends) - (s.toDoor(at) < 0.9 ? 0.5 : 0) - 0.05 * dist(at, bed.at)), { value: 0.5, front: 0.45, quiet: true }); if (b) { fillShelves(x, b); } }
    if (id !== 'child-play') { const p = x.piece('bean_bag', undefined, [0.75, 0.75, 0.68]); x.best(p, x.grid(0.2, (at) => 0.4 - 0.5 * Math.abs(dist(at, heart) - 0.9) - 0.2 * s.toWindow(at), (at) => Math.round(rotFacing(sub(heart, at)) / 15) * 15), { value: 0.4, way: 'any', quiet: true }); }
    const low = id !== 'child-loft';
    if (low) x.put(x.piece('cushions', undefined, [0.8, 0.28, 0.36]), local(bed.at, bed.rot, 0, -bed.size[1] / 2 + 0.62), bed.rot, { on: [bed], z: 0.5, value: 0.2 });
    pictures(x);
    ceilingLamp(x, s.centre);
  };
  const here = l.have.get('bed')?.[0];
  if (here) return [{ id: 'around', rank: 0, at: here.at, rot: here.rot, run: (x) => { finish(x, here, 'around'); return true; } }];
  const out: Plan[] = [], tall = s.floor.height >= 2.35;
  for (const id of ['child-bed', 'child-play', ...(tall ? ['child-loft' as const] : [])] as SchemeId[]) {
    const p = l.piece('bed', id === 'child-loft' ? 'loft-bed' : 'bed-90'), side = [...l.alongWalls(p, ({ at, ends, face, along }) => 0.6 + cornered(ends) + 0.2 * Math.min(3, s.toDoor(at)) - (blind(face, along, p.size[1], p.size[2]) ? (id === 'child-loft' ? 99 : 0.4) : 0), { side: true })];
    // the ladder and the open side of a loft bed, and the free side of any bed, look into the room
    const both = side.flatMap((q) => [q, { ...q, rot: turn(q.rot + 180) }]);
    let n = 0;
    for (const q of both.sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.rot - b.rot)) {
      if (n >= 2) break;
      if (out.some((o) => o.id === id && dist(o.at, q.at) < 0.8)) continue;
      const m = l.mark(), b = l.put(p, q.at, q.rot, { way: 'any' });
      l.rewind(m);
      if (!b) continue;
      n++;
      out.push({ id, rank: q.score - n * 0.1, at: q.at, rot: q.rot, run: (x) => { const bed = x.put(p, q.at, q.rot, { way: 'any', value: 3 }); if (!bed) return false; finish(x, bed, id); return true; } });
    }
  }
  return out;
}

// ---- office ------------------------------------------------------------------------------------------------------------------------

function office(l: Layout): Plan[] {
  const s = l.site, finish = (x: Layout, desk: Body) => {
    if (s.area > 5) bookcases(x, s.area > 9 ? 2 : 1);
    if (!x.has('drawer_unit')) { const p = x.piece('drawer_unit'); x.best(p, [1, -1].map((k) => ({ at: local(desk.at, desk.rot, k * (desk.size[0] / 2 + 0.04 + p.size[0] / 2), 0), rot: desk.rot, score: 0.3 })), { value: 0.3, quiet: true }); }
    if (s.area > 10.5 && !x.has('daybed') && !x.has('sofa') && !x.has('bed')) {
      const p = x.piece('daybed'), b = x.best(p, x.alongWalls(p, ({ ends, face, along }) => (blind(face, along, p.size[0], p.size[2]) ? -0.4 : 0.2) + cornered(ends)), { value: 1, front: 0.6 });
      if (b) pictures(x, b);
    } else if (s.area > 7.5 && !x.has('armchair')) {
      const p = x.piece('armchair', x.style.models.armchair === 'armchair-recliner' ? 'armchair-tub' : undefined);
      x.best(p, x.alongWalls(p, ({ ends, at }) => (Math.min(...ends) < 0.2 ? 0.5 : 0) - 0.3 * s.toWindow(at) - (s.toDoor(at) < 1 ? 0.8 : 0), { gap: 0.1 }), { value: 0.7, way: 'front', quiet: true });
    }
    rug(x, dist(desk.at, s.centre) > 0.9 ? s.centre : local(desk.at, desk.rot, 0, 0.6), s.geom.bounds[2] - s.geom.bounds[0] > s.geom.bounds[3] - s.geom.bounds[1] ? 0 : 90, [[2.4, 1.7], [2, 1.4], [1.6, 1.1]]);
    pictures(x);
    if (!x.has('floor_lamp') && x.has('armchair')) { const c = x.of('armchair')[0]!, p = x.piece('floor_lamp', /arc/.test(x.style.lamps.floor ?? '') ? 'lamp-reading' : undefined); x.best(p, [1, -1].flatMap((k) => [-0.25, 0, 0.2].map((y) => ({ at: local(c.at, c.rot, k * (c.size[0] / 2 + 0.06 + p.size[0] / 2), y), rot: c.rot, score: 0.3 }))), { value: 0.3, quiet: true }); }
    plants(x, 1);
    ceilingLamp(x, s.centre);
  };
  const here = l.have.get('desk')?.[0];
  if (here) return [{ id: 'around', rank: 0, at: here.at, rot: here.rot, run: (x) => {
    const c = x.piece('desk_chair');
    if (!x.has('desk_chair') && !x.has('dining_chair')) x.best(c, [1, -1].map((k) => ({ at: local(here.at, here.rot, 0, k * (here.size[1] / 2 + c.size[1] / 2 - 0.12)), rot: here.rot + (k > 0 ? 180 : 0), score: k })), { on: [here], value: 1, way: 'any' });
    finish(x, here);
    return true;
  } }];
  const desk = (n: number): Piece[] => { const own = l.piece('desk', 'desk-standing'); return n === 2 ? [own] : [own, l.piece('desk', 'desk-standing', [1.4, 0.7, 0.74]), l.piece('desk', 'desk-standing', [1.2, 0.6, 0.74])]; };
  const ways: [SchemeId, (p: Piece) => Spot[]][] = [
    // looking out: the desk's long side to a wall with a window
    ['desk-window', (p) => l.alongWalls(p, ({ face, along }) => { const w = face.windows.map((q) => Math.abs((q.from + q.to) / 2 - along)); return w.length ? 1 - Math.min(...w) * 0.6 : -99; })],
    // light from the side
    ['desk-wall', (p) => l.alongWalls(p, ({ at, face, ends }) => (face.windows.length ? -99 : 0.7 - 0.3 * s.toWindow(at) + (Math.min(...ends) < 0.15 ? 0.2 : 0) - (s.toDoor(at) < 1 ? 0.4 : 0)))],
    // out in the room, one's back to the wall and the door in sight
    ['desk-room', (p) => (s.area < 9 ? [] : l.alongWalls(p, ({ at, face, along }) => 0.4 - 0.2 * Math.abs(along - face.len / 2) + (s.doors.some((d) => dot(sub(d.at, at), face.n) > 0.8) ? 0.5 : -0.3) - (blind(face, along, p.size[0], 1.2) ? 0.3 : 0), { gap: 0.95 }).map((q) => ({ ...q, rot: turn(q.rot + 180) })))],
  ];
  return ways.map(([id, spots], i) => ({ id, rank: -i * 0.1, at: s.centre, rot: i, run: (x: Layout) => {
    for (const p of desk(i)) { const m = x.mark(), b = deskSet(x, p, spots(p)); if (b) { finish(x, b); x.left = x.left.filter((q) => q.slot !== 'desk'); return true; } x.rewind(m); }
    return false;
  } }));
}

// ---- hall --------------------------------------------------------------------------------------------------------------------------

function hall(l: Layout): Plan[] {
  const s = l.site, entry = s.doors.find((d) => d.outer), door = entry?.at ?? s.doors[0]?.at ?? s.centre;
  const finish = (x: Layout, main: Body | null) => {
    if (entry && !x.has('rug') && !x.has('doormat')) x.put(x.piece('doormat'), add(entry.at, entry.into, 0.55), rotFacing(entry.into), { value: 0.3 });
    // a runner down the longest free line
    if (!x.has('rug')) {
      const [x0, y0, x1, y1] = s.geom.bounds, long = x1 - x0 > y1 - y0 ? 0 : 90;
      for (const [w, d] of [[2.5, 0.8], [1.9, 0.7], [1.4, 0.7]] as const) {
        const p = x.piece('rug', 'rug-runner', [w, d, 0.012]);
        if (x.best(p, x.grid(0.2, (at) => 0.6 - 0.3 * dist(at, s.centre) - (entry && dist(at, entry.at) < w / 2 + 0.9 ? 1 : 0), () => long), { value: 0.4, quiet: true, least: -1.5 })) break;
      }
    }
    mirror(x, main?.at ?? door);
    if (s.area > 6) pictures(x);
    if (s.area > 7) plants(x, 1);
    ceilingLamp(x, s.centre);
  };
  const wall = (p: Piece, x: Layout, k = 0.35) => x.alongWalls(p, ({ at, face, along }) => closed(x, face, along, p.size[0]) + (blind(face, along, p.size[0], 1.9) ? -0.6 : 0) + 0.8 - k * Math.abs(dist(at, door) - 1.3) - (s.toDoor(at) < 0.7 ? 0.4 : 0));
  const coats = (x: Layout, over: Body): boolean => {
    if (x.has('coat_rack')) return true;
    const p = x.piece('coat_rack', 'coats-hat-shelf'), z = Math.max(0.86, over.z1 + 0.3), at = local(over.at, over.rot, 0, -over.size[1] / 2 + p.size[1] / 2);
    return z + p.size[2] < s.floor.height && !!x.put(p, at, over.rot, { z, on: [over], value: 1.2, way: false });
  };
  /** A bench or shoe rack where coats can hang over it; else where it fits, and the coats are left out. */
  const under = (x: Layout, p: Piece, value: number): Body | null => {
    const spots = wall(p, x).sort((a, b) => b.score - a.score || a.at[0] - b.at[0] || a.at[1] - b.at[1]);
    let tries = 0;
    for (const q of spots) {
      if (tries > 40) break;
      const m = x.mark(), b = x.put(p, q.at, q.rot, { value, front: 0.45 });
      if (!b) continue;
      tries++;
      if (coats(x, b)) return b;
      x.rewind(m);
    }
    const b = x.best(p, spots, { value, front: 0.45 });
    if (b) x.miss('coat_rack');
    return b;
  };
  const build: [SchemeId, (x: Layout) => Body | null][] = [
    // coats over a bench with room for shoes
    ['hall-bench', (x) => { if (x.has('hall_bench')) return x.of('hall_bench')[0]!; const p = x.piece('hall_bench'), b = under(x, p, 1.6); if (b) { const r = x.piece('shoe_rack'); for (const k of [1, -1]) if (x.put(r, local(b.at, b.rot, k * (b.size[0] / 2 + r.size[0] / 2 + 0.03), 0), b.rot, { value: 0.5, front: 0.4 })) break; } return b; }],
    // coats over a rack of shoes, and a slim cabinet with a lamp by it
    ['hall-cabinet', (x) => { const r = x.piece('shoe_rack'), b = under(x, r, 1.2); if (!b) return null; if (!x.has('shoe_cabinet')) { const p = x.piece('shoe_cabinet'), c = x.best(p, wall(p, x, 0.2), { value: 0.9, front: 0.5 }); if (c) x.onTop(x.piece('small_plant'), c, 0.2, 0, { value: 0.1 }); } return b; }],
    // a wardrobe for the coats, and the bench by it
    ['hall-wardrobe', (x) => { const w = wardrobes(x, s.area > 10 ? 2 : 1, ['wardrobe-100', 'wardrobe-75']); if (!w) return null; const p = x.piece('hall_bench'); if (!x.has('hall_bench')) x.best(p, wall(p, x), { value: 1, front: 0.45, quiet: true }); return w; }],
    // a hall within the house: a narrow table, not coats
    ['hall-console', (x) => { const p = x.piece('console'), b = x.best(p, wall(p, x, 0.1), { value: 1.5, front: 0.5 }); if (b) { dress(x, b); pictures(x, b); } return b; }],
  ];
  const order = entry ? build.filter(([id]) => id !== 'hall-console' || s.area > 9) : [build[3]!, ...build.slice(0, 3)];
  return order.map(([id, make], i) => ({ id, rank: -i * 0.4, at: s.centre, rot: i, run: (x: Layout) => { const b = make(x); if (!b) return false; finish(x, b); if (!entry && id !== 'hall-console') x.score -= 1.5; return true; } }));
}

export const PLANS: Record<FurnishKind, (l: Layout, wish: Wishes) => Plan[]> = { living, dining: (l) => dining(l), bedroom: (l) => bedroom(l), child: (l) => child(l), office: (l) => office(l), hall: (l) => hall(l) };
