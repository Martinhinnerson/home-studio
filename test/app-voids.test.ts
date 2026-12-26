// Floor openings in the editor (#486): net areas, the plan's void and hatch texts, picking, and moving, copying
// and deleting them with the group commands.
import { expect, test } from 'bun:test';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/app/document.ts';
import { planSvg } from '../src/app/plan.ts';
import { roomSummary } from '../src/app/room-list.ts';
import { floorObjects } from '../src/app/selection-set.ts';
import { closeOutline } from '../src/app/tool-void.ts';
import { placeRoomLabels, placeWellLabels } from '../src/geom/plan-labels.ts';

const text = await Bun.file(new URL('./fixtures/editor/house.yaml', import.meta.url)).text();
const make = (...cmds: Record<string, unknown>[]) => {
  const doc = HouseDocument.parse(text);
  applyCommands(doc, cmds as unknown as EditCommand[]);
  return doc;
};
const add = (more: Record<string, unknown> = {}) => ({ op: 'void.add', floor: 'main', rect: [1, 1, 3, 3], ...more });
const floor = (doc: HouseDocument) => doc.house({ dir: '.' }).floors[0]!;

test('the plan and the inspector show the net area, and the inspector says why', () => {
  const doc = make(add()), f = floor(doc);
  expect(planSvg(f)).toContain('>18.81 m²<');
  const s = roomSummary(doc.raw().floors[0].rooms[0], f) as { measured: string; opened?: string };
  expect(s.measured).toBe('18.81 m²');
  expect(s.opened).toContain('22.81 m² inside the walls');
  expect(s.opened).toContain('4.00 m² open');
  expect('opened' in roomSummary(doc.raw().floors[0].rooms[0])).toBe(false);
});

test('a void or hatch says which it is, inside the opening and clear of the room name', () => {
  for (const kind of ['void', 'hatch'] as const) {
    const f = floor(make(add({ kind })));
    const [label] = placeWellLabels(f, { void: 'void', hatch: 'hatch' });
    expect(label!.text).toBe(kind);
    expect(label!.x > 1 && label!.x < 3 && label!.y > 1 && label!.y < 3).toBe(true);
    const [b] = placeRoomLabels(f).map((p) => p.box);
    expect(label!.x > b![0] && label!.x < b![2] && label!.y > b![1] && label!.y < b![3]).toBe(false);
    expect(planSvg(f)).toMatch(new RegExp(`class="well-label"[^>]*>${kind}</text>`));
  }
  expect(placeWellLabels(floor(make(add({ rect: [1, 1, 1.2, 1.2] }))), { void: 'void', hatch: 'hatch' })).toEqual([]);
});

test('corners clicked for an outline get the last corner they need', () => {
  expect(closeOutline([[0, 0], [2, 0], [2, 3]])).toEqual([[0, 0], [2, 0], [2, 3], [0, 3]]);
  expect(closeOutline([[0, 0], [0, 3], [2, 3]])).toEqual([[0, 0], [0, 3], [2, 3], [2, 0]]);
  expect(closeOutline([[0, 0], [2, 0], [2, 3], [0, 3]])).toHaveLength(4);
});

test('the group commands move, copy and delete floor openings', () => {
  const doc = make(add({ id: 'gallery' }));
  applyCommands(doc, [{ op: 'group.move', refs: ['main.voids[0]'], by: [0.5, 0] }]);
  expect(doc.raw().floors[0].voids[0].rect).toEqual([1.5, 1, 3.5, 3]);
  applyCommands(doc, [{ op: 'group.copy', refs: ['main.voids[0]'], floor: 'main', by: [2, 0] }]);
  expect(doc.raw().floors[0].voids.map((v: any) => v.id)).toEqual(['gallery', 'gallery_2']);
  applyCommands(doc, [{ op: 'group.delete', refs: ['main.voids[0]', 'main.voids[1]'] }]);
  expect(doc.raw().floors[0].voids).toBeUndefined();
  const f = floor(make(add()));
  expect(floorObjects(make(add()).raw(), f, 0).find((o) => o.type === 'void')?.ref).toBe('main.voids[0]');
});
