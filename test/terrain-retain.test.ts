// Retaining walls as breaklines (#160): a garden wall with `retain: {upper, lower}` fixes the ground on each side
// of it at its side's height and cuts the solver's links across it, so the ground steps sharply at the wall and
// stays smooth away from it. The wall runs from the lower ground to the upper plus its parapet. Without retain
// keys nothing changes.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stageCommands } from '../src/app/commands.ts';
import type { House } from '../src/core/spec.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import { buildFeature } from '../src/geom/site-features.ts';
import { clearTerrainCache, groundAt, solveTerrain, type TerrainGrid } from '../src/geom/terrain.ts';
import { terrainGround } from '../src/geom/terrain-mesh.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/terrain/retain.yaml'), 'utf8');
const house = (text = TEXT): House => loadHouse(text).house;
const grid = (h: House): TerrainGrid => solveTerrain(h.site)!;
/** The distance from p to the segment a-b. */
function segDist(p: number[], a: number[], b: number[]): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const WALL_Y = 7.25, UPPER = 1.8, LOWER = 0.6;   // the terrace wall, west to east: north (left) is upper

describe('retaining wall: the ground', () => {
  test('each side meets the wall at its retain height', () => {
    const g = grid(house());
    for (const x of [-7.5, -3.1, 0, 2.7, 9.33, 17.5]) {
      expect(groundAt(g, x, WALL_Y + 0.001)).toBeCloseTo(UPPER, 4);
      expect(groundAt(g, x, WALL_Y - 0.001)).toBeCloseTo(LOWER, 4);
    }
  });

  test('the step is sharp: no smoothing across the wall', () => {
    const g = grid(house());
    for (const x of [-5, 1.3, 12]) {
      // inside the cell the wall crosses, each side is flat at its height right up to the line
      for (const d of [0.24, 0.1, 0.01, 0.0001]) {
        expect(groundAt(g, x, WALL_Y + d)).toBeCloseTo(UPPER, 4);
        expect(groundAt(g, x, WALL_Y - d)).toBeCloseTo(LOWER, 4);
      }
    }
  });

  test('the angled wall steps too, and its open ends rejoin the slope', () => {
    const g = grid(house());
    const [a, b] = [[12, -4], [16.7, 0.3]], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];           // its left
    for (const t of [0.2, 0.5, 0.8]) {
      const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      expect(groundAt(g, p[0] + n[0] * 0.02, p[1] + n[1] * 0.02)).toBeCloseTo(0.9, 4);
      expect(groundAt(g, p[0] - n[0] * 0.02, p[1] - n[1] * 0.02)).toBeCloseTo(0.15, 4);
    }
    expect(Number.isFinite(groundAt(g, 11, -5))).toBe(true);
  });

  test('past an open end the step eases away: no single-cell cliff (#181)', () => {
    const g = grid(house());
    // steepest slope of the ground in the 1.2 m past each end (clear of the wall itself), sampled finely
    const side = (ln: number[][], x: number, y: number) => {
      const dx = ln[1][0] - ln[0][0], dy = ln[1][1] - ln[0][1], o = (dx * (y - ln[0][1]) - dy * (x - ln[0][0])) / Math.hypot(dx, dy);
      return Math.abs(o) < 0.03 ? 0 : Math.sign(o);               // 0: on the line (ambiguous), skipped
    };
    const steep = (pts: number[][], dir: number[], ln: number[][]) => {
      let worst = 0;
      for (const [x, y] of pts) {
        const x2 = x + dir[0] * 0.02, y2 = y + dir[1] * 0.02;
        if (side(ln, x, y) === 0 || side(ln, x, y) !== side(ln, x2, y2)) continue;      // not across the easing step itself
        worst = Math.max(worst, Math.abs(groundAt(g, x2, y2) - groundAt(g, x, y)) / 0.02);
      }
      return worst;
    };
    const grid2 = (x0: number, x1: number, y0: number, y1: number) => {
      const out: number[][] = [];
      for (let x = x0; x <= x1; x += 0.05) for (let y = y0; y <= y1; y += 0.05) out.push([x, y]);
      return out;
    };
    // the terrace wall ends at x = 18 and x = -8 (it runs along y = 7.25)
    for (const [a, b] of [[18.01, 19.3], [-9.3, -8.01]]) {
      const pts = grid2(a, b, 6.2, 8.3);
      for (const dir of [[0, 1], [1, 0]]) expect(steep(pts, dir, [[-8, WALL_Y], [18, WALL_Y]])).toBeLessThan(1.5);
    }
    // the same ground at the wall's middle is still a clean step
    expect(groundAt(g, 5, WALL_Y + 0.001) - groundAt(g, 5, WALL_Y - 0.001)).toBeCloseTo(UPPER - LOWER, 4);
    // and the difference between its two sides dies out past the end
    expect(Math.abs(groundAt(g, 18.9, WALL_Y + 0.05) - groundAt(g, 18.9, WALL_Y - 0.05))).toBeLessThan(0.15);
    // the angled wall's ends too
    const ang = [12, -4], dir = [4.7, 4.3], l = Math.hypot(dir[0], dir[1]);
    const t = [dir[0] / l, dir[1] / l];
    const pts: number[][] = [];
    for (let d = 0.02; d <= 1.2; d += 0.05) for (let o = -1.2; o <= 1.2; o += 0.05) pts.push([ang[0] - t[0] * d - t[1] * o, ang[1] - t[1] * d + t[0] * o]);
    for (const dir of [[0, 1], [1, 0]]) expect(steep(pts, dir, [[12, -4], [16.7, 0.3]])).toBeLessThan(1.5);
  });

  test('the far field stays smooth', () => {
    const h = house(), g = grid(h);
    const { nx, ny, step, x0, y0 } = g;
    let worst = 0;
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const x = x0 + i * step, y = y0 + j * step;
      if (segDist([x, y], [-8, WALL_Y], [18, WALL_Y]) < 3 || segDist([x, y], [12, -4], [16.7, 0.3]) < 3) continue;   // away from the walls
      const at = (a: number, b: number) => g.h[b * nx + a];
      const c = Math.max(Math.abs(at(i - 1, j) - 2 * at(i, j) + at(i + 1, j)), Math.abs(at(i, j - 1) - 2 * at(i, j) + at(i, j + 1)));
      worst = Math.max(worst, c);
    }
    expect(worst).toBeLessThan(0.03);                   // curvature per node, metres (the step itself is 1.2 m)
    // the upper side still rises to the plot's north corners, the lower falls to the south ones
    expect(groundAt(g, 5, 14.9)).toBeGreaterThan(2.2);
    expect(groundAt(g, 5, -9.9)).toBeLessThan(0.3);
  });

  test('the ground mesh has no face across the step', () => {
    const g = grid(house()), mesh = new Mesh();
    terrainGround(mesh, g, house().site.plot, [], 0, new Materials().get('ground'));
    const grp = [...mesh.groups.values()][0];
    let near = 0;
    for (let k = 0; k < grp.pos.length; k += 9) {
      const zs = [grp.pos[k + 2], grp.pos[k + 5], grp.pos[k + 8]], ys = [grp.pos[k + 1], grp.pos[k + 4], grp.pos[k + 7]];
      const xs = [grp.pos[k], grp.pos[k + 3], grp.pos[k + 6]];
      if (Math.min(...xs) < -7.4 || Math.max(...xs) > 17.4) continue;
      if (Math.max(...ys.map((y) => Math.abs(y - WALL_Y))) > 0.3) continue;
      if (Math.min(...zs) < 0) continue;                // the skirt's bottom
      near++;
      const lo = Math.min(...zs), hi = Math.max(...zs);
      expect(hi - lo).toBeLessThan(0.05);
    }
    expect(near).toBeGreaterThan(50);
  });
});

describe('retaining wall: the wall', () => {
  const zs = (h: House, id: string) => {
    const n = buildFeature(h, h.site.features!.find((f) => f.uid === id)!, new Materials(h.materials))[0];
    const out: number[] = [];
    for (const grp of n.mesh!.groups.values()) for (let k = 2; k < grp.pos.length; k += 3) out.push(grp.pos[k] + n.loc![2]);
    return [Math.min(...out), Math.max(...out)];
  };
  test('it spans from the lower ground to the upper height plus its parapet, with coping', () => {
    const h = house();
    const [lo, hi] = zs(h, 'terrace-wall');
    expect(lo).toBeCloseTo(LOWER - 0.1, 6);
    expect(hi).toBeCloseTo(UPPER + 0.01, 6);            // no parapet by default: a hair over the ground it holds (#992)
    const [lo2, hi2] = zs(h, 'bed-wall');
    expect(lo2).toBeCloseTo(0.15 - 0.1, 6);
    expect(hi2).toBeCloseTo(0.9 + 0.4, 6);
    const n = buildFeature(h, h.site.features!.find((f) => f.uid === 'terrace-wall')!, new Materials(h.materials))[0];
    expect([...n.mesh!.groups.values()].length).toBe(2); // the wall and its coping
  });
  test('without terrain it still builds from lower to upper', () => {
    const h = house(TEXT.replace(/  terrain:\n(    .*\n)+/, ''));
    expect(h.site.terrain).toBeUndefined();
    const [lo, hi] = zs(h, 'terrace-wall');
    expect(lo).toBeCloseTo(LOWER - 0.1, 6);
    expect(hi).toBeCloseTo(UPPER + 0.01, 6);
  });
});

describe('retaining wall: the file', () => {
  test('no retain gives identical output', () => {
    clearTerrainCache();
    const plain = house(TEXT.replace(/, retain: \{[^}]*\}/g, ''));
    const none = house(TEXT.replace(/  features:\n(    - .*\n)+/, ''));
    const a = grid(plain), b = grid(none);
    expect(a.breaks).toBeUndefined();
    expect(Array.from(a.h)).toEqual(Array.from(b.h));
    expect(plain.site.features!.find((f) => f.uid === 'terrace-wall')!.height).toBe(1.0);
    expect(plain.site.features!.find((f) => f.uid === 'terrace-wall')!.retain).toBeUndefined();
  });
  test('the normalizer checks it', () => {
    const bad = (s: string, re: RegExp) => expect(() => house(TEXT.replace('retain: {upper: 1.8, lower: 0.6}', s))).toThrow(re);
    bad('retain: {upper: 1.8, low: 0.6}', /retain|low/);
    bad('retain: {upper: "x", lower: 0.6}', /retain|upper/);
    bad('retain: {upper: 1.8, lower: 0.6}, gates: [{at: 3}]', /gates/);
    expect(() => house(TEXT.replace('type: lawn, name: Lawn,', 'type: lawn, name: Lawn, retain: {upper: 1},'))).toThrow(/retain/);
    const zero = house(TEXT.replace('retain: {upper: 1.8, lower: 0.6}', 'height: 0, retain: {upper: 1.8, lower: 0.6}'));
    expect(zero.site.features!.find((f) => f.uid === 'terrace-wall')!.height).toBe(0);
  });
  test('feature.add and feature.set take it', () => {
    const r = stageCommands(TEXT, [{ op: 'feature.add', type: 'wall', name: 'Low wall', points: [[-8, 0], [-2, 0]], retain: { upper: 0.5, lower: '20 cm' } }] as any);
    const f = r.document.raw().site.features.at(-1);
    expect(f.retain).toEqual({ upper: 0.5, lower: 0.2 });
    const g = grid(HouseDocument.parse(r.document.toString()).house());
    expect(groundAt(g, -5, 0.01)).toBeCloseTo(0.5, 4);
    expect(groundAt(g, -5, -0.01)).toBeCloseTo(0.2, 4);
    const r2 = stageCommands(r.document.toString(), [{ op: 'feature.set', feature: 'Low wall', retain: null }] as any);
    expect(r2.document.raw().site.features.at(-1).retain).toBeUndefined();
    const r3 = stageCommands(TEXT, [{ op: 'feature.set', feature: 'Terrace wall', retain: { upper: 2, lower: 0.5 }, height: 0.3 }] as any);
    expect(r3.document.raw().site.features[1].retain).toEqual({ upper: 2, lower: 0.5 });
    expect(() => stageCommands(TEXT, [{ op: 'feature.set', feature: 'Terrace wall', retain: 3 }] as any)).toThrow(/retain/);
  });
});
