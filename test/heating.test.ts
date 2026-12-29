// #879, #880: the stoves, the sauna and the appliances to place: their shapes, the flue pipe, their names, search
// words and plan symbols, and that a fire keeps its floor clear.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { HAS_FLUE, HEATING_SIZES, wallDistance } from '../src/geom/heating.ts';
import { B, TYPES } from '../src/geom/furniture-shapes.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { searchCatalogue, insertFurniture, CATALOGUE } from '../src/app/catalogue.ts';
import { planItemSymbol } from '../src/app/plan-items.ts';
import { HouseDocument } from '../src/app/document.ts';
import { assess } from '../src/core/feasibility-checks.ts';
import { pieceOf } from '../src/core/piece-from-item.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import type { House } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const TYPES_HERE = Object.keys(HEATING_SIZES);
const readFile = async (path: string) => new Uint8Array(await Bun.file(path.replace(/^library:/, 'library/')).arrayBuffer());
/** A built-in shape on its own, without its pipe. */
const draw = (type: string, it: Record<string, unknown> = {}): Mesh => {
  const mesh = new Mesh();
  TYPES[type]!(new B(mesh, new Materials({}, false)), { type, flue: 'none', ...it } as any);
  return mesh;
};
const spread = (m: Mesh) => { const b = m.bounds()!; return [0, 1, 2].map((k) => b.max[k]! - b.min[k]!); };

const house = (furniture: string, floor = '') => loadHouse(`house: Cabin
floors:
  - id: main
    z: 0
${floor}    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 5], outer: true}
      - {from: [6, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms:
      - {key: room, name: Room, rects: [[0.1, 0.1, 5.9, 4.9]], floor: wood_floor}
    furniture: [${furniture}]
`).house;
const nodes = async (h: House, keep?: BuildKeep): Promise<SceneNode[]> =>
  (await build(h, { readFile, ...(keep ? { keep } : {}) })).nodes.filter(function walk(n): boolean { return n.extras?.role === 'furniture'; });
const thing = async (h: House, keep?: BuildKeep): Promise<SceneNode> => {
  const all: SceneNode[] = [], walk = (list: SceneNode[]) => { for (const n of list) { all.push(n); walk(n.children ?? []); } };
  walk((await build(h, { readFile, ...(keep ? { keep } : {}) })).nodes);
  return all.find((n) => n.extras?.role === 'furniture')!;
};

describe('shapes', () => {
  for (const type of TYPES_HERE) {
    test(`${type}: its size, solid numbers, few triangles`, () => {
      const m = draw(type), [w, d, h] = HEATING_SIZES[type]!, got = spread(m);
      expect(Math.abs(got[0]! - w)).toBeLessThan(0.03);
      expect(Math.abs(got[1]! - d)).toBeLessThan(0.04);
      expect(Math.abs(got[2]! - h)).toBeLessThan(0.02);
      expect(m.bounds()!.min[2]).toBeCloseTo(0, 3);
      for (const g of m.groups.values() as any) expect(g.pos.every(Number.isFinite)).toBe(true);
      expect(m.triangles()).toBeLessThan(6000);
    });
  }
  test('an asked size is filled, the benches to their width', () => {
    for (const levels of [1, 2]) expect(spread(draw('sauna_bench', { size: [2.6, 1.1, 1], levels }))).toEqual([expect.closeTo(2.6, 3), expect.closeTo(1.1, 3), expect.closeTo(1, 3)]);
    expect(spread(draw('tiled_stove', { shape: 'square', size: [0.9, 0.6, 2.3] }))[0]).toBeCloseTo(0.9, 2);
  });
  test('one level and two, legs and pedestal, open and glazed are different', () => {
    for (const [type, a, b] of [['sauna_bench', { levels: 1 }, { levels: 2 }], ['wood_stove', { base: 'legs' }, { base: 'pedestal' }],
      ['fireplace', { front: 'open' }, { front: 'insert' }], ['tiled_stove', { shape: 'round' }, { shape: 'square' }]] as const) {
      expect(draw(type, a).triangles()).not.toBe(draw(type, b).triangles());
    }
  });
});

describe('the flue pipe', () => {
  const top = (n: SceneNode) => n.loc![2] + n.mesh!.bounds()!.max[2];
  test('goes up to the floor\'s ceiling, also from a raised stove', async () => {
    for (const type of HAS_FLUE) {
      expect(top(await thing(house(`{type: ${type}, at: [3, 2], size: [0.5, 0.5, 1]}`, '    height: 2.7\n')))).toBeCloseTo(2.7, 3);
      expect(top(await thing(house(`{type: ${type}, at: [3, 2], z: 0.2, size: [0.5, 0.5, 1]}`)))).toBeCloseTo(2.5, 3);
    }
  });
  test('follows a ceiling under a roof', async () => {
    const floor = '    ceiling: {knee: 1.0, slope: 0.7, across: x, from: 0, to: 6}\n';
    const low = top(await thing(house('{type: wood_stove, at: [1, 2], rot: 90}', floor)));
    const high = top(await thing(house('{type: wood_stove, at: [3, 2], rot: 90}', floor)));
    expect(low).toBeLessThan(2.3);
    expect(high).toBeCloseTo(2.5, 3);
  });
  test('a fireplace has a chimney breast narrower than its mantel, its top following the ceiling', async () => {
    const floor = '    ceiling: {knee: 1.6, slope: 0.7, across: x, from: 0, to: 6}\n';
    const n = await thing(house('{type: fireplace, at: [1, 2], rot: 90, size: [1.2, 0.55, 1.1]}', floor));
    // the surround is one material, and the breast is in it: above the mantel nothing else
    const g = [...n.mesh!.groups.values()].find((x: any) => x.material.key === 'render') as any;
    const up: number[][] = [];
    for (let i = 0; i < g.pos.length; i += 3) if (g.pos[i + 2] > 1.2) up.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
    expect(Math.max(...up.map((p) => Math.abs(p[0]!)))).toBeLessThan(0.45);
    // turned 90 degrees at x 1: the ceiling rises towards the front, which is -x in the house
    const at = (y: number) => Math.max(...up.filter((p) => Math.abs(p[1]! - y) < 1e-3).map((p) => p[2]!));
    expect(at(-0.275)).toBeCloseTo(1.6 + 0.7 * (1 + 0.275), 2);
    expect(at(0.035)).toBeCloseTo(1.6 + 0.7 * (1 - 0.035), 2);
    const bare = await thing(house('{type: fireplace, at: [1, 2], flue: none}', floor));
    expect(bare.mesh!.bounds()!.max[2]).toBeCloseTo(1.1, 2);
  });
  test('the sauna stones lie on each other', () => {
    const g = [...draw('sauna_heater').groups.values()].filter((x: any) => ['#77736c', '#8d877e', '#5f5d57'].includes(x.material.color)) as any[];
    const z = g.flatMap((x) => x.pos.filter((_: number, i: number) => i % 3 === 2)) as number[];
    // no level between the lowest and the highest stone without one
    for (let h = Math.min(...z); h < Math.max(...z); h += 0.01) expect(z.some((v) => Math.abs(v - h) < 0.02)).toBe(true);
  });
  test('none, and through the wall behind it', async () => {
    const none = await thing(house('{type: wood_stove, at: [3, 0.6], flue: none}'));
    expect(top(none)).toBeCloseTo(1, 2);
    // rot 0: the front faces north, so the wall behind is the south one, its inner face at y 0.1 or so
    const through = await thing(house('{type: wood_stove, at: [3, 0.6], flue: wall}'));
    expect(top(through)).toBeLessThan(1.6);
    const back = through.loc![1] + through.mesh!.bounds()!.min[1];
    expect(back).toBeLessThan(0.05);
    expect(back).toBeGreaterThan(-0.15);
  });
  test('a wall is found the way the stove is turned', () => {
    const walls = house('').floors[0]!.walls;
    expect(wallDistance(walls, [5, 2], [1, 0])!).toBeGreaterThan(0.8);
    expect(wallDistance(walls, [5, 2], [1, 0])!).toBeLessThan(1.01);
    expect(wallDistance(walls, [3, 2.5], [1, 0])).toBeNull();
  });
  test('a kept build follows a changed ceiling', async () => {
    const keep = new BuildKeep(), one = '{type: wood_stove, at: [3, 2]}';
    expect(top(await thing(house(one), keep))).toBeCloseTo(2.5, 3);
    expect(top(await thing(house(one, '    height: 3\n'), keep))).toBeCloseTo(3, 3);
  });
});

describe('the Furniture tab', () => {
  test('its groups, and search in English and Swedish', () => {
    const found = (q: string) => searchCatalogue(q).map((x) => x.type);
    for (const [q, type] of [['kamin', 'wood_stove'], ['braskamin', 'wood_stove'], ['stove', 'tiled_stove'], ['kakelugn', 'tiled_stove'], ['öppen spis', 'fireplace'],
      ['bastu', 'sauna_heater'], ['bastu', 'sauna_bench'], ['diskmaskin', 'dishwasher'], ['torktumlare', 'dryer'], ['ugn', 'oven'],
      ['varmvattenberedare', 'water_heater'], ['luftvärmepump', 'wall_heat_pump'], ['heat pump', 'wall_heat_pump'], ['sauna', 'sauna_bench']]) expect(found(q!)).toContain(type!);
    const group = (t: string) => CATALOGUE.find((c) => c.type === t)!.category;
    expect(['oven', 'dishwasher'].map(group)).toEqual(['Kitchen', 'Kitchen']);
    expect(['dryer', 'sauna_heater', 'sauna_bench'].map(group)).toEqual(['Bathroom', 'Bathroom', 'Bathroom']);
    expect(['wood_stove', 'fireplace', 'tiled_stove', 'water_heater', 'wall_heat_pump', 'radiator'].map(group)).toEqual(Array(6).fill('Heating'));
    for (const c of CATALOGUE.filter((c) => c.type in HEATING_SIZES)) expect(SV[c.name]).toBeTruthy();
  });
  test('placing writes its options; the heat pump hangs high', () => {
    const doc = HouseDocument.parse('house: A\nfloors:\n  - id: main\n    z: 0\n    walls: []\n    rooms: []\n    furniture: []\n');
    insertFurniture(doc, 0, 'wall_heat_pump', [1, 1], 0, 0);
    insertFurniture(doc, 0, 'wood_stove', [2, 1], 0, 0);
    const [pump, stove] = doc.raw().floors[0].furniture;
    expect(pump).toMatchObject({ z: 2, kind: 'heat', name: 'Wall heat pump 1', size: [0.8, 0.22, 0.3] });
    expect(stove).toMatchObject({ flue: 'ceiling', base: 'legs' });
    insertFurniture(doc, 0, 'wall_heat_pump', [3, 1], 0, 1.8);        // a height typed while placing wins
    expect(doc.raw().floors[0].furniture[2].z).toBe(1.8);
  });
  test('a plan symbol each, not a plain box', () => {
    for (const type of TYPES_HERE) {
      const [w, d] = HEATING_SIZES[type]!;
      expect(planItemSymbol(type, w, d)).toBeTruthy();
    }
  });
});

describe('appliances', () => {
  test('are drawn from the models, white, and take a material', async () => {
    for (const type of ['dishwasher', 'dryer', 'oven']) {
      const n = await thing(house(`{type: ${type}, at: [3, 2], size: ${JSON.stringify(HEATING_SIZES[type] ?? [0.6, 0.6, 0.85])}}`));
      const size = HEATING_SIZES[type] ?? [0.6, 0.6, 0.85];
      for (const [k, v] of spread(n.mesh!).entries()) expect(Math.abs(v - size[k]!)).toBeLessThan(0.05);
      expect([...n.mesh!.groups.keys()].some((m: any) => m.key.startsWith('white'))).toBe(true);
    }
  });
  test('the oven and the dishwasher have their fronts forward', async () => {
    // the dark window of the oven is on the front, the face towards +y
    const n = await thing(house(`{type: oven, at: [3, 2], size: ${JSON.stringify(HEATING_SIZES.oven)}}`));
    const dark = [...n.mesh!.groups.values()].find((g: any) => g.material.key === 'black') as any;
    const xs = dark.pos.filter((_: number, i: number) => i % 3 === 0), ys = dark.pos.filter((_: number, i: number) => i % 3 === 1);
    expect(Math.max(...ys)).toBeGreaterThan(0.29);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.3);
  });
  test('one with a model of its own is drawn as that model, as before', async () => {
    const plain = await thing(house('{type: box, at: [3, 2], model: lib:dishwasher-front, size: [0.6, 0.05, 0.76]}'));
    const named = await thing(house('{type: dishwasher, at: [3, 2], model: lib:dishwasher-front, size: [0.6, 0.05, 0.76]}'));
    expect([...named.mesh!.groups.keys()]).toEqual([...plain.mesh!.groups.keys()]);
    expect(named.mesh!.triangles()).toBe(plain.mesh!.triangles());
  });
  test('linked to Home Assistant they keep their link', async () => {
    const n = await thing(house('{type: water_heater, at: [3, 2], size: [0.57, 0.57, 1.5], kind: heat, entity: water_heater.tank}'));
    expect(n.extras).toMatchObject({ entity_id: 'water_heater.tank', kind: 'heat' });
  });
});

describe('around them', () => {
  test('a stove keeps free floor in front of it', () => {
    const h = house('{id: fire, type: wood_stove, at: [3, 0.35], size: [0.5, 0.4, 1]}, {id: chest, type: sideboard, at: [3, 1.2], size: [1, 0.45, 0.6]}');
    expect(assess(h).appliances.map((a) => [a.item, a.need])).toEqual([['fire', 1]]);
  });
  test('the piece editor opens a heater, and says why a stove with a flue does not open', () => {
    const h = house('{type: sauna_bench, at: [1, 1]}, {type: wood_stove, at: [3, 2]}, {type: wood_stove, at: [5, 2], flue: none}');
    const [bench, stove, bare] = h.floors[0]!.furniture;
    expect(pieceOf(h, bench!, 'Bench').ok).toBe(true);
    expect(pieceOf(h, stove!, 'Stove')).toMatchObject({ ok: false, why: 'flue' });
    expect(pieceOf(h, bare!, 'Stove').ok).toBe(true);
  });
});
