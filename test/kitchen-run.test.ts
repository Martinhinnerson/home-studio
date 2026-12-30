// The kitchen builder (#939): a run of standard cabinets put together with kitchen.* commands stays side by side, its
// worktop and plinth follow, and the parts list says what it consists of. Made-up rooms only.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { freshRunName, kitchenParts, kitchenPartsText, kitchenRuns, onWallFace, type WallLine } from '../src/core/kitchen-run.ts';
import { build } from '../src/build.ts';
import { planDrawing } from '../src/app/plan.ts';

// a 4 × 3 m room; the run stands against the back wall (y = 0), fronts to +y, from x = 3.6 (its left end seen from the front) to the right (-x)
const room = `house: Box
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0], outer: true}
      - {from: [4, 0], to: [4, 3], outer: true}
      - {from: [4, 3], to: [0, 3], outer: true}
      - {from: [0, 3], to: [0, 0], outer: true}
`;
const start = { op: 'kitchen.add', run: 'k', unit: 'tall_fridge', floor: 'ground', start: [3.6, 0], rot: 0 };
const base = [start,
  { op: 'kitchen.add', run: 'k', unit: 'base_drawers', w: 0.4 },
  { op: 'kitchen.add', run: 'k', unit: 'base_door', w: 0.8, sink: true },
  { op: 'kitchen.add', run: 'k', unit: 'base_oven', hob: true },
  { op: 'kitchen.add', run: 'k', unit: 'wall_door' },
  { op: 'kitchen.add', run: 'k', unit: 'wall_hood', index: 1 }];
const stage = (cmds: unknown[], text = room) => stageCommands(text, cmds as any);
const runOf = (r: { document: HouseDocument }) => kitchenRuns(r.document.raw())[0]!;
const parts = (r: { document: HouseDocument }) => kitchenParts(r.document.raw(), runOf(r));
const items = (r: { document: HouseDocument }) => r.document.raw().floors[0].furniture as any[];
const byId = (r: { document: HouseDocument }, id: string) => items(r).find((i) => i.id === id);
const order = (r: { document: HouseDocument }) => runOf(r).floorRow.map((u) => `${u.unit}:${u.w}`);
/** Each floor-row cabinet's stretch along the run, from its left end. */
const spans = (r: { document: HouseDocument }) => runOf(r).floorRow.map((u) => [Math.round((3.6 - (u.at[0] + u.w / 2)) * 1000) / 1000, Math.round((3.6 - (u.at[0] - u.w / 2)) * 1000) / 1000]);

describe('a run put together', () => {
  test('cabinets stand side by side from the start, backs on the wall\'s inner face; wall cabinets skip the tall one', () => {
    const r = stage(base);
    expect(r.warnings.filter((w) => /kitchen|run/.test(w))).toEqual([]);
    expect(order(r)).toEqual(['tall_fridge:0.6', 'base_drawers:0.4', 'base_door:0.8', 'base_oven:0.6']);
    expect(spans(r)).toEqual([[0, 0.6], [0.6, 1], [1, 1.8], [1.8, 2.4]]);
    // the start was given on the wall's centre line: it went onto its inner face, half the 0.3 m outer wall in (#945)
    expect(r.changes[0]).toMatchObject({ start: [3.6, 0.15], on_wall: 'ground.walls[0]' });
    for (const u of runOf(r).floorRow) expect(u.at[1] - u.d / 2).toBeCloseTo(0.15, 6);
    const hood = byId(r, 'k-5'), wall = byId(r, 'k-6');   // the hood went first (index 1), past the fridge
    expect([byId(r, 'k-6').unit, hood.unit]).toEqual(['wall_hood', 'wall_door']);
    expect(wall.at).toEqual([2.7, 0.345]);
    expect(hood.at).toEqual([2.1, 0.345]);
    expect([wall.z, hood.z, byId(r, 'k-1').z]).toEqual([1.68, 1.48, undefined]);
  });

  test('the parts list: cabinets, counted, worktop and plinth', () => {
    const p = parts(stage([...base, { op: 'kitchen.add', run: 'k', unit: 'base_door', w: 0.6 }, { op: 'kitchen.add', run: 'k', unit: 'base_door', w: 0.6 }]));
    expect(p.length).toBe(3.6);
    expect(p.cabinets.filter((c) => c.row === 'floor').map((c) => [c.pos, c.unit, c.w])).toEqual([[1, 'tall_fridge', 0.6], [2, 'base_drawers', 0.4], [3, 'base_door', 0.8], [4, 'base_oven', 0.6], [5, 'base_door', 0.6], [6, 'base_door', 0.6]]);
    expect(p.counts.find((c) => c.unit === 'base_door' && c.w === 0.6)?.n).toBe(2);
    expect(p.worktop).toEqual([{ from: 0.6, to: 3.6, length: 3 }]);
    expect(p.worktopLength).toBe(3);
    expect(p.plinthLength).toBe(3.6);
    expect(p.notes).toEqual([]);
    const text = kitchenPartsText(p);
    expect(text).toContain('worktop: 300 cm');
    expect(text).toContain('2 × base_door 60 cm');
  });

  test('worktop and plinth follow: add, resize, swap, move, remove', () => {
    let r = stage([...base, { op: 'kitchen.set', id: 'k-2', w: 0.6 }]);
    expect(parts(r).worktopLength).toBe(2.0);   // 0.6 + 0.8 + 0.6
    expect(spans(r).at(-1)).toEqual([2, 2.6]);
    r = stage([...base, { op: 'kitchen.set', id: 'k-3', unit: 'base_dishwasher', sink: null }]);
    expect(byId(r, 'k-3').unit).toBe('base_dishwasher');
    expect(byId(r, 'k-3').size).toEqual([0.8, 0.62, 0.91]);
    expect(byId(r, 'k-3').sink).toBeUndefined();
    r = stage([...base, { op: 'kitchen.move', id: 'k-1', to: 4 }]);   // the fridge to the right end: the worktop is one piece from the start
    expect(order(r)[3]).toBe('tall_fridge:0.6');
    expect(parts(r).worktop).toEqual([{ from: 0, to: 1.8, length: 1.8 }]);
    expect(byId(r, 'k-6').at[0]).toBeCloseTo(3.3, 6);   // the wall cabinets now start at the left end
    r = stage([...base, { op: 'kitchen.move', id: 'k-4', by: -1 }]);
    expect(order(r)).toEqual(['tall_fridge:0.6', 'base_drawers:0.4', 'base_oven:0.6', 'base_door:0.8']);
    r = stage([...base, { op: 'kitchen.remove', id: 'k-2' }]);
    expect(spans(r)).toEqual([[0, 0.6], [0.6, 1.4], [1.4, 2]]);
    expect(parts(r).worktopLength).toBe(1.4);
    r = stage([...base, { op: 'kitchen.set', id: 'k-6', unit: 'base_door' }]);   // a wall cabinet made a base one joins the floor row where it hangs
    expect(byId(r, 'k-6').z).toBeUndefined();
    expect(order(r)).toEqual(['tall_fridge:0.6', 'base_drawers:0.4', 'base_door:0.6', 'base_door:0.8', 'base_oven:0.6']);   // it hung 0.6 to 1.2 from the start
  });

  test('a turned run along another wall, style for all, and layout after a hand move', () => {
    const turned = [{ op: 'kitchen.add', run: 'side', unit: 'base_door', floor: 'ground', start: [0, 0.5], rot: 270 },
      { op: 'kitchen.add', run: 'side', unit: 'base_drawers' },
      { op: 'kitchen.style', run: 'side', handle: 'knob', worktop: 'oak' }];
    let r = stage(turned);
    const [a, b] = items(r);
    // rot 270: fronts to +x, the run goes from y 0.5 to +y; backs on the wall's inner face at x = 0.15
    expect(a.at).toEqual([0.46, 0.8]);
    expect(b.at).toEqual([0.46, 1.4]);
    expect([a.handle, b.handle, a.worktop, a.rot]).toEqual(['knob', 'knob', 'oak', 270]);
    r = stage([...turned, { op: 'kitchen.add', run: 'side', unit: 'base_door', w: 0.4, index: 1 }]);
    expect(items(r)[2].handle).toBe('knob');   // a new one takes the run's look
    expect(byId(r, 'side-3').at).toEqual([0.46, 0.7]);
    r = stage([...turned, { op: 'item.set', id: 'side-1', at: [0.5, 2.5] }]);
    expect(parts(r).notes.join()).toContain('out of line');
    r = stage([...turned, { op: 'item.set', id: 'side-1', at: [0.5, 2.5] }, { op: 'kitchen.layout', run: 'side' }]);
    expect(parts(r).notes).toEqual([]);
    expect(order(r)).toEqual(['base_drawers:0.6', 'base_door:0.6']);   // in the order they stood
  });

  test('refusals and free widths', () => {
    expect(() => stage([{ op: 'kitchen.add', run: 'k', unit: 'base_door' }])).toThrow(/floor and start/);
    expect(() => stage([start, { op: 'kitchen.add', run: 'k', unit: 'worktop' }])).toThrow(/own worktop/);
    expect(() => stage([start, { op: 'kitchen.add', run: 'k', unit: 'base_door', handle: 'hook' }])).toThrow(/handle is/);
    expect(() => stage([start, { op: 'kitchen.move', id: 'k-1' }])).toThrow(/to/);
    const p = parts(stage([start, { op: 'kitchen.add', run: 'k', unit: 'base_door', w: 0.45 }]));
    expect(p.notes.join()).toContain('not a standard width');
  });

  test('it builds in 3D and draws in plan; the CLI lists it', async () => {
    const r = stage(base);
    const house = HouseDocument.parse(r.document.toString()).house();
    const b = await build(house, { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });
    expect(JSON.stringify(Object.keys(b))).toBeTruthy();
    const svg = planDrawing(house.floors[0]!);
    expect(svg.match(/k-\d/g)?.length ?? (svg.match(/kitchen_unit/g)?.length ?? 0)).toBeGreaterThanOrEqual(4);
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const dir = mkdtempSync(`${process.env.TMPDIR ?? '/tmp'}/kitchen-run-`), file = `${dir}/house.yaml`;
    writeFileSync(file, r.document.toString());
    const p = Bun.spawnSync([process.execPath, 'src/cli/main.ts', 'kitchen', file]);
    expect(p.stdout.toString()).toContain("kitchen run 'k' on ground: 240 cm long");
    expect(p.stdout.toString()).toContain('worktop: 180 cm');
  });
});

describe('a new run against a wall (#945)', () => {
  const walls: WallLine[] = [[[0, 0], [4, 0], 0.2]];
  test('a start in the wall or just in front of it goes onto the inner face; behind it or far off it stays', () => {
    expect(onWallFace(walls, [2, 0], 0)?.start).toEqual([2, 0.1]);
    expect(onWallFace(walls, [2, 0.3], 0)?.start).toEqual([2, 0.1]);
    expect(onWallFace(walls, [2, 0.6], 0)).toBeNull();          // a free-standing run, more than 0.3 m in front
    expect(onWallFace(walls, [2, -0.2], 0)).toBeNull();         // the other side of the wall
    expect(onWallFace(walls, [2, 0], 90)).toBeNull();           // a run across the wall stands against none of it
    expect(onWallFace(walls, [2, 0], 180)?.start).toEqual([2, -0.1]);   // fronts to -y: the wall's other face
  });
  test('snap: false keeps the start; kitchen.layout with a start moves the run onto the wall', () => {
    let r = stage([{ ...start, snap: false }]);
    expect(runOf(r).start).toEqual([3.6, 0]);
    r = stage([{ ...start, start: [3.6, 0.5], snap: false }, { op: 'kitchen.add', run: 'k', unit: 'base_door' }, { op: 'kitchen.layout', run: 'k', start: [3.6, 0.4] }]);
    expect(runOf(r).start).toEqual([3.6, 0.15]);
    expect(r.changes[2]).toMatchObject({ on_wall: 'ground.walls[0]' });
  });
  test('a fresh run name', () => {
    expect(freshRunName({ floors: [] })).toBe('kitchen');
    const r = stage([{ ...start, run: 'kitchen' }, { op: 'kitchen.add', run: 'kitchen-2', unit: 'base_door', floor: 'ground', start: [0, 1], rot: 270 }]);
    expect(freshRunName(r.document.raw())).toBe('kitchen-3');
  });
});
