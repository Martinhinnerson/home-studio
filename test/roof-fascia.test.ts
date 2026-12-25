// A roof's edge boards, of their own material (`fascia:`, #667) or the gutters' metal (#670): no face of
// one material may lie in (nearly) the same plane as a face of another that it overlaps, or the two
// flicker through each other. Only what can be seen from outside counts: faces buried in a slab, a
// window frame or the attic (dormers have several) are left alone.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { buildRoofs } from '../src/geom/roof.ts';
import { clipConvex, clipHalf } from '../src/geom/roof-faces.ts';
import { Materials } from '../src/geom/materials.ts';
import { outerBox } from '../src/geom/site.ts';
import { signedArea, type V2, type V3 } from '../src/geom/mesh.ts';

const FASCIA = 'white';
const house = (roof: string, apse = false) => `house: Fascia
site: {grade: 0}
floors:
  - id: g
    z: 0
    height: 2.6
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true${apse ? ', bulge: -3' : ''}}
  - id: roof
    kind: roof
    roofs:
      - {${roof}}
`;

interface Tri { p: V3[]; n: V3; m: string }
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function triangles(text: string): Tri[] {
  const h = loadHouse(text, {}).house, out: Tri[] = [];
  for (const node of buildRoofs(h, [], new Materials(h.materials)).nodes) {
    for (const g of node.mesh!.groups.values()) {
      for (let i = 0; i < g.pos.length; i += 9) {
        const p = [0, 3, 6].map((k) => g.pos.slice(i + k, i + k + 3) as V3);
        out.push({ p, n: unit(cross(sub(p[1], p[0]), sub(p[2], p[0]))), m: g.material.key });
      }
    }
  }
  return out;
}

/** A box as triangles (for what stands in the way of the eye). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Tri[] {
  const at = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  return [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]].flatMap(([a, b, c, d]) =>
    [[a, b, c], [a, c, d]].map((t) => ({ p: t.map(at), n: [0, 0, 0] as V3, m: 'body' })));
}
/** The house under the roof: up to its eaves, a hair inside the walls the roof rests on. */
function body(text: string): Tri[] {
  const h = loadHouse(text, {}).house;
  const [x0, y0, x1, y1] = h.site.roofs[0].rect ?? outerBox(h.floors[0])!;
  return box(x0 + 0.001, y0 + 0.001, -1, x1 - 0.001, y1 - 0.001, 2.6);
}

// 200 directions spread over the sphere
const RAYS: V3[] = Array.from({ length: 200 }, (_, i) => {
  const z = 1 - (2 * i + 1) / 200, r = Math.sqrt(1 - z * z), a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), r * Math.sin(a), z];
});

/** Whether a ray from `o` towards `d` meets the triangle (either side). */
function meets(o: V3, d: V3, t: Tri): boolean {
  const e1 = sub(t.p[1], t.p[0]), e2 = sub(t.p[2], t.p[0]), h = cross(d, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const s = sub(o, t.p[0]), u = dot(s, h) / det, q = cross(s, e1), v = dot(d, q) / det;
  return u > -1e-9 && v > -1e-9 && u + v < 1 + 1e-9 && dot(e2, q) / det > 1e-6;
}

/** Whether a point just in front of a face has a way out: some ray from it that nothing stops. */
const seen = (p: V3, n: V3, solid: Tri[]): boolean => {
  const o: V3 = [p[0] + n[0] * 0.0015, p[1] + n[1] * 0.0015, p[2] + n[2] * 0.0015];
  return RAYS.some((d) => dot(d, n) > 0.05 && !solid.some((t) => meets(o, d, t)));
};

/** Where a triangle overlaps one of another material facing the same way within 1 mm, in sight. */
function fights(all: Tri[], solid: Tri[] = all): string[] {
  expect(all.length).toBeGreaterThan(0);
  const found = new Set<string>();
  for (const [i, a] of all.entries()) {
    const o = a.p[0], u = unit(sub(a.p[1], o)), v = cross(a.n, u);
    const flat = (p: V3): V2 => [dot(sub(p, o), u), dot(sub(p, o), v)];
    for (const b of all.slice(i + 1)) {
      if (a.m === b.m || dot(a.n, b.n) < Math.cos((5 * Math.PI) / 180)) continue;
      let both = clipConvex(a.p.map(flat), b.p.map(flat));
      // the gap from a's plane to b's, along a's normal: linear over a's plane
      const gap = ([x, y]: V2): number => {
        const q: V3 = [0, 1, 2].map((i) => o[i] + u[i] * x + v[i] * y) as V3;
        return dot(sub(b.p[0], q), b.n) / dot(a.n, b.n);
      };
      both = clipHalf(clipHalf(both, (p) => gap(p) - 0.001), (p) => -gap(p) - 0.001);
      if (!both.length || Math.abs(signedArea(both)) <= 2e-5) continue;
      // the middle of the overlap and a point near each of its corners
      const mid: V2 = [0, 1].map((k) => both.reduce((s, p) => s + p[k], 0) / both.length) as V2;
      const points = [mid, ...both.map(([x, y]): V2 => [x + (mid[0] - x) * 0.1, y + (mid[1] - y) * 0.1])];
      if (points.some(([x, y]) => seen([0, 1, 2].map((k) => o[k] + u[k] * x + v[k] * y) as V3, a.n, solid))) {
        found.add(`${[a.m, b.m].sort().join(' / ')} facing ${b.n.map((x) => Math.round(x * 10) / 10).join(',')}`);
      }
    }
  }
  return [...found].sort();
}

const CASES: Record<string, string> = {
  'shed, low south': 'type: shed, low: s, pitch: 14',
  'shed, low west': 'type: shed, low: w, pitch: 14',
  'shed, low north, barge boards': 'type: shed, low: n, pitch: 14, barge: roof_metal',
  'shed, nearly flat': 'type: shed, low: s, pitch: 3',
  'shed, no overhang': 'type: shed, low: e, pitch: 14, overhang: 0',
  'shed against a wall, no gutters': 'type: shed, low: s, pitch: 8, against: [n], gutters: false',
  'shed with a roof window': 'type: shed, low: s, pitch: 20, windows: [{side: s, at: 4, width: 1, height: 1, up: 1}]',
  gable: 'type: gable, pitch: 35',
  'gable, no overhang at the gables': 'type: gable, pitch: 35, verge: 0, ridge: y',
  hip: 'type: hip, pitch: 30',
  'hip, nearly flat': 'type: hip, pitch: 3',
  'hip along a round wall': 'type: hip, pitch: 30',
  'a shed dormer': 'type: gable, pitch: 40, dormers: [{type: shed, side: s, at: 4, width: 2}]',
  'a shed dormer, no overhang': 'type: gable, pitch: 40, dormers: [{type: shed, side: s, at: 4, width: 2, overhang: 0}]',
  'a gable dormer': 'type: gable, pitch: 40, dormers: [{type: gable, side: s, at: 4, width: 1.6}]',
  'a gable dormer on a hip roof, no overhang': 'type: hip, pitch: 40, rect: [-0.15, -0.15, 12.15, 8.15], dormers: [{type: gable, side: s, at: 6, width: 1.6, overhang: 0}]',
};

/** What flickers in sight on the house with this roof. */
const flickers = (text: string): string[] => { const all = triangles(text); return fights(all, [...all, ...body(text)]); };

describe('a fascia of its own material does not flicker (#667)', () => {
  for (const [name, roof] of Object.entries(CASES)) {
    test(name, () => expect(flickers(house(`${roof}, fascia: ${FASCIA}`, name.includes('round')))).toEqual([]));
  }
});

// without `fascia` the boards are the gutters' metal (none on a hip roof, none with `gutters: false`)
const EXTRAS: Record<string, string> = {
  plain: '', 'no gutters': ', gutters: false', 'barge and ridge cap': ', barge: white, ridge_cap: plinth',
};

describe('an ordinary roof does not flicker either (#670)', () => {
  for (const [name, roof] of Object.entries(CASES)) {
    for (const [extra, keys] of Object.entries(EXTRAS)) {
      const has = (k: string) => roof.includes(`${k}:`);
      const add = keys.split(', ').filter((k) => k && !has(k.split(':')[0])).map((k) => `, ${k}`).join('');
      test(`${name}, ${extra}`, () => expect(flickers(house(roof + add, name.includes('round')))).toEqual([]));
    }
  }
});

test('the check sees two materials in one plane in the open, not inside a box', () => {
  const quad = (m: string): Tri[] => [[[1, 1, 4], [2, 1, 4], [2, 2, 4]], [[1, 1, 4], [2, 2, 4], [1, 2, 4]]].map((p) => ({ p: p as V3[], n: [0, 0, 1], m }));
  const two = [...quad('brick'), ...quad('glass')];
  expect(fights(two)).toEqual(['brick / glass facing 0,0,1']);
  expect(fights(two, [...two, ...box(0, 0, 3, 3, 3, 5)])).toEqual([]);
});
