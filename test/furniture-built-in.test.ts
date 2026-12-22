// #125: the parametric kitchen run and closet (src/geom/furniture-built-in.ts): size follows `size`, options change what is drawn.
import { describe, expect, test } from 'bun:test';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import { B } from '../src/geom/furniture-shapes.ts';
import { kitchen, closet } from '../src/geom/furniture-built-in.ts';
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
