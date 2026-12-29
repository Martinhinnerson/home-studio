// Parallel walls, stair alignment and a room's wanted area (#213).
import { describe, expect, test } from 'bun:test';
import { CommandError } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { listConstraints, runConstraintOp } from '../src/core/constraints.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { followersOf, FollowPreview } from '../src/app/follow-preview.ts';
import { refusalWords } from '../src/app/editor.ts';
import { linkSection } from '../src/app/panel-links.ts';
import { rulesSection } from '../src/app/panel-rules.ts';
import { HouseDocument } from '../src/core/document.ts';
import { COTTAGE } from './fixtures/building/cottage-text.ts';

// a corridor between two inner walls, a stair by the west wall with one above it, and a slanted wall pair
const HOUSE = `# links test
house: Test
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {id: south, from: [0, 0], to: [8, 0], thickness: 0.2, outer: true}
      - {id: east, from: [8, 0], to: [8, 6], thickness: 0.2, outer: true}
      - {id: north, from: [8, 6], to: [0, 6], thickness: 0.2, outer: true}
      - {id: west, from: [0, 6], to: [0, 0], thickness: 0.2, outer: true}
      - {id: low, from: [0, 2], to: [8, 2], thickness: 0.1}   # corridor south side
      - {id: high, from: [0, 3.3], to: [8, 3.3], thickness: 0.1, openings: [{id: d1, type: door, offset: 1, width: 0.9}]}
    rooms:
      - {key: a, name: Hall, rects: [[0, 0, 8, 2]]}
      - {key: corridor, name: Corridor, rects: [[0, 2, 8, 3.3]]}
      - {key: b, name: Bed, rects: [[0, 3.3, 8, 6]]}
    stairs:
      - {rect: [0.1, 3.5, 1.1, 5.5], up: n}   # by the west wall
  - id: upper
    z: 2.8
    height: 2.5
    walls:
      - {id: u-south, from: [0, 0], to: [8, 0], thickness: 0.2}
    stairs:
      - {rect: [0.3, 3.5, 1.3, 5.5], up: n}
`;

function run(batch: any[], text = HOUSE) {
  const r = stageWithConstraints(text, batch);
  return { ...r, raw: r.document.raw(), text: r.document.toString() };
}
const wall = (r: { raw: any }, id: string) => r.raw.floors[0].walls.find((w: any) => w.id === id);
const room = (r: { raw: any }, key: string) => r.raw.floors[0].rooms.find((x: any) => x.key === key);
const stair = (r: { raw: any }, f = 0) => r.raw.floors[f].stairs[0];
function fails(batch: any[], text = HOUSE): CommandError {
  try { run(batch, text); } catch (e) { expect(e).toBeInstanceOf(CommandError); return e as CommandError; }
  throw new Error('expected the batch to fail');
}
const parallel = { op: 'constraint.add', kind: 'parallel', a: 'low', b: 'high' };
const byWall = { op: 'constraint.add', kind: 'stair', stair: 'main.stairs[0]', wall: 'west' };
const above = { op: 'constraint.add', kind: 'stair', stair: 'upper.stairs[0]', other: 'main.stairs[0]' };

describe('parallel walls', () => {
  test('adding keeps the distance as now and moves nothing; comments stay', () => {
    const r = run([parallel]);
    expect(r.raw.constraints).toEqual([{ id: 'c1', kind: 'parallel', a: 'low', b: 'high', distance: 1.2 }]);
    expect(wall(r, 'high').from).toEqual([0, 3.3]);
    expect(r.text).toContain('# corridor south side');
    expect(r.text).toContain('# links test');
    expect(listConstraints(r.document).constraints[0].holds).toBe(true);
  });
  test('moving either wall moves the other, with rooms and doors', () => {
    const add = run([parallel]).text;
    const up = run([{ op: 'wall.move', wall: 'low', by: [0, 0.4] }], add);
    expect(wall(up, 'high').from[1]).toBeCloseTo(3.7, 3);
    expect(room(up, 'corridor').rects).toEqual([[0, 2.4, 8, 3.7]]);
    expect(room(up, 'b').rects).toEqual([[0, 3.7, 8, 6]]);
    expect(wall(up, 'high').openings[0].offset).toBe(1);
    const down = run([{ op: 'wall.move', wall: 'high', by: [0, -0.5] }], add);
    expect(wall(down, 'low').from[1]).toBeCloseTo(1.5, 3);
    expect(room(down, 'a').rects).toEqual([[0, 0, 8, 1.5]]);
  });
  test('a given distance moves b; a changed thickness moves the other', () => {
    const r = run([{ ...parallel, distance: '1,5 m' }]);
    expect(wall(r, 'high').from[1]).toBeCloseTo(3.6, 3);
    const thick = run([{ op: 'wall.set', wall: 'low', thickness: 0.3 }], run([parallel]).text);
    expect(wall(thick, 'high').from[1]).toBeCloseTo(3.4, 3);
  });
  test('turning one and a loop are refused', () => {
    const add = run([parallel]).text;
    expect(fails([{ op: 'wall.move-end', wall: 'low', end: 'to', at: [8, 2.5] }], add).message).toMatch(/no longer be parallel/);
    const three = run([parallel, { op: 'constraint.add', kind: 'parallel', a: 'high', b: 'north' }]).text;
    expect(fails([{ op: 'constraint.add', kind: 'parallel', a: 'north', b: 'low' }], three).message).toMatch(/loop/);
    expect(fails([{ op: 'constraint.add', kind: 'parallel', a: 'high', b: 'low' }], add).message).toMatch(/already keep a distance/);
  });
  test('a chain follows, and a wall it cannot move is named', () => {
    const chain = run([parallel, { op: 'constraint.add', kind: 'parallel', a: 'high', b: 'north' }]).text;
    const r = run([{ op: 'wall.move', wall: 'low', by: [0, 0.2] }], chain);
    expect(wall(r, 'north').from[1]).toBeCloseTo(6.2, 3);
    const e = fails([{ op: 'wall.move', wall: 'low', by: [0, 3.5] }], run([parallel]).text);
    expect(e.message).toBeTruthy();
  });
  test('a confirmed measurement on the following side refuses the edit', () => {
    const text = run([parallel, { op: 'confirm', id: 'high', quantities: ['position'] }]).text;
    const e = fails([{ op: 'wall.move', wall: 'low', by: [0, 0.3] }], text);
    expect(e.message).toMatch(/confirmed/);
  });
  test('angled walls work; curved and crossing ones are refused', () => {
    const text = HOUSE.replace('    rooms:', '      - {id: s1, from: [1, 0.5], to: [3, 1.5], thickness: 0.1}\n      - {id: s2, from: [3, 0.5], to: [5, 1.5], thickness: 0.1}\n    rooms:');
    const add = run([{ op: 'constraint.add', kind: 'parallel', a: 's1', b: 's2' }], text);
    const d = add.raw.constraints[0].distance;
    const r = run([{ op: 'wall.move', wall: 's1', by: [-0.2, 0.4] }], add.text);
    const a = wall(r, 's1'), b = wall(r, 's2'), u = [2 / Math.sqrt(5), 1 / Math.sqrt(5)];
    expect(Math.abs((b.from[0] - a.from[0]) * u[1]! - (b.from[1] - a.from[1]) * u[0]!) - 0.1).toBeCloseTo(d, 2);
    expect(fails([{ op: 'constraint.add', kind: 'parallel', a: 'low', b: 'west' }]).message).toMatch(/not parallel/);
    expect(fails([parallel], HOUSE.replace('thickness: 0.1}   #', 'thickness: 0.1, bulge: 0.3}   #')).message).toMatch(/curved/);
  });
  test('one edit is one undo step, and a refusal leaves the file alone', () => {
    const doc = HouseDocument.parse(run([parallel]).text), before = doc.toString(), h = new History();
    const after = run([{ op: 'wall.move', wall: 'low', by: [0, 0.4] }], before).text;
    h.push(before);
    expect(h.undo(after)).toBe(before);
    expect(() => stageWithConstraints(before, [{ op: 'wall.move-end', wall: 'low', end: 'to', at: [8, 2.5] }])).toThrow();
    expect(doc.toString()).toBe(before);
  });
  test('deleting a tied wall is refused until released', () => {
    const add = run([parallel]).text;
    expect(fails([{ op: 'wall.delete', wall: 'high' }], add).message).toMatch(/breaks constraint c1/);
    const r = run([{ op: 'constraint.remove', id: 'c1' }, { op: 'wall.delete', wall: 'high' }], add);
    expect(wall(r, 'high')).toBeUndefined();
  });
});

describe('stairs', () => {
  test('a stair held to a wall moves with it, and gets an id', () => {
    const add = run([byWall]);
    expect(add.raw.constraints[0]).toEqual({ id: 'c1', kind: 'stair', stair: 's-1', wall: 'west', distance: 0 });
    expect(stair(add).rect).toEqual([0.1, 3.5, 1.1, 5.5]);
    expect(add.text).toContain('# by the west wall');
    const r = run([{ op: 'wall.move', wall: 'west', by: [-0.5, 0] }], add.text);
    expect(stair(r).rect).toEqual([-0.4, 3.5, 0.6, 5.5]);
    expect(r.document.house().floors[1].wells![0].rects[0][0]).toBeCloseTo(-0.4, 2);
  });
  test('moving a held stair away is refused; along the wall is fine', () => {
    const add = run([byWall]).text;
    expect(fails([{ op: 'stair.set', stair: 'main.stairs[0]', rect: [1, 3.5, 2, 5.5] }], add).message).toMatch(/held by constraint c1/);
    expect(stair(run([{ op: 'stair.set', stair: 'main.stairs[0]', rect: [0.1, 3.4, 1.1, 5.4] }], add)).rect[1]).toBe(3.4);
  });
  test('a stair over a stair moves along, and follows a wall through it', () => {
    const add = run([byWall, above]);
    expect(add.raw.constraints[1]).toEqual({ id: 'c2', kind: 'stair', stair: 's-2', other: 's-1', by: [0.2, 0] });
    const r = run([{ op: 'wall.move', wall: 'west', by: [0.5, 0] }], add.text);
    expect(stair(r).rect[0]).toBe(0.6);
    expect(stair(r, 1).rect[0]).toBe(0.8);
    expect(fails([{ op: 'stair.set', stair: 'upper.stairs[0]', rect: [1, 3.5, 2, 5.5] }], add.text).message).toMatch(/held by constraint c1/);
    const free = run([above]).text;
    const m = run([{ op: 'stair.set', stair: 'upper.stairs[0]', rect: [1.3, 3.5, 2.3, 5.5] }], free);
    expect(stair(m).rect[0]).toBeCloseTo(1.1, 3);
  });
  test('two walls on two axes both hold', () => {
    const add = run([byWall, { op: 'constraint.add', kind: 'stair', stair: 's-1', wall: 'north' }]).text;
    const r = run([{ op: 'group.move', refs: ['west'], by: [-0.3, 0] }, { op: 'wall.move', wall: 'north', by: [0, 0.4] }], add);
    expect(stair(r).rect).toEqual([-0.2, 3.9, 0.8, 5.9]);
  });
  test('a second wall on the same axis, a same-floor stair and an angled wall are refused', () => {
    const add = run([byWall]).text;
    expect(fails([{ op: 'constraint.add', kind: 'stair', stair: 's-1', wall: 'east' }], add).message).toMatch(/already held/);
    const slant = HOUSE.replace('    rooms:', '      - {id: s1, from: [1, 0.5], to: [3, 1.5], thickness: 0.1}\n    rooms:');
    expect(fails([{ ...byWall, wall: 's1' }], slant).message).toMatch(/square to the plan/);
    expect(fails([{ ...above, other: 'upper.stairs[0]' }]).message).toMatch(/same floor|wall or|floor above/);
  });
});

describe('room area', () => {
  const want = { op: 'constraint.add', kind: 'area', room: 'corridor', area: 12 };
  test('a wanted area moves nothing and reports the difference', () => {
    const r = run([want]);
    expect(wall(r, 'high').from[1]).toBe(3.3);
    const row = listConstraints(r.document).constraints[0] as any;
    expect(row.holds).toBe(false);
    expect(row.off).toBeCloseTo(7.8 * 1.2 - 12, 2);   // inside the walls (#712)
    expect(run([{ op: 'wall.move', wall: 'high', by: [0, 0.1] }], r.text).raw.constraints[0].area).toBe(12);
    expect(fails([want], r.text).message).toMatch(/already has a wanted area/);
  });
  test('reach-area moves the chosen wall, either way', () => {
    const add = run([want]).text;
    const r = run([{ op: 'room.reach-area', room: 'corridor', wall: 'high' }], add);
    expect(wall(r, 'high').from[1]).toBeCloseTo(2 + 12 / 7.8 + 0.1, 3);   // 12 m² inside 7.8 m: the walls' halves come on top
    expect(room(r, 'corridor').rects[0][3]).toBeCloseTo(2 + 12 / 7.8 + 0.1, 3);
    const low = run([{ op: 'room.reach-area', room: 'corridor', wall: 'low', area: 7.8 }], add);
    expect(wall(low, 'low').from[1]).toBeCloseTo(2.2, 3);
  });
  test('refused when it cannot be reached', () => {
    expect(fails([{ op: 'room.reach-area', room: 'corridor', wall: 'south', area: 12 }]).message).toMatch(/does not run along a side/);
    expect(fails([{ op: 'room.reach-area', room: 'corridor', wall: 'high', area: 90 }]).message).toMatch(/cannot reach 90/);
    expect(fails([{ op: 'room.reach-area', room: 'corridor', wall: 'high', area: 12 }], run([parallel]).text).message).toMatch(/does not change the area/);
    const locked = run([{ op: 'confirm', id: 'high', quantities: ['position'] }]).text;
    expect(fails([{ op: 'room.reach-area', room: 'corridor', wall: 'high', area: 12 }], locked).message).toMatch(/confirmed/);
  });
});

describe('agents, previews, copies and the refusals', () => {
  test('a drag shows the partner wall and the stair that will follow', () => {
    const raw = run([parallel, byWall]).raw;
    const wallDrag = followersOf(raw, [{ op: 'wall.move', wall: 'low', by: [0, 0.4] }])!;
    expect(wallDrag.refusal).toBeNull();
    expect(wallDrag.walls.map((w) => w.wall)).toContain(5);
    const west = followersOf(raw, [{ op: 'wall.move', wall: 'west', by: [-0.5, 0] }])!;
    expect(west.stairs).toEqual([{ floor: 0, stair: 0, rect: [-0.4, 3.5, 0.6, 5.5] }]);
    expect(followersOf(raw, [{ op: 'wall.move-end', wall: 'low', end: 'to', at: [8, 2.5] }])!.refusal).toBeTruthy();
    // free editing (#914): the release makes it, so the drag does not call it refused; a held value edited directly still is
    expect(followersOf(raw, [{ op: 'wall.move-end', wall: 'low', end: 'to', at: [8, 2.5] }], true)?.refusal ?? null).toBeNull();
  });
  test('constraint ops take the unlock of the batch', () => {
    const locked = run([{ op: 'confirm', id: 'high', quantities: ['position'] }]).text;
    const r = run([{ op: 'unlock', quantities: 'high:position' }, { op: 'room.reach-area', room: 'corridor', wall: 'high', area: 12 }], locked);
    expect(wall(r, 'high').from[1]).toBeCloseTo(3.638, 3);
  });
  test('turning both walls together keeps the rule; a short-form wall can be tied', () => {
    const add = run([parallel, byWall]).text;
    const r = run([{ op: 'group.move', refs: ['low', 'high', 'west'], by: [0.2, 0] }], add);
    expect(listConstraints(r.document).constraints.every((c: any) => c.holds)).toBe(true);
    const short = HOUSE.replace('      - {id: low, from: [0, 2], to: [8, 2], thickness: 0.1}   # corridor south side', '      - [0, 2, 8, 2]   # corridor south side');
    const s = run([{ op: 'constraint.add', kind: 'parallel', a: 'main.walls[4]', b: 'high' }], short);
    expect(s.raw.constraints[0].a).toMatch(/^w-/);
    expect(s.text).toContain('corridor south side');
  });
});

test('a building copy and turn take the new rules along, with stair ids of their own', () => {
  const stage = (ops: any[], text: string) => stageWithConstraints(text, ops).document.toString();
  const tied = stage([
    { op: 'constraint.add', kind: 'parallel', a: 'w-south', b: 'cottage.walls[2]' },
    { op: 'constraint.add', kind: 'stair', stair: 'cottage.stairs[0]', wall: 'cottage.walls[1]' },
    { op: 'constraint.add', kind: 'area', room: 'kitchen', area: 9 },
  ], COTTAGE);
  const copy = stageWithConstraints(tied, [{ op: 'building.copy', building: 'Cottage', name: 'Cottage 2', by: [0, 10] } as any]);
  const list = listConstraints(copy.document).constraints as any[];
  expect(list).toHaveLength(tied.match(/kind: (parallel|stair|area|centre)/g)!.length * 2);
  expect(list.flatMap((c) => c.problems ?? [])).toEqual([]);
  expect(list.filter((c) => c.kind !== 'area' && c.kind !== 'centre').every((c) => c.holds)).toBe(true);
  const stairs = copy.document.raw().floors.flatMap((f: any) => (f.stairs ?? []).map((s: any) => s.id));
  expect(new Set(stairs).size).toBe(stairs.length);
  const turned = stageWithConstraints(tied, [{ op: 'building.turn', building: 'Cottage', deg: 90 } as any]);
  expect((listConstraints(turned.document).constraints as any[]).filter((c) => c.kind === 'parallel' || c.kind === 'stair').every((c) => c.holds)).toBe(true);
});

test('while a design alternative is shown, nothing of the house is drawn or offered over it', () => {
  const ed: any = { alternative: 'Another kitchen', raw: run([parallel]).raw, get vp(): never { throw new Error('drew on the viewport'); }, get doc(): never { throw new Error('read the house'); } };
  expect(linkSection(ed, { kind: 'wall', src: 'main.walls[4]' } as any)).toBeNull();
  expect(rulesSection(ed)).toBeNull();
  const g = globalThis as any, frame = g.requestAnimationFrame;
  let tick: () => void = () => {};
  g.requestAnimationFrame = (f: () => void) => { tick = f; return 1; };
  try {
    const follow = new FollowPreview(ed, 'test');
    follow.show([{ op: 'wall.move', wall: 'low', by: [0, 0.4] }]);
    tick();
    expect(follow.shown).toBeNull();
  } finally { g.requestAnimationFrame = frame; }
});

describe('changing a distance, moving both walls, and who is pulling', () => {
  test('constraint.set moves the follower, one batch', () => {
    const add = run([parallel, byWall]).text;
    const r = run([{ op: 'constraint.set', id: 'c1', distance: '150 cm' }, { op: 'constraint.set', id: 'c2', distance: 0.4 }], add);
    expect(wall(r, 'low').from[1]).toBe(2);
    expect(wall(r, 'high').from[1]).toBeCloseTo(3.6, 3);
    expect(stair(r).rect[0]).toBeCloseTo(0.5, 3);
    const gap = stageWithConstraints(HOUSE.replace('    stairs:\n      - {rect: [0.1', '    furniture:\n      - {id: x, type: box, at: [3, 1], size: [1, 0.5, 1]}\n      - {id: y, type: box, at: [5, 1], size: [1, 0.5, 1]}\n    stairs:\n      - {rect: [0.1'), [{ op: 'constraint.add', kind: 'gap', a: 'x', b: 'y' }, { op: 'constraint.set', id: 'c1', distance: 0.5 }] as any);
    expect(gap.document.raw().floors[0].furniture[1].at[0]).toBeCloseTo(4.5, 3);
    expect(fails([{ op: 'constraint.set', id: 'c1', distance: -1 }], add).message).toMatch(/0 or more/);
    expect(fails([{ op: 'constraint.set', id: 'c9', distance: 1 }], add).message).toMatch(/no constraint/);
  });
  test('moving both tied walls by the same amount moves each once', () => {
    const add = run([parallel]).text;
    for (const order of [['low', 'high'], ['high', 'low']]) {
      const r = run(order.map((w) => ({ op: 'wall.move', wall: w, by: [0, 0.4] })), add);
      expect([wall(r, 'low').from[1], wall(r, 'high').from[1]]).toEqual([2.4, 3.7]);
      expect(room(r, 'corridor').rects).toEqual([[0, 2.4, 8, 3.7]]);
    }
    const uneven = fails([{ op: 'wall.move', wall: 'low', by: [0, 0.4] }, { op: 'wall.move', wall: 'high', by: [0, 0.2] }], add);
    expect(uneven.message).toMatch(/move both by the same amount, move only one, or release c1/);
  });
  test('a confirmed wall in the way is refused with the rule that pulls it', () => {
    const text = run([parallel, { op: 'confirm', id: 'high', quantities: ['position'] }]).text;
    const e = fails([{ op: 'wall.move', wall: 'low', by: [0, 0.3] }], text);
    expect(e.message).toMatch(/confirmed.*moved by the rule c1: walls low and high 1\.2 m apart/);
    expect(fails([{ op: 'wall.move', wall: 'high', by: [0, 0.3] }], text).message).not.toMatch(/moved by the rule/);
  });
  test('refusals of a new rule are said in words of the editor', () => {
    const said = (cmd: any, text = HOUSE) => { try { runConstraintOp(HouseDocument.parse(text), cmd); } catch (e) { return refusalWords(e); } return ''; };
    expect(said({ op: 'constraint.add', kind: 'parallel', a: 'low', b: 'west' })).toBe('The two walls are not parallel.');
    expect(said(parallel, run([parallel]).text)).toBe('There is already a rule for this. Remove it first.');
    expect(said(parallel, HOUSE.replace('thickness: 0.1}   #', 'thickness: 0.1, bulge: 0.3}   #'))).toBe('A curved wall has no one distance to another wall. Use straight walls.');
    expect(said({ ...above, other: 'main.stairs[0]', stair: 'main.stairs[0]' })).toBe('These are on the wrong floors for this rule.');
  });
});
