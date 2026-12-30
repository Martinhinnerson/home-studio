// The difference of two houses as an edit batch (#815, core/house-batch.ts): every kind of thing, what has no operation,
// confirmed measurements, and random edits on the public examples. Whether a batch is right is judged here by itself: it
// is replayed as `home-studio edit` runs it, and the house is held against the other one.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { stageCommands } from '../src/app/commands.ts';
import { applyWithConstraints, stageWithConstraints } from '../src/core/constraints-stage.ts';
import { HouseDocument } from '../src/core/document.ts';
import { asData, houseToBatch, unlockOps, type HouseBatch } from '../src/core/house-batch.ts';
import { uids } from '../src/core/normalize.ts';

const HOUSE = `house: Batch test
materials:
  oak: {color: "#aa8855"}
  tiles: {color: "#cccccc"}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: w1, from: [0, 0], to: [8, 0]}
      - {id: w2, from: [8, 0], to: [8, 5]}
      - {id: w3, from: [8, 5], to: [0, 5], openings: [{id: d1, type: door, offset: 2, width: 0.9}, {type: window, offset: 5, width: 1.2, sill: 0.9, height: 1.2}]}
      - [0, 5, 0, 0]
      - {id: w5, from: [5, 0], to: [5, 5]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 5, 5]], floor: oak}
      - {key: kitchen, name: Kitchen, rects: [[5, 0, 8, 5]], floor: tiles}
    lamps:
      - {id: ceiling, entity: light.ceiling, kind: ceiling, at: [2.5, 2.5]}
    devices:
      - {id: hub, kind: screen, name: Hub, at: [7, 4], z: 1, size: [0.3, 0.2, 0.3]}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [1, 4]}
      - {id: table, type: table, name: Table, at: [6, 2], size: [1.2, 0.8, 0.75]}
    stairs:
      - {rect: [0.2, 0.2, 3, 1.2], up: e}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.4
    walls:
      - {id: u1, from: [0, 0], to: [8, 0]}
      - {id: u2, from: [8, 0], to: [8, 5]}
      - {id: u3, from: [8, 5], to: [0, 5]}
      - {id: u4, from: [0, 5], to: [0, 0]}
site:
  roofs:
    - {name: Main roof, type: gable, rect: [0, 0, 8, 5], ridge: x, eave: 5.2, pitch: 30}
  features:
    - {id: lawn, name: Lawn, type: lawn, points: [[10, 0], [14, 0], [14, 4], [10, 4]]}
`;
type Change = (d: HouseDocument) => void;
const f = 'floors';
const put = (d: HouseDocument, list: (string | number)[], thing: object) => d.insert(list, (d.get(list) as unknown[]).length, thing);
const changed = (text: string, change: Change) => { const d = HouseDocument.parse(text); change(d); return d.toString(); };
/** Replays without the module's own proof, and compares without it too. */
function replay(text: string, b: HouseBatch): unknown {
  let t = text;
  b.batches.forEach((ops, i) => { t = stageWithConstraints(t, [...ops, ...unlockOps(b.locked[i]!)] as any).document.toString(); });
  return parse(t);
}
const batchFor = (change: Change, text = HOUSE) => { const to = changed(text, change); return { to, b: houseToBatch(text, to) }; };
function whole(change: Change, text = HOUSE) {
  const { to, b } = batchFor(change, text);
  expect(b.uncovered).toEqual([]);
  expect(b.whole).toBe(true);
  expect(asData(replay(text, b))).toEqual(asData(parse(to)));
  return b.batches.flat();
}

describe('what changed, as operations', () => {
  const kinds: [string, Change, string[]][] = [
    ['wall thickness', (d) => d.set([f, 0, 'walls', 0, 'thickness'], 0.3), ['wall.set']],
    ['wall material', (d) => d.set([f, 0, 'walls', 1, 'material'], 'oak'), ['wall.set']],
    ['a wall written short', (d) => d.set([f, 0, 'walls', 3], { from: [0, 5], to: [0, 0], thickness: 0.2 }), ['wall.set', 'id.set']],
    ['a new wall', (d) => put(d, [f, 0, 'walls'], { id: 'w6', from: [5, 2.5], to: [8, 2.5] }), ['wall.add']],
    ['a wall gone', (d) => d.remove([f, 0, 'walls', 4]), ['wall.delete']],
    ['a door moved and made wider', (d) => { d.set([f, 0, 'walls', 2, 'openings', 0, 'offset'], 1.5); d.set([f, 0, 'walls', 2, 'openings', 0, 'width'], 1); }, ['opening.set', 'opening.move']],
    ['a window without an id', (d) => d.set([f, 0, 'walls', 2, 'openings', 1, 'sill'], 0.7), ['opening.set', 'id.set']],
    ['a new door with an id', (d) => d.set([f, 0, 'walls', 4], { id: 'w5', from: [5, 0], to: [5, 5], openings: [{ id: 'd-new', type: 'door', offset: 1, width: 0.8 }] }), ['opening.add', 'id.set']],
    ['a door gone', (d) => d.remove([f, 0, 'walls', 2, 'openings', 0]), ['opening.delete']],
    ['a room', (d) => { d.set([f, 0, 'rooms', 1, 'name'], 'Cooking'); d.set([f, 0, 'rooms', 1, 'id'], 'r-cook'); }, ['id.set', 'room.set']],
    ['a new piece of furniture', (d) => put(d, [f, 0, 'furniture'], { id: 'chair', type: 'chair', name: 'Chair', at: [6, 3] }), ['item.add']],
    ['furniture moved', (d) => d.set([f, 0, 'furniture', 0, 'at'], [2, 4]), ['item.set']],
    ['furniture gone', (d) => d.remove([f, 0, 'furniture', 0]), ['item.delete']],
    ['a device', (d) => d.set([f, 0, 'devices', 0, 'name'], 'Main hub'), ['device.set']],
    ['a lamp', (d) => d.set([f, 0, 'lamps', 0, 'at'], [3, 2]), ['lamp.set']],
    ['a new lamp with an id', (d) => put(d, [f, 0, 'lamps'], { id: 'spot', entity: 'light.spot', kind: 'pendant', at: [6, 1] }), ['lamp.add', 'id.set']],
    ['stairs', (d) => d.set([f, 0, 'stairs', 0, 'rect'], [0.2, 0.2, 3, 1.3]), ['stair.set']],
    ['a roof', (d) => d.set(['site', 'roofs', 0, 'pitch'], 35), ['roof.set']],
    ['the garden', (d) => d.set(['site', 'features', 0, 'points'], [[10, 0], [15, 0], [15, 4], [10, 4]]), ['feature.set']],
    ['the site', (d) => d.set(['site', 'geo'], { lat: 10, lon: 20 }), ['site.set']],
    ['the floor height', (d) => d.set([f, 1, 'height'], 2.6), ['floor.set']],
    ['the home\'s energy (#959)', (d) => d.set(['energy'], { grid: { power: 'sensor.net' }, battery: [{ soc: 'sensor.level' }] }), ['energy.set']],
    ['the name of the house', (d) => d.set(['house'], 'Another name'), ['house.set']],
  ];
  for (const [name, change, ops] of kinds) test(name, () => { expect(whole(change).map((o) => o.op).sort()).toEqual([...ops].sort()); });

  test('parts of the house (#843): added, changed and removed as part ops, and the replay is the same house', () => {
    const part = { id: 'ext', name: 'Extension', members: ['w5', 'sofa', 'ground/kitchen'], built: false };
    expect(whole((d) => d.set(['house_parts'], [part]))).toEqual([{ op: 'part.add', id: 'ext', name: 'Extension', members: ['w5', 'sofa', 'ground/kitchen'], built: false }]);
    const withPart = changed(HOUSE, (d) => d.set(['house_parts'], [part]));
    expect(whole((d) => { d.set(['house_parts', 0, 'name'], 'Annex'); d.remove(['house_parts', 0, 'built']); d.set(['house_parts', 0, 'members'], ['w5', 'sofa']); }, withPart).map((o) => o.op)).toEqual(['part.set']);
    expect(whole((d) => d.remove(['house_parts']), withPart)).toEqual([{ op: 'part.remove', id: 'ext' }]);
  });
  test('a new material comes before what uses it, and one that goes away after', () => {
    const ops = whole((d) => { d.set(['materials'], { oak: { color: '#aa8855' }, slate: { color: '#334455' } }); d.set([f, 0, 'rooms', 1, 'floor'], 'slate'); }).map((o) => `${o.op} ${o.id ?? o.room}`);
    expect(ops[0]).toBe('material.add slate');
    expect(ops.indexOf('material.delete tiles')).toBeGreaterThan(ops.indexOf('room.set kitchen'));
  });
  test('a new floor comes before what stands on it', () => {
    const ops = whole((d) => put(d, [f], { id: 'attic', name: 'Attic', z: 5.4, height: 2, walls: [{ id: 'a1', from: [0, 0], to: [4, 0] }], furniture: [{ id: 'chest', type: 'box', name: 'Chest', at: [1, 1], size: [1, 0.5, 0.5] }] }));
    expect(ops[0]!.op).toBe('floor.add');
  });
  test('a deck moved with the railing on it, without it, and each its own way', () => {
    const deck = changed(HOUSE, (d) => {
      put(d, ['site', 'features'], { id: 'rail', type: 'railing', on: 'deck', points: [[10, -3], [13, -3]] });
      put(d, ['site', 'features'], { id: 'deck', type: 'deck', height: 0.4, points: [[10, -3], [13, -3], [13, -1], [10, -1]] });
    });
    const at = (i: number, y: number) => (d: HouseDocument) => d.set(['site', 'features', i, 'points'], i === 1 ? [[10, y], [13, y]] : [[10, y], [13, y], [13, y + 2], [10, y + 2]]);
    expect(whole((d) => { at(1, -4)(d); at(2, -4)(d); }, deck).at(-1)).toMatchObject({ op: 'feature.set', feature: 'deck' });
    expect(whole(at(2, -4), deck)).toEqual([{ op: 'feature.set', feature: 'deck', points: [[10, -4], [13, -4], [13, -2], [10, -2]], railings: false }]);
    whole((d) => { at(1, -3.5)(d); at(2, -4)(d); }, deck);
  });
  test('a wall moved with all that follows it is one operation', () => {
    const ops = whole((d) => { applyWithConstraints(d, [{ op: 'wall.move', wall: 'w5', by: [-0.4, 0] }] as any); });
    expect(ops.filter((o) => o.op !== 'id.set')).toEqual([{ op: 'wall.move', wall: 'w5', by: [-0.4, 0] }]);
  });
  test('another id, and an id taken away', () => {
    expect(whole((d) => d.set([f, 0, 'walls', 1, 'id'], 'east'))).toEqual([{ op: 'id.set', id: 'w2', to: 'east' }]);
    // with a door and a window in it, which stay as they are
    expect(whole((d) => d.set([f, 0, 'walls', 2, 'id'], 'north'))).toEqual([{ op: 'id.set', id: 'w3', to: 'north' }]);
    expect(whole((d) => d.set([f, 0, 'furniture', 0, 'id'], 'couch'))).toEqual([{ op: 'id.set', id: 'sofa', to: 'couch' }]);
    expect(whole((d) => d.remove([f, 0, 'walls', 1, 'id']))).toEqual([{ op: 'id.set', id: 'w2', to: null }]);
  });
  test('no change, comments and spacing: no operations', () => {
    expect(houseToBatch(HOUSE, HOUSE)).toMatchObject({ whole: true, batches: [] });
    expect(houseToBatch(HOUSE, `# a word\n${HOUSE.replace('at: [1, 4]', 'at:   [1,   4]')}`)).toMatchObject({ whole: true, batches: [] });
  });
  test('more than one edit takes comes in parts, each within its limits', () => {
    const { b } = batchFor((d) => { for (let i = 0; i < 110; i++) put(d, ['floors', 1, 'furniture'], { id: `c${i}`, type: 'chair', at: [1 + (i % 10) * 0.6, 1 + Math.floor(i / 10) * 0.3] }); }, HOUSE.replace('site:\n', '    furniture:\n      - {id: stool, type: chair, at: [7, 4]}\nsite:\n'));
    expect(b.whole).toBe(true);
    expect(b.batches.map((x) => x.length)).toEqual([98, 12]);
  }, 60_000);
});

describe('what has no operation is named, never passed over', () => {
  test('the order of a list', () => {
    const { b } = batchFor((d) => d.move([f, 0, 'furniture'], 0, 1));
    expect(b).toMatchObject({ whole: false, batches: [], uncovered: [{ key: 'ground/furniture', what: 'order' }] });
  });
  test('a key that no operation takes, beside one that has one', () => {
    const { b, to } = batchFor((d) => { d.set(['heat'], { indoor: 20 }); d.set(['house'], 'Other'); });
    expect(b.whole).toBe(false);
    expect(b.batches).toEqual([[{ op: 'house.set', name: 'Other' }]]);
    expect(b.uncovered.map((u) => [u.key, u.what])).toEqual([['top/heat', 'missing']]);
    expect(asData(replay(HOUSE, b))).not.toEqual(asData(parse(to)));
  });
  test('a search that is stopped says so', () => {
    const b = houseToBatch(HOUSE, HOUSE.replace('Batch test', 'Other'), () => true);
    expect(b).toMatchObject({ whole: false, uncovered: [{ key: 'top/house', why: 'the search was stopped before this' }] });
  });
});

describe('confirmed measurements', () => {
  const marked = HOUSE.replace('{id: d1, type: door, offset: 2, width: 0.9}', '{id: d1, type: door, offset: 2, width: 0.9, confirmed: [width]}');
  test('are listed for the replay, not unlocked in the batch', () => {
    const { b } = batchFor((d) => d.set([f, 0, 'walls', 2, 'openings', 0, 'width'], 0.8), marked);
    expect(b.whole).toBe(true);
    expect(b.locked).toMatchObject([[{ id: 'd1', quantity: 'width', reconfirm: true }]]);
    expect(b.batches.flat().some((o) => o.op === 'unlock')).toBe(false);
    expect(() => stageWithConstraints(marked, b.batches[0] as any)).toThrow(/confirmed/);
  });
  test('that go away with their thing are named', () => {
    expect(batchFor((d) => d.remove([f, 0, 'walls', 2, 'openings', 0]), marked).b.deleted).toEqual([{ id: 'd1', confirmed: ['width'] }]);
  });
});

describe('id.set', () => {
  const run = (op: object, explicit = false, text = HOUSE) => stageCommands(text, [op] as any, explicit).document.raw();
  test('gives, changes and takes away', () => {
    expect(run({ op: 'id.set', id: 'ground.walls[2].openings[1]', to: 'win' }).floors[0].walls[2].openings[1].id).toBe('win');
    expect(run({ op: 'id.set', id: 'ground.walls[3]', to: 'west' }).floors[0].walls[3]).toEqual({ from: [0, 5], to: [0, 0], id: 'west' });
    expect(run({ op: 'id.set', id: 'sofa', to: 'couch' }).floors[0].furniture[0].id).toBe('couch');
    expect(run({ op: 'id.set', id: 'w1', to: null }).floors[0].walls[0].id).toBeUndefined();
  });
  test('refuses a taken or bad id, what is not there, and one that something names', () => {
    expect(() => run({ op: 'id.set', id: 'w1', to: 'w2' })).toThrow(/already used/);
    expect(() => run({ op: 'id.set', id: 'w1', to: '1 x' })).toThrow(/an id/);
    expect(() => run({ op: 'id.set', id: 'nobody', to: 'x' })).toThrow(/nothing called/);
    expect(() => run({ op: 'id.set', id: 'w1', to: 'x' }, false, `${HOUSE}heat: {rooms: {w1: 20}}\n`)).toThrow(/names 'w1'/);
  });
  test('a place in a list needs the revision', () => { expect(() => run({ op: 'id.set', id: 'ground.walls[3]', to: 'west' }, true)).toThrow(/--expect/); });
});

// Random edits, made as the panel makes them, on houses that nobody wrote for this test. Each comes out whole, or says what it lacks.
describe('random edits on the examples', () => {
  for (const [name, seed] of [['bungalow', 3], ['hillside-house', 11], ['small-villa', 5], ['city-apartment', 7]] as const) test(name, () => {
    const text = readFileSync(join(import.meta.dir, '..', 'examples', name, 'house.yaml'), 'utf8'), d = HouseDocument.parse(text);
    let s: number = seed;
    const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x80000000; }, pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!, r2 = (x: number) => Math.round(x * 100) / 100;
    let made = 0;
    for (let k = 0; k < 40 && made < 6; k++) {
      const raw = d.raw(), floor = pick<any>(raw.floors), wall = `${floor.id}.walls[${Math.floor(rnd() * (floor.walls?.length ?? 0))}]`, id = pick([...uids(raw).values()]);
      const op = pick<object>([
        { op: 'wall.move', wall, by: [r2(rnd() - 0.5), 0] }, { op: 'wall.set', wall, thickness: r2(0.1 + rnd() * 0.3) }, { op: 'wall.delete', wall, drop_refs: true },
        { op: 'opening.add', wall, kind: 'window', from_start: r2(rnd() * 3), width: 0.8 }, { op: 'opening.set', opening: `${wall}.openings[0]`, width: r2(0.6 + rnd() * 0.5) }, { op: 'opening.delete', opening: `${wall}.openings[0]`, drop_refs: true },
        { op: 'item.move', id, at: [r2(rnd() * 6), r2(rnd() * 6)] }, { op: 'item.delete', id }, { op: 'item.add', floor: floor.id, type: 'table', at: [r2(rnd() * 5), r2(rnd() * 5)] },
        { op: 'room.set', floor: floor.id, room: floor.rooms?.[0]?.key, name: `Room ${k}` }, { op: 'material.add', id: `m${k}`, color: '#445566' }, { op: 'feature.delete', feature: 'site.features[0]' },
      ]);
      const c = d.clone();
      try { applyWithConstraints(c, [op] as any); c.house(); } catch { continue; }
      applyWithConstraints(d, [op] as any); made++;
    }
    expect(made).toBe(6);
    const to = d.toString(), b = houseToBatch(text, to), equal = Bun.deepEquals(asData(replay(text, b)), asData(parse(to)));
    expect(b.uncovered).toEqual([]);
    expect([b.whole, equal]).toEqual([true, true]);
  }, 60_000);
});
