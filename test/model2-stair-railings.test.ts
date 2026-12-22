// Stair railings (test/fixtures/model/stair-railings.yaml): posts and a handrail along each
// flight and landing, left/right as you walk up, in a material of their own; and the errors.
import { describe, expect, test } from 'bun:test';
import { buildModel, bounds, loadModel, materials, triangles } from './model-helpers.ts';
import { normalize } from '../src/core/index.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { validate } from '../src/core/validate.ts';

describe('stair railings', async () => {
  // the floor's view height above the stairs: the rails in one piece, their posts in the order built (cut stairs: stairs-cut.test.ts)
  const b = await buildModel('stair-railings.yaml', (r) => { for (const f of r.floors) f.cut = 9; });
  const rail = (k: number) => b.nodes.find((n) => n.name === `Stairs ${k} railing`);

  test('the file is valid', () => expect(validate(loadModel('stair-railings.yaml'))).toEqual([]));

  test('only stairs with a railing get one, and the stairs themselves are untouched', () => {
    expect([1, 2, 3, 4, 5].map((k) => !!rail(k))).toEqual([true, true, true, true, false]);
    const plain = b.get('Stairs 5');
    expect(plain.extras?.role).toBe('stairs');
    expect(rail(1)!.extras).toMatchObject({ role: 'stairs', src: 'ground.stairs[0]' });
  });

  test('material: steel by default, railing_material when given', () => {
    expect(materials(rail(1)!)).toEqual(['steel']);
    expect(materials(rail(2)!)).toEqual(['walnut']);
  });

  test('the rail stands 0.9 m over the treads at its posts', () => {
    // stair 4: east, 15 steps, rise 2.7: the last post is on the top tread
    const bd = bounds(rail(4)!);
    expect(bd.max[2]).toBeCloseTo(2.7 + 0.9, 1);
    // and its first post stands from the floor
    expect(bd.min[2]).toBeCloseTo(2.7 / 15, 1);
  });

  test('right as you walk up: stair 4 (up east) is railed on its south edge, stair 3 (up north) left on its west', () => {
    const r4 = bounds(rail(4)!), r3 = bounds(rail(3)!);
    expect(r4.max[1]).toBeLessThan(1.5 + 0.1);          // the rect is y 1.5..2.5: south edge is y 1.5
    expect(r3.max[0]).toBeLessThan(7.5 + 0.1);          // x 7.5..8.5: west edge
    expect(r3.min[0]).toBeGreaterThan(7.5 - 0.05);
  });

  test('both sides: the L stair has rails on both edges, its outer one round the landing', () => {
    const r = bounds(rail(1)!);
    // the corner of its landing: x 0.5..1.5, y 2.7..3.7 (the flights are 1 m wide)
    expect(r.max[1]).toBeGreaterThan(3.6);
    expect(r.min[0]).toBeLessThan(0.6);
    const posts = triangles(rail(1)!).filter((t) => t.p.every((q) => Math.abs(q[0] - t.p[0][0]) < 0.05 && Math.abs(q[1] - t.p[0][1]) < 0.05)).length;
    expect(posts).toBeGreaterThan(0);
  });

  test('the U stair has a rail across its well and round its landing', () => {
    const r = bounds(rail(2)!);
    expect(r.max[1]).toBeGreaterThan(3.4);   // the landing's far edge: y 2.5..3.5
    expect(r.min[0]).toBeLessThan(4.1);
    expect(r.max[0]).toBeGreaterThan(6.1);
  });

  // the rail's plan polylines, one per side: the posts' places in the order built (a post is a box
  // standing 0.9 m; a new side starts when the height falls back to the first tread's)
  const sidesOf = (node: SceneNode): [number, number][][] => {
    // a post's top and bottom faces are level squares 0.04 m across: collect their centres, highest wins
    const posts = new Map<string, { c: [number, number]; z: number }>();
    for (const t of triangles(node)) {
      const xs = t.p.map((q) => q[0]), ys = t.p.map((q) => q[1]), zs = t.p.map((q) => q[2]);
      if (Math.max(...zs) - Math.min(...zs) > 1e-6) continue;
      const w = Math.max(...xs) - Math.min(...xs), d = Math.max(...ys) - Math.min(...ys);
      if (Math.abs(w - 0.04) > 1e-6 && Math.abs(d - 0.04) > 1e-6) continue;
      if (w > 0.041 || d > 0.041) continue;
      const c: [number, number] = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2];
      const id = `${c[0].toFixed(3)},${c[1].toFixed(3)}`;
      const o = posts.get(id);
      if (!o) posts.set(id, { c, z: zs[0] });
      else o.z = Math.max(o.z, zs[0]);
    }
    const out: [number, number][][] = [];
    let lastZ = Infinity;
    for (const { c, z } of posts.values()) {
      if (!out.length || z < lastZ - 1e-6) out.push([]);
      out[out.length - 1].push(c);
      lastZ = z;
    }
    return out;
  };
  const sides = (k: number) => sidesOf(rail(k)!);
  const cross = (a: [number, number], b: [number, number], c: [number, number], d: [number, number]): boolean => {
    const o = (p: [number, number], q: [number, number], r: [number, number]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const e = 1e-9;
    return o(a, b, c) * o(a, b, d) < -e && o(c, d, a) * o(c, d, b) < -e;
  };
  const segs = (l: [number, number][]) => l.slice(1).map((q, j) => [l[j], q] as [[number, number], [number, number]]);

  for (const k of [1, 2]) {
    test(`stairs ${k}: the rail segments do not cross each other or the other side's, in plan`, () => {
      const ls = sides(k);
      expect(ls.length).toBe(2);
      const all = ls.flatMap((l) => segs(l));
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const [a, b] = all[i], [c, d] = all[j];
        expect(cross(a, b, c, d)).toBe(false);
      }
    });
  }

  test('no crossing in plan for L and U stairs of any direction, turn, width and landing', async () => {
    let n = 0;
    for (const shape of ['l', 'u']) for (const up of ['n', 's', 'e', 'w']) for (const turn of ['left', 'right']) for (const width of [0.8, 1.0, 1.2]) for (const landing of [0.9, 1.3]) {
      const m = await buildModel('stair-railings.yaml', (r) => {
        r.floors[0].cut = 9;
        r.floors[0].stairs = [{ rect: [2, 2, 5.4, 5.4], up, shape, turn, width, ...(shape === 'u' ? { landing } : {}), steps: 16, railing: 'both' }];
      });
      const ls = sidesOf(m.get('Stairs 1 railing'));
      expect(ls.length).toBe(2);
      const all = ls.flatMap(segs);
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        if (cross(...all[i], ...all[j])) throw new Error(`${shape} ${up} ${turn} w${width} landing ${landing}: rails cross`);
      }
      n++;
    }
    expect(n).toBe(96);
  });

  test('none is the same as no railing', async () => {
    const n = await buildModel('stair-railings.yaml', (r) => { r.floors[0].stairs[0].railing = 'none'; });
    expect(n.nodes.some((x) => x.name === 'Stairs 1 railing')).toBe(false);
  });
});

describe('stair railings: errors', () => {
  const fails = (edit: (s: any) => void, msg: RegExp) => {
    const r = loadModel('stair-railings.yaml');
    edit(r.floors[0].stairs[3]);
    expect(() => normalize(r)).toThrow(msg);
  };
  test('an unknown value', () => fails((s) => { s.railing = 'top'; }, /railing must be left, right, both or none/));
  test('a material without a railing', () => fails((s) => { delete s.railing; s.railing_material = 'steel'; }, /railing_material is for a stair with a railing/));
  test('the schema knows the keys', () => {
    const r = loadModel('stair-railings.yaml');
    r.floors[0].stairs[0].railing = 'top';
    expect(validate(r).map((p) => p.path)).toContain('floors[0].stairs[0].railing');
  });
});
