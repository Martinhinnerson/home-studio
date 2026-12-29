// One kitchen cabinet at a time (#937): the kinds build at their size, neighbours meet, the tab offers and places them.
import { describe, expect, test } from 'bun:test';
import { insertFurniture, PLACE_DEFAULTS, placeable, typeOptions } from '../src/app/catalogue.ts';
import { HouseDocument } from '../src/core/document.ts';
import { KITCHEN_THINGS, searchKitchenThings } from '../src/app/kitchen-things.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import { planItemSymbol } from '../src/app/plan-items.ts';
import { besideUnit } from '../src/app/unit-snap.ts';
import { mirrorShape } from '../src/core/mirror-shapes.ts';
import { drawerShares, KITCHEN_GRID as G, KITCHEN_UNITS, KITCHEN_WIDTHS, kitchenUnitProblem, UNIT_SIZES, unitZ } from '../src/geom/kitchen-unit.ts';
import { B, TYPES } from '../src/geom/furniture-shapes.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import type { Item } from '../src/core/spec.ts';

const mats = new Materials({});
const draw = (over: Record<string, unknown>, type = 'kitchen_unit') => { const m = new Mesh(); TYPES[type]!(new B(m, mats), { type, uid: 'x', src: 'x', ...over } as unknown as Item); return m; };
/** The bounds of the parts of one material. */
const part = (m: Mesh, name: string) => { const out = new Mesh(); for (const [k, g] of m.groups) if (k.name === name) out.groups.set(k, g); return out.bounds()!; };
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

describe('the cabinets', () => {
  test('every kind stands on its base, fills its width and stays light', () => {
    for (const unit of KITCHEN_UNITS) for (const front_style of ['flat', 'framed']) for (const w of [null, ...KITCHEN_WIDTHS]) {
      const size = [...UNIT_SIZES[unit]];
      if (w && !/corner|panel/.test(unit)) size[0] = w;
      const m = draw({ unit, size, front_style, sink: unit === 'base_door' }), b = m.bounds()!;
      expect([unit, w, r4(b.min[0]), r4(b.max[0]), r4(b.min[1]), r4(b.min[2])]).toEqual([unit, w, r4(-size[0]! / 2), r4(size[0]! / 2), r4(-size[1]! / 2), 0]);
      if (unit !== 'base_door') expect([unit, r4(b.max[2])]).toEqual([unit, r4(size[2]!)]);
      expect(b.max[1]).toBeLessThan(size[1]! / 2 + 0.05);
      expect(m.triangles()).toBeLessThan(1000);
    }
  });
  test('neighbours meet: one front plane, one worktop and plinth, tops in line, drawers on one grid', () => {
    const fronts = ['base_door', 'base_drawers', 'base_dishwasher', 'base_pullout', 'tall_larder', 'tall_fridge'].map((unit) => r4(part(draw({ unit, handle: 'none' }), 'Kitchen fronts').max[1] + 0));
    expect(new Set(fronts)).toEqual(new Set([r4(G.depth / 2 - G.lip)]));
    for (const unit of KITCHEN_UNITS.filter((u) => u.startsWith('base_') && u !== 'base_corner')) {
      const top = part(draw({ unit }), 'Worktop');
      expect([unit, r4(top.min[2]), r4(top.max[2]), r4(top.max[1])]).toEqual([unit, 0.88, G.counter, G.depth / 2]);
    }
    // the same height as a whole run's worktop, and the wall cabinets end where the tall ones do
    expect(part(draw({ size: [2.4, 0.62, 2.2] }, 'kitchen'), 'Worktop').max[2]).toBeCloseTo(G.counter, 6);
    for (const unit of ['wall_door', 'wall_glass', 'wall_corner', 'wall_hood'] as const) expect(r4(unitZ(unit) + UNIT_SIZES[unit][2])).toBe(UNIT_SIZES.tall_larder[2]);
    expect(r4(G.plinth + G.body + G.worktop)).toBe(G.counter);
    expect(unitZ('worktop')).toBeCloseTo(G.counter - G.worktop, 9);
    const four = drawerShares(4).map(r4);
    for (const n of [1, 2, 3]) for (const s of drawerShares(n)) expect(four).toContain(r4(s));
  });
  test('a corner cabinet meets a run on both sides, and is the same across its diagonal', () => {
    for (const [unit, depth, lip] of [['base_corner', G.depth, G.lip], ['wall_corner', G.wallDepth, 0]] as const) {
      const m = draw({ unit, handle: 'none' }), s = UNIT_SIZES[unit][0], edge: number[] = [], pts: number[][] = [];
      for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) { pts.push(g.pos.slice(i, i + 3)); if (g.material.name === 'Kitchen fronts' && Math.abs(g.pos[i]! - s / 2) < 0.002) edge.push(g.pos[i + 1]!); }
      expect(r4(Math.max(...edge))).toBe(r4(-s / 2 + depth - lip));
      for (const p of pts) expect(pts.some((q) => Math.hypot(q[0]! - p[1]!, q[1]! - p[0]!, q[2]! - p[2]!) < 1e-6)).toBe(true);
    }
  });
  test('the sink is a hole with a bowl in it, and `worktop: none` leaves the top off', () => {
    const m = draw({ unit: 'base_door', size: [0.8, 0.62, 0.91], sink: true });
    expect(part(m, 'Steel').max[2]).toBeGreaterThan(1.1);                 // the tap
    const over = [...m.groups].filter(([k]) => k.name === 'Worktop').flatMap(([, g]) => { const out: number[][] = []; for (let i = 0; i < g.pos.length; i += 9) out.push(g.pos.slice(i, i + 9)); return out; });
    const covers = over.some((t) => { const [ax, ay, , bx, by, , cx, cy] = t as number[], f = (x: number, y: number, u: number, v: number) => (x! - 0) * (v! - 0.02) - (u! - 0) * (y! - 0.02), a = f(ax!, ay!, bx!, by!), b = f(bx!, by!, cx!, cy!), c = f(cx!, cy!, ax!, ay!); return Math.abs(a + b + c) > 1e-9 && Math.sign(a) === Math.sign(b) && Math.sign(b) === Math.sign(c); });
    expect(covers).toBe(false);
    expect([...draw({ worktop: 'none' }).groups.keys()].map((k) => k.name)).not.toContain('Worktop');
    expect(draw({ worktop: 'none', handle: 'none' }).bounds()!.max[2]).toBeCloseTo(0.88, 6);
  });
  test('wrong keys are refused with what is allowed', () => {
    expect(kitchenUnitProblem({ unit: 'base_door', drawers: 3, hinge: 'left', handle: 'knob' })).toBeNull();
    for (const [k, v] of [['unit', 'shelf'], ['front_style', 'x'], ['handle', 'x'], ['hinge', 'up'], ['drawers', 9], ['plinth', 1]] as const) expect(kitchenUnitProblem({ [k]: v })).toContain(k);
    expect(() => HouseDocument.parse('house: T\nfloors: [{id: g, z: 0, walls: [[0,0,1,0]], furniture: [{type: kitchen_unit, unit: shelf, at: [1, 1]}]}]\n').house()).toThrow('unit is base_door');
  });
  test('mirrored: a single door hangs on the other side, a corner turns', () => {
    const mirror = (e: object) => mirrorShape({}, { type: 'kitchen_unit', at: [0, 0], ...e });
    expect(mirror({ unit: 'base_door' })).toEqual({ set: { hinge: 'right' } });
    expect(mirror({ unit: 'tall_oven', hinge: 'right' })).toEqual({ set: { hinge: 'left' } });
    expect(mirror({ unit: 'base_door', size: [0.8, 0.62, 0.91] })).toEqual({});
    expect(mirror({ unit: 'base_drawers' })).toEqual({});
    expect(mirror({ unit: 'base_corner' })).toEqual({ turn: 90 });
  });
});

describe('in the Furniture tab', () => {
  test('each card builds its kind, has a Swedish name, and is found by the words people use', () => {
    expect(new Set([...KITCHEN_THINGS.map((k) => k.extra.unit), 'base_door'])).toEqual(new Set(KITCHEN_UNITS));
    for (const k of KITCHEN_THINGS) { expect([k.name, typeof SV[k.name]]).toEqual([k.name, 'string']); expect(k.size).toEqual(k.extra.size as [number, number, number]); expect(placeable(k.type)).toBe(k); }
    for (const [q, key] of [['diskho', 'sink'], ['spis', 'oven'], ['lådor', 'drawers'], ['induktion', 'hob'], ['väggskåp', 'wall'], ['högskåp', 'larder'], ['hörnskåp', 'corner'], ['worktop', 'worktop'], ['sockel', 'plinth'], ['fläkt', 'wall-hood'], ['diskmaskin', 'dishwasher']])
      expect(searchKitchenThings(q!).map((k) => k.type)).toContain(`kitchen_unit:${key}`);
  });
  test('placed with its keys and height, numbered by its own name', () => {
    const doc = HouseDocument.parse('house: T\nfloors:\n  - {id: g, z: 0, walls: [[0, 0, 4, 0]]}\n');
    const id = insertFurniture(doc, 0, 'kitchen_unit:wall', [1, 0.3], 0, 1.48), id2 = insertFurniture(doc, 0, 'kitchen_unit:drawers', [1, 0.4], 0, 0);
    expect(doc.findItem(id)!.item).toMatchObject({ type: 'kitchen_unit', unit: 'wall_door', z: 1.48, size: [0.6, 0.39, 0.8], name: 'Wall cabinet, door 1' });
    expect(doc.findItem(id2)!.item).toMatchObject({ type: 'kitchen_unit', unit: 'base_drawers', drawers: 3, name: 'Base cabinet, drawers 1' });
    expect(doc.findItem(id2)!.item.z ?? 0).toBe(0);
    expect(PLACE_DEFAULTS.kitchen_unit).toMatchObject({ unit: 'base_door' });
    doc.house();
  });
  test('Properties asks only what the cabinet has', () => {
    const keys = (unit: string, size = UNIT_SIZES[unit as 'base_door']) => typeOptions({ type: 'kitchen_unit', unit, size })!.map(([k]) => k);
    expect(keys('base_door')).toEqual(['size', 'front_style', 'handle', 'hinge', 'sink', 'hob', 'worktop', 'plinth']);
    expect(keys('base_door', [0.8, 0.62, 0.91])).not.toContain('hinge');
    expect(keys('base_drawers')).toContain('drawers');
    expect(keys('wall_open')).toEqual(['size']);
    expect(keys('worktop')).toEqual(['worktop']);
  });
  test('a new one goes against the end of the last, backs in line, whichever way they face', () => {
    const row = [{ type: 'kitchen_unit', unit: 'base_door', at: [1, 0.31], size: [0.6, 0.62, 0.91] }];
    expect(besideUnit(row, [1.75, 0.35], [0.8, 0.62, 0.91], 0, 0)!.map(r4)).toEqual([1.7, 0.31]);
    expect(besideUnit(row, [0.6, 0.3], [0.4, 0.62, 0.91], 0, 0)!.map(r4)).toEqual([0.5, 0.31]);
    expect(besideUnit(row, [1.7, 0.31], [0.8, 0.39, 0.8], 0, 1.48)).toBeNull();        // a wall cabinet is not beside a base one
    expect(besideUnit(row, [1.75, 0.35], [0.8, 0.62, 0.91], 90, 0)).toBeNull();
    const turned = [{ type: 'kitchen', at: [0.31, 2], size: [2.4, 0.62], rot: -90 }];
    const p = besideUnit(turned, [0.35, 3.45], [0.6, 0.62, 0.91], 270, 0)!;
    expect(p.map(r4)).toEqual([0.31, 3.5]);
  });
  test('the plan draws each kind in its own way', () => {
    const drawn = KITCHEN_THINGS.map((k) => planItemSymbol('kitchen_unit', k.size[0], k.size[1], k.extra as never)!);
    for (const s of drawn) expect(s).not.toMatch(/NaN|undefined/);
    expect(new Set(drawn).size).toBeGreaterThan(14);
    expect(planItemSymbol('kitchen_unit', 0.6, 0.39, { unit: 'wall_door' } as never)).toContain('stroke-dasharray');
  });
});
