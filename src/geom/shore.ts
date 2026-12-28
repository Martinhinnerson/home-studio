// The shore of a lake or natural pond on sloped ground (#838, docs/terrain-plan.md): the ground runs down into the
// water. The water's level is the lowest ground round its outline, so everywhere else the ground stands above it.
// A bank goes from the ground at the outline down under the water, on the water's side: it goes on at the
// ground's own slope (between BANK.flat and BANK.steep), a little uneven, and is stone and earth where it would be
// steeper than that. The ground itself (the solved terrain, contours, cut and fill, the plan) is not touched.

import { Mesh, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';
import type { Rect } from '../core/spec.ts';
import { areaOf, type P } from './site-shape.ts';
import { gridAt } from './terrain-mesh.ts';
import type { TerrainGrid } from './terrain.ts';

/** Slopes in metres of drop per metre out from the shore; `run` the widest a bank gets (a higher drop is steeper),
 *  `least` the narrowest; `quay` how near a retaining wall's line the shore stays upright; `turn` how much of the
 *  shore to each side decides which way the bank goes. */
export const BANK = { flat: 0.45, steep: 1, run: 2.5, least: 0.3, step: 0.8, quay: 0.8, turn: 1.6 };

/** A value between 0 and 1 that varies smoothly over the ground, the same for the same place every time. */
function noise(x: number, y: number): number {
  const hash = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  return (hash(i, j) * (1 - su) + hash(i + 1, j) * su) * (1 - sv) + (hash(i, j + 1) * (1 - su) + hash(i + 1, j + 1) * su) * sv;
}

/** Where along a-b (0..1) it crosses the grid's lines and the plot's sides, and often enough for a smooth bank. */
function cutsOf(g: TerrainGrid, plot: Rect, a: P, b: P): number[] {
  const d = [b[0] - a[0], b[1] - a[1]], ts = [0, 1];
  const add = (t: number) => { if (t > 1e-6 && t < 1 - 1e-6) ts.push(t); };
  for (const k of [0, 1]) {
    if (Math.abs(d[k]!) < 1e-12) continue;
    const o = k ? g.y0 : g.x0;
    const [u0, u1] = [(a[k]! - o) / g.step, (b[k]! - o) / g.step].sort((p, q) => p - q);
    for (let n = Math.ceil(u0!); n <= Math.floor(u1!); n++) add((o + n * g.step - a[k]!) / d[k]!);
    add((plot[k]! - a[k]!) / d[k]!);
    add((plot[k + 2]! - a[k]!) / d[k]!);
  }
  const n = Math.ceil(Math.hypot(d[0]!, d[1]!) / BANK.step);
  for (let i = 1; i < n; i++) add(i / n);
  ts.sort((p, q) => p - q);
  return ts.filter((t, i) => !i || t - ts[i - 1]! > 1e-6);
}

function nearBreak(g: TerrainGrid, [x, y]: P): boolean {
  return (g.breaks ?? []).some(({ a, b }) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) < BANK.quay;
  });
}

/** A triangle, its corners turned so that it faces `want`; `nrm`: each corner's normal (else the flat one). */
function tri(mesh: Mesh, a: V3, b: V3, c: V3, m: Material, want: V3 = [0, 0, 1], nrm?: [V3, V3, V3]): void {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
  if (Math.hypot(n[0]!, n[1]!, n[2]!) < 1e-9) return;
  if (n[0]! * want[0] + n[1]! * want[1] + n[2]! * want[2] < 0) mesh.tri(a, c, b, m, nrm && [nrm[0], nrm[2], nrm[1]]);
  else mesh.tri(a, b, c, m, nrm);
}

const unit = (x: number, y: number, z: number): V3 => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };

/** A cross-section of the bank: at the outline on the ground, at its foot of stones, under the water. With the
 *  normals of the ground at its top (as the plot's ground has it) and of the slope below. */
interface Cross { top: V3; mid: V3; low: V3; steep: boolean; nTop: V3; nSlope: V3 }

/** A short stretch of the outline: bank, quay (upright, at a retaining wall), or none (along or past the plot's
 *  edge). `left`: towards the water. */
interface Piece { a: P; b: P; kind: 'bank' | 'quay' | 'none'; left: P; length: number }

/** The bank round `outline` (counter-clockwise, the water inside) into `mesh`. `water`: the water surface's level,
 *  `bed`: its bottom's. `ground`: the material of the plot's ground, `stone`: of the foot of the bank. */
export function shoreBank(mesh: Mesh, g: TerrainGrid, plot: Rect, outline: P[], water: number, bed: number, ground: Material, stone: Material): void {
  const n = outline.length;
  let around = 0;
  for (let i = 0; i < n; i++) around += Math.hypot(outline[(i + 1) % n]![0] - outline[i]![0], outline[(i + 1) % n]![1] - outline[i]![1]);
  const widest = Math.min(BANK.run, areaOf([outline]) / (around || 1));       // a narrow water's banks do not cross it
  const E = 1e-6;
  const sideOf = ([x, y]: P): 0 | 1 | null => (Math.abs(x - plot[0]) < E || Math.abs(x - plot[2]) < E ? 0 : Math.abs(y - plot[1]) < E || Math.abs(y - plot[3]) < E ? 1 : null);
  const onSide = (a: P, b: P) => [[0, plot[0]], [1, plot[1]], [0, plot[2]], [1, plot[3]]].some(([k, v]) => Math.abs(a[k!]! - v!) < E && Math.abs(b[k!]! - v!) < E);
  const inPlot = ([x, y]: P) => x > plot[0] - E && x < plot[2] + E && y > plot[1] - E && y < plot[3] + E;
  const pieces: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const a = outline[i]!, b = outline[(i + 1) % n]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-4) continue;
    const at = (t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const ts = cutsOf(g, plot, a, b), left: P = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    for (let k = 0; k + 1 < ts.length; k++) {
      const p = at(ts[k]!), q = at(ts[k + 1]!), m: P = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      pieces.push({ a: p, b: q, left, length: (ts[k + 1]! - ts[k]!) * l, kind: onSide(p, q) || !inPlot(m) ? 'none' : nearBreak(g, m) ? 'quay' : 'bank' });
    }
  }
  const count = pieces.length;
  const piece = (i: number) => pieces[(i % count + count) % count]!;
  // which way the bank goes from the corner before piece i: the mean over a stretch of the shore, so that it turns
  // gently round the corners; at the plot's edge it keeps to the edge
  const lean = (i: number): P => {
    let x = 0, y = 0;
    for (const step of [-1, 1]) {
      let far = 0;
      for (let k = step < 0 ? i - 1 : i; far < BANK.turn && Math.abs(k - i) <= count / 2; k += step) {
        const s = piece(k);
        if (s.kind !== 'bank') break;
        const w = Math.min(s.length, BANK.turn - far);
        x += s.left[0] * w; y += s.left[1] * w; far += s.length;
      }
    }
    const p = piece(i).a;
    if (piece(i - 1).kind !== 'bank' || piece(i).kind !== 'bank') { const side = sideOf(p); if (side === 0) x = 0; else if (side === 1) y = 0; }
    const l = Math.hypot(x, y);
    return l < 1e-9 ? piece(i).left : [x / l, y / l];
  };
  const cross = (p: P, dir: P): Cross => {
    const z = gridAt(g, p[0], p[1]), drop = Math.max(0.01, z - water);
    // how the ground falls here: its rise a metre landward
    const slope = Math.min(BANK.steep, Math.max(BANK.flat, gridAt(g, p[0] - dir[0], p[1] - dir[1]) - z));
    const rough = noise(p[0] * 0.7, p[1] * 0.7) * 0.7 + noise(p[0] * 2.1 + 17, p[1] * 2.1) * 0.3;
    const run = Math.max(BANK.least, Math.min(widest, drop / slope) * (0.7 + 0.6 * rough));
    const foot = Math.min(drop * 0.5, 0.02 + 0.1 * noise(p[0] * 1.3 + 5, p[1] * 1.3 + 9));      // the wet stones' height over the water: a thin uneven line, not an edge
    const reach = run * (drop - foot) / drop;
    const along = (d: number, h: number): V3 => [p[0] + dir[0] * d, p[1] + dir[1] * d, h];
    const h = g.step / 2, dx = gridAt(g, p[0] + h, p[1]) - gridAt(g, p[0] - h, p[1]), dy = gridAt(g, p[0], p[1] + h) - gridAt(g, p[0], p[1] - h);
    const fall = (drop - foot) / Math.max(reach, 0.01);
    return { top: [p[0], p[1], z], mid: along(reach, water + foot), low: along(run + 0.5, Math.max(bed + 0.02, water - 0.3)),
      steep: drop / run > 1.15, nTop: unit(-dx / g.step, -dy / g.step, 1), nSlope: unit(dir[0] * fall, dir[1] * fall, 1) };
  };
  /** `next`'s foot never behind `last`'s: where the outline turns sharper than the bank is wide they meet in one. */
  const unfold = (last: Cross, next: Cross) => {
    const dx = next.top[0] - last.top[0], dy = next.top[1] - last.top[1];
    for (const k of ['mid', 'low'] as const) if ((next[k][0] - last[k][0]) * dx + (next[k][1] - last[k][1]) * dy < 0) next[k] = [...last[k]];
  };
  // from where a bank begins (or anywhere, for one that goes all round)
  const start = Math.max(0, pieces.findIndex((s, i) => s.kind === 'bank' && piece(i - 1).kind !== 'bank'));
  let first: Cross | null = null, last: Cross | null = null;
  for (let j = 0; j < count; j++) {
    const i = start + j, s = piece(i);
    if (s.kind !== 'bank') last = null;
    if (s.kind === 'none') continue;
    const { a, b } = s;
    const za = gridAt(g, a[0], a[1]), zb = gridAt(g, b[0], b[1]);
    const out: V3 = [s.left[0], s.left[1], 0];
    if (s.kind === 'quay' || Math.max(za, zb) <= water + 0.02) {
      // upright: a retaining wall's foot, or ground no higher than the water (the water's own edge, seen from land)
      const quay = s.kind === 'quay';
      const A: V3 = [a[0], a[1], quay ? bed : za], B: V3 = [b[0], b[1], quay ? bed : zb];
      const C: V3 = [b[0], b[1], quay ? zb : water], D: V3 = [a[0], a[1], quay ? za : water];
      const face: V3 = quay ? out : [-out[0], -out[1], 0];
      tri(mesh, A, B, C, stone, face);
      tri(mesh, A, C, D, stone, face);
      last = null;
      continue;
    }
    const l: Cross = last ?? cross(a, lean(i));
    const closes: boolean = j === count - 1 && !!first && piece(i + 1).kind === 'bank';
    const r: Cross = closes ? first! : cross(b, lean(i + 1));
    if (!closes) unfold(l, r);
    first ??= l;
    last = r;
    const upper = l.steep && r.steep ? stone : ground;
    tri(mesh, l.top, r.top, r.mid, upper, undefined, [l.nTop, r.nTop, r.nSlope]);
    tri(mesh, l.top, r.mid, l.mid, upper, undefined, [l.nTop, r.nSlope, l.nSlope]);
    tri(mesh, l.mid, r.mid, r.low, stone);
    tri(mesh, l.mid, r.low, l.low, stone);
    // where the bank stops at the plot's edge, its end is closed, as the plot's edge is
    for (const [p, c, other, sign] of [[a, l, piece(i - 1), -1], [b, r, piece(i + 1), 1]] as const) {
      if (other.kind === 'bank' || sideOf(p) === null) continue;
      const want: V3 = [sign * (b[0] - a[0]), sign * (b[1] - a[1]), 0];
      const under: V3 = [p[0], p[1], c.low[2]];
      tri(mesh, under, c.low, c.mid, ground, want);
      tri(mesh, under, c.mid, c.top, ground, want);
    }
  }
}
