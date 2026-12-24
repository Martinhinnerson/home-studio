// floor.insert, floor.delete and floor.move (#472) on a made-up two-storey house.
import { expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';

const TEXT = `house: Test
floors:
  - id: ground   # the ground floor
    z: 0
    height: 2.6
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    stairs:
      - {rect: [1, 1, 2, 4.5], up: n}
  - id: upper   # bedrooms
    z: 2.8
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
    lamps:
      - {kind: ceiling, at: [4, 3], entity: light.bedroom}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable, ridge: x, pitch: 35}
      - {name: Porch, floor: upper, type: shed, rect: [2, -1, 5, 0], low: s, pitch: 12}
views:
  - {id: v1, name: Upstairs, camera: {position: [4, 3, 10], target: [4, 3, 0]}, floor: upper}
sheets:
  - number: A-101
    views:
      - {view: plan, floor: ground, scale: "1:50"}
      - {view: plan, floor: upper, scale: "1:50"}
`;
const stage = (cmds: unknown[], text = TEXT) => stageCommands(text, cmds as any);
const floors = (r: any) => (r.document.raw().floors as any[]).map((f) => [f.id, f.z]);
const fails = (cmds: unknown[], re: RegExp, text = TEXT) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};

test('a basement below the lowest floor: the floors over it keep their levels', () => {
  const r = stage([{ op: 'floor.insert', below: 'ground', height: 2.3 }]);
  expect(floors(r)).toEqual([['basement', -2.3], ['ground', 0], ['upper', 2.8], ['roof', undefined]]);
  expect(r.changes[0]).toMatchObject({ op: 'floor.insert', id: 'basement', z: -2.3 });
  expect((r.changes[0] as any).moved).toBeUndefined();
  expect(r.document.toString()).toContain('- id: ground   # the ground floor');
  const h = r.document.house();
  expect(h.floors.map((f) => f.id)).toEqual(['basement', 'ground', 'upper']);
});

test('shift: true puts the new floor at the lowest level and lifts the rest', () => {
  const r = stage([{ op: 'floor.insert', below: 'ground', id: 'cellar', height: 2.3, shift: true }]);
  expect(floors(r).slice(0, 3)).toEqual([['cellar', 0], ['ground', 2.3], ['upper', 5.1]]);
});

test('a floor between two: the floors over it move up, the stair is reported', () => {
  const r = stage([{ op: 'floor.insert', above: 'ground', id: 'mid', name: 'Mezzanine', height: 2.5 }]);
  expect(floors(r).slice(0, 3)).toEqual([['ground', 0], ['mid', 2.8], ['upper', 5.3]]);
  const c = r.changes[0] as any;
  expect(c.moved).toEqual([{ floor: 'upper', z: 5.3, was: 2.8 }]);
  // the ground stair (2.8 m rise) now arrives at the new floor, where upper was
  expect(c.stairs).toEqual([{ stair: 'ground.stairs[0]', was: 'upper', now: 'mid' }]);
  expect(r.document.raw().floors[1]).toMatchObject({ id: 'mid', name: 'Mezzanine', z: 2.8, height: 2.5 });
});

test('insert refuses a taken id and needs exactly one of above, below', () => {
  fails([{ op: 'floor.insert', above: 'ground', id: 'upper' }], /already exists/);
  fails([{ op: 'floor.insert', id: 'x' }], /give one of above or below/);
  fails([{ op: 'floor.insert', above: 'nowhere' }], /there is no floor 'nowhere'/);
});

test('delete refuses while things name the floor, and lists them', () => {
  let err: any;
  try { stage([{ op: 'floor.delete', floor: 'upper' }]); } catch (e) { err = e; }
  const m = String(err?.message);
  expect(m).toMatch(/floor upper is referenced/);
  for (const s of ['ground.stairs[0] (stair climbing to it)', 'views[0].floor (saved view)', 'sheets[0].views[1].floor (sheet view)', 'roof', 'light.bedroom', 'force: true']) expect(m).toContain(s);
});

test('force delete drops or repairs the references and says what changed', () => {
  const r = stage([{ op: 'floor.delete', floor: 'upper', force: true }]);
  const raw = r.document.raw();
  expect(floors(r)).toEqual([['ground', 0], ['roof', undefined]]);
  expect(raw.views[0].floor).toBeUndefined();
  expect(raw.sheets[0].views).toEqual([{ view: 'plan', floor: 'ground', scale: '1:50' }]);
  expect(raw.floors[1].roofs[1].floor).toBe('ground');            // the porch roof rests on the floor below
  const c = r.changes[0] as any;
  expect(c.lost).toEqual({ walls: 2, lamps: 1 });
  const by = Object.fromEntries(c.refs.map((x: any) => [x.at, x.effect]));
  expect(by['ground.stairs[0]']).toBe('now climbs to no floor');
  expect(by['sheets[0].views[1].floor']).toBe('sheets[0].views[1] removed');
  expect(by['upper.lamps[0].entity']).toBe('dropped');
  expect(by['floors[2].roofs[1].floor']).toBe('now on ground');
  expect(() => r.document.house()).not.toThrow();
});

test('deleting a middle floor brings the ones over it down; its stair reaches the next one', () => {
  const three = stage([{ op: 'floor.insert', above: 'ground', id: 'mid', height: 2.5 }]).document.toString();
  const r = stage([{ op: 'floor.delete', floor: 'mid', force: true }], three);
  expect(floors(r).slice(0, 2)).toEqual([['ground', 0], ['upper', 2.8]]);
  const c = r.changes[0] as any;
  expect(c.refs.find((x: any) => x.at === 'ground.stairs[0]').effect).toBe('now climbs to upper');
  // an unreferenced floor goes without force
  const plain = stage([{ op: 'floor.insert', below: 'ground', id: 'b' }]).document.toString();
  expect(floors(stage([{ op: 'floor.delete', floor: 'b' }], plain)).map((f) => f[0])).toEqual(['ground', 'upper', 'roof']);
  fails([{ op: 'floor.delete', floor: 'roof' }], /roof level/);
});

test('the only floor cannot go', () => {
  fails([{ op: 'floor.delete', floor: 'ground', force: true }], /only floor/, 'house: T\nfloors:\n  - id: ground\n    walls: [[0, 0, 4, 0]]\n');
});

test('move reorders the file and restacks the levels; stairs are reported', () => {
  const r = stage([{ op: 'floor.move', floor: 'upper', to: 'down' }]);
  expect(floors(r)).toEqual([['upper', 0], ['ground', 2.4], ['roof', undefined]]);   // each floor keeps its pitch (the top one: its height)
  const c = r.changes[0] as any;
  expect(c.position).toBe(0);
  expect(c.stairs).toEqual([{ stair: 'ground.stairs[0]', was: 'upper', now: null }]);
  expect(r.document.toString()).toContain('- id: upper   # bedrooms');
  expect(floors(stage([{ op: 'floor.move', floor: 'ground', to: 1 }]))).toEqual(floors(r));
  expect(floors(stage([{ op: 'floor.move', floor: 'ground', above: 'upper' }]))).toEqual(floors(r));
  fails([{ op: 'floor.move', floor: 'upper', to: 'up' }], /cannot go up/);
  // moving a basement back up between: the stair still reaches the floor above it
  const four = stage([{ op: 'floor.insert', below: 'ground', id: 'base', height: 2.3 }]).document.toString();
  const m = stage([{ op: 'floor.move', floor: 'base', above: 'upper' }], four);
  expect(floors(m).slice(0, 3)).toEqual([['ground', -2.3], ['upper', 0.5], ['base', 2.9]]);
});

test('each op is one undo step', () => {
  for (const cmd of [
    { op: 'floor.insert', below: 'ground' },
    { op: 'floor.delete', floor: 'upper', force: true },
    { op: 'floor.move', floor: 'upper', to: 0 },
  ]) {
    const h = new History();
    h.push(TEXT);
    const after = stage([cmd]).document.toString();
    expect(after).not.toBe(TEXT);
    expect(h.undo(after)).toBe(TEXT);
    expect(h.redo(TEXT)).toBe(after);
  }
});
