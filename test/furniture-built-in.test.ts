// #125: the parametric kitchen run and closet (src/geom/furniture-built-in.ts): size follows `size`, options change what is drawn.
import { describe, expect, test } from 'bun:test';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import { B } from '../src/geom/furniture-shapes.ts';
import { kitchen, closet, kitchenPartAt, kitchenProblem } from '../src/geom/furniture-built-in.ts';
import { insertFurniture, PLACE_DEFAULTS } from '../src/app/catalogue.ts';
import type { Item } from '../src/core/spec.ts';

const draw = (fn: typeof kitchen, o: Record<string, unknown>) => {
  const m = new Mesh();
  fn(new B(m, new Materials({} as any)), { type: 'x', ...o } as Item);
  return { b: m.bounds()!, tris: m.triangles() };
};

describe('kitchen run', () => {
  test('length, depth and height follow size', () => {
    const { b } = draw(kitchen, { size: [3.2, 0.65, 2.3] });
    expect(b.max[0] - b.min[0]).toBeCloseTo(3.2, 2);
    expect(b.max[2]).toBeCloseTo(2.3, 2);
    expect(b.max[1] - b.min[1]).toBeGreaterThan(0.64);
    expect(b.max[1] - b.min[1]).toBeLessThan(0.68);
  });
  test('units, handles and wall units add parts', () => {
    const base = draw(kitchen, { size: [2.4, 0.62], upper: false, sink: false, hob: false }).tris;
    expect(draw(kitchen, { size: [2.4, 0.62], upper: false, sink: false, hob: false, units: 8 }).tris).toBeGreaterThan(base);
    expect(draw(kitchen, { size: [2.4, 0.62], upper: false, sink: false, hob: false, handle: 'bar' }).tris).toBeGreaterThan(base);
    expect(draw(kitchen, { size: [2.4, 0.62], upper: true, sink: false, hob: false }).tris).toBeGreaterThan(base);
  });
  test('without options it keeps its old extent (a worktop run of 0.91 m)', () => {
    const { b } = draw(kitchen, { size: [2.4, 0.62], upper: false });
    expect(b.max[2]).toBeLessThan(0.93);
  });
});

describe('closet', () => {
  test('size and door count', () => {
    const three = draw(closet, { size: [2.4, 0.6, 2.4], doors: 3 });
    expect(three.b.max[0] - three.b.min[0]).toBeCloseTo(2.4, 2);
    expect(three.b.max[2]).toBeCloseTo(2.4, 2);
    expect(draw(closet, { size: [2.4, 0.6, 2.4], doors: 5 }).tris).toBeGreaterThan(three.tris);
  });
  test('sliding and hinged differ', () => {
    const s = draw(closet, { doors: 2, door_style: 'sliding' }), h = draw(closet, { doors: 2, door_style: 'hinged' });
    expect(s.tris).not.toBe(h.tris);
  });
});

test('placed from the Furniture tab, the parametric types carry their options', () => {
  expect(PLACE_DEFAULTS.kitchen.units).toBeDefined();
  expect(PLACE_DEFAULTS.closet.doors).toBe(3);
  expect(typeof insertFurniture).toBe('function');
});

describe('wall units in a colour of their own (#1000)', () => {
  const groups = (o: Record<string, unknown>) => { const m = new Mesh(); kitchen(new B(m, new Materials({} as any)), { type: 'kitchen', ...o } as Item); return m.groups; };
  const units = [{ w: 0.6, kind: 'tall' }, 0.6, { w: 0.6, kind: 'drawers' }, 0.6, 0.6];
  test('upper_material colours the wall units and nothing else', () => {
    const was = groups({ size: [3, 0.62, 2.3], units, material: '#aabbcc' }), now = groups({ size: [3, 0.62, 2.3], units, material: '#aabbcc', upper_material: '#112233' });
    const of = (g: typeof was, c: string) => [...g.values()].filter((x) => x.material.color === c).flatMap((x) => x.pos);
    const wall = of(now, '#112233'), rest = of(now, '#aabbcc');
    expect(Math.min(...wall.filter((_, i) => i % 3 === 2))).toBeCloseTo(1.45, 6);
    expect(wall.length + rest.length).toBe(of(was, '#aabbcc').length);
    expect(Math.max(...rest.filter((_, i) => i % 3 === 2))).toBeCloseTo(2.3, 6);       // the tall unit stays with the fronts
    expect([...groups({ material: '#aabbcc' }).keys()].map((m) => m.name)).toEqual([...groups({ material: '#aabbcc', upper_material: '#aabbcc' }).keys()].map((m) => m.name));
  });
  test('the key of a point on a run, turned and raised', () => {
    const it = { type: 'kitchen', at: [5, 5], rot: 90, z: 0.1, size: [3, 0.62, 2.3], units } as unknown as Item;
    // at rot 90 the run goes along y, its left end (the tall unit) at the top
    const at = (along: number, z: number) => kitchenPartAt(it, [5, 5 + along, z + 0.1]);
    expect([at(0, 0.5), at(0, 0.9), at(0, 0.91), at(0, 1.45), at(0, 2.3), at(1.2, 2), at(1.2, 0.9)]).toEqual(['material', 'worktop', 'worktop', 'upper_material', 'upper_material', 'material', 'material']);
    expect(kitchenPartAt({ ...it, upper: false } as Item, [5, 5, 1.7])).toBe('worktop');
    expect(kitchenPartAt({ ...it, type: 'island' } as Item, [5, 5, 0.6])).toBe('material');
  });
  test('it is a material, or it is refused', () => {
    expect(kitchenProblem({ type: 'kitchen', upper_material: 3 })).toMatch(/upper_material/);
    expect(kitchenProblem({ type: 'kitchen', upper_material: 'walnut' })).toBe(null);
  });
});
