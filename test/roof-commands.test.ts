// Task #117: roofs, dormers and chimneys through the command layer (roof.add/set/delete, dormer.add/set/delete).
import { expect, test, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { stageCommands, COMMANDS } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { buildRoofs } from '../src/geom/roof.ts';
import { Materials } from '../src/geom/materials.ts';
import { roofInfo } from '../src/core/ops/roof.ts';

// a one-storey box (outer walls 0.25 thick, so the outer faces are at -0.125 .. 8.125 x -0.125 .. 6.125) and an attic
const box = `house: Box
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
      - {from: [2, 0], to: [2, -2], outer: true, thickness: 0.2}
`;
const stage = (cmds: unknown[], text = box) => stageCommands(text, cmds as any);
const raw = (r: { document: { raw(): any } }) => r.document.raw();
const fails = (cmds: unknown[], re: RegExp, text = box) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
  return err;
};
/** The roof nodes the builder makes for a file (throws what the builder throws). */
const built = (text: string) => {
  const h = HouseDocument.parse(text).house();
  return buildRoofs(h, [], new Materials(h.materials)).nodes;
};

describe('roof.add', () => {
  test('a gable roof over the floor\'s outer walls: no rect, the roof follows the walls; it builds', () => {
    const r = stage([{ op: 'roof.add', floor: 'ground', type: 'gable', pitch: 30, overhang: 0.4, as: 'r' }]);
    expect(raw(r).site.roofs).toEqual([{ name: 'Roof', floor: 'ground', type: 'gable', pitch: 30, overhang: 0.4 }]);
    expect(r.changes[0]).toMatchObject({ op: 'roof.add', id: 'Roof', src: 'site.roofs[0]' });
    // over the outer faces of the walls (-0.125 .. 8.125, the stub wall reaches y -2.1), ridge along the long side
    expect(r.changes[0].rect).toEqual([-0.125, -2.1, 8.125, 6.125]);
    expect(r.changes[0].ridge).toBe('x');
    expect(built(r.document.toString()).some((n) => n.extras?.src === 'site.roofs[0]')).toBe(true);
  });

  test('every kind builds: gable, hip, shed and flat', () => {
    for (const type of ['gable', 'hip', 'shed', 'flat']) {
      const r = stage([{ op: 'roof.add', floor: 'ground', type, rect: [0, 0, 8, 6] }]);
      expect(raw(r).site.roofs[0].type).toBe(type);
      expect(built(r.document.toString()).length).toBeGreaterThan(0);
      // each kind with a chimney, and the sloped ones with a dormer
      const c = stage([{ op: 'roof.add', floor: 'ground', type, rect: [0, 0, 8, 6], ...(type === 'shed' ? { low: 's' } : {}), chimney: { at: [6, 4] } },
        ...(type === 'flat' ? [] : [{ op: 'dormer.add', roof: 'Roof', side: 's', at: 4 }])]);
      const names = built(c.document.toString()).map((n) => n.name);
      expect(names.some((n) => /chimney/i.test(n))).toBe(true);
      if (type !== 'flat') expect(names.some((n) => /dormer/i.test(n))).toBe(true);
    }
  });

  test('rect, the walls it rests on, or an outline of points', () => {
    const a = stage([{ op: 'roof.add', floor: 'ground', rect: ['0 cm', 0, 8, '600 cm'] }]);
    expect(raw(a).site.roofs[0].rect).toEqual([0, 0, 8, 6]);
    const b = stage([{ op: 'roof.add', floor: 'ground', walls: ['ground.walls[0]', 'ground.walls[1]', 'ground.walls[2]', 'ground.walls[3]'] }]);
    expect(raw(b).site.roofs[0].rect).toEqual([-0.125, -0.125, 8.125, 6.125]);
    const c = stage([{ op: 'roof.add', floor: 'ground', points: [[0, 0], [8, 0], [8, 6], [0, 6]] }]);
    expect(raw(c).site.roofs[0].rect).toEqual([0, 0, 8, 6]);
    fails([{ op: 'roof.add', floor: 'ground', points: [[0, 0], [8, 0], [8, 3], [4, 3], [4, 6], [0, 6]] }], /rectangle.*joins/);
    fails([{ op: 'roof.add', floor: 'ground', rect: [0, 0, 8, 6], walls: ['ground.walls[0]'] }], /one of rect, walls, points/);
    fails([{ op: 'roof.add', floor: 'ground', rect: [8, 0, 0, 6] }], /x0 < x1/);
  });

  test('ridge height gives the pitch; eave, overhang per side and the trims are written as given', () => {
    const r = stage([{ op: 'roof.add', floor: 'ground', rect: [0, 0, 8, 6], ridge: 'x', eave: 2.5, ridge_height: 5.5,
      overhang: { eaves: 0.45, gables: 0.3 }, material: 'roof_seam', fascia: 'roof_metal', barge: 'roof_metal', ridge_cap: 'roof_metal', gutters: false }]);
    const roof = raw(r).site.roofs[0];
    expect(roof.pitch).toBeCloseTo(45, 2);       // (5.5 - 2.5) / 3
    expect(roof).toMatchObject({ eave: 2.5, overhang: { eaves: 0.45, gables: 0.3 }, material: 'roof_seam', fascia: 'roof_metal', gutters: false });
    expect(r.changes[0].ridge_height).toBeCloseTo(5.5, 3);
    fails([{ op: 'roof.add', floor: 'ground', rect: [0, 0, 8, 6], pitch: 30, ridge_height: 5 }], /pitch or ridge_height/);
    fails([{ op: 'roof.add', floor: 'ground', rect: [0, 0, 8, 6], eave: 2.5, ridge_height: 2 }], /above the eaves/);
  });

  test('names: default Roof, Roof 2 …; a name given twice is refused; an unnamed roof keeps its name', () => {
    const r = stage([{ op: 'roof.add', floor: 'ground' }, { op: 'roof.add', floor: 'ground', type: 'flat', rect: [2, -2, 5, 0] }]);
    expect(raw(r).site.roofs.map((x: any) => x.name)).toEqual(['Roof', 'Roof 2']);
    fails([{ op: 'roof.add', floor: 'ground', name: 'A' }, { op: 'roof.add', floor: 'ground', name: 'A' }], /name 'A'/);
    const old = box.replace('site: {ground: false}', 'site:\n  ground: false\n  roofs:\n    - {type: hip}');
    const s = stage([{ op: 'roof.add', floor: 'ground', type: 'flat', rect: [2, -2, 5, 0] }], old);
    expect(raw(s).site.roofs.map((x: any) => x.name)).toEqual(['Roof', 'Roof 2']);
  });

  test('the old single site.roof becomes site.roofs on the first roof command', () => {
    const old = box.replace('site: {ground: false}', 'site:\n  ground: false\n  roof: {type: gable, pitch: 35}');
    const r = stage([{ op: 'roof.add', floor: 'ground', type: 'flat', rect: [2, -2, 5, 0], name: 'Bay' }], old);
    expect(raw(r).site.roof).toBeUndefined();
    expect(raw(r).site.roofs).toEqual([{ type: 'gable', pitch: 35, name: 'Roof' }, { name: 'Bay', floor: 'ground', type: 'flat', rect: [2, -2, 5, 0] }]);
    const s = stage([{ op: 'roof.set', roof: 'site.roof', pitch: 30 }], old);
    expect(raw(s).site.roofs[0].pitch).toBe(30);
  });

  test('bad values are refused with the field', () => {
    expect(fails([{ op: 'roof.add', floor: 'ground', type: 'mansard' }], /gable, hip, shed, flat, gambrel or half-hip/).field).toBe('type');
    expect(fails([{ op: 'roof.add', floor: 'ground', pitch: 85 }], /pitch/).field).toBe('pitch');
    expect(fails([{ op: 'roof.add', floor: 'nope' }], /no floor 'nope'/).field).toBe('floor');
    expect(fails([{ op: 'roof.add', floor: 'ground', ridge: 'z' }], /ridge is x or y/).field).toBe('ridge');
    expect(fails([{ op: 'roof.add', floor: 'ground', low: 'up' }], /low/).field).toBe('low');
    fails([{ op: 'roof.add', floor: 'ground', joins: 'Nothing' }], /no roof is named 'Nothing'/);
    const empty = 'house: E\nfloors:\n  - id: a\n    z: 0\n    walls:\n      - {from: [0, 0], to: [4, 0]}\n';
    fails([{ op: 'roof.add', floor: 'a' }], /no outer walls.*rect/, empty);
  });
});

describe('roof.set and roof.delete', () => {
  const two = [
    { op: 'roof.add', floor: 'ground', name: 'Main', rect: [0, 0, 8, 6], ridge: 'x', pitch: 35 },
    { op: 'roof.add', floor: 'ground', name: 'Bay', type: 'flat', rect: [2, -2, 5, 0], against: 'n', gutters: false },
  ];
  const twoText = stage(two).document.toString();

  test('roof.set changes keys, null removes one, rect null follows the walls again', () => {
    const r = stage([{ op: 'roof.set', roof: 'Main', pitch: 40, type: 'hip', overhang: 0.6, rect: null, material: 'roof_seam' }], twoText);
    expect(raw(r).site.roofs[0]).toEqual({ name: 'Main', floor: 'ground', type: 'hip', ridge: 'x', pitch: 40, overhang: 0.6, material: 'roof_seam' });
    const s = stage([{ op: 'roof.set', roof: 'site.roofs[1]', gutters: null, against: null }], twoText);
    expect(raw(s).site.roofs[1]).toEqual({ name: 'Bay', floor: 'ground', type: 'flat', rect: [2, -2, 5, 0] });
    fails([{ op: 'roof.set', roof: 'Main' }], /give a field/, twoText);
    fails([{ op: 'roof.set', roof: 'Nope', pitch: 3 }], /no roof 'Nope'/, twoText);
  });

  test('renaming a roof renames what joins it', () => {
    const t = stage([{ op: 'roof.set', roof: 'Bay', type: 'gable', joins: 'Main', ridge: 'y', against: null }], twoText).document.toString();
    const r = stage([{ op: 'roof.set', roof: 'Main', name: 'House' }], t);
    expect(raw(r).site.roofs[1].joins).toBe('House');
  });

  test('a chimney: set, moved (merging), removed; one outside the roof is refused', () => {
    const r = stage([{ op: 'roof.set', roof: 'Main', chimney: { at: [6, 3.5], size: [0.7, 0.7], material: 'brick' } }], twoText);
    expect(raw(r).site.roofs[0].chimney).toEqual({ at: [6, 3.5], size: [0.7, 0.7], material: 'brick' });
    expect(built(r.document.toString()).some((n) => /chimney/i.test(n.name))).toBe(true);
    const s = stage([{ op: 'roof.set', roof: 'Main', chimney: { at: [5, 3] } }], r.document.toString());
    expect(raw(s).site.roofs[0].chimney).toEqual({ at: [5, 3], size: [0.7, 0.7], material: 'brick' });
    const t = stage([{ op: 'roof.set', roof: 'Main', chimney: null }], s.document.toString());
    expect(raw(t).site.roofs[0].chimney).toBeUndefined();
    fails([{ op: 'roof.set', roof: 'Main', chimney: { at: [20, 3] } }], /chimney.*outside/, twoText);
    const u = stage([{ op: 'roof.set', roof: 'Main', chimney: true }], twoText);
    expect(raw(u).site.roofs[0].chimney.at).toEqual([4, 3]);
  });

  test('roof.delete; a roof another joins is refused; the last one removes roofs', () => {
    const r = stage([{ op: 'roof.delete', roof: 'Bay' }], twoText);
    expect(raw(r).site.roofs.map((x: any) => x.name)).toEqual(['Main']);
    const t = stage([{ op: 'roof.set', roof: 'Bay', type: 'gable', joins: 'Main', ridge: 'y', against: null }], twoText).document.toString();
    fails([{ op: 'roof.delete', roof: 'Main' }], /'Bay' joins it/, t);
    const e = stage([{ op: 'roof.delete', roof: 'Main' }, { op: 'roof.delete', roof: 'Bay' }], twoText);
    expect(raw(e).site.roofs).toBeUndefined();
  });

  test('an alias from roof.add works in the same batch', () => {
    const r = stage([{ op: 'roof.add', floor: 'ground', as: 'm' }, { op: 'roof.set', roof: '@m', pitch: 20 }]);
    expect(raw(r).site.roofs[0].pitch).toBe(20);
  });
});

describe('dormers', () => {
  const main = stage([{ op: 'roof.add', floor: 'ground', name: 'Main', rect: [0, 0, 8, 6], ridge: 'x', pitch: 40, eave: 2.5 }]).document.toString();

  test('dormer.add on a slope, its defaults, and it builds', () => {
    const r = stage([{ op: 'dormer.add', roof: 'Main', side: 's', at: 4, width: 2, as: 'd' }, { op: 'dormer.set', dormer: '@d', pitch: 30 }], main);
    expect(raw(r).site.roofs[0].dormers).toEqual([{ type: 'gable', side: 's', at: 4, width: 2, pitch: 30 }]);
    expect(r.changes[0]).toMatchObject({ op: 'dormer.add', id: 'site.roofs[0].dormers[0]' });
    expect(built(r.document.toString()).length).toBeGreaterThan(0);
    const d = stage([{ op: 'dormer.add', roof: 'Main' }], main);
    expect(raw(d).site.roofs[0].dormers[0]).toEqual({ type: 'gable', side: 's', at: 4, width: 1.6 });
  });

  test('a window, a shed dormer, setback; dormer.set null removes a key', () => {
    const r = stage([{ op: 'dormer.add', roof: 'Main', type: 'shed', side: 'n', at: 3, width: 2.4, setback: 0.4, pitch: 8, window: { width: 1.2 } }], main);
    const d = raw(r).site.roofs[0].dormers[0];
    expect(d).toEqual({ type: 'shed', side: 'n', at: 3, width: 2.4, setback: 0.4, pitch: 8, window: { width: 1.2 } });
    const s = stage([{ op: 'dormer.set', dormer: 'Main.dormers[0]', setback: null, window: false }], r.document.toString());
    expect(raw(s).site.roofs[0].dormers[0]).toEqual({ type: 'shed', side: 'n', at: 3, width: 2.4, pitch: 8, window: false });
  });

  test('the builder\'s errors refuse a dormer: wrong slope, past the walls, on a flat roof', () => {
    fails([{ op: 'dormer.add', roof: 'Main', side: 'e', at: 4 }], /slopes face n and s/, main);
    fails([{ op: 'dormer.add', roof: 'Main', side: 's', at: 7.9, width: 2 }], /dormer/, main);
    const flat = stage([{ op: 'roof.add', floor: 'ground', type: 'flat', rect: [0, 0, 8, 6] }]).document.toString();
    fails([{ op: 'dormer.add', roof: 'Roof', side: 's', at: 4 }], /flat roof/, flat);
  });

  test('a dormer whose size was not given is made smaller until it fits a small roof; a given one is not', () => {
    const small = stage([{ op: 'roof.add', floor: 'ground', name: 'S', rect: [0, 0, 6, 4], ridge: 'x', pitch: 30 }]).document.toString();
    const r = stage([{ op: 'dormer.add', roof: 'S', at: 3 }], small);
    const d = raw(r).site.roofs[0].dormers[0];
    expect(d.width).toBeLessThan(1.6);
    expect(() => built(r.document.toString())).not.toThrow();
    fails([{ op: 'dormer.add', roof: 'S', at: 3, width: 1.6 }], /past the ridge/, small);
  });

  test('dormer.delete; the list goes when empty; aliases after it shift', () => {
    const t = stage([{ op: 'dormer.add', roof: 'Main', side: 's', at: 2 }, { op: 'dormer.add', roof: 'Main', side: 's', at: 6 }], main).document.toString();
    const r = stage([{ op: 'dormer.delete', dormer: 'site.roofs[0].dormers[0]' }], t);
    expect(raw(r).site.roofs[0].dormers.map((d: any) => d.at)).toEqual([6]);
    const s = stage([{ op: 'dormer.delete', dormer: 'Main.dormers[0]' }, { op: 'dormer.delete', dormer: 'Main.dormers[0]' }], t);
    expect(raw(s).site.roofs[0].dormers).toBeUndefined();
    fails([{ op: 'dormer.delete', dormer: 'Main.dormers[5]' }], /no dormer/, t);
  });
});

describe('help and info', () => {
  test('the ops are listed with working examples', () => {
    for (const op of ['roof.add', 'roof.set', 'roof.delete', 'dormer.add', 'dormer.set', 'dormer.delete']) {
      expect(COMMANDS.some((c) => c.op === op)).toBe(true);
    }
  });

  test('roofInfo: the rect, axis, eave and ridge height a roof gets', () => {
    const doc = stage([{ op: 'roof.add', floor: 'ground', rect: [0, 0, 8, 6], pitch: 45, eave: 2 }]).document;
    const i = roofInfo(doc.house(), 0)!;
    expect(i).toMatchObject({ rect: [0, 0, 8, 6], axis: 'x', eave: 2 });
    expect(i.ridgeHeight).toBeCloseTo(5, 6);
  });
});

// The owner-shaped example: the two roofs G01 names (a gable with a dormer and a chimney, and a bay's flat roof).
describe('round trip of a two-roof house', () => {
  test('a gable roof with fascia, barge, ridge cap, chimney and a gable dormer, and a flat bay roof', () => {
    const attic = box.replace('    height: 2.5\n', '    height: 2.5\n') + `  - id: upper
    z: 2.7
    height: 2.4
    ceiling: {knee: 0.85}
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
`;
    const r = stage([
      { op: 'roof.add', floor: 'upper', name: 'Tak', type: 'gable', ridge: 'x', pitch: 37.95, overhang: { eaves: 0.45, gables: 0.3 },
        fascia: 'roof_metal', barge: 'roof_metal', ridge_cap: 'roof_metal', chimney: { at: [5, 3.5], size: [0.7, 0.7] } },
      { op: 'dormer.add', roof: 'Tak', type: 'gable', side: 's', at: 3, width: 2.5, setback: 0.125, pitch: 27.6, overhang: 0.25, window: { width: 1.2 } },
      { op: 'roof.add', floor: 'ground', name: 'Burspråk tak', type: 'flat', rect: [1.9, -2.1, 4, 0], eave: 2.45, overhang: 0.2, against: 'n', material: 'roof_metal', gutters: false },
    ], attic);
    const text = r.document.toString();
    const again = HouseDocument.parse(text).raw();
    expect(again.site.roofs).toHaveLength(2);
    expect(again.site.roofs[0].dormers).toHaveLength(1);
    const updated = stage([{ op: 'roof.set', roof: 'Tak', pitch: 38 }], text);
    expect(raw(updated).site.roofs[0].dormers).toEqual(again.site.roofs[0].dormers);
    expect(() => built(text)).not.toThrow();
  });

  const owner = process.env.ROOF_COMMANDS_HOUSE;
  if (owner) {
    test('preserves the dormer on the explicitly supplied house roof', () => {
      const text = readFileSync(owner, 'utf8');
      const r = stage([{ op: 'roof.set', roof: 'Tak', pitch: 37.95 }], text);
      expect(raw(r).site.roofs[0].dormers).toHaveLength(1);
    });
  }
});
