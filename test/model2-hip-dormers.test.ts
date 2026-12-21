// Dormers on the long slopes of a hip roof (test/fixtures/model/hip-dormers.yaml).
import { describe, expect, test } from 'bun:test';
import { buildModel, bounds, hitsAt, loadModel, materials } from './model-helpers.ts';
import { normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';
import { ceilingOf } from '../src/geom/site.ts';
import { build } from '../src/build.ts';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);

describe('hip roof dormers', async () => {
  const b = await buildModel('hip-dormers.yaml');
  const roof = b.nodes.find((n) => n.extras?.role === 'roof' && n.extras?.src === 'site.roofs[0]')!;
  const names = b.nodes.map((n) => n.name);

  test('the file is valid', () => expect(validate(loadModel('hip-dormers.yaml'))).toEqual([]));

  test('each dormer has its roof, walls and window', () => {
    for (const k of [1, 2]) for (const s of ['', ' walls', ' window']) expect(names.some((n) => n.endsWith(`dormer ${k}${s}`))).toBe(true);
  });

  test('a hole in the south slope under the gable dormer, the dormer roof over it', () => {
    const d1 = b.nodes.find((n) => n.name.endsWith('dormer 1'))!;
    // 1 m up the slope from the wall line, in the middle of the dormer
    const ys = [0.8, 1.0, 1.2, 1.4];
    for (const y of ys) {
      expect(hitsAt(roof, 6.0, y)).toEqual([]);
      expect(hitsAt(d1, 6.0, y).length).toBeGreaterThan(0);
    }
    // beside it, and the south hip slope on the other side of the dormer's cheeks: whole
    expect(hitsAt(roof, 4.0, 1.0).length).toBeGreaterThan(0);
    expect(hitsAt(roof, 8.0, 1.0).length).toBeGreaterThan(0);
  });

  test('the shed dormer cuts the north slope', () => {
    const d2 = b.nodes.find((n) => n.name.endsWith('dormer 2'))!;
    expect(hitsAt(roof, 4.5, 7.0)).toEqual([]);
    expect(hitsAt(d2, 4.5, 7.0).length).toBeGreaterThan(0);
    expect(hitsAt(roof, 8.5, 7.0).length).toBeGreaterThan(0);
  });

  test('the roof has no gap elsewhere: the four slopes cover the plan', () => {
    for (const [x, y] of [[1, 4], [11, 4], [6, 4], [6, 2.5], [2, 0.5], [10, 7.5]]) expect(hitsAt(roof, x, y).length).toBeGreaterThan(0);
  });

  test('the dormer stands on the slope: its front is above the roof, inside the walls', () => {
    const w = bounds(b.nodes.find((n) => n.name.endsWith('dormer 1 walls'))!);
    expect(w.min[0]).toBeCloseTo(5.2, 1);
    expect(w.max[0]).toBeCloseTo(6.8, 1);
    expect(w.max[2]).toBeGreaterThan(2.7 + 2.4);        // its ridge above the attic's ceiling height
    expect(materials(b.nodes.find((n) => n.name.endsWith('dormer 1'))!).length).toBeGreaterThan(0);
  });

  test("the attic's ceiling rises under the dormer", () => {
    const c = ceilingOf(b.house.floors[1], b.house)!;
    expect(c.ceil(6.0, 1.0)).toBeCloseTo(2.4, 5);
    expect(c.ceil(3.0, 1.0)).toBeCloseTo(1.0 + 1.15 * tan(35), 3);   // the walls' outer face is at y -0.15
  });
});

describe('hip roof dormers: errors', () => {
  const buildFails = async (edit: (r: any) => void, msg: RegExp) => {
    const r = loadModel('hip-dormers.yaml');
    edit(r);
    await expect(build(normalize(r), { readFile: async () => new Uint8Array() })).rejects.toThrow(msg);
  };
  test('too near the hip', () => buildFails((r) => { r.site.roofs[0].dormers[0].at = 2.0; }, /dormers\[0\]: the dormer reaches .* from the hip/));
  test('the shed dormer too near the other hip', () => buildFails((r) => { r.site.roofs[0].dormers[1].at = 10.0; }, /dormers\[1\]: the dormer reaches .* from the hip/));
  test('on a hip end', () => buildFails((r) => { r.site.roofs[0].dormers[0].side = 'e'; delete r.site.roofs[0].ridge; r.site.roofs[0].ridge = undefined; }, /long slopes|ridge runs along/));
});
