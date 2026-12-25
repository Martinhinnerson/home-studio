// Dormers: where a dormer sits on its roof's slope and how high its parts are. The roof builder
// (roof.ts) draws it and cuts the slope; the floor's sloping ceiling (site.ts) rises under it.
// Coordinates along the slope: u along the ridge, d inwards from the roof's edge over the wall
// (the eaves' wall line), z above the floor.

import { lenText } from '../core/display-units.ts';
import type { Dormer, Rect, Roof, Side } from '../core/spec.ts';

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
  slope: number;            // the parent's slope
  eave: number;             // the parent's eaves at the wall line
  tp: number;               // the parent roof's thickness, measured vertically
  window: { u0: number; u1: number; sill: number; head: number } | null;
  /** world point from (u, d, z) */
  at(u: number, d: number, z: number): [number, number, number];
  /** the world rectangle of the hole it cuts in the slope */
  hole: Rect;
}

/** The slope a dormer's side faces on a roof with ridge `axis` over rect: its wall line and inward sign. */
export function slopeOf(roof: Roof, axis: 'x' | 'y', rect: Rect, side: Side): { edge: number; inn: 1 | -1; span: number } {
  const [x0, y0, x1, y1] = rect;
  const across = axis === 'x' ? y1 - y0 : x1 - x0;
  const span = roof.type === 'shed' ? across : across / 2;
  switch (side) {
    case 's': return { edge: y0, inn: 1, span };
    case 'n': return { edge: y1, inn: -1, span };
    case 'w': return { edge: x0, inn: 1, span };
    default: return { edge: x1, inn: -1, span };
  }
}

/** A dormer's frame on a roof: rect and eave (above the floor) are the roof's, `full` the floor's
 *  height when the floor is under the roof (knee walls), else null. Throws with the dormer's src
 *  when it does not fit. */
export function dormerFrame(d: Dormer, roof: Roof, rect: Rect, eave: number, axis: 'x' | 'y', full: number | null, T: number): DormerFrame {
  const pitch = (Number(roof.pitch) * Math.PI) / 180;
  const slope = Math.tan(pitch), tp = T / Math.cos(pitch);
  const sd = Math.tan((d.pitch * Math.PI) / 180);
  const { edge, inn, span } = slopeOf(roof, axis, rect, d.side);
  const [w0, w1] = axis === 'x' ? [rect[0], rect[2]] : [rect[1], rect[3]];
  const uL = d.at - d.width / 2, uR = d.at + d.width / 2;
  if (uL < w0 + 0.05 || uR > w1 - 0.05) {
    throw new Error(`${d.src}: the dormer (${uL.toFixed(2)} to ${uR.toFixed(2)} along ${axis}) does not fit inside the roof's walls (${w0.toFixed(2)} to ${w1.toFixed(2)})`);
  }
  const vf = d.setback;
  const zp = (v: number) => eave + v * slope;
  const zb = zp(vf);
  const zf = d.eave ?? (full !== null && full > zb + tp + 0.5 ? full : zb + tp + 1.2);
  if (zf < zb + tp + 0.4) {
    throw new Error(`${d.src}: its eaves (${lenText(zf, 2)}) must be at least 0.4 m above the roof at its front (${lenText((zb + tp), 2)}): raise eave or reduce setback`);
  }
  // ve: where its cheeks meet the slope's underside; end(u): where its roof's underside meets the
  // slope's underside (beyond that it would be inside the slope); holeEnd: where the slope's top
  // comes up to its roof, so the hole cut for it is covered all along
  let ve: number, holeEnd: number, zr: number, end: (u: number) => number;
  if (d.type === 'gable') {
    zr = zf + (d.width / 2) * sd;
    ve = (zf - eave) / slope;
    holeEnd = (zf - eave - tp) / slope;
    end = (u) => (zf + (d.width / 2 - Math.abs(u - d.at)) * sd - eave) / slope;
  } else {
    if (sd >= slope - 1e-3) throw new Error(`${d.src}: a shed dormer's pitch (${d.pitch}°) must be less than the roof's (${roof.pitch}°)`);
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
  return { axis, edge, inn, uL, uR, vf, ve, holeEnd, end, zb, zf, zr, sd, slope, eave, tp, window: win, at, hole };
}
