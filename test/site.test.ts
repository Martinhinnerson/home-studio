// Roofs (several, each over its own rectangle and floor; gable, hip, flat, shed), attic ceilings and
// the ground plate.

import { describe, expect, test } from 'bun:test';
import { Materials } from '../src/geom/materials.ts';
import type { FloorBuild } from '../src/geom/scene.ts';
import type { Floor, House, Rect, Roof, Wall } from '../src/core/spec.ts';
import { buildGround, ceilingOf, without } from '../src/geom/site.ts';
import { buildRoofs } from '../src/geom/roof.ts';
import { boundsOf } from './site-ref.ts';

const wall = (rect: Rect, outer = true): Wall => ({ rect, horiz: rect[2] - rect[0] > rect[3] - rect[1], ops: [], outer, material: 'wall', src: 'x' });
const box = (x0: number, y0: number, x1: number, y1: number, t = 0.3): Wall[] =>
  [wall([x0, y0, x1, y0 + t]), wall([x0, y1 - t, x1, y1]), wall([x0, y0, x0 + t, y1]), wall([x1 - t, y0, x1, y1])];

function floor(id: string, z: number, walls: Wall[], extra: Partial<Floor> = {}): Floor {
  return { id, name: id, z, height: 2.5, cut: 1.25, sill: 0.9, head: 2.1, door_height: 2.05, facade: 'render', walls, doors: [], rooms: [],
    stairs: [], furniture: [], devices: [], lamps: [], motion: [], leaks: [], power: [], ...extra };
}
const roof = (x: Partial<Roof>): Roof => ({ name: 'Roof', type: 'gable', pitch: 35, overhang: 0.4, material: 'roof_tiles', gutters: 'roof_metal', src: 'site.roofs[0]', ...x });
function house(floors: Floor[], roofs: Roof[]): House {
  return { format: 1, name: 'T', language: 'en', defaults: {} as House['defaults'], materials: {}, floors,
    site: { grade: -0.3, plot: [-10, -10, 20, 20], footprint: [0, 0, 10, 8], ground: 'lawn', roofs, outdoor: [] } };
}
const fb = (f: Floor, knee: number | null = null): FloorBuild => ({ key: f.id, z: f.z, objects: [], exterior: [], bim: {} as FloorBuild['bim'],
  twin: { rooms: [], motion: [], leaks: [], lamps: [], power: [] }, boxOut: [0, 0, 10, 8], knee });

describe('roofs', () => {
  const g = floor('ground', 0, box(0, 0, 10, 8));
  const m = new Materials();

  test('a gable roof: roof, gables, chimney and the rain data', () => {
    const h = house([g], [roof({ ridge: 'x', chimney: { at: [5, 6], size: [0.6, 0.6], material: 'chimney' } })]);
    const { nodes, rain } = buildRoofs(h, [fb(g)], m);
    expect(nodes.map((n) => n.name)).toEqual(['Roof', 'Facade gable', 'Chimney']);
    expect(nodes[0].extras).toMatchObject({ role: 'roof', upper: 1 });
    expect(nodes[1].extras).toMatchObject({ role: 'facade', upper: 1 });
    const slope = Math.tan((35 * Math.PI) / 180);
    expect(rain).toEqual({ axis: 'x', ridge: 4, half: 4.4, eave: +(2.5 - 0.4 * slope).toFixed(3), slope: +slope.toFixed(3) });
    const bb = boundsOf(nodes[0]);
    expect(bb.max[2]).toBeCloseTo(2.5 + 4 * slope + 0.12 / Math.cos((35 * Math.PI) / 180), 5);
    expect([...nodes[1].mesh!.groups.keys()][0].key).toBe('render');    // the façade's material
  });

  test('gutters: null leaves gutters, fascia and downpipes out', () => {
    const a = buildRoofs(house([g], [roof({})]), [fb(g)], m).nodes[0];
    const b = buildRoofs(house([g], [roof({ gutters: null })]), [fb(g)], m).nodes[0];
    expect([...a.mesh!.groups.keys()].map((k) => k.key)).toContain('roof_metal');
    expect([...b.mesh!.groups.keys()].map((k) => k.key)).not.toContain('roof_metal');
  });

  test('an attic: the eaves at its knee', () => {
    const { rain } = buildRoofs(house([g], [roof({ ridge: 'x' })]), [fb(g, 1.0)], m);
    expect(rain!.eave).toBeCloseTo(1.0 - 0.4 * Math.tan((35 * Math.PI) / 180), 3);
  });

  test('hip roofs: a ridge, or a point on a square', () => {
    const r = buildRoofs(house([g], [roof({ type: 'hip', pitch: 25 })]), [fb(g)], m);
    expect(r.rain).toMatchObject({ type: 'hip', axis: 'x', ridge: 4 });
    const sq = floor('ground', 0, box(0, 0, 8, 8));
    const p = buildRoofs(house([sq], [roof({ type: 'hip', rect: [0, 0, 8, 8] })]), [fb(sq)], m);
    const bb = boundsOf(p.nodes[0]);
    expect(bb.max[0] - bb.min[0]).toBeGreaterThan(8.7);
  });

  test('a shed roof rises away from its low side', () => {
    const { nodes, rain } = buildRoofs(house([g], [roof({ type: 'shed', pitch: 10, low: 'n' })]), [fb(g)], m);
    expect(nodes.map((n) => n.name)).toEqual(['Roof', 'Facade gable']);
    const slope = Math.tan((10 * Math.PI) / 180);
    const tri = nodes[0].mesh!.groups.get(m.get('roof_tiles'))!;
    let south = -Infinity, north = -Infinity;
    for (let i = 0; i < tri.pos.length; i += 3) {
      if (tri.pos[i + 1] < -0.39) south = Math.max(south, tri.pos[i + 2]);
      if (tri.pos[i + 1] > 8.39) north = Math.max(north, tri.pos[i + 2]);
    }
    expect(south).toBeGreaterThan(north + 8 * slope - 0.01);
    // the viewer's formula gives the eave at the low edge and rises towards the high one
    const at = (u: number) => (rain!.eave as number) + Math.max(0, (rain!.half as number) - Math.abs(u - (rain!.ridge as number))) * (rain!.slope as number);
    expect(at(8.4)).toBeCloseTo(rain!.eave as number, 5);
    expect(at(-0.4)).toBeCloseTo((rain!.eave as number) + 8.8 * slope, 2);
  });

  test('a flat roof', () => {
    const { nodes, rain } = buildRoofs(house([g], [roof({ type: 'flat' })]), [fb(g)], m);
    expect(rain).toBeNull();
    const bb = boundsOf(nodes[0]);
    expect([bb.min[2], bb.max[2]]).toEqual([2.5, 2.75]);
  });

  test('several roofs: each over its own rect, floor and eave; rain from the largest', () => {
    const up = floor('upper', 2.7, box(0, 0, 10, 8));
    const h = house([g, up], [
      roof({ name: 'Garage roof', type: 'shed', pitch: 8, rect: [10, 0, 14, 6], floor: 'ground', eave: 2.6, low: 'e', src: 'site.roofs[0]' }),
      roof({ name: 'Main roof', ridge: 'x', src: 'site.roofs[1]' }),
    ]);
    const { nodes, rain } = buildRoofs(h, [fb(g), fb(up)], m);
    expect(nodes.map((n) => n.name)).toEqual(['Garage roof', 'Facade gable Garage roof', 'Main roof', 'Facade gable Main roof']);
    expect(nodes[0].loc![2]).toBe(0);
    expect(nodes[2].loc![2]).toBe(2.7);
    const garage = boundsOf(nodes[0]);
    expect(garage.min[0]).toBeCloseTo(9.596, 5);   // the high side's board, 4 mm proud of the roof (#670)
    expect(garage.max[0]).toBeCloseTo(14.54, 5);   // the gutter on the low (east) side
    expect(rain).toMatchObject({ axis: 'x', ridge: 4 });
    expect(nodes[0].extras!.src).toBe('site.roofs[0]');
  });
});

describe('ceilings under the roof', () => {
  const walls = box(0, 0, 10, 8);
  const slope = Math.tan((35 * Math.PI) / 180);

  test('a gable roof slopes on the long sides', () => {
    const f = floor('attic', 2.7, walls, { ceiling: { knee: 1.0 } });
    const c = ceilingOf(f, house([f], [roof({})]))!;
    expect(c.knee).toBe(1);
    expect(c.ceil(5, 0)).toBeCloseTo(1, 9);
    expect(c.ceil(5, 1)).toBeCloseTo(1 + slope, 9);
    expect(c.ceil(5, 4)).toBe(2.5);
    expect(c.ceil(0, 4)).toBe(2.5);                     // not at the gable ends
    expect(c.kinks[0]).toEqual([]);
    expect(c.kinks[1][0]).toBeCloseTo(1.5 / slope, 9);
  });

  test('a hip roof slopes on all four, a shed from its low side, a flat roof not at all', () => {
    const f = floor('attic', 2.7, walls, { ceiling: 1.2 });
    expect(ceilingOf(f, house([f], [roof({ type: 'hip' })]))!.ceil(0, 4)).toBeCloseTo(1.2, 9);
    const s = ceilingOf(f, house([f], [roof({ type: 'shed', low: 'w', pitch: 20 })]))!;
    expect(s.ceil(0, 4)).toBeCloseTo(1.2, 9);
    expect(s.ceil(10, 0)).toBe(2.5);
    expect(s.kinks[1]).toEqual([]);
    expect(ceilingOf(f, house([f], [roof({ type: 'flat' })]))).toBeNull();
  });

  test('the roof of the floor counts, and none means a gable at 35°', () => {
    const g = floor('ground', 0, walls);
    const f = floor('attic', 2.7, walls, { ceiling: 1 });
    const h = house([g, f], [roof({ type: 'flat', floor: 'ground', rect: [10, 0, 14, 6] })]);
    expect(ceilingOf(f, h)!.ceil(5, 1)).toBeCloseTo(1 + slope, 9);
    expect(ceilingOf(g, h)).toBeNull();
  });

  test('a ceiling given on its own, with a dormer', () => {
    const f = floor('attic', 2.7, walls, { ceiling: { knee: 0.8, slope: 1, across: 'y', from: 0, to: 8, flat: [[2, 0, 4, 2]] } });
    const c = ceilingOf(f, house([f], []))!;
    expect(c.knee).toBeNull();
    expect(c.ceil(1, 0.5)).toBeCloseTo(1.3, 9);
    expect(c.ceil(3, 0.5)).toBe(2.5);
    expect(c.kinks).toEqual([[2, 4], [1.7, 6.3, 0, 2]]);
  });
});

describe('the ground', () => {
  test('rectangles cover the plot round the holes', () => {
    const q = without([0, 0, 10, 10], [[2, 2, 4, 4], [6, 1, 8, 9]]);
    const area = q.reduce((s, r) => s + (r[2] - r[0]) * (r[3] - r[1]), 0);
    expect(area).toBeCloseTo(100 - 4 - 16, 9);
    for (const r of q) for (const h of [[2, 2, 4, 4], [6, 1, 8, 9]]) {
      const overlap = Math.max(0, Math.min(r[2], h[2]) - Math.max(r[0], h[0])) * Math.max(0, Math.min(r[3], h[3]) - Math.max(r[1], h[1]));
      expect(overlap).toBe(0);
    }
  });

  test('cut out round a basement; none with ground: false', () => {
    const base = floor('basement', -2.4, box(0, 0, 10, 8));
    const g = floor('ground', 0, box(0, 0, 10, 8));
    const h = house([base, g], []);
    const n = buildGround(h, fb(g), [base], new Materials())!;
    expect(n.name).toBe('Ground');
    expect(n.extras).toMatchObject({ role: 'ground', plot: h.site.plot });
    const bb = boundsOf(n);
    expect([bb.min[2], bb.max[2]].map((v) => +v.toFixed(5))).toEqual([-0.5, -0.3]);
    expect([...n.mesh!.groups.keys()][0].key).toBe('lawn');
    let inside = 0;
    for (const gr of n.mesh!.groups.values()) for (let i = 0; i < gr.pos.length; i += 3) if (gr.pos[i] > 0.5 && gr.pos[i] < 9.5 && gr.pos[i + 1] > 0.5 && gr.pos[i + 1] < 7.5) inside++;
    expect(inside).toBe(0);
    expect(buildGround({ ...h, site: { ...h.site, ground: false } }, fb(g), [base], new Materials())).toBeNull();
  });

  test('flat ground at the base floor\'s level is cut out under the building, no coplanar plate over the floor (#447)', () => {
    const g = floor('ground', 0, box(0, 0, 10, 8), { rooms: [{ key: 'r', name: 'R', rects: [[0, 0, 10, 8]] } as Floor['rooms'][number]] });
    const h = house([g], []);
    h.site.grade = 0;
    const n = buildGround(h, fb(g), [], new Materials())!;
    // no triangle of the plate covers a point inside the room (vertices alone miss a big triangle)
    const covers = (x: number, y: number): number => {
      let c = 0;
      for (const gr of n.mesh!.groups.values()) for (let i = 0; i < gr.pos.length; i += 9) {
        const P = [0, 3, 6].map((k) => [gr.pos[i + k], gr.pos[i + k + 1]]);
        const s = (a: number[], b: number[]) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
        const d = [s(P[0], P[1]), s(P[1], P[2]), s(P[2], P[0])];
        if (d.every((v) => v >= 0) || d.every((v) => v <= 0)) c++;
      }
      return c;
    };
    expect(covers(5, 4)).toBe(0);
    expect(covers(1, 1)).toBe(0);
    expect(covers(-5, -5)).toBeGreaterThan(0);
  });
});
