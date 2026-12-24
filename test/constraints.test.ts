// Constraints (A2, #213): centred windows, fixed gaps and terrace offsets kept through edits.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommandError } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { listConstraints } from '../src/core/constraints.ts';
import { editHouse } from '../src/cli/edit.ts';

const HOUSE = `# constraints test
house: Test
site:
  ground: false
  features:
    - {id: deck, type: terrace, points: [[0, -3], [6, -3], [6, -0.2], [0, -0.2]], height: 0.45}
floors:
  - id: main
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [6, 0], outer: true, openings: [{id: win, type: window, offset: 2.4, width: 1.2}, {id: side, type: window, offset: 4.5, width: 0.8}]}
      - {id: east, from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 4, 4]]}
      - {key: den, name: Den, rects: [[4, 0, 6, 4]]}
    furniture:
      - {id: cab-a, type: box, at: [0.8, 2], size: [0.6, 0.5, 0.9]}
      - {id: cab-b, type: box, at: [1.9, 2.3], size: [1, 0.5, 0.9]}
      - {id: cab-c, type: box, at: [3.2, 2.3], size: [0.6, 0.5, 0.9]}
`;

function run(batch: any[], text = HOUSE) {
  const r = stageWithConstraints(text, batch);
  return { ...r, raw: r.document.raw(), text: r.document.toString() };
}
const win = (r: { raw: any }, id: string) => r.raw.floors[0].walls[0].openings.find((o: any) => o.id === id);
const item = (r: { raw: any }, id: string) => r.raw.floors[0].furniture.find((f: any) => f.id === id);
function fails(batch: any[], text = HOUSE): CommandError {
  try { run(batch, text); } catch (e) { expect(e).toBeInstanceOf(CommandError); return e as CommandError; }
  throw new Error('expected the batch to fail');
}

describe('centre', () => {
  test('lengthening the wall keeps the window centred', () => {
    const r = run([{ op: 'constraint.add', kind: 'centre', opening: 'win', on: 'wall' }, { op: 'wall.move', wall: 'east', by: [1, 0] }]);
    expect(r.raw.floors[0].walls[0].to).toEqual([7, 0]);
    expect(win(r, 'win').offset).toBeCloseTo(2.9, 3);
    expect(r.raw.constraints).toEqual([{ id: 'c1', kind: 'centre', opening: 'win', on: 'wall' }]);
  });
  test('a positional opening ref gets a durable id; adding centres it at once', () => {
    const r = run([{ op: 'constraint.add', kind: 'centre', opening: 'main.walls[0].openings[0]', on: 'wall' }], HOUSE.replace('{id: win, type: window, offset: 2.4', '{type: window, offset: 1'));
    const o = r.raw.floors[0].walls[0].openings[0];
    expect(o.id).toMatch(/^o-/);
    expect(r.raw.constraints[0].opening).toBe(o.id);
    expect(o.offset).toBeCloseTo(2.4, 3);
  });
  test('centred on a room side: the window follows when the side moves', () => {
    const r = run([
      { op: 'constraint.add', kind: 'centre', opening: 'win', on: 'room-side', room: 'hall', side: 's' },
      { op: 'room.move-side', room: 'hall', sides: [{ side: 'e', by: 0.5 }] },
    ]);
    expect(win(r, 'win').offset).toBeCloseTo((4.5 - 1.2) / 2, 3);
  });
  test('sliding a centred window is refused; releasing the constraint lets it go', () => {
    const add = run([{ op: 'constraint.add', kind: 'centre', opening: 'win', on: 'wall' }]);
    const e = fails([{ op: 'opening.move', opening: 'win', by: 0.3 }], add.text);
    expect(e.message).toMatch(/held centred by constraint c1/);
    const r = run([{ op: 'constraint.remove', id: 'c1' }, { op: 'wall.move', wall: 'east', by: [1, 0] }, { op: 'opening.move', opening: 'win', by: 0.1 }], add.text);
    expect(r.raw.constraints).toBeUndefined();
    expect(win(r, 'win').offset).toBeCloseTo(2.5, 3);   // not re-centred
  });
});

describe('gap', () => {
  test('moving an item drags its partner; moving the partner drags it back', () => {
    const r = run([{ op: 'constraint.add', kind: 'gap', a: 'cab-a', b: 'cab-b' }, { op: 'move', id: 'cab-a', at: [1.8, 2] }]);
    expect(r.raw.constraints[0]).toMatchObject({ kind: 'gap', axis: 'x', distance: 0.3 });
    expect(item(r, 'cab-b').at).toEqual([2.9, 2.3]);
    const r2 = run([{ op: 'move', id: 'cab-b', at: [2.4, 1] }], r.text);
    expect(item(r2, 'cab-a').at).toEqual([1.3, 0.7]);
  });
  test('a chain follows, and a gap that closes a loop is refused', () => {
    const r = run([
      { op: 'constraint.add', kind: 'gap', a: 'cab-a', b: 'cab-b', distance: '30 cm' },
      { op: 'constraint.add', kind: 'gap', a: 'cab-b', b: 'cab-c', axis: 'x', distance: 0.5 },
      { op: 'move', id: 'cab-a', at: [0.6, 2] },
    ]);
    expect(item(r, 'cab-b').at).toEqual([1.7, 2.3]);
    expect(item(r, 'cab-c').at).toEqual([3, 2.3]);   // along the chain
    const e = fails([{ op: 'constraint.add', kind: 'gap', a: 'cab-c', b: 'cab-a' }], r.text);
    expect(e.index).toBe(0);
    expect(e.message).toMatch(/loop of gaps/);
  });
});

describe('offset', () => {
  test('a terrace keeps its height from a floor when the level changes', () => {
    const r = run([{ op: 'constraint.add', kind: 'offset', terrace: 'deck', floor: 'main' }, { op: 'floor.set', floor: 'main', z: 0.2 }]);
    expect(r.raw.constraints[0]).toMatchObject({ dz: 0.45 });
    expect(r.raw.site.features[0].z).toBeCloseTo(0.2, 3);
    const e = fails([{ op: 'feature.set', feature: 'deck', z: 0.5 }], r.text);
    expect(e.message).toMatch(/held 0.45 m from floor main by constraint c1/);
  });
});

describe('conflicts', () => {
  test('two constraints that cannot both hold are reported, not applied', () => {
    const add = run([{ op: 'constraint.add', kind: 'centre', opening: 'win', on: 'wall' }]);
    const e = fails([{ op: 'constraint.add', kind: 'centre', opening: 'win', on: 'room-side', room: 'hall', side: 's' }], add.text);
    expect(e.message).toMatch(/conflicts with c1/);
    const gap = run([{ op: 'constraint.add', kind: 'gap', a: 'cab-a', b: 'cab-b' }]);
    expect(fails([{ op: 'constraint.add', kind: 'gap', a: 'cab-b', b: 'cab-a', axis: 'x', distance: 1 }], gap.text).message).toMatch(/conflicts with c1/);
  });
  test('a file with a loop or conflict lists it; deleting a constrained thing is refused', () => {
    const text = HOUSE + `constraints:
  - {id: g1, kind: gap, a: cab-a, b: cab-b, axis: x, distance: 0.3}
  - {id: g2, kind: gap, a: cab-b, b: cab-c, axis: x, distance: 0.3}
  - {id: g3, kind: gap, a: cab-c, b: cab-a, axis: y, distance: 0.3}
`;
    const l = listConstraints(HouseDocument.parse(text));
    expect(l.problems.map((p) => p.code)).toEqual(['cycle']);
    expect(l.constraints[0].holds).toBe(true);
    const e = fails([{ op: 'constraint.remove', id: 'g3' }, { op: 'item.delete', id: 'cab-c' }], text);
    expect(e.message).toMatch(/breaks constraint g2/);
  });
});

test('the edit and its fix-up are one change: one write, one undo step', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hs-constraints-'));
  try {
    const file = join(dir, 'house.yaml');
    await writeFile(file, HOUSE);
    const rev = createHash('sha256').update(HOUSE).digest('base64url');
    const out = await editHouse({ file, expected: rev, write: true, batch: async () => [
      { op: 'constraint.add', kind: 'centre', opening: 'win', on: 'wall' },
      { op: 'wall.move', wall: 'east', by: [1, 0] },
    ] });
    expect(out.dryRun).toBe(false);
    const after = await readFile(file, 'utf8');
    expect(win({ raw: HouseDocument.parse(after).raw() }, 'win').offset).toBeCloseTo(2.9, 3);
    const h = new History();
    h.push(HOUSE);
    expect(h.undo(after)).toBe(HOUSE);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
