// #441: what a drag shows as following is what the release's rules do.
import { expect, test } from 'bun:test';
import type { EditCommand } from '../src/app/commands.ts';
import { followersOf, tiedTo } from '../src/app/follow-preview.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';

const HOUSE = `house: Follow
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.12, openings: [{type: window, offset: 2.5, width: 1}]}
      - {from: [6, 0], to: [6, 4], thickness: 0.12}
    furniture:
      - {id: desk, type: box, name: Desk, at: [1, 2], size: [1, 0.6, 0.7]}
      - {id: shelf, type: box, name: Shelf, at: [2.5, 2], size: [1, 0.6, 0.7]}
      - {id: stool, type: box, at: [4.5, 2], size: [0.4, 0.4, 0.5]}
constraints:
  - {id: g, kind: gap, a: desk, b: shelf, axis: x, distance: 0.5}
  - {id: c, kind: centre, opening: "main.walls[0].openings[0]", on: wall}
`;
const raw = HouseDocument.parse(HOUSE).raw();
const after = (cmds: EditCommand[]) => stageWithConstraints(HOUSE, cmds).document.raw().floors[0];

test('a moved piece shows its partner where the release puts it', () => {
  const cmds: EditCommand[] = [{ op: 'move', id: 'desk', at: [1.4, 2.3] }];
  const f = followersOf(raw, cmds)!;
  expect(f.refusal).toBeNull();
  expect(f.items.map((i) => i.uid)).toEqual(['shelf']);
  const at = after(cmds).furniture[1].at;
  expect([2.5 + f.items[0]!.by[0], 2 + f.items[0]!.by[1]].map((v) => +v.toFixed(3))).toEqual(at);
});

test('a dragged wall end shows the centred window where the release puts it', () => {
  const cmds: EditCommand[] = [{ op: 'wall.move-end', wall: 'main.walls[0]', end: 'to', at: [8, 0] }];
  expect(followersOf(raw, cmds)!.openings.map((o) => o.offset)).toEqual([after(cmds).walls[0].openings[0].offset]);
});

test('a selection moved together shows the piece it drags along', () => {
  const cmds: EditCommand[] = [{ op: 'group.move', refs: ['main.walls[1]', 'desk'], by: [0, 0.5] }];
  const f = followersOf(raw, cmds)!;
  expect(f.items.map((i) => [i.uid, +i.by[1].toFixed(3)])).toEqual([['shelf', 0.5]]);
  expect(after(cmds).furniture[1].at).toEqual([2.5, 2.5]);
});

test('a slide the rule refuses says so, and unrelated drags cost nothing', () => {
  expect(followersOf(raw, [{ op: 'opening.move', opening: 'main.walls[0].openings[0]', centre: 1 }])!.refusal).toContain('A rule keeps this in place');
  expect(followersOf(raw, [{ op: 'opening.move', opening: 'main.walls[0].openings[0]', centre: 1 }], true)!.refusal).toContain('A rule keeps this in place');   // a held value is refused in free editing too
  expect(followersOf(raw, [{ op: 'move', id: 'stool', at: [4, 3] }])).toBeNull();
  expect(tiedTo(raw, ['desk'])).toEqual(['shelf']);
});
