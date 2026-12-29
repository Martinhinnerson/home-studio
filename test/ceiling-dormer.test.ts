// A sloping ceiling beside a dormer stays under the roof (#899): the ceiling's grid steps up into the dormer's flat
// room inside the dormer's walls, not across a whole cell that reaches out under the roof beside it.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { buildFloor, floorOptions } from '../src/geom/floor.ts';
import { ceilingOf } from '../src/geom/site.ts';
import { roofFaces } from '../src/geom/roof.ts';
import { Materials } from '../src/geom/materials.ts';

const house = (roof: string) => loadHouse(`house: Loft
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, thickness: 0.3}
      - {from: [10, 0], to: [10, 7], outer: true, thickness: 0.3}
      - {from: [10, 7], to: [0, 7], outer: true, thickness: 0.3}
      - {from: [0, 7], to: [0, 0], outer: true, thickness: 0.3}
  - id: upper
    z: 2.75
    height: 2.4
    ceiling: {knee: 1.0}
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, thickness: 0.3}
      - {from: [10, 0], to: [10, 7], outer: true, thickness: 0.3}
      - {from: [10, 7], to: [0, 7], outer: true, thickness: 0.3}
      - {from: [0, 7], to: [0, 0], outer: true, thickness: 0.3}
  - id: roof
    kind: roof
    roofs:
      - ${roof}
`, {}).house;

/** The ceiling's triangles that lie beside the dormers (outside [x0, x1] along the ridge): how far the highest reaches above the roof's underside. */
function above(roof: string, beside: [number, number][]): number {
  const h = house(roof), i = 1, f = h.floors[i]!, sl = ceilingOf(f, h)!;
  const faces = roofFaces(h);
  const under = (x: number, y: number) => Math.max(...faces.filter((k) => {
    const ys = k.poly.map((p) => p[1]);
    return y >= Math.min(...ys) - 1e-9 && y <= Math.max(...ys) + 1e-9;
  }).map((k) => k.plane.a * x + k.plane.b * y + k.plane.c));
  const fb = buildFloor(f, h, new Materials(h.materials), { ...floorOptions(h, i), ceil: sl.ceil, ceilKinks: sl.kinks, knee: sl.knee, ...(sl.holes ? { ceilHoles: sl.holes } : {}) });
  const ceiling = fb.objects.find((n) => n.name === 'Ceiling')!;
  let worst = -Infinity;
  for (const g of ceiling.mesh!.groups.values()) {
    for (let k = 0; k < g.pos.length; k += 9) {
      const p = [0, 1, 2].map((j) => [g.pos[k + 3 * j]!, g.pos[k + 3 * j + 1]!, g.pos[k + 3 * j + 2]! + (ceiling.loc?.[2] ?? 0)]);
      const cx = (p[0]![0]! + p[1]![0]! + p[2]![0]!) / 3, cy = (p[0]![1]! + p[1]![1]! + p[2]![1]!) / 3, cz = (p[0]![2]! + p[1]![2]! + p[2]![2]!) / 3;
      if (beside.some(([a, b]) => cx > a && cx < b)) continue;          // in under the dormer
      worst = Math.max(worst, cz - under(cx, cy));
    }
  }
  return worst;
}

describe('a sloping ceiling beside dormers (#899)', () => {
  test('stays under the roof on a gable roof', () => {
    const roof = '{name: Roof, type: gable, floor: upper, ridge: x, pitch: 40, overhang: 0.4, dormers: [{type: gable, side: s, at: 5.0, width: 1.8, setback: 0.3, eave: 2.5, window: {width: 1.1, sill: 1.5, head: 2.3}}]}';
    expect(above(roof, [[4.1, 5.9]])).toBeLessThan(0.001);
  });
  test('and beside a shed dormer on a gambrel', () => {
    const roof = '{name: Roof, type: gambrel, floor: upper, ridge: x, pitch: 25, lower_pitch: 60, break: 1.2, overhang: 0.4, dormers: [{type: shed, side: s, at: 3.3, width: 2.0, setback: 0.4, pitch: 8}]}';
    expect(above(roof, [[2.3, 4.3]])).toBeLessThan(0.001);
  });
});
