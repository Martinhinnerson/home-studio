// The shore on sloped ground (#838, src/geom/shore.ts): the ground runs down into the water by a bank instead of
// standing above it on a wall all round the lake. A made-up plot, test/fixtures/shore.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { gridAt, terrainOf } from '../src/geom/terrain-mesh.ts';
import { waterOutline } from '../src/geom/site-features.ts';
import { inside, type P } from '../src/geom/site-shape.ts';
import type { V3 } from '../src/geom/mesh.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/shore/house.yaml'), 'utf8');
const noModels = { readFile: async () => { throw new Error('no models'); }, now: new Date(0) };

interface Tri { p: V3[]; nz: number; material: string }

async function lakeOf(text: string) {
  const house = loadHouse(text).house;
  const r = await build(house, noModels);
  const g = terrainOf(house.site)!;
  const f = house.site.features!.find((x) => x.type === 'water')!;
  const outline = waterOutline(f, house.site.plot);
  let node: SceneNode | undefined, ground: SceneNode | undefined;
  const walk = (list: SceneNode[]) => { for (const n of list) { if (n.name === f.name && n.extras?.feature === 'water') node = n; if (n.name === 'Ground') ground = n; walk(n.children ?? []); } };
  walk(r.nodes);
  const tris: Tri[] = [];
  for (const grp of node!.mesh!.groups.values()) {
    for (let k = 0; k < grp.pos.length; k += 9) {
      const p = [0, 3, 6].map((o) => [0, 1, 2].map((i) => grp.pos[k + o + i]! + node!.loc![i]!) as V3);
      const u = [0, 1, 2].map((i) => p[1]![i]! - p[0]![i]!), v = [0, 1, 2].map((i) => p[2]![i]! - p[0]![i]!);
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      tris.push({ p, nz: n[2]! / Math.hypot(...n), material: grp.material.name });
    }
  }
  // the water: the level triangles of the water's material, at its highest
  const water = Math.max(...tris.filter((t) => Math.abs(t.nz) > 0.999 && /water/i.test(t.material)).map((t) => t.p[0]![2]));
  return { house, g, outline, tris, water, ground: ground!, nodes: r.nodes };
}

const onPlotSide = (plot: number[], p: V3[]) => [[0, 0], [1, 1], [0, 2], [1, 3]].some(([axis, k]) => p.every((v) => Math.abs(v[axis!]! - plot[k!]!) < 1e-6));

/** The shore inside the plot, a point about every metre, with the way into the water. */
function shore(outline: P[], plot: number[]): { p: P; in: P }[] {
  const out: { p: P; in: P }[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (l < 0.3 || mid[0] < plot[0]! + 1 || mid[0] > plot[2]! - 1 || mid[1] < plot[1]! + 1) return;
    out.push({ p: mid, in: [-(b[1] - a[1]) / l, (b[0] - a[0]) / l] });
  });
  return out;
}

/** The height of the bank (not the water, not the lake's bed) over (x, y). */
function bankAt(tris: Tri[], [x, y]: P, bed: number): number | null {
  let best: number | null = null;
  for (const { p: [a, b, c], material, nz } of tris) {
    if (/water/i.test(material) || nz < 0.05 || a![2] < bed + 0.01) continue;
    const d = (b![0] - a![0]) * (c![1] - a![1]) - (c![0] - a![0]) * (b![1] - a![1]);
    const u = ((x - a![0]) * (c![1] - a![1]) - (c![0] - a![0]) * (y - a![1])) / d;
    const v = ((b![0] - a![0]) * (y - a![1]) - (x - a![0]) * (b![1] - a![1])) / d;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const z = a![2] + u * (b![2] - a![2]) + v * (c![2] - a![2]);
    if (best === null || z > best) best = z;
  }
  return best;
}

describe('the shore of a lake on sloped ground', async () => {
  const lake = await lakeOf(TEXT);
  const { house, g, outline, tris, water } = lake;
  const plot = house.site.plot, bed = water + 0.04 - 1.2;

  test('the ground stands well above the water along most of the shore, as in the fault', () => {
    const high = shore(outline, plot).filter(({ p }) => gridAt(g, p[0], p[1]) - water > 0.25);
    expect(high.length).toBeGreaterThan(shore(outline, plot).length / 2);
  });

  test('no upright face stands out of the water inside the plot', () => {
    for (const t of tris) {
      if (onPlotSide(plot, t.p) || Math.max(...t.p.map((v) => v[2])) <= water + 0.03) continue;
      expect(t.nz).toBeGreaterThan(0.35);               // a slope, also where the outline turns sharply: never a wall
    }
  });

  test('from the ground at the outline the bank goes down under the water', () => {
    for (const { p, in: n } of shore(outline, plot)) {
      const at = (d: number) => bankAt(tris, [p[0] + n[0] * d, p[1] + n[1] * d], bed);
      expect(at(0.02)!).toBeGreaterThan(water);
      expect(Math.abs(at(0.02)! - gridAt(g, p[0], p[1]))).toBeLessThan(0.08);     // it starts on the ground: no step
      let under: number | null = null;
      for (let d = 0.05; d < 4; d += 0.05) { const z = at(d); if (z !== null && z < water) { under = d; break; } }
      expect(under).not.toBeNull();
    }
  });

  test('the bank meets the ground all along the outline, and stays on the water\'s side', () => {
    for (const t of tris) for (const v of t.p) {
      const on = outline.some((a, i) => {
        const b = outline[(i + 1) % outline.length]!, dx = b[0] - a[0], dy = b[1] - a[1];
        const s = Math.max(0, Math.min(1, ((v[0] - a[0]) * dx + (v[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(a[0] + s * dx - v[0], a[1] + s * dy - v[1]) < 1e-4;
      });
      expect(on || inside([v[0], v[1]], outline)).toBe(true);
      // (at the plot's edge the bank's end is closed, down the edge, which the outline runs along)
      if (on && v[2] > water + 0.001 && !onPlotSide(plot, [v])) expect(v[2]).toBeCloseTo(gridAt(g, v[0], v[1]), 4);
    }
  });

  // (the level water and bed are cut on the ground's grid, as before; the sides were too)
  test('the bank is a small part of the model', () => expect(tris.filter((t) => Math.abs(t.nz) < 0.999).length).toBeLessThan(900));

  test('the ground pattern runs on over the shore: both are placed from the same corner', async () => {
    const r = await build(loadHouse(TEXT).house, noModels), found: SceneNode[] = [];
    const walk = (list: readonly SceneNode[]) => { for (const n of list) { if (n.extras?.feature === 'water' || n.name === 'Ground') found.push(n); walk(n.children ?? []); } };
    walk(r.nodes);
    expect(found.length).toBe(2);
    expect(found.map((n) => n.loc!.slice(0, 2))).toEqual([[0, 0], [0, 0]]);
  });

  test('a garden pond with a rim of stones keeps its sides and stones', async () => {
    const pond = await lakeOf(TEXT.replace(/points: \[\[0, 0\], \[40, 0\].*?\], radius: 1\.5/, 'points: [[8, 13], [14, 13], [14, 16], [8, 16]], radius: 0.5'));
    expect(pond.tris.some((t) => Math.abs(t.nz) < 0.01 && /soil/i.test(t.material))).toBe(true);
    const natural = await lakeOf(TEXT.replace(/points: \[\[0, 0\], \[40, 0\].*?\], radius: 1\.5/, 'points: [[8, 13], [14, 13], [14, 16], [8, 16]], rim: false, radius: 0.5'));
    expect(natural.tris.some((t) => Math.abs(t.nz) < 0.01 && Math.max(...t.p.map((v) => v[2])) > natural.water + 0.03)).toBe(false);
  });

  test('at a retaining wall on the shore the side stays upright', async () => {
    const walled = await lakeOf(TEXT.replace('radius: 1.5, depth: 1.2}', `radius: 1.5, depth: 1.2}
    - {type: wall, name: Quay, points: [[15, 10.3], [20, 11]], width: 0.3, height: 0.3, retain: {upper: 0.8, lower: 0.1}}`));
    expect(walled.tris.some((t) => Math.abs(t.nz) < 0.01 && !onPlotSide(plot, t.p) && Math.max(...t.p.map((v) => v[2])) > walled.water + 0.1)).toBe(true);
  });
});
