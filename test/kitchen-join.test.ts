// Kitchen cabinets placed side by side join a kitchen run (#945): the second beside a loose one starts a run of both,
// put on the wall's inner face; one beside a run's end joins that run; a loose one far off stays loose. Made-up room.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { insertFurniture } from '../src/app/catalogue.ts';
import { joinBeside, startRun } from '../src/app/kitchen-join.ts';
import { besideIndex, besideUnit } from '../src/app/unit-snap.ts';
import { kitchenParts, kitchenRuns } from '../src/core/kitchen-run.ts';

const room = `house: Box
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0], thickness: 0.2}
      - {from: [4, 0], to: [4, 3], thickness: 0.2}
`;
const doc = () => HouseDocument.parse(room);
const items = (d: ReturnType<typeof doc>) => d.raw().floors[0].furniture as any[];
/** Places a card as the Furniture tab does (snapped beside a cabinet near `at`), and joins. */
function place(d: ReturnType<typeof doc>, card: string, at: [number, number]) {
  const near = besideUnit(items(d) ?? [], at, [0.6, 0.62, 0.91], 0, 0) ?? at;
  const uid = insertFurniture(d, 0, card, near, 0, 0);
  return { uid, run: joinBeside(d, 0, uid) };
}

describe('cabinets placed beside each other make a run', () => {
  test('a loose one, then one beside it: both start a run against the wall; the next joins it', () => {
    const d = doc();
    expect(place(d, 'kitchen_unit:drawers', [2, 0.41]).run).toBeNull();     // alone: loose
    const second = place(d, 'kitchen_unit:drawers', [1.42, 0.41]);
    expect(second.run).toBe('kitchen');
    const [a, b] = items(d);
    expect([a.run, b.run]).toEqual(['kitchen', 'kitchen']);
    const run = kitchenRuns(d.raw())[0]!;
    expect(run.start[1]).toBeCloseTo(0.1, 6);                                 // the backs on the wall's inner face
    expect(run.floorRow.map((u) => u.uid)).toEqual([a.id, b.id]);
    expect(place(d, 'kitchen_unit:drawers', [0.8, 0.41]).run).toBe('kitchen');
    expect(kitchenParts(d.raw(), kitchenRuns(d.raw())[0]!)).toMatchObject({ length: 1.8, worktopLength: 1.8, notes: [] });
  });
  test('past a corner cabinet a card goes along the next wall, and joins the run there (#944)', () => {
    const d = doc();
    place(d, 'kitchen_unit:drawers', [2, 0.41]);
    place(d, 'kitchen_unit:drawers', [1.42, 0.41]);
    applyCommands(d, [{ op: 'kitchen.corner', run: 'kitchen', side: 'left' } as any]);        // into the corner at x 3.9, the wall on the left
    const corner = items(d)[2];
    expect([corner.rot, corner.at]).toEqual([90, [3.46, 0.54]]);
    const at = besideUnit(items(d), [3.55, 1.25], [0.6, 0.62, 0.91], 90, 0)!;                // before it, along the wall on the left
    expect(at.map((v) => Math.round(v * 1000) / 1000)).toEqual([3.59, 1.28]);
    const uid = insertFurniture(d, 0, 'kitchen_unit:drawers', at, 90, 0);
    expect(joinBeside(d, 0, uid)).toBe('kitchen');
    expect(kitchenRuns(d.raw())[0]!.floorRow.map((u) => u.leg)).toEqual([0, 0, 1, 1]);
    const right = besideUnit([{ ...corner, rot: 0, at: [0.54, 0.54] }], [0.4, 1.3], [0.6, 0.62, 0.91], 270, 0)!;
    expect(right.map((v) => Math.round(v * 1000) / 1000)).toEqual([0.41, 1.28]);
    expect(besideUnit([{ ...corner, rot: 0, at: [0.54, 0.54] }], [-0.2, 0.41], [0.6, 0.62, 0.91], 0, 0)).toBeNull();   // not through the wall
  });
  test('a loose cabinet started as a run alone; a far one stays out', () => {
    const d = doc();
    const { uid } = place(d, 'kitchen_unit:drawers', [2, 1.5]);
    expect(place(d, 'kitchen_unit:drawers', [3, 2.5]).run).toBeNull();
    expect(besideIndex(items(d), 1)).toBe(-1);
    expect(startRun(d, 0, [uid])).toBe('kitchen');
    expect(items(d)[0].at).toEqual([2, 1.5]);       // far from a wall: stays where it is
    applyCommands(d, [{ op: 'item.set', id: items(d)[1].id, at: [3, 0.5] } as any]);   // its back 9 cm off the wall
    expect(startRun(d, 0, [items(d)[1].id])).toBe('kitchen-2');
    expect(items(d)[1].at).toEqual([3, 0.41]);      // pushed back onto the wall's inner face
  });
});

import { swappedName } from '../src/app/panel-kitchen-run';
test('a card name follows a kind swap, a name of ones own stays', () => {
  expect(swappedName('Base cabinet, drawers 2', 'base_drawers', 'base_oven')).toEqual({ name: 'Base cabinet, oven 2' });
  expect(swappedName('Base cabinet, drawers', 'base_drawers', 'base_door')).toEqual({ name: 'Base cabinet, door' });
  expect(swappedName('By the window', 'base_drawers', 'base_oven')).toEqual({});
  expect(swappedName(undefined, 'base_drawers', 'base_oven')).toEqual({});
});
