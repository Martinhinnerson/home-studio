// Roof windows (#123): a window lying in a roof's slope. The slope is cut through over the window's
// rectangle (like a dormer's hole) and a frame and glass lie in the cut. Coordinates as dormer.ts:
// u along the ridge, s up the slope from the wall line (slope length), z above the roof's floor.

import { lenText } from '../core/display-units.ts';
import type { Rect, Roof, RoofWindow } from '../core/spec.ts';
import { slopeOf } from './dormer.ts';
import { gambrelOf } from './gambrel.ts';
import { halfHipOf } from './half-hip.ts';
import { Mesh, type V3 } from './mesh.ts';
import type { Materials } from './materials.ts';
import { slab3, zAt, type Plane } from './roof-faces.ts';

export interface WinFrame {
  win: RoofWindow;
  hole: Rect;                              // the plan rectangle cut from the slope
  /** the world point at u along the ridge and s up the slope, on the plane */
  at(u: number, s: number, plane: Plane): V3;
}

/** The frame of each roof window of a roof with ridge `axis` over `rect`; throws with the window's src when it does not fit. */
export function roofWindowFrames(roof: Roof, rect: Rect, axis: 'x' | 'y'): WinFrame[] {
  const list = roof.windows ?? [];
  return list.map((w) => {
    if (roof.type !== 'shed' && (axis === 'x') !== (w.side === 'n' || w.side === 's')) {
      throw new Error(`${w.src}: the ridge runs along ${axis}, so the slopes face ${axis === 'x' ? 'n and s' : 'e and w'}, not ${w.side}`);
    }
    const { edge, inn, span, pitch } = slopeOf(roof, axis, rect, w.side);
    const cos = Math.cos((pitch * Math.PI) / 180);             // (a gable's sides may have unlike pitches, #887)
    const [w0, w1] = axis === 'x' ? [rect[0], rect[2]] : [rect[1], rect[3]];
    const uL = w.at - w.width / 2, uR = w.at + w.width / 2;
    if (uL < w0 + 0.05 || uR > w1 - 0.05) {
      throw new Error(`${w.src}: the window (${uL.toFixed(2)} to ${uR.toFixed(2)} along ${axis}) does not fit inside the roof's walls (${w0.toFixed(2)} to ${w1.toFixed(2)})`);
    }
    // how far in from the wall line a point s up the slope lies: on a gambrel up the steep slope to the break, then
    // up the flatter one (#877); a window lies on one of them
    const gam = roof.type === 'gambrel' ? gambrelOf(roof, span) : null;
    const lower = gam ? gam.run * Math.hypot(1, gam.s1) : Infinity;
    const c1 = gam ? 1 / Math.hypot(1, gam.s1) : cos, c2 = gam ? 1 / Math.hypot(1, gam.s2) : cos;
    const inAt = (s: number) => (s <= lower ? s * c1 : gam!.run + (s - lower) * c2);
    if (gam && w.up < lower - 1e-6 && w.up + w.height > lower + 1e-6) {
      throw new Error(`${w.src}: the window lies across the break of the gambrel (${lenText(lower, 2)} up the slope): put it wholly below or above it`);
    }
    const d0 = inAt(w.up), d1 = inAt(w.up + w.height);
    if (d1 > span - 0.05) {
      const len = gam ? lower + (span - gam.run) / c2 : span / cos;
      throw new Error(`${w.src}: the window reaches ${lenText((w.up + w.height), 2)} up the slope, past the ${roof.type === 'shed' ? 'roof\'s high side' : 'ridge'} (the slope is ${lenText(len, 2)}): lower it or make it shorter`);
    }
    if (roof.type === 'hip' && Math.max(d1, 0) > Math.min(uL - w0, w1 - uR) + 1e-6) {
      throw new Error(`${w.src}: on a hip roof the window must lie clear of the hips (${lenText(Math.min(uL - w0, w1 - uR), 2)} from the wall corner, it reaches ${lenText(d1, 2)} up): move it towards the middle of the slope`);
    }
    // on a half-hipped roof clear of its hips, which start where the slope reaches their eaves at the gable walls (#886)
    const hh = halfHipOf(roof, span, Math.tan((Number(roof.pitch) * Math.PI) / 180));
    if (hh) {
      const ends = new Set(roof.against ?? []), [sW0, sW1] = axis === 'x' ? ['w', 'e'] : ['s', 'n'];
      const room = Math.min(ends.has(sW0 as RoofWindow['side']) ? Infinity : uL - w0, ends.has(sW1 as RoofWindow['side']) ? Infinity : w1 - uR);
      if (d1 - hh.k > room + 1e-6) {
        throw new Error(`${w.src}: on a half-hipped roof the window must lie clear of the hips (it reaches ${lenText(d1, 2)} up, ${lenText(Math.max(0, room + hh.k), 2)} there): move it towards the middle of the slope, or lower it`);
      }
    }
    const [a, b] = [edge + inn * d0, edge + inn * d1].sort((p, q) => p - q);
    const hole: Rect = axis === 'x' ? [uL, a, uR, b] : [a, uL, b, uR];
    const at = (u: number, s: number, plane: Plane): V3 => {
      const v = edge + inn * (gam ? (w.up >= lower - 1e-6 ? gam.run + (s - lower) * c2 : s * c1) : s * cos);
      const [x, y] = axis === 'x' ? [u, v] : [v, u];
      return [x, y, zAt(plane, x, y)];
    };
    return { win: w, hole, at };
  });
}

/** The flashing, frame and glass of a roof window on `plane` (the slope's underside), the slope `dt` thick:
 *  a metal collar round the cut on the roof's top, the sash (in its `frame` material) and the glass. */
export function roofWindowMesh(f: WinFrame, plane: Plane, dt: number, mats: Materials): Mesh {
  const { win: w } = f, m = new Mesh();
  const frame = mats.get(w.frame ?? 'frame'), glass = mats.get('glass'), metal = mats.get('roof_metal');
  const uL = w.at - w.width / 2, uR = w.at + w.width / 2, s0 = w.up, s1 = w.up + w.height, fr = 0.06, fl = 0.07;
  const quad = (a: number, b: number, c: number, d: number): V3[] => [f.at(a, c, plane), f.at(b, c, plane), f.at(b, d, plane), f.at(a, d, plane)];
  const lift = (pts: V3[], dz: number): V3[] => pts.map(([x, y, z]) => [x, y, z + dz] as V3);
  // the flashing: a collar 7 cm wide round the cut, lying on the roof's top
  const collar = (a: number, b: number, c: number, d: number) => slab3(m, lift(quad(a, b, c, d), dt), 0.012, metal);
  collar(uL - fl, uR + fl, s0 - fl, s0);
  collar(uL - fl, uR + fl, s1, s1 + fl);
  collar(uL - fl, uL, s0, s1);
  collar(uR, uR + fl, s0, s1);
  // the sash stands 3 cm proud of the slope's top; its four bars
  const bar = (a: number, b: number, c: number, d: number) => slab3(m, lift(quad(a, b, c, d), dt), 0.035, frame);
  bar(uL, uL + fr, s0, s1);
  bar(uR - fr, uR, s0, s1);
  bar(uL + fr, uR - fr, s0, s0 + fr);
  bar(uL + fr, uR - fr, s1 - fr, s1);
  // the glass in the middle of the slope's thickness
  slab3(m, lift(quad(uL + fr, uR - fr, s0 + fr, s1 - fr), dt * 0.4), 0.02, glass);
  return m;
}
