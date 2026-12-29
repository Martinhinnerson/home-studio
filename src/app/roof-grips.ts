// The handles of a selected roof and what a drag on one comes to (#872), for the Select tool and the Roof tool alike,
// in the plan and in 3D: its sides (size), the ridge (pitch), the eaves (overhang), what stands on it (dormers, roof
// windows, the chimney) and the whole roof (move). No DOM: test/roof-grips.test.ts. Drawn and dragged by
// tool-roof-handles.ts.
import type { House, Rect, Roof } from '../core/spec.ts';
import { roofInfo, type RoofInfo } from '../core/ops/roof.ts';
import { solarCorners, solarFrame } from '../geom/solar.ts';
import { sitesOf } from './solar-spot.ts';
import { GAMBREL_LOWER, gambrelOf } from '../geom/gambrel.ts';
import { ridgeAcross } from '../geom/gable-shape.ts';
import { slopeOf } from '../geom/dormer.ts';
import { rawRoofs, roofRef } from '../core/roof-level.ts';
import type { EditCommand } from './commands.ts';

export type P = [number, number];
export type RoofSide = 'n' | 's' | 'e' | 'w';
export type RoofGrip = { at: [number, number, number] } & (
  | { kind: 'pitch' | 'overhang' | 'chimney' | 'move' } | { kind: 'dormer' | 'window' | 'solar'; k: number } | { kind: 'size'; side: RoofSide });

export const SIDES: RoofSide[] = ['s', 'n', 'w', 'e'];
/** A roof is at least this wide each way. */
const LEAST = 0.5;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const across = (s: RoofSide) => (s === 'e' || s === 'w' ? 0 : 1);
/** The corner of a rect that side s sets, and which way is out. */
const EDGE: Record<RoofSide, 0 | 1 | 2 | 3> = { w: 0, s: 1, e: 2, n: 3 };
const outward = (s: RoofSide) => (s === 'e' || s === 'n' ? 1 : -1);

/** The level of the floor the roof rests on. */
export const roofBase = (house: House, info: RoofInfo): number => house.floors.find((f) => f.id === info.floor)?.z ?? 0;

/** The side its overhang is dragged on: an eaves side. */
const eavesSide = (roof: Roof, info: RoofInfo): RoofSide => (info.axis === 'x' || roof.type === 'flat' ? 's' : 'w');

/** Every handle of roof i. `mover`: a handle for the whole roof too (3D, where a drag on the roof moves the view). */
export function roofGrips(house: House, i: number, mover = false): RoofGrip[] {
  const roof = house.site.roofs[i], info = roof && roofInfo(house, i);
  if (!roof || !info) return [];
  const [x0, y0, x1, y1] = info.rect, z0 = roofBase(house, info), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, o = roof.overhang, ax = info.axis === 'x';
  const s = roof.type === 'flat' ? 0 : Math.tan((roof.pitch * Math.PI) / 180);
  const out: RoofGrip[] = [];
  // on the ridge: in the middle, or where it lies off centre (#887)
  const rc = roof.type === 'gable' ? ridgeAcross(roof, info.rect, info.axis) : ax ? my : mx, rx = ax ? mx : rc, ry = ax ? rc : my;
  if (roof.type !== 'flat' && !roof.continues) out.push({ kind: 'pitch', at: [rx, ry, z0 + info.ridgeHeight] });
  const eaves = eavesSide(roof, info), ez = z0 + info.eave - o * (gambrelOf(roof, info.half)?.s1 ?? s);
  if (!roof.parapet) out.push({ kind: 'overhang', at: eaves === 's' ? [mx, y0 - o, ez] : [x0 - o, my, ez] });
  if (!roof.outline) {           // one along curved walls has the walls' size
    const past = (side: RoofSide) => ((roof.type === 'gable' || roof.type === 'gambrel' || roof.type === 'half-hip') && (ax ? 'ew' : 'ns').includes(side) ? roof.verge ?? o : o);
    for (const side of SIDES) {
      // beside the overhang's handle, not under it
      const f = side === eaves ? 0.25 : 0.5, edge = info.rect[EDGE[side]]! + outward(side) * past(side);
      out.push({ kind: 'size', side, at: across(side) ? [x0 + (x1 - x0) * f, edge, z0 + info.eave] : [edge, y0 + (y1 - y0) * f, z0 + info.eave] });
    }
    if (mover) out.push({ kind: 'move', at: ax ? [x0 + (x1 - x0) * 0.75, ry, z0 + info.ridgeHeight] : [rx, y0 + (y1 - y0) * 0.75, z0 + info.ridgeHeight] });
  }
  const on = (side: string, at: number, into: number): P => (side === 's' ? [at, y0 + into] : side === 'n' ? [at, y1 - into] : side === 'w' ? [x0 + into, at] : [x1 - into, at]);
  // on their own slope: its pitch and eaves (a gable's sides may differ, #887)
  const slope = (side: string) => { const sl = slopeOf(roof, info.axis, info.rect, side as RoofSide), p = (sl.pitch * Math.PI) / 180; return { lift: sl.lift, s: Math.tan(p), cos: Math.cos(p) }; };
  (roof.dormers ?? []).forEach((d, k) => { const into = d.setback + 0.6, sl = slope(d.side); out.push({ kind: 'dormer', k, at: [...on(d.side, d.at, into), z0 + info.eave + sl.lift + into * sl.s] }); });
  (roof.windows ?? []).forEach((w, k) => { const sl = slope(w.side), into = (w.up + w.height / 2) * sl.cos; out.push({ kind: 'window', k, at: [...on(w.side, w.at, into), z0 + info.eave + sl.lift + into * sl.s] }); });
  (roof.solar ?? []).forEach((p, k) => {        // the middle of the group
    const site = sitesOf(house).get(roof.src), c = site ? solarCorners(site, p) : [];
    if (c.length) out.push({ kind: 'solar', k, at: [(c[0]![0] + c[2]![0]) / 2, (c[0]![1] + c[2]![1]) / 2, z0 + (c[0]![2] + c[2]![2]) / 2] });
  });
  if (roof.chimney) out.push({ kind: 'chimney', at: [roof.chimney.at[0], roof.chimney.at[1], z0 + info.ridgeHeight + 0.7] });
  return out;
}

/** The lines a roof's sides snap to: the faces of its floor's walls and the sides of the other roofs there. */
export function roofLines(house: House, i: number): { x: number[]; y: number[] } {
  const info = roofInfo(house, i), floor = info && house.floors.find((f) => f.id === info.floor), x = new Set<number>(), y = new Set<number>();
  for (const w of floor?.walls ?? []) if (!w.arc && !(w.angle && w.angle % 90)) (w.horiz ? y : x).add(w.rect[w.horiz ? 1 : 0]).add(w.rect[w.horiz ? 3 : 2]);
  house.site.roofs.forEach((_, k) => {
    const other = k === i ? null : roofInfo(house, k);
    if (other?.floor === info?.floor && other) { x.add(other.rect[0]).add(other.rect[2]); y.add(other.rect[1]).add(other.rect[3]); }
  });
  return { x: [...x], y: [...y] };
}
const nearest = (lines: number[], v: number, reach: number): number | null => {
  let best: number | null = null;
  for (const l of lines) if (Math.abs(l - v) <= reach && (best === null || Math.abs(l - v) < Math.abs(best - v))) best = l;
  return best;
};

export interface Pull {
  /** how far the pointer has gone on the ground, metres, and up the screen, pixels */
  by: P; up: number;
  /** the grid step and how near a line counts, metres; 0: no snapping (Alt) */
  step: number; reach: number;
}

/** The rectangle with one side pulled out by `by`; the other sides stay. */
export function pulledRect(house: House, i: number, side: RoofSide, pull: Pull): Rect {
  const rect = [...roofInfo(house, i)!.rect] as Rect, e = EDGE[side], c = across(side), dir = outward(side), far = rect[(e + 2) % 4]!, was = rect[e]!;
  const want = was + pull.by[c]!, step = pull.step || 0.01;
  const line = pull.reach ? nearest(roofLines(house, i)[c ? 'y' : 'x'], want, pull.reach) : null;
  const size = Math.max(LEAST, line !== null ? (line - far) * dir : was === want ? Math.abs(was - far) : Math.round(((want - far) * dir) / step) * step);
  rect[e] = r3(far + dir * size);
  return rect;
}

/** The step a whole roof takes: a side to a line within reach, else on the grid step. */
export function movedBy(house: House, i: number, pull: Pull): P {
  const rect = roofInfo(house, i)!.rect, lines = roofLines(house, i);
  return ([0, 1] as const).map((c) => {
    const d = pull.by[c], step = pull.step || 0.01;
    if (!d) return 0;
    let best: number | null = null;
    if (pull.reach) for (const v of [rect[c], rect[c + 2]!]) {
      const l = nearest(lines[c ? 'y' : 'x'], v + d, pull.reach);
      if (l !== null && (best === null || Math.abs(l - v - d) < Math.abs(best - d))) best = l - v;
    }
    return r3(best ?? Math.round(d / step) * step);
  }) as P;
}

/** The eaves' overhang; a gable's own stays. */
export function overhangCommand(house: House, raw: unknown, i: number, v: number): EditCommand {
  const own = rawRoofs(raw)[i]?.overhang;
  return { op: 'roof.set', roof: roofRef(house, i), overhang: own && typeof own === 'object' ? { ...own, eaves: v } : v } as EditCommand;
}

/** What a drag on a handle comes to: one command; null when it changes nothing. */
export function gripCommand(house: House, raw: unknown, i: number, g: RoofGrip, pull: Pull): EditCommand | null {
  const roof = house.site.roofs[i], info = roof && roofInfo(house, i);
  if (!roof || !info) return null;
  const ref = roofRef(house, i), [dx, dy] = pull.by, along = (side: string, at: number) => r2(at + (side === 'n' || side === 's' ? dx : dy));
  switch (g.kind) {
    case 'pitch': {
      // a gambrel's upper slopes stay less steep than its lower ones
      const most = roof.type === 'gambrel' ? Math.min(75, (roof.lower_pitch ?? GAMBREL_LOWER) - 1) : 75;
      const pitch = Math.min(most, Math.round(Math.max(3, roof.pitch + pull.up * 0.25) * 2) / 2);
      return pull.up && pitch !== roof.pitch ? { op: 'roof.set', roof: ref, pitch } as EditCommand : null;
    }
    case 'overhang': {
      const v = r2(Math.max(0, roof.overhang - (eavesSide(roof, info) === 's' ? dy : dx)));
      return v === roof.overhang ? null : overhangCommand(house, raw, i, v);
    }
    case 'size': {
      const rect = pulledRect(house, i, g.side, pull);
      return rect.every((v, k) => v === info.rect[k]) ? null : { op: 'roof.set', roof: ref, rect } as EditCommand;
    }
    case 'move': {
      const by = movedBy(house, i, pull);
      return by[0] || by[1] ? { op: 'roof.move', roof: ref, by } as EditCommand : null;
    }
    case 'dormer': {
      const d = roof.dormers![g.k]!, at = along(d.side, d.at);
      return at === d.at ? null : { op: 'dormer.set', dormer: `${ref}.dormers[${g.k}]`, at } as EditCommand;
    }
    case 'window': {
      const w = roof.windows![g.k]!, at = along(w.side, w.at), inward = w.side === 's' ? dy : w.side === 'n' ? -dy : w.side === 'w' ? dx : -dx;
      const up = r2(Math.max(0, w.up + inward / Math.cos((slopeOf(roof, info.axis, info.rect, w.side).pitch * Math.PI) / 180)));   // its own slope's (#887)
      return at === w.at && up === r2(w.up) ? null : { op: 'roof_window.set', window: `${ref}.windows[${g.k}]`, at, up } as EditCommand;
    }
    case 'solar': {
      const p = roof.solar![g.k]!, at = along(p.side, p.at), inward = p.side === 's' ? dy : p.side === 'n' ? -dy : p.side === 'w' ? dx : -dx;
      const up = r2(Math.max(0, p.up + inward * (solarFrame(sitesOf(house).get(roof.src)!, p)?.k ?? 1)));
      return at === p.at && up === r2(p.up) ? null : { op: 'solar.set', solar: `${ref}.solar[${g.k}]`, at, up } as EditCommand;
    }
    case 'chimney': {
      const at: P = [r2(roof.chimney!.at[0] + dx), r2(roof.chimney!.at[1] + dy)];
      return dx || dy ? { op: 'roof.set', roof: ref, chimney: { at } } as EditCommand : null;
    }
  }
}
