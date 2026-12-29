// normalize() details, the schema validator and loadHouse.
import { describe, expect, test } from 'bun:test';
import { HouseError, loadHouse, normalize, slug, uids, uidOfObject, validate, check } from '../src/core/index.ts';

const WALLS = [
  { from: [0, 0], to: [10, 0], outer: true, openings: [{ type: 'door', offset: 1, door: { name: 'Front', opens: 's' } }] },
  { from: [10, 0], to: [10, 8], outer: true },
  { from: [10, 8], to: [0, 8], outer: true },
  [0, 8, 0, 0],
];
const UPPER = [{ ...WALLS[0], openings: [{ type: 'door', offset: 1, door: { name: 'Balcony', opens: 's' } }] }, ...WALLS.slice(1)];
const base = (extra: Record<string, any> = {}) => ({ house: 'T', floors: [{ id: 'ground', z: 0, walls: WALLS }, { id: 'upper', z: 2.7, walls: UPPER }], ...extra });

describe('slug and uids', () => {
  test('slug folds Swedish letters like Python', () => {
    expect(slug('Kök & Matplats')).toBe('kok-matplats');
    expect(slug('Övervåning')).toBe('overvaning');
    expect(slug('  Sofa.001 ')).toBe('sofa-001');
    expect(slug('Æble Øst Café Über')).toBe('aeble-ost-cafe-uber');
    expect(slug('---')).toBe('');
  });

  test('uids: explicit ids first, then section:type:name with -2, -3', () => {
    const raw = base({ site: { outdoor: [{ type: 'tree' }, { type: 'tree', name: 'Tree' }] } });
    raw.floors[0] = { ...raw.floors[0], furniture: [{ type: 'sofa' }, { type: 'sofa', id: 'ground:sofa:sofa' }, { type: 'round_table', name: 'Bord ö' }], lamps: [{ entity: 'light.hall' }, { name: 'Taklampa' }] } as any;
    const u = Object.fromEntries(uids(raw));
    expect(u).toEqual({
      'ground|furniture|0': 'ground:sofa:sofa-2',
      'ground|furniture|1': 'ground:sofa:sofa',
      'ground|furniture|2': 'ground:round-table:bord-o',
      'ground|lamps|0': 'ground:lamp:hall',
      'ground|lamps|1': 'ground:lamp:taklampa',
      'site|outdoor|0': 'site:tree:tree',
      'site|outdoor|1': 'site:tree:tree-2',
    });
    expect(() => uids({ floors: [{ id: 'a', furniture: [{ id: 'x' }, { id: 'x' }] }] })).toThrow(HouseError);
    expect(uidOfObject('ground:import:x', 'Sofa.001')).toBe('ground:import:x/sofa');
    expect(uidOfObject('u', 'Shelf.v2')).toBe('u/shelf-v2');
  });
});

describe('normalize', () => {
  test('defaults, footprint, plot, items', () => {
    const h = normalize(base({ floors: [{ id: 'ground', walls: WALLS, furniture: [{ type: 'sofa', at: [1, 1], model: 'lib:sofa-3' }, { type: 'import', model: 'models/ground.glb' }] }] }));
    expect(h.format).toBe(1);
    expect(h.name).toBe('T');
    expect(h.language).toBe('en');
    expect(h.defaults.outer_wall).toBe(0.3);
    expect(h.site.footprint).toEqual([-0.15, -0.15, 10.15, 8.15]);
    expect(h.site.plot).toEqual([-10.15, -10.15, 20.15, 18.15]);
    expect(h.site.ground).toBe('ground');
    expect(h.site.roofs).toEqual([]);
    const f = h.floors[0];
    expect(f.name).toBe('Ground');
    expect(f.facade).toBe('brick');
    expect(f.walls[0]).toMatchObject({ rect: [-0.15, -0.15, 10.15, 0.15], horiz: true, outer: true, src: 'ground.walls[0]', line: [[0, 0], [10, 0], 0.3] });
    expect(f.walls[3].src).toBe('ground.walls[3]');
    expect(f.doors[0]).toMatchObject({ name: 'Front', hinge: [1, 0], free: [1.9, 0], opens: 's', outer: true, material: 'door', swing: 80, src: 'ground.walls[0].openings[0]' });
    expect(f.furniture[0]).toMatchObject({ uid: 'ground:sofa:sofa', src: 'ground.furniture[0]', model: 'lib:sofa-3' });
    expect(f.furniture[1]).toMatchObject({ type: 'import', uid: 'ground:import:import' });
  });

  test('site.roof is read as one roof; site.roofs as several', () => {
    let h = normalize(base({ site: { roof: { type: 'hip', pitch: 25, chimney: { at: [5, 4] } } } }));
    expect(h.site.roofs).toEqual([{ name: 'Roof', type: 'hip', rect: null, floor: null, eave: null, pitch: 25, overhang: 0.4, material: 'roof_tiles', gables: null, gutters: 'roof_metal', chimney: { at: [5, 4], size: [0.6, 0.6], material: 'chimney' }, src: 'site.roof' }]);
    expect('roof' in h.site).toBe(false);
    h = normalize(base({ site: { roofs: [{ type: 'gable', ridge: 'x', floor: 'upper' }, { name: 'Bay', type: 'shed', rect: [1, -1, 4, 0], floor: 'ground', eave: 2.4 }] } }));
    expect(h.site.roofs.map((r) => [r.name, r.type, r.pitch, r.src, r.low ?? null])).toEqual([['Roof 1', 'gable', 35, 'site.roofs[0]', null], ['Bay', 'shed', 10, 'site.roofs[1]', 's']]);
    expect(h.site.roofs[1].rect).toEqual([1, -1, 4, 0]);
    expect(() => normalize(base({ site: { roofs: [{ floor: 'attic' }] } }))).toThrow(/no|not one of the floors/);
    expect(() => normalize(base({ site: { roof: { type: 'gable' }, roofs: [{ type: 'flat' }] } }))).toThrow(HouseError);
    expect(() => normalize(base({ site: { roofs: [{ type: 'dome' }] } }))).toThrow(HouseError);
  });

  test('site.card is ignored with a warning; twin is extra', () => {
    const warnings: string[] = [];
    const h = normalize(base({ site: { card: { lift: 4 }, center: [5, 4] }, twin: { mower: { x: 1 } } }), { warnings });
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('site.card');
    expect('card' in h.site).toBe(false);
    expect(h.site.center).toEqual([5, 4]);
    expect(h.extra).toEqual({ mower: { x: 1 } });
  });

  test('a wall at an angle, finish, rooms from points', () => {
    const h = normalize({
      house: 'A',
      floors: [{
        id: 'g', walls: [
          { from: [0, 0], to: [3, 4], openings: [{ type: 'door', offset: 1, width: 1, door: { opens: 'right' } }] },
          { from: [10, 0], to: [0, 0], finish: { left: 'wall_tiles', n: '#ffffff' } },
        ],
        rooms: [{ key: 'living_ROOM', points: [[0, 0], [0, 4], [4, 4], [4, 0]] }],
      }],
    });
    const w = h.floors[0].walls[0];
    expect(w.angle).toBeCloseTo(53.1301, 4);
    expect(w.length).toBe(5);
    expect(h.floors[0].doors[0].opens_vec![0]).toBeCloseTo(0.8, 9);
    expect(h.floors[0].walls[1].finish).toEqual({ s: 'wall_tiles', n: '#ffffff' });
    const r = h.floors[0].rooms[0];
    expect(r.name).toBe('Living room');
    expect(r.points).toEqual([[4, 0], [4, 4], [0, 4], [0, 0]]);
    expect(r.rects).toEqual([[0, 0, 4, 4]]);
  });

  test('errors', () => {
    expect(() => normalize({ house: 'x', floors: [] })).toThrow('the house needs at least one floor');
    expect(() => normalize({ floors: [{ walls: [] }] })).toThrow('floor 1 needs an id');
    // one off its wall's end loads, built at the end (#914); the house check names it
    const off = normalize({ floors: [{ id: 'a', walls: [{ from: [0, 0], to: [4, 0], openings: [{ type: 'window', offset: 4, width: 1 }] }] }] }).floors[0]!.walls[0]!.ops[0]!;
    expect([off.a, off.b]).toEqual([3, 4]);
    expect(() => normalize({ floors: [{ id: 'a', walls: [{ from: [0, 0], to: [4, 0], openings: [{ type: 'door', offset: 1, door: { opens: 'e' } }] }] }] })).toThrow('opens must be n or s');
    expect(() => normalize({ floors: [{ id: 'a', walls: [{ from: [0, 0], to: [4, 0], finish: { e: 'x' } }] }] })).toThrow('finish side');
    // nothing built yet is a warning, with or without a plot (#402, #611): the first wall can be drawn or traced
    expect(normalize({ floors: [{ id: 'a', walls: [] }] }).site.footprint).toEqual([-0.5, -0.5, 0.5, 0.5]);
    const u = normalize({ floors: [{ id: 'a', underlay: { image: 'plan.png', at: [20, 10], width: 12 } }] }).site;
    expect(u.footprint).toEqual([19.5, 9.5, 20.5, 10.5]);
    expect(u.plot[0] < 14 && u.plot[2] > 26).toBe(true);
    expect(() => normalize({ floors: [{ id: 'a', walls: WALLS }, { id: 'a', walls: WALLS }] })).toThrow('floor ids must be different');
    expect(() => normalize({ floors: [{ id: 'a', walls: WALLS }], materials: { x: { rough: 1 } } })).toThrow('material x needs a color');
    expect(() => normalize({ format: 2, floors: [{ id: 'a', walls: WALLS }] })).toThrow(HouseError);
  });
});

describe('validate', () => {
  test('a good house has no problems; format, roofs and lib models are known keys', () => {
    expect(validate(base({ format: 1, site: { roofs: [{ type: 'shed', low: 'n', pitch: 8 }] } }))).toEqual([]);
  });

  test('problems come with their path', () => {
    const raw = base({ colour: 'red', site: { roofs: [{ type: 'dome' }] } });
    (raw.floors[0] as any).walls = [{ from: [0, 0], to: [1], openings: [{ type: 'window' }] }, [1, 2, 3]];
    (raw.floors[0] as any).lamps = [{ entity: 'Light.X' }];
    const p = validate(raw);
    const at = p.map((x) => x.path);
    expect(at).toContain('colour');
    expect(at).toContain('site.roofs[0].type');
    expect(at).toContain('floors[0].walls[0].to');
    expect(at).toContain('floors[0].walls[0].openings[0]');
    expect(at).toContain('floors[0].walls[1]');
    expect(at).toContain('floors[0].lamps[0].entity');
    expect(p.find((x) => x.path === 'floors[0].walls[0].openings[0]')!.message).toBe("'offset' is a required property");
    expect(p.find((x) => x.path === 'colour')!.at).toEqual(['colour']);
  });

  test('the validator keywords', () => {
    const s = { $defs: { n: { type: 'integer', minimum: 1 } }, type: 'object', properties: { a: { $ref: '#/$defs/n' }, b: { anyOf: [{ type: 'string', minLength: 2 }, { const: false }] }, c: { type: ['string', 'null'] }, d: { type: 'object', propertyNames: { enum: ['x'] }, additionalProperties: { type: 'number' } } } };
    expect(check({ a: 2, b: 'ab', c: null, d: { x: 1 } }, s)).toEqual([]);
    expect(check({ a: 0.5, b: 'a', c: 1, d: { y: 's' } }, s).map((p) => p.path)).toEqual(['a', 'b', 'c', 'd.y', 'd.y']);
  });
});

describe('loadHouse', () => {
  test('throws on schema problems unless lenient', () => {
    const text = 'house: T\nfloors:\n- id: g\n  z: 0\n  walls: [[0, 0, 4, 0]]\ncolour: red\n';
    expect(() => loadHouse(text)).toThrow(/1 problem/);
    const l = loadHouse(text, { lenient: true });
    expect(l.problems.length).toBe(1);
    expect(l.house.floors[0].walls.length).toBe(1);
  });
});
