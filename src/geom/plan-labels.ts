// Label placement for the plan (#470): room names and device/power labels kept inside their room, off walls and off symbols.
// Hard obstacles are walls and device/lamp symbols; soft ones are furniture and stairs. Shared by the editor plan,
// render-plan and the drawing export.
import type { Door, Floor, P2, Rect, Room, Side } from '../core/spec.ts';
import { hasSwing, swingLeaves } from './door-forms.ts';
import { roomGeometry } from './room-geometry.ts';
import { deviceSymbols, DEVICE_SYMBOL_RADIUS } from './plan-devices.ts';
import { itemFootprint } from '../app/plan-items.ts';

export interface LabelPlace { x: number; y: number; scale: number; area: boolean; box: Rect }

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

/** The ink box of a room label centred at (x, y): the name above the baseline, the area line below. */
export function roomLabelBox(name: string, x: number, y: number, area: number, scale = 1, showArea = true): Rect {
  const tiny = area <= .5;
  const chars = Math.max(name.length, showArea && !tiny ? 8 : 0);
  const hw = chars * .105 * scale / 2 + .03;
  return [x - hw, y - (showArea && !tiny ? .25 : .05) * scale, x + hw, y + .17 * scale];
}

export interface Obstacles { hard: Rect[]; soft: Rect[] }

export function labelObstacles(f: Floor): Obstacles {
  const hard: Rect[] = (f.walls ?? []).map(w => w.rect as Rect);
  const r = DEVICE_SYMBOL_RADIUS;
  for (const s of deviceSymbols(f)) for (const [x, y] of s.points) hard.push([x - r, y - r, x + r, y + r]);
  const soft: Rect[] = (f.stairs ?? []).map(s => s.rect as Rect);
  for (const it of [...(f.furniture ?? []), ...(f.devices ?? [])]) {
    if (it.type === 'rug') continue;
    const fp = itemFootprint(it);
    if (!fp) continue;
    const a = fp.rot * Math.PI / 180, hw = (Math.abs(Math.cos(a)) * fp.w + Math.abs(Math.sin(a)) * fp.d) / 2, hh = (Math.abs(Math.sin(a)) * fp.w + Math.abs(Math.cos(a)) * fp.d) / 2;
    soft.push([fp.x - hw, fp.y - hh, fp.x + hw, fp.y + hh]);
  }
  return { hard, soft };
}

const cost = (b: Rect, o: Obstacles, taken: Rect[]) =>
  [o.hard.reduce((s, r) => s + overlap(b, r), 0) + taken.reduce((s, r) => s + overlap(b, r), 0), o.soft.reduce((s, r) => s + overlap(b, r), 0)];

function inside(room: Room, b: Rect): boolean {
  const g = roomGeometry(room), [x0, y0, x1, y1] = b, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  return [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [mx, y0], [mx, y1], [x0, my], [x1, my]].every(p => g.contains(p as [number, number]));
}

/** Where each room's label goes (same order as f.rooms): the room's own label point if it is clear, else the nearest clear spot, else smaller text, then the name alone. */
export function placeRoomLabels(f: Floor): LabelPlace[] {
  const base = labelObstacles(f), taken: Rect[] = [];
  // a floor opening (void, hatch or stairwell) is no floor to write on (#513); the well labels sit inside them, so only room names avoid them
  const o: Obstacles = { hard: [...base.hard, ...(f.wells ?? []).flatMap(w => w.rects as Rect[])], soft: base.soft };
  return f.rooms.map(room => {
    const g = roomGeometry(room), name = room.name || room.key, [lx, ly] = g.label;
    const variants: [number, boolean][] = [[1, true], [.8, true], [.8, false], [.65, false]];
    let best: { score: number; p: LabelPlace } | undefined;
    for (const [vi, [scale, area]] of variants.entries()) {
      const [bx0, by0, bx1, by1] = g.bounds, step = .12;
      const cands: [number, number][] = [[lx, ly]];
      for (let x = bx0; x <= bx1; x += step) for (let y = by0; y <= by1; y += step) cands.push([x, y]);
      for (const [x, y] of cands) {
        const box = roomLabelBox(name, x, y, g.area, scale, area);
        if (!inside(room, box)) continue;
        const [hard, soft] = cost(box, o, taken);
        const score = hard * 1000 + soft * 20 + Math.hypot(x - lx, y - ly) * .02 + vi * .15;
        if (!best || score < best.score) best = { score, p: { x, y, scale, area, box } };
      }
      if (best && best.score < .15 + vi * .15 + 1.2) break;
    }
    const p = best?.p ?? { x: lx, y: ly, scale: 1, area: true, box: roomLabelBox(name, lx, ly, g.area) };
    taken.push(p.box);
    return p;
  });
}

/** A swinging door's sector, what the leaf passes over, as the plan draws it. */
export function swingPoly(d: Door): P2[] {
  const dirs: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
  const [x, y] = d.hinge, dx = d.free[0] - x, dy = d.free[1] - y, [nx, ny] = d.opens_vec ?? dirs[d.opens];
  const sign = dx * ny - dy * nx > 0 ? 1 : -1, angle = Math.min(180, Math.abs(d.swing)) * Math.PI / 180;
  const pts: P2[] = [[x, y]];
  for (let i = 0; i <= 6; i++) {
    const c = Math.cos(angle * i / 6), s = sign * Math.sin(angle * i / 6);
    pts.push([x + dx * c - dy * s, y + dx * s + dy * c]);
  }
  return pts;
}

export interface PowerLabelPlace { dx: number; baseline: number; anchor: 'start' | 'middle' | 'end'; size: number }

/** The ink box of a placed power label whose symbol is at (px, py). */
export function powerLabelBox(text: string, px: number, py: number, p: PowerLabelPlace): Rect {
  const w = text.length * p.size * .62, x = px + p.dx - (p.anchor === 'start' ? 0 : p.anchor === 'end' ? w : w / 2);
  return [x, py + p.baseline - p.size * .15, x + w, py + p.baseline + p.size * .85];
}

/** A power/device label beside its symbol at (px, py): the side that stays in the room and clear of walls and symbols, else smaller. */
export function placePowerLabel(f: Floor, text: string, px: number, py: number, o: Obstacles = labelObstacles(f)): PowerLabelPlace {
  const r = DEVICE_SYMBOL_RADIUS, rooms = (f.rooms ?? []).filter(rm => roomGeometry(rm).contains([px, py]));
  const m = .035;   // clear gap to every symbol, its own included (about 4 px at plan scale)
  // door swings too (#571)
  const swings: Rect[] = (f.doors ?? []).filter(hasSwing).flatMap(swingLeaves).map((d) => {
    const pts = swingPoly(d), xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  });
  const clutter = [...o.soft, ...swings];
  let best: { score: number; p: PowerLabelPlace } | undefined;
  for (const [vi, size] of [.2, .15].entries()) {
    const tw = text.length * size * .62, gap = r + m + .02, th = size, base = th * .35;
    const sides: [PowerLabelPlace, Rect][] = [];
    for (const extra of [0, .15, .3, .5]) for (const lift of [0, .12, -.12, .24, -.24, .36, -.36]) {
      sides.push([{ dx: gap + extra, baseline: lift - base, anchor: 'start', size }, [px + gap + extra, py + lift - th * .5, px + gap + extra + tw, py + lift + th * .6]]);
      sides.push([{ dx: -gap - extra, baseline: lift - base, anchor: 'end', size }, [px - gap - extra - tw, py + lift - th * .5, px - gap - extra, py + lift + th * .6]]);
    }
    for (const extra of [0, .15, .3]) for (const lift of [0, .2, -.2]) {
      sides.push([{ dx: lift, baseline: r + m + .02 + extra, anchor: 'middle', size }, [px + lift - tw / 2, py + r + m + extra, px + lift + tw / 2, py + r + m + extra + th * .9]]);
      sides.push([{ dx: lift, baseline: -r - m - extra - th * .85, anchor: 'middle', size }, [px + lift - tw / 2, py - r - m - extra - th, px + lift + tw / 2, py - r - m - extra]]);
    }
    sides.forEach(([p, box], i) => {
      const outside = rooms.length && !rooms.some(rm => inside(rm, box)) ? 1 : 0;
      const hard = o.hard.reduce((s, b) => s + overlap(box, [b[0] - m, b[1] - m, b[2] + m, b[3] + m]), 0);
      const soft = clutter.reduce((s, b) => s + overlap(box, b), 0);
      // covering anything at all is worse than the smaller text (#571)
      const score = outside * 10 + hard * 1000 + (soft > 1e-6 ? .6 + soft * 60 : 0) + vi * .5 + i * .001;
      if (!best || score < best.score) best = { score, p };
    });
    if (best && best.score < .5) break;
  }
  return best!.p;
}

export interface WellLabel { src: string; text: string; x: number; y: number; size: number }

/** Where "void" or "hatch" is written in each floor opening without a stair (#486): in its largest part, clear of walls,
 *  symbols and the room names (where the plan places them and where the editor's name tags sit); furniture if it can.
 *  An opening too small for the word gets none. */
export function placeWellLabels(f: Floor, words: Record<'void' | 'hatch', string>): WellLabel[] {
  const openings = (f.wells ?? []).filter((w) => w.kind);
  if (!openings.length) return [];
  const o = labelObstacles(f), taken: Rect[] = [];
  try {
    for (const p of placeRoomLabels(f)) taken.push(p.box);
    for (const room of f.rooms) { const g = roomGeometry(room); taken.push(roomLabelBox(room.name || room.key, g.label[0], g.label[1], g.area)); }
  } catch { /* a room outline that does not hold: the inspector says so */ }
  return openings.flatMap((w) => {
    const [x0, y0, x1, y1] = [...w.rects].sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0]!;
    const text = words[w.kind!];
    for (const size of [.16, .12]) {
      const hw = text.length * size * .3 + .04, hh = size * .6;
      if (x1 - x0 < 2 * hw || y1 - y0 < 2 * hh) continue;
      let best: { score: number; x: number; y: number } | undefined;
      for (const u of [.5, .35, .65, .2, .8, 0, 1]) for (const v of [.5, .3, .7, .15, .85, 0, 1]) {
        const x = x0 + hw + (x1 - x0 - 2 * hw) * u, y = y0 + hh + (y1 - y0 - 2 * hh) * v;
        const [hard, soft] = cost([x - hw, y - hh, x + hw, y + hh], o, taken);
        const score = hard! * 1000 + soft! * 20 + Math.hypot(u - .5, v - .5) * .05;
        if (!best || score < best.score) best = { score, x, y };
      }
      return [{ src: w.src, text, x: best!.x, y: best!.y, size }];
    }
    return [];
  });
}
