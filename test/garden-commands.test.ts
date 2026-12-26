// Task #121: garden features through the command layer (feature.add/set/delete, gate.add/set/delete, ground.add),
// the new fence styles (mesh, glass), and what the builder makes of them.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { buildFeatures } from '../src/geom/site-features.ts';
import { Materials } from '../src/geom/materials.ts';

const box = `house: Box
site: {ground: false, plot: [-5, -5, 20, 15]}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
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
const built = (text: string) => {
  const h = HouseDocument.parse(text).house();
  return buildFeatures(h, new Materials(h.materials));
};
const path = { op: 'feature.add', type: 'path', name: 'Garden path', points: [[3, -5], [3, -2], [5, 0]], width: 1.1, material: 'gravel' };

describe('feature.add', () => {
  test('a path: a polyline with a width and a material; it builds', () => {
    const r = stage([{ ...path, as: 'p' }]);
    expect(raw(r).site.features).toEqual([{ type: 'path', name: 'Garden path', points: [[3, -5], [3, -2], [5, 0]], width: 1.1, material: 'gravel' }]);
    expect(r.changes[0]).toMatchObject({ op: 'feature.add', id: 'site:path:garden-path', src: 'site.features[0]', type: 'path', width: 1.1 });
    expect(r.changes[0].length).toBeGreaterThan(5);
    expect(built(r.document.toString()).some((n) => n.extras?.uid === 'site:path:garden-path')).toBe(true);
  });
  test('lengths may be text and points are checked', () => {
    const r = stage([{ ...path, width: '80 cm' }]);
    expect(raw(r).site.features[0].width).toBe(0.8);
    fails([{ ...path, points: [[0, 0]] }], /at least 2/);
    fails([{ op: 'feature.add', type: 'pond', points: [[0, 0]] }], /type is one of/);
    fails([{ op: 'feature.add', type: 'path' }], /give points/);
  });
  test('a fence takes style and gates; a key the type does not take is refused with the normalizer\'s words', () => {
    const r = stage([{ op: 'feature.add', type: 'fence', name: 'Back fence', style: 'glass', height: 1.1, points: [[-3, -3], [10, -3], [10, 9]] }]);
    expect(raw(r).site.features[0]).toMatchObject({ type: 'fence', style: 'glass', height: 1.1 });
    fails([{ op: 'feature.add', type: 'path', style: 'glass', points: [[0, 0], [1, 1]] }], /'style' is only for fence/);
    fails([{ op: 'feature.add', type: 'fence', style: 'wire', points: [[0, 0], [1, 1]] }], /style must be one of/);
  });
  test('mesh and glass fences build', () => {
    const r = stage([
      { op: 'feature.add', type: 'fence', name: 'Mesh', style: 'mesh', points: [[-3, -3], [10, -3]] },
      { op: 'feature.add', type: 'fence', name: 'Glass', style: 'glass', points: [[-3, -4], [10, -4]] },
    ]);
    const nodes = built(r.document.toString());
    for (const n of ['Mesh', 'Glass']) expect(nodes.find((x) => x.name === n)?.mesh?.triangles()).toBeGreaterThan(10);
  });
  test('a pond: depth and rim; steps on a deck: side, width, offset', () => {
    const r = stage([
      { op: 'feature.add', type: 'water', name: 'Pond', depth: 0.6, rim: false, points: [[12, 8], [15, 8], [15, 11], [12, 11]], radius: 0.8 },
      { op: 'feature.add', type: 'deck', name: 'Deck', steps: { side: 's', width: 1.5, offset: 0.3 }, points: [[9, 1], [13, 1], [13, 5], [9, 5]] },
    ]);
    expect(raw(r).site.features[0]).toMatchObject({ type: 'water', depth: 0.6, rim: false });
    expect(raw(r).site.features[1].steps).toEqual({ side: 's', width: 1.5, offset: 0.3 });
    fails([{ op: 'feature.add', type: 'deck', steps: 'x', points: [[9, 1], [13, 1], [13, 5], [9, 5]] }], /steps.side/);
    fails([{ op: 'feature.add', type: 'water', points: [[0, 0], [2, 2], [2, 0], [0, 2]] }], /crosses itself/);
  });
  test('a duplicate id is refused; the document is not changed', () => {
    fails([{ ...path, id: 'x' }, { ...path, id: 'x', name: 'Other' }], /x/);
  });
});

describe('ground.add', () => {
  test('grass is a lawn and gravel is paving in gravel', () => {
    const r = stage([
      { op: 'ground.add', surface: 'grass', points: [[-4, -4], [12, -4], [12, 12], [-4, 12]], name: 'Lawn' },
      { op: 'ground.add', surface: 'gravel', points: [[1, 8], [5, 8], [5, 11], [1, 11]], name: 'Gravel yard' },
    ]);
    expect(raw(r).site.features[0]).toMatchObject({ type: 'lawn', name: 'Lawn' });
    expect(raw(r).site.features[1]).toMatchObject({ type: 'paving', pattern: 'gravel' });
    expect(built(r.document.toString()).length).toBeGreaterThanOrEqual(2);
    fails([{ op: 'ground.add', surface: 'sand', points: [[0, 0], [1, 0], [1, 1]] }], /grass or gravel/);
  });
});

describe('feature.set and feature.delete', () => {
  test('change width and points by name, uid, index or alias; null restores the default', () => {
    const r = stage([{ ...path, as: 'p' }, { op: 'feature.set', feature: '@p', width: 1.4 }, { op: 'feature.set', feature: 'Garden path', material: null },
      { op: 'feature.set', feature: 'site:path:garden-path', points: [[3, -5], [3, 0]] }, { op: 'feature.set', feature: 'site.features[0]', name: 'Front path' }]);
    expect(raw(r).site.features[0]).toEqual({ type: 'path', name: 'Front path', points: [[3, -5], [3, 0]], width: 1.4 });
    expect(r.changes[4]).toMatchObject({ id: 'site:path:front-path', from: 'site:path:garden-path' });
  });
  test('width and thickness do not both stay; unknown feature and keys are named', () => {
    const r = stage([{ op: 'feature.add', type: 'wall', points: [[0, 8], [4, 8]], thickness: 0.3 }, { op: 'feature.set', feature: 'Wall', width: 0.2 }]);
    expect(raw(r).site.features[0].thickness).toBeUndefined();
    fails([path, { op: 'feature.set', feature: 'Nope', width: 1 }], /there is no feature 'Nope'/);
    fails([path, { op: 'feature.set', feature: 'Garden path', style: 'glass' }], /'style' is only for fence/);
    fails([path, { op: 'feature.set', feature: 'Garden path' }], /give a key to change/);
    fails([path, { op: 'feature.set', feature: 'Garden path', points: [[0, 0]] }], /at least 2/);
  });
  test('delete removes it (and an empty list), and an alias after it follows its feature', () => {
    const r = stage([path, { op: 'feature.add', type: 'bed', name: 'Bed', points: [[-4, 1], [-2, 1], [-2, 4]], as: 'b' }, { op: 'feature.delete', feature: 'Garden path' },
      { op: 'feature.set', feature: '@b', fill: 'mulch' }]);
    expect(raw(r).site.features).toEqual([{ type: 'bed', name: 'Bed', points: [[-4, 1], [-2, 1], [-2, 4]], fill: 'mulch' }]);
    const e = stage([path, { op: 'feature.delete', feature: 'site.features[0]' }]);
    expect(raw(e).site.features).toBeUndefined();
  });
});

describe('gates', () => {
  const fence = { op: 'feature.add', type: 'fence', name: 'Back fence', points: [[-3, -3], [10, -3], [10, 9]], as: 'f' };
  test('gate.add, gate.set, gate.delete; it builds a leaf of its own', () => {
    const r = stage([fence, { op: 'gate.add', feature: '@f', at: 5, width: 1.2, entity: 'binary_sensor.garden_gate', as: 'g' }]);
    expect(raw(r).site.features[0].gates).toEqual([{ at: 5, width: 1.2, entity: 'binary_sensor.garden_gate' }]);
    expect(r.changes[1]).toMatchObject({ op: 'gate.add', id: 'site:fence:back-fence:gate-1', src: 'site.features[0].gates[0]' });
    expect(built(r.document.toString()).some((n) => n.extras?.uid === 'site:fence:back-fence:gate-1')).toBe(true);
    const s = stage([fence, { op: 'gate.add', feature: '@f', at: 5, as: 'g' }, { op: 'gate.set', gate: '@g', opens: 'right', swing: 100 }, { op: 'gate.set', gate: 'Back fence.gates[0]', width: 1.4 }]);
    expect(raw(s).site.features[0].gates).toEqual([{ at: 5, opens: 'right', swing: 100, width: 1.4 }]);
    const d = stage([fence, { op: 'gate.add', feature: '@f', at: 5, as: 'g' }, { op: 'gate.delete', gate: '@g' }]);
    expect(raw(d).site.features[0].gates).toBeUndefined();
  });
  test('refused: a gate in a path, one off the line, overlapping, or without at', () => {
    fails([path, { op: 'gate.add', feature: 'Garden path', at: 1 }], /gates go in a fence/);
    fails([fence, { op: 'gate.add', feature: '@f', at: 500 }], /not on the line/);
    fails([fence, { op: 'gate.add', feature: '@f', at: 5 }, { op: 'gate.add', feature: '@f', at: 5.5 }], /overlap/);
    fails([fence, { op: 'gate.add', feature: '@f' }], /give at/);
    fails([fence, { op: 'gate.set', gate: 'Back fence.gates[0]', at: 3 }], /there is no gate/);
  });
});

describe('feature.set type (#196)', () => {
  const add = { op: 'feature.add', type: 'deck', points: [[0, 8], [4, 8], [4, 12], [0, 12]], height: 0.3, steps: 's' };
  test('a retype keeps the uid, name and points, and drops keys the new type does not take', () => {
    const r = stage([add, { op: 'feature.set', feature: 'site.features[0]', type: 'lawn' }]);
    const f = raw(r).site.features[0];
    expect(f.type).toBe('lawn');
    expect(f.id).toBe('site:deck:deck');
    expect(f.name).toBe('Deck');
    expect(f.height).toBeUndefined();
    expect(f.steps).toBeUndefined();
    expect(f.points).toEqual(add.points);
  });
  test('a line cannot become an area', () => {
    fails([{ op: 'feature.add', type: 'path', points: [[0, 8], [4, 8]] }, { op: 'feature.set', feature: 'site.features[0]', type: 'lawn' }], /line stays a line/);
  });
});

// #747: a deck grows on one side; a fence's segment moves across
describe('feature.push', () => {
  const deck = { op: 'feature.add', type: 'deck', name: 'Deck', points: [[0, -4], [4, -4], [4, 0], [0, 0]], height: 0.4, railing: { style: 'board', sides: ['s'] } };
  test('an area\'s edge by compass side: the deck gets deeper, its railing keeps its sides', () => {
    const r = stage([deck, { op: 'feature.push', feature: 'Deck', edge: 's', by: 1.5 }]);
    const f = raw(r).site.features[0];
    expect(f.points).toEqual([[0, -5.5], [4, -5.5], [4, 0], [0, 0]]);
    expect(f.railing).toEqual({ style: 'board', sides: ['s'] });
    expect(r.changes[1]).toMatchObject({ op: 'feature.push', id: 'site:deck:deck', edge: 0, area: 22 });
  });
  test('by number, inwards, and an L keeps its shape (neighbours keep their directions)', () => {
    const L = { ...deck, points: [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]], railing: undefined };
    const r = stage([L, { op: 'feature.push', feature: 'Deck', edge: 3, by: 1 }]);
    expect(raw(r).site.features[0].points).toEqual([[0, 0], [6, 0], [6, 2], [3, 2], [3, 5], [0, 5]]);
    const r2 = stage([deck, { op: 'feature.push', feature: 'Deck', edge: 'e', by: -1 }]);
    expect(raw(r2).site.features[0].points).toEqual([[0, -4], [3, -4], [3, 0], [0, 0]]);
  });
  test('a fence\'s middle segment moves to its left; its free ends move straight across', () => {
    const fence = { op: 'feature.add', type: 'fence', name: 'Fence', style: 'board', points: [[0, 0], [5, 0], [5, 5], [10, 5]] };
    const r = stage([fence, { op: 'feature.push', feature: 'Fence', edge: 1, by: 1 }]);
    expect(raw(r).site.features[0].points).toEqual([[0, 0], [4, 0], [4, 5], [10, 5]]);
    const r2 = stage([fence, { op: 'feature.push', feature: 'Fence', edge: 0, by: -2 }]);
    expect(raw(r2).site.features[0].points).toEqual([[0, -2], [5, -2], [5, 5], [10, 5]]);
  });
  test('refusals say why', () => {
    fails([deck, { op: 'feature.push', feature: 'Deck', edge: 's', by: -4.5 }], /thinner|cross/);
    fails([deck, { op: 'feature.push', feature: 'Deck', edge: 9, by: 1 }], /edge is 0 to 3/);
    fails([deck, { op: 'feature.push', feature: 'Deck', edge: 's', by: 0 }], /by is how far/);
    fails([{ op: 'feature.add', type: 'fence', name: 'F', points: [[0, 0], [5, 0]] }, { op: 'feature.push', feature: 'F', edge: 'n', by: 1 }], /line's edge is its number/);
  });
});
