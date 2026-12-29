// The shape of the building round a home (#917): what is taken out of it, its windows and its roofs.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import type { P2 } from '../src/core/spec.ts';
import { withinIssues } from '../src/core/within-checks.ts';
import { facingInside, homeOutside, sameBuilding, withinData, withinShade } from '../src/geom/within.ts';
import { KINDS, roofForm, wingsOf, withinShape, type Tris, type WithinData } from '../src/geom/within-mesh.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/within/house.yaml'), 'utf8');
type Change = (raw: any) => void;
const house = (change: Change = () => {}) => { const raw = parse(text), had = raw.site.within.outline; change(raw); if (raw.site.within.outline !== had && raw.site.within.windows) delete raw.site.within.windows.sides; return normalize(raw); };
const data = (change?: Change) => withinData(house(change))!;
const shape = (change?: Change) => withinShape(data(change));
const RECT: P2[] = [[-14, -6], [22, -6], [22, 8], [-14, 8]];

type V = [number, number, number];
const tris = (t: Tris, kind?: string): [V, V, V][] => {
  const out: [V, V, V][] = [];
  for (let i = 0; i < t.pos.length; i += 9) if (!kind || KINDS[t.kind[i / 3]!] === kind) out.push([0, 3, 6].map((o) => t.pos.slice(i + o, i + o + 3) as V) as [V, V, V]);
  return out;
};
const area = ([a, b, c]: [V, V, V]) => { const u = b.map((v, i) => v - a[i]!), w = c.map((v, i) => v - a[i]!); return Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!) / 2; };
const sum = (list: [V, V, V][]) => list.reduce((s, t) => s + area(t), 0);
/** Whether a point is in the solid of a level: crossings of a slanted line upwards with everything drawn below the roof. */
const inside = (s: ReturnType<typeof withinShape>, level: number, x: number, y: number): boolean => {
  // seen from above, the walls of a level bound its area: count crossings of its walls to the east at mid height
  const z = (s.z[level]! + s.z[level + 1]!) / 2;
  let n = 0;
  for (const t of tris(s.levels[level]!.solid, 'wall')) {
    const pts: [number, number][] = [];
    t.forEach((p, i) => { const q = t[(i + 1) % 3]!; if ((p[2] > z) !== (q[2] > z)) { const k = (z - p[2]) / (q[2] - p[2]); pts.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); } });
    if (pts.length === 2 && (pts[0]![1] > y) !== (pts[1]![1] > y)) { const [a, b] = pts as [[number, number], [number, number]]; if (a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) > x) n++; }
  }
  return n % 2 === 1;
};

describe('the home is taken out of its storey, and only there', () => {
  const cases: [string, Change, [number, number][], [number, number][]][] = [
    ['at an edge, in an L', () => {}, [[5, -2], [1, -5.9], [9.9, 1.9]], [[-5, 0], [15, 0], [5, 5], [16, 14]]],
    ['at a corner', (r) => { r.site.within.outline = [[-0.15, -6], [30, -6], [30, 8], [-0.15, 8]]; }, [[5, -2], [0, -5.9]], [[20, 0], [5, 5]]],
    ['in the middle', (r) => { r.site.within.outline = [[-14, -16], [22, -16], [22, 18], [-14, 18]]; }, [[5, -2.13]], [[5, -10], [5, 10], [-5, 0], [15, 0]]],
    ['right through', (r) => { r.site.within.outline = [[-14, -6], [22, -6], [22, 2], [-14, 2]]; }, [[5, -2], [5, 1.9]], [[-5, 0], [15, 0]]],
  ];
  for (const [name, change, home, rest] of cases) test(name, () => {
    const s = shape(change);
    expect(s.home).toEqual([{ level: 3, floors: ['flat'] }]);
    for (const [x, y] of home) { expect(inside(s, 3, x, y)).toBe(false); expect(inside(s, 2, x, y)).toBe(true); expect(inside(s, 4, x, y)).toBe(true); }
    for (const [x, y] of rest) for (const l of [2, 3, 4]) expect(inside(s, l, x, y)).toBe(true);
    // the opening has a floor and a lid as large as what was taken
    const gone = 36 * 14;
    expect(sum(tris(s.levels[2]!.solid, 'top'))).toBeGreaterThan(75);
    expect(sum(tris(s.levels[2]!.solid, 'top'))).toBeLessThan(gone);
    expect(Math.abs(sum(tris(s.levels[2]!.solid, 'top')) - sum(tris(s.levels[4]!.solid, 'top')))).toBeLessThan(1e-6);
  });
  test('the building a little outside the home leaves no skin before its windows', () => {
    const s = shape((r) => { r.site.within.outline = [[-14, -6.6], [22, -6.6], [22, 8], [-14, 8]]; });
    expect(inside(s, 3, 5, -6.3)).toBe(false);
    expect(inside(s, 3, -5, -6.3)).toBe(true);
    expect(facingInside(house((r) => { r.site.within.outline = [[-14, -12], [22, -12], [22, 8], [-14, 8]]; })).length).toBe(2);
    expect(facingInside(house())).toEqual([]);
  });
  test('what looks into the building: windows and balcony doors, by their place in the file', () => {
    const deep: Change = (r) => { r.site.within.outline = [[-14, -12], [22, -12], [22, 8], [-14, 8]]; };
    const srcs = (change: Change) => { const raw = parse(text); change(raw); delete raw.site.within.windows.sides; return withinIssues(normalize(raw), 2, raw).map((x) => (x.code === 'faces' ? `${x.kind} ${x.src}` : `out ${x.by}`)).sort(); };
    // the balcony stands before 1.6 m of the door, the building behind it; the door to the stairs is left alone
    expect(srcs(deep)).toEqual(['door flat.walls[0].openings[1]', 'window flat.walls[0].openings[0]', 'window flat.walls[0].openings[2]']);
    expect(srcs(() => {})).toEqual([]);
    // a loggia is air, however deep it goes in
    const loggia: Change = (r) => { r.site.within.outline = [[-14, -7.6], [22, -7.6], [22, 8], [-14, 8]]; r.site.features[0].points = [[0, -7.6], [10, -7.6], [10, -6], [0, -6]]; };
    expect(srcs(loggia)).toEqual([]);
    // a door without a balcony is a way in, unless it is of glass
    const north = (door: object): Change => (r) => { r.floors[0].walls[2].openings = [{ type: 'door', offset: 3, width: 0.9, ...door }, { type: 'window', offset: 6, width: 1 }]; };
    expect(srcs(north({}))).toEqual(['window flat.walls[2].openings[1]']);
    expect(srcs(north({ style: 'full-glass' }))).toEqual(['door flat.walls[2].openings[0]', 'window flat.walls[2].openings[1]']);
    // listed in another order than along the wall
    expect(srcs((r) => { north({})(r); r.floors[0].walls[2].openings.reverse(); })).toEqual(['window flat.walls[2].openings[0]']);
  });
  test('how far the home stands out of its building: walls and rooms, not balconies', () => {
    const moved = (south: number): Change => (r) => { r.site.within.outline = [[-14, south], [22, south], [22, 18], [-14, 18]]; };
    expect(homeOutside(house())).toBeNull();
    const far = homeOutside(house(moved(-3)))!;
    expect([far.floor, far.by, far.at[1]]).toEqual(['flat', 3, -6]);
    expect(withinIssues(house(moved(-3))).filter((x) => x.code === 'out').length).toBe(1);
    expect(withinIssues(house(moved(-3)), 3)).toEqual([]);
    expect(withinIssues(house(moved(-4.5)))).toEqual([]);
    // in the notch of the L the farthest place is on the wall, not at a corner
    expect(homeOutside(house((r) => { r.site.within.outline = [[-1, -7], [11, -7], [11, 5], [9, 5], [9, -4], [1, -4], [1, 5], [-1, 5]]; }))!.by).toBeCloseTo(4, 0);
    expect(homeOutside(normalize({ ...parse(text), site: { plot: [-24, -20, 34, 28] } }))).toBeNull();
  });
  test('a balcony inside the outline stays open, one that sticks out changes nothing', () => {
    const loggia = shape((r) => { r.site.within.outline = [[-14, -7.6], [22, -7.6], [22, 8], [-14, 8]]; });
    expect(inside(loggia, 3, 4, -7)).toBe(false);
    expect(inside(shape(), 3, 5, -2)).toBe(false);
  });
  test('a home of two floors takes two storeys, each its own part', () => {
    const s = shape((r) => { const up = structuredClone(r.floors[0]); up.id = 'up'; up.z = 3; up.furniture = []; up.walls = up.walls.slice(0, 4).map((w: any) => ({ ...w, openings: [] })); up.walls[1].from[0] = up.walls[1].to[0] = 4.85; up.walls[0].to[0] = up.walls[2].from[0] = 4.85; up.rooms = [{ key: 'up', name: 'Up', rects: [[0.15, -5.7, 4.7, 1.7]] }]; r.floors.push(up); });
    expect(s.home).toEqual([{ level: 3, floors: ['flat'] }, { level: 4, floors: ['up'] }]);
    expect(inside(s, 4, 2, 0)).toBe(false);
    expect(inside(s, 4, 8, 0)).toBe(true);
    expect([...s.caps.keys()]).toEqual([3, 4, 5]);
  });
  test('on the ground floor, and under the roof', () => {
    expect(shape((r) => { r.site.within.on_floor = 0; }).home[0]!.level).toBe(0);
    const top = shape((r) => { r.site.within.on_floor = 5; });
    expect(top.home[0]!.level).toBe(5);
    expect(tris(top.levels[6]!.solid, 'roof').length).toBeGreaterThan(8);
  });
  test('a roof of the home\'s own takes the place of the building\'s over it', () => {
    const own = (r: any) => { r.site.within.on_floor = 5; r.site.within.roof = { type: 'flat' }; };
    const all = sum(tris(shape(own).levels[6]!.solid, 'roof')), less = sum(tris(shape((r) => { own(r); r.site.roofs = [{ type: 'flat', rect: [-0.15, -6, 10, 2], overhang: 0 }]; }).levels[6]!.solid, 'roof'));
    expect(all - less).toBeCloseTo(10.15 * 8, 1);
  });
});

describe('windows', () => {
  const on = (s: ReturnType<typeof withinShape>, l: number) => tris(s.levels[l]!.panes, 'glass');
  test('a row on every storey, none where the home is, none on a side without', () => {
    const s = shape(), full = on(s, 2).length / 2, home = on(s, 3).length / 2;
    expect(full).toBeGreaterThan(15);
    expect(home).toBeLessThan(full);
    for (const t of on(s, 3)) for (const p of t) expect(p[1] < -5.9 && p[0] > -0.2 && p[0] < 10.05).toBe(false);
    for (const t of on(s, 2)) for (const p of t) expect(p[0]).toBeGreaterThan(-13.9);     // side 5 is the west gable
    expect(on(shape((r) => { r.site.within.windows = false; }), 2)).toHaveLength(0);
  });
  test('they face out, whichever way round the outline is written', () => {
    for (const back of [false, true]) {
      const s = shape((r) => { r.site.within.outline = back ? [...RECT].reverse() : RECT; delete r.site.within.windows.sides; });
      const south = on(s, 1).filter((t) => t.every((p) => p[1] < -6)), [a, b, c] = south[0]!;
      const n = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      expect(south.length).toBeGreaterThan(10);
      expect(n).toBeLessThan(0);
    }
  });
});

describe('roofs', () => {
  const roof = { type: 'gable' as const, height: 3, overhang: 0 };
  const plan = (f: V[][]) => f.reduce((s, p) => s + Math.abs(p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]!; return t + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2, 0);
  const up = (p: V[]) => p.reduce((t, a, i) => { const b = p[(i + 1) % p.length]!; return t + a[0] * b[1] - b[0] * a[1]; }, 0) > 0;
  test('gable and hip over a rectangle, the ridge along its longer side', () => {
    const g = roofForm(RECT, roof, 10)!, h = roofForm(RECT, { ...roof, type: 'hip' }, 10)!;
    expect([g.slopes.length, g.gables.length, h.slopes.length, h.gables.length]).toEqual([2, 2, 4, 0]);
    expect(plan(g.slopes)).toBeCloseTo(36 * 14, 6);
    expect(plan(h.slopes)).toBeCloseTo(36 * 14, 6);
    const ridge = g.slopes[0]!.filter((p) => p[2] > 12); expect(ridge.map((p) => Math.round(p[1] * 1e6) / 1e6)).toEqual([1, 1]);
    for (const f of [...g.slopes, ...h.slopes, ...roofForm(RECT.map(([x, y]): P2 => [y, x]).reverse(), { ...roof, type: 'hip' }, 0)!.slopes]) expect(up(f)).toBe(true);
  });
  test('an L is two wings, the second running into the first\'s ridge; turned as well', () => {
    const L: P2[] = [[-14, -6], [22, -6], [22, 18], [10, 18], [10, 8], [-14, 8]], w = wingsOf(L);
    expect(w).toHaveLength(2);
    expect(w[1]).toMatchObject({ along: 'y', y0: 1, y1: 18, into: [true, false] });
    const t = L.map(([x, y]): P2 => [x * 0.8 - y * 0.6, x * 0.6 + y * 0.8]);
    expect(roofForm(t, roof, 0)!.gables).toHaveLength(3);
  });
  test('a hip over another convex outline covers it; anything else is flat', () => {
    const six: P2[] = Array.from({ length: 6 }, (_, i) => [10 * Math.cos(i * Math.PI / 3), 10 * Math.sin(i * Math.PI / 3)]), f = roofForm(six, roof, 5)!;
    expect(f.slopes).toHaveLength(6);
    expect(plan(f.slopes)).toBeCloseTo(259.8, 1);
    expect(Math.max(...f.slopes.flat().map((p) => p[2]))).toBeCloseTo(8.16, 2);
    expect(roofForm([[0, 0], [20, 3], [31, 17], [12, 9], [3, 22]], roof, 0)).toBeNull();
  });
});

test('nothing is drawn that is not a number, for any outline and floor', () => {
  for (const o of [RECT, [[-14, -6], [22, -6], [22, 18], [10, 18], [10, 8], [-14, 8]], [[-9, -6], [15, -7], [19, 9], [-8, 11]]]) for (const on of [0, 3, 5]) for (const type of ['flat', 'gable', 'hip']) {
    const s = shape((r) => { Object.assign(r.site.within, { outline: o, on_floor: on, roof: { type }, windows: {} }); });
    for (const l of s.levels) expect([...l.solid.pos, ...l.panes.pos, ...l.edges].every(Number.isFinite)).toBe(true);
    for (const c of s.caps.values()) expect(c.every(Number.isFinite) && c.length > 0).toBe(true);
  }
});

describe('shade', () => {
  test('a wing of its own house shades it; the building never the window it stands round', () => {
    const wing = withinShade(house((r) => { r.site.within.outline = [[-14, -6], [12, -6], [12, -20], [22, -20], [22, 8], [-14, 8]]; }))!;
    const window: V = [8, -6.05, 1.5];
    expect(wing(window, [0.7, -0.6, 0.2])).toBe(true);
    expect(wing(window, [-0.5, -0.8, 0.3])).toBe(false);
    const plain = withinShade(house())!;
    for (const d of [[0, -1, 0.3], [0.7, -0.7, 0.5], [-0.9, -0.2, 0.1], [0, -0.3, 0.95]] as V[]) expect(plain(window, d)).toBe(false);
    expect(plain([0, 30, -9], [0, -1, 0.1])).toBe(true);
    expect(withinShade(normalize({ floors: [{ id: 'a', z: 0, walls: [] }] }))).toBeNull();
  });
});

test('the same building on the map is known again, the one next door is not', () => {
  expect(sameBuilding(RECT, RECT.map(([x, y]) => [x + 1, y + 1]))).toBe(true);
  expect(sameBuilding(RECT, RECT.map(([x, y]) => [x + 36, y]))).toBe(false);
});

test('a house in no building gives nothing', () => {
  const none = normalize({ floors: [{ id: 'a', z: 0, walls: [] }] });
  expect(withinData(none)).toBeNull();
  expect((data() as WithinData).base).toBe(-9.7);
});
