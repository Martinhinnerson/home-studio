// Dormers: where a dormer sits on its roof's slope and how high its parts are. The roof builder
// (roof.ts) draws it and cuts the slope; the floor's sloping ceiling (site.ts) rises under it.
// Coordinates along the slope: u along the ridge, d inwards from the roof's edge over the wall
// (the eaves' wall line), z above the floor.

import { lenText } from '../core/display-units.ts';
import type { Dormer, Floor, Rect, Roof, Side } from '../core/spec.ts';
import { gambrelOf, type Gambrel } from './gambrel.ts';
import { gableShape, sideIndex } from './gable-shape.ts';

export const DORMER_WALL = 0.1;          // its front and cheeks' thickness

export interface DormerFrame {
  axis: 'x' | 'y';          // the parent roof's ridge
  edge: number;             // the wall line of the slope's eaves (y on a ridge along x)
  inn: 1 | -1;              // which way is inwards from it
  uL: number; uR: number;   // its sides along the ridge
  vf: number;               // its front, inwards from the edge
  ve: number;               // where its cheeks meet the slope's underside
  holeEnd: number;          // how far up the slope the hole cut for it goes
  end(u: number): number;   // where its roof ends at u (meets the slope's underside)
  zb: number;               // the slope's underside at its front
  zf: number;               // its eaves
  zr: number;               // its ridge (a gable dormer), or its roof's underside at the back (shed)
  sd: number;               // its own roof's slope (rise per metre)
  slope: number;            // the parent's slope (a gambrel's: the lower one)
  eave: number;             // the parent's eaves at the wall line
  tp: number;               // the parent roof's thickness, measured vertically (at its front)
  under(d: number): number; // the slope's underside, d in from the wall line (a gambrel's bends at its break)
  bend: number | null;      // a gambrel's break between its front and back, d in from the wall line
  tf: number;               // its front's thickness: on an outer wall as thick as the wall, flush inside (#897)
  fo: number;               // how far its front reaches out past vf (over the wall's façade skin)
  onWall: boolean;          // its front stands on the wall line (a frontispiece): the eaves are cut there
  window: { u0: number; u1: number; sill: number; head: number } | null;
  /** world point from (u, d, z) */
  at(u: number, d: number, z: number): [number, number, number];
  /** the world rectangle of the hole it cuts in the slope */
  hole: Rect;
}

/** The slope a dormer's side faces on a roof with ridge `axis` over rect: its wall line and inward sign, how far in the
 *  ridge is, its pitch (degrees) and how far above the roof's eave height its eaves stand (a gable roof with its ridge
 *  off centre or unlike pitches: each side its own, #887). */
export function slopeOf(roof: Roof, axis: 'x' | 'y', rect: Rect, side: Side): { edge: number; inn: 1 | -1; span: number; pitch: number; lift: number } {
  const [x0, y0, x1, y1] = rect;
  const across = axis === 'x' ? y1 - y0 : x1 - x0;
  let span = roof.type === 'shed' ? across : across / 2, pitch = Number(roof.pitch), lift = 0;
  const sh = gableShape(roof, across / 2);
  if (sh) { const k = sideIndex(side); span = k ? sh.r1 : sh.r0; pitch = k ? sh.p1 : sh.p0; lift = k ? sh.e1 : sh.e0; }
  switch (side) {
    case 's': return { edge: y0, inn: 1, span, pitch, lift };
    case 'n': return { edge: y1, inn: -1, span, pitch, lift };
    case 'w': return { edge: x0, inn: 1, span, pitch, lift };
    default: return { edge: x1, inn: -1, span, pitch, lift };
  }
}

/** A roof's slope across, d in from the wall line of its eaves: its underside and its covering's top above the eaves,
 *  and where each reaches a height (the inverse). A plain slope one line; a gambrel's bends at its break, its top mitred
 *  (#877). */
export interface SlopeProfile { rise(d: number): number; top(d: number): number; riseIn(z: number): number; topIn(z: number): number; gam: Gambrel | null }

export function slopeProfile(roof: Roof, span: number, T: number, pitch: number = Number(roof.pitch)): SlopeProfile {
  const gam = roof.type === 'gambrel' ? gambrelOf(roof, span) : null;
  if (!gam) {
    const s = Math.tan((pitch * Math.PI) / 180), tp = T / Math.cos(Math.atan(s));
    return { rise: (d) => d * s, top: (d) => d * s + tp, riseIn: (z) => z / s, topIn: (z) => (z - tp) / s, gam: null };
  }
  const { s1, s2, run, breakRise } = gam, dL = T * Math.hypot(1, s1), dU = T * Math.hypot(1, s2);
  const rise = (d: number) => Math.min(d * s1, breakRise + (d - run) * s2);
  const top = (d: number) => Math.min(d * s1 + dL, breakRise + (d - run) * s2 + dU);
  const riseIn = (z: number) => Math.max(z / s1, run + (z - breakRise) / s2);
  const topIn = (z: number) => Math.max((z - dL) / s1, run + (z - breakRise - dU) / s2);
  return { rise, top, riseIn, topIn, gam };
}

/** Where a line rising `k` per metre from z0 at d0 meets a rising profile f (more steeply rising), from d0 on. */
function meets(f: (d: number) => number, d0: number, z0: number, k: number, far: number): number {
  let lo = d0, hi = far;
  if (f(hi) < z0 + (hi - d0) * k) return Infinity;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (f(m) < z0 + (m - d0) * k) lo = m; else hi = m; }
  return hi;
}

/** The hole a dormer cuts in its slope: on the wall line (#897) on out past the roof's overhang `over`, the eaves gone
 *  under its front. */
export function dormerHole(f: DormerFrame, over: number): Rect {
  if (!f.onWall) return f.hole;
  const out = over + 0.05, h = [...f.hole] as Rect;
  if (f.axis === 'x') { if (f.inn > 0) h[1] -= out; else h[3] += out; } else { if (f.inn > 0) h[0] -= out; else h[2] += out; }
  return h;
}

/** The outer wall under the eaves at a dormer: its thickness and façade skin (4 cm when the floor has a façade). */
function wallUnder(floor: Floor | undefined, axis: 'x' | 'y', edge: number, inn: 1 | -1, uL: number, uR: number): { t: number; skin: number } | null {
  for (const w of floor?.walls ?? []) {
    if (!w.outer || w.angle != null || w.arc || w.horiz !== (axis === 'x')) continue;
    const [a0, a1, o0, o1] = axis === 'x' ? [w.rect[0], w.rect[2], w.rect[1], w.rect[3]] : [w.rect[1], w.rect[3], w.rect[0], w.rect[2]];
    if (Math.abs((inn > 0 ? o0 : o1) - edge) > 0.03 || a1 < uL + 1e-6 || a0 > uR - 1e-6) continue;
    return { t: o1 - o0, skin: floor!.facade ? 0.04 : 0 };
  }
  return null;
}

/** A dormer's frame on a roof: rect and eave (above the floor) are the roof's, `full` the floor's
 *  height when the floor is under the roof (knee walls), else null. Throws with the dormer's src
 *  when it does not fit. */
export function dormerFrame(d: Dormer, roof: Roof, rect: Rect, eave: number, axis: 'x' | 'y', full: number | null, T: number, floor?: Floor): DormerFrame {
  const { edge, inn, span, pitch: deg, lift } = slopeOf(roof, axis, rect, d.side);
  eave += lift;                                  // a side whose eaves stand higher (#887)
  const pitch = (deg * Math.PI) / 180;
  let slope = Math.tan(pitch);
  let tp = T / Math.cos(pitch);
  const sd = Math.tan((d.pitch * Math.PI) / 180);
  const [w0, w1] = axis === 'x' ? [rect[0], rect[2]] : [rect[1], rect[3]];
  const uL = d.at - d.width / 2, uR = d.at + d.width / 2;
  if (uL < w0 + 0.05 || uR > w1 - 0.05) {
    throw new Error(`${d.src}: the dormer (${uL.toFixed(2)} to ${uR.toFixed(2)} along ${axis}) does not fit inside the roof's walls (${w0.toFixed(2)} to ${w1.toFixed(2)})`);
  }
  const vf = d.setback;
  const P = slopeProfile(roof, span, T, deg), gam = P.gam;
  const zp = (v: number) => (gam ? eave + P.rise(v) : eave + v * slope);
  const zb = zp(vf);
  if (gam) { tp = P.top(vf) - P.rise(vf); slope = gam.s1; }
  const zf = d.eave ?? (full !== null && full > zb + tp + 0.5 ? full : zb + tp + 1.2);
  if (zf < zb + tp + 0.4) {
    throw new Error(`${d.src}: its eaves (${lenText(zf, 2)}) must be at least 0.4 m above the roof at its front (${lenText((zb + tp), 2)}): raise eave or reduce setback`);
  }
  // ve: where its cheeks meet the slope's underside; end(u): where its roof's underside meets the
  // slope's underside (beyond that it would be inside the slope); holeEnd: where the slope's top
  // comes up to its roof, so the hole cut for it is covered all along
  let ve: number, holeEnd: number, zr: number, end: (u: number) => number;
  if (gam) {                                     // on a gambrel: against its profile, on either slope or across the break
    zr = d.type === 'gable' ? zf + (d.width / 2) * sd : 0;
    if (d.type === 'gable') {
      ve = P.riseIn(zf - eave);
      holeEnd = P.topIn(zf - eave);
      end = (u) => P.riseIn(zf + (d.width / 2 - Math.abs(u - d.at)) * sd - eave);
    } else {
      const far = span + 1;
      ve = meets(P.rise, vf, zf - eave, sd, far);
      holeEnd = meets(P.top, vf, zf - eave, sd, far);
      if (!Number.isFinite(ve) || ve > span + 1e-6) throw new Error(`${d.src}: a shed dormer's pitch (${d.pitch}°) must be less than the roof's where it meets it (${roof.pitch}° above the break)`);
      zr = zf + (ve - vf) * sd;
      const v = ve;
      end = () => v;
    }
  } else if (d.type === 'gable') {
    zr = zf + (d.width / 2) * sd;
    ve = (zf - eave) / slope;
    holeEnd = (zf - eave - tp) / slope;
    end = (u) => (zf + (d.width / 2 - Math.abs(u - d.at)) * sd - eave) / slope;
  } else {
    if (sd >= slope - 1e-3) throw new Error(`${d.src}: a shed dormer's pitch (${d.pitch}°) must be less than the roof's (${deg}°)`);
    ve = (zf - vf * sd - eave) / (slope - sd);
    holeEnd = (zf - vf * sd - eave - tp) / (slope - sd);
    zr = zf + (ve - vf) * sd;
    end = () => ve;
  }
  const reach = end(d.at);
  if (reach > span + 1e-6) {
    throw new Error(`${d.src}: the dormer reaches ${lenText(reach, 2)} up the slope, past the ${roof.type === 'shed' ? 'roof\'s high side' : 'ridge'} (${lenText(span, 2)}): make it lower, narrower or flatter`);
  }
  let win: DormerFrame['window'] = null;
  if (d.window) {
    const sill = d.window.sill ?? zb + tp + 0.12;
    const head = d.window.head ?? zf - 0.12;
    if (sill < zb + tp - 1e-6) throw new Error(`${d.src}.window: its sill (${lenText(sill, 2)}) is below the roof at the dormer's front (${lenText((zb + tp), 2)})`);
    if (head > zf + 1e-6) throw new Error(`${d.src}.window: its head (${lenText(head, 2)}) is above the dormer's eaves (${lenText(zf, 2)})`);
    if (head - sill < 0.3) throw new Error(`${d.src}.window: from sill ${sill.toFixed(2)} to head ${lenText(head, 2)} is less than 0.3 m`);
    win = { u0: d.at - d.window.width / 2, u1: d.at + d.window.width / 2, sill, head };
  }
  const at = (u: number, v: number, z: number): [number, number, number] =>
    axis === 'x' ? [u, edge + inn * v, z] : [edge + inn * v, u, z];
  const [a, b] = [edge + inn * vf, edge + inn * holeEnd].sort((p, q) => p - q);
  const hole: Rect = axis === 'x' ? [uL, a, uR, b] : [a, uL, b, uR];
  const under = (v: number) => zp(v);
  // a front on the outer wall (setback under the wall's thickness) carries the wall up: as thick, flush inside; on the
  // wall line itself (setback 0) out over the façade skin too, the eaves cut under it (#897)
  const wall = wallUnder(floor, axis, edge, inn, uL, uR);
  const tf = wall && vf < wall.t - 1e-6 ? Math.max(DORMER_WALL, wall.t - vf) : DORMER_WALL;
  const onWall = !!wall && vf <= 0.02, fo = onWall ? wall!.skin + vf : 0;
  const bend = gam && gam.run > vf + 1e-6 && gam.run < ve - 1e-6 ? gam.run : null;
  return { axis, edge, inn, uL, uR, vf, ve, holeEnd, end, zb, zf, zr, sd, slope, eave, tp, under, bend, tf, fo, onWall, window: win, at, hole };
}
