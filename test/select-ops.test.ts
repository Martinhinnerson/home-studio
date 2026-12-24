// select.align, select.distribute, select.mirror, select.move (#210): planned into ordinary ops and staged as one batch.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { HouseDocument } from '../src/core/document.ts';
import { expandSelectBatch, planSelect, SelectError } from '../src/core/ops/select.ts';
import { editHouse } from '../src/cli/edit.ts';

const HOUSE = `# select test
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [6, 0], outer: true, openings: [{id: front, type: door, offset: 1, width: 0.9, door: {hinge: start, opens: n}}, {id: win, type: window, offset: 2.4, width: 1.2}]}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: cab-a, type: box, at: [0.8, 2], size: [0.6, 0.5, 0.9]} # first
      - {id: cab-b, type: box, at: [1.9, 2.3], size: [1, 0.5, 0.9]}
      - {id: cab-c, type: box, at: [4.5, 1.7], size: [0.6, 0.5, 0.9], rot: 30}
      - {id: sofa, type: sofa, at: [2, 3], size: [2, 0.9, 0.8], rot: 0, entity: switch.sofa}
    devices:
      - {id: cam, type: box, kind: camera, at: [5.5, 3.5], facing: 200}
`;

/** What edit does: plan the select ops in order, then stage everything as one batch. */
function run(batch: any[], text = HOUSE) {
  const { ops, selected } = expandSelectBatch(batch, (prefix) => (prefix.length ? stageCommands(text, prefix).document : HouseDocument.parse(text)).raw());
  const r = ops.length ? stageCommands(text, ops as any) : { document: HouseDocument.parse(text), changes: [], warnings: [] };
  return { ...r, ops, selected, raw: r.document.raw(), text: r.document.toString() };
}
const item = (r: { raw: any }, id: string) => r.raw.floors[0].furniture.find((f: any) => f.id === id) ?? r.raw.floors[0].devices.find((f: any) => f.id === id);
const opening = (r: { raw: any }, id: string) => r.raw.floors[0].walls[0].openings.find((o: any) => o.id === id);

describe('select.distribute', () => {
  test('three cabinets spaced evenly by their centres; the outer two stay', () => {
    const r = run([{ op: 'select.distribute', ids: ['cab-a', 'cab-b', 'cab-c'], axis: 'x' }]);
    expect(item(r, 'cab-a').at).toEqual([0.8, 2]);
    expect(item(r, 'cab-c').at).toEqual([4.5, 1.7]);
    expect(item(r, 'cab-b').at).toEqual([2.65, 2.3]);   // halfway between 0.8 and 4.5, y unchanged
    expect(r.ops).toEqual([{ op: 'move', id: 'cab-b', at: [2.65, 2.3] }]);
  });
  test('gap mode makes equal free space between footprints (a turned one by its turned footprint)', () => {
    const r = run([{ op: 'select.distribute', ids: ['cab-c', 'cab-a', 'cab-b'], axis: 'x', mode: 'gap' }]);
    const half = (id: string) => (id === 'cab-c' ? (0.6 * Math.cos(Math.PI / 6) + 0.5 * Math.sin(Math.PI / 6)) / 2 : id === 'cab-a' ? 0.3 : 0.5);
    const lo = (id: string) => item(r, id).at[0] - half(id), hi = (id: string) => item(r, id).at[0] + half(id);
    expect(lo('cab-b') - hi('cab-a')).toBeCloseTo(lo('cab-c') - hi('cab-b'), 2);
    expect(lo('cab-a')).toBeCloseTo(0.5, 3);
  });
  test('a fixed gap: the first stays, the others follow it', () => {
    const r = run([{ op: 'select.distribute', ids: ['cab-a', 'cab-b'], axis: 'x', mode: 'gap', gap: '10 cm' }]);
    expect(item(r, 'cab-b').at[0]).toBeCloseTo(0.8 + 0.3 + 0.1 + 0.5, 3);
  });
  test('two things with even spacing is refused, with the field', () => {
    expect(() => planSelect(HouseDocument.parse(HOUSE).raw(), { op: 'select.distribute', ids: ['cab-a', 'cab-b'], axis: 'x' })).toThrow(/three or more/);
  });
  test('openings along their wall', () => {
    const r = run([{ op: 'select.distribute', ids: ['front', 'win'], axis: 'x', mode: 'gap', gap: 1 }]);
    expect(opening(r, 'win').offset).toBeCloseTo(1 + 0.9 + 1, 3);   // the first (front) stays
  });
});

describe('select.align', () => {
  test('left edges to the leftmost', () => {
    const r = run([{ op: 'select.align', ids: ['cab-a', 'cab-b'], edge: 'left' }]);
    expect(item(r, 'cab-b').at).toEqual([1, 2.3]);   // its left edge at 0.5, as cab-a's
    expect(item(r, 'cab-a').at).toEqual([0.8, 2]);
  });
  test('to the last one, to a coordinate, and centre-y', () => {
    expect(item(run([{ op: 'select.align', ids: ['cab-a', 'cab-b'], edge: 'right', to: 'last' }]), 'cab-a').at).toEqual([2.1, 2]);
    expect(item(run([{ op: 'select.align', ids: ['cab-a', 'cab-b'], edge: 'bottom', to: { y: '1 m' } }]), 'cab-b').at).toEqual([1.9, 1.25]);
    const r = run([{ op: 'select.align', ids: ['cab-a', 'cab-b'], edge: 'centre-y', to: 'first' }]);
    expect(item(r, 'cab-b').at).toEqual([1.9, 2]);
  });
  test('a window slides along its wall; one that would leave it is skipped', () => {
    const r = run([{ op: 'select.align', ids: ['win', 'cab-c'], edge: 'right' }]);
    expect(opening(r, 'win').offset + 1.2).toBeCloseTo(4.5 + (0.6 * Math.cos(Math.PI / 6) + 0.5 * Math.sin(Math.PI / 6)) / 2, 3);
    const up = run([{ op: 'select.align', ids: ['cab-a', 'win'], edge: 'top' }]);
    expect(opening(up, 'win').offset).toBe(2.4);
    expect((up.selected[0] as any).skipped).toEqual([{ ref: 'win', why: 'would leave its wall' }]);
  });
  test('walls and rooms are left alone and named', () => {
    const r = run([{ op: 'select.align', ids: ['cab-a', 'cab-b', 'main.walls[1]'], edge: 'left' }]);
    expect((r.selected[0] as any).skipped[0]).toMatchObject({ ref: 'main.walls[1]' });
  });
});

describe('select.mirror', () => {
  test('a door mirrored across a line through its wall moves and flips its hinge; twice gives back the file', () => {
    const once = run([{ op: 'select.mirror', ids: ['front'], axis: 'x', pivot: [3, 0] }]);
    expect(opening(once, 'front')).toMatchObject({ id: 'front', offset: 4.1, width: 0.9, door: { hinge: 'end', opens: 'n' } });
    const twice = run([{ op: 'select.mirror', ids: ['front'], axis: 'x', pivot: [3, 0] }], once.text);
    expect(twice.text).toBe(HOUSE);
  });
  test('mirrored across its own wall line, a door swings to the other side and stays put', () => {
    const r = run([{ op: 'select.mirror', ids: ['front'], axis: 'y', pivot: [0, 0] }]);
    expect(opening(r, 'front')).toMatchObject({ offset: 1, door: { hinge: 'start', opens: 's' } });
    expect(run([{ op: 'select.mirror', ids: ['front'], axis: 'y', pivot: [0, 0] }], r.text).text).toBe(HOUSE);
  });
  test('a door and a cabinet together: positions and rotations mirror, ids stay', () => {
    const r = run([{ op: 'select.mirror', ids: ['front', 'cab-c', 'cam'], axis: 'x', pivot: [3, 0] }]);
    expect(item(r, 'cab-c')).toMatchObject({ at: [1.5, 1.7], rot: -30 });
    expect(item(r, 'cam')).toMatchObject({ at: [0.5, 3.5], facing: 340 });
    expect(opening(r, 'front').offset).toBe(4.1);
    expect(run([{ op: 'select.mirror', ids: ['front', 'cab-c', 'cam'], axis: 'x', pivot: [3, 0] }], r.text).text).toBe(HOUSE);
  });
  test('across an oblique line: rot becomes 2θ + 180 - rot, and back', () => {
    const r = run([{ op: 'select.mirror', ids: ['cab-c'], axis: { line: [[0, 0], [4, 4]] } }]);
    expect(item(r, 'cab-c')).toMatchObject({ at: [1.7, 4.5], rot: -120 });
    const back = run([{ op: 'select.mirror', ids: ['cab-c'], axis: { line: [[0, 0], [4, 4]] } }], r.text);
    expect(item(back, 'cab-c')).toMatchObject({ at: [4.5, 1.7], rot: 30 });
  });
  test('copy: the originals stay, the copies get new ids and no Home Assistant binding', () => {
    const r = run([{ op: 'select.mirror', ids: ['sofa', 'cab-c'], axis: 'y', pivot: [0, 2], copy: true }]);
    const fur = r.raw.floors[0].furniture;
    expect(fur).toHaveLength(6);
    expect(item(r, 'sofa')).toMatchObject({ at: [2, 3], entity: 'switch.sofa' });
    expect(fur[4]).toMatchObject({ id: 'sofa_2', at: [2, 1], rot: 180 });
    expect(fur[4].entity).toBeUndefined();
    expect(fur[5]).toMatchObject({ id: 'cab-c_2', at: [4.5, 2.3], rot: 150 });
  });
  test('a window cannot be mirrored off its wall', () => {
    const r = run([{ op: 'select.mirror', ids: ['win', 'cab-a'], axis: 'y', pivot: [0, 2] }]);
    expect(opening(r, 'win').offset).toBe(2.4);
    expect((r.selected[0] as any).skipped).toEqual([{ ref: 'win', why: 'would leave its wall' }]);
  });
});

describe('one batch', () => {
  test('several select ops and ordinary ops plan against the state before them and undo as one step', () => {
    const batch = [
      { op: 'move', id: 'cab-b', at: [3, 2.3] },
      { op: 'select.align', ids: ['cab-a', 'cab-b', 'cab-c'], edge: 'bottom' },
      { op: 'select.distribute', ids: ['cab-a', 'cab-b', 'cab-c'], axis: 'x' },
      { op: 'select.mirror', ids: ['cab-a', 'cab-b', 'cab-c', 'front'], axis: 'x', pivot: [3, 0] },
    ];
    const r = run(batch);
    expect(item(r, 'cab-b').at[0]).toBeCloseTo(6 - 2.65, 3);   // distributed after the move, then mirrored
    expect(item(r, 'cab-a').at[1]).toBe(item(r, 'cab-b').at[1]);   // aligned bottoms (same depth, unturned)
    expect(opening(r, 'front')).toMatchObject({ offset: 4.1, door: { hinge: 'end' } });
    expect(r.selected.map((s: any) => s.index)).toEqual([1, 2, 3]);
    const h = new History();
    h.push(HOUSE);
    expect(h.undo(r.text)).toBe(HOUSE);
  });
  test('select.move is group.move', () => {
    const r = run([{ op: 'select.move', ids: ['cab-a', 'cam'], dx: '50 cm', dy: 0 }]);
    expect(item(r, 'cab-a').at).toEqual([1.3, 2]);
    expect(item(r, 'cam').at).toEqual([6, 3.5]);
  });
  test('a bad select op names its index and field', () => {
    try { expandSelectBatch([{ op: 'move', id: 'cab-a', at: [1, 1] }, { op: 'select.align', ids: ['cab-a'], edge: 'middle' }], () => HouseDocument.parse(HOUSE).raw()); throw new Error('no'); }
    catch (e) { expect(e).toBeInstanceOf(SelectError); expect((e as SelectError).index).toBe(1); expect((e as SelectError).field).toBe('edge'); }
  });
});

describe('the shared command layer (the editor\'s buttons, #422)', () => {
  test('a select op applied there gives what edit plans, and reports what it left out', () => {
    for (const op of [
      { op: 'select.align', ids: ['cab-a', 'cab-b', 'main.walls[1]'], edge: 'left' },
      { op: 'select.mirror', ids: ['sofa', 'cab-c'], axis: 'y', pivot: [0, 2], copy: true },
    ]) {
      const direct = stageCommands(HOUSE, [op] as any), planned = run([op]);
      expect(direct.document.toString()).toBe(planned.text);
      expect((direct.changes.find((c) => c.op === op.op) as any).skipped).toEqual((planned.selected[0] as any).skipped);
    }
  });
});

describe('edit (CLI and MCP path)', () => {
  test('a select op in an edit batch is planned and written as one revision', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hs-select-'));
    try {
      const file = join(dir, 'house.yaml');
      await writeFile(file, HOUSE);
      const dry: any = await editHouse({ file, batch: async () => [{ op: 'select.distribute', ids: ['cab-a', 'cab-b', 'cab-c'], axis: 'x' }] });
      expect(dry.dryRun).toBe(true);
      expect(dry.selected).toEqual([{ index: 0, op: 'select.distribute', ops: 1, notes: { axis: 'x', mode: 'centres', step: 1.85 } }]);
      const done: any = await editHouse({ file, expected: dry.revision, write: true, batch: async () => [{ op: 'select.mirror', ids: ['front'], axis: 'x', pivot: [3, 0] }] });
      expect(done.dryRun).toBe(false);
      expect(await readFile(file, 'utf8')).toContain('hinge: end');
      // an error in a planned op is reported against the select op the user wrote
      const bad = editHouse({ file, batch: async () => [{ op: 'move', id: 'cab-a', at: [1, 1] }, { op: 'select.align', ids: ['cab-a', 'nope'], edge: 'left' }] });
      await expect(bad).rejects.toMatchObject({ body: { error: { index: 1, field: 'ids' } } });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

