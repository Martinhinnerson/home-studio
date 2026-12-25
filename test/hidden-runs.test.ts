// Confirmed hidden runs survive every edit, and runs in a wall stay on it through split, trim and delete (#654).
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { runNotes } from '../src/app/run-notes.ts';
import { certaintyCheck } from '../src/core/certainty.ts';
import { HouseDocument } from '../src/core/document.ts';
import { makeHouse } from '../src/core/templates.ts';

const HOUSE = `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [6, 0], outer: true, thickness: 0.3}
      - {id: e, from: [6, 0], to: [6, 4], outer: true}
      - {id: n, from: [6, 4], to: [0, 4], outer: true}
      - {id: w, from: [0, 4], to: [0, 0], outer: true}
      - {id: cut, from: [4, -1], to: [4, 1]}
    hidden:
      - {id: low, kind: wire, in_wall: {wall: s, along: 1}, note: "keep me"} # a spot
      - {id: across, kind: pipe, in_wall: {wall: s, along: [3, 5], depth: 0.05, side: left}, z: 0.5}
      - {id: far, kind: wire, in_wall: {wall: s, points: [[4.5, 2], [5.5, 2], [5.5, 1]]}}
      - {id: east, kind: wire, in_wall: {wall: "main.walls[1]", along: 1}}
`;
const run = (cmds: unknown[], text = HOUSE) => stageCommands(text, cmds as any);
const hidden = (r: ReturnType<typeof run>): Record<string, any> => Object.fromEntries(((r.document.raw() as any).floors[0].hidden ?? []).map((h: any) => [h.id, h]));
const walls = (r: ReturnType<typeof run>) => (r.document.raw() as any).floors[0].walls;

describe('runs in a wall that is split, shortened or deleted (#654)', () => {
  test('a split hands each run to its part and divides one that crosses', () => {
    const r = run([{ op: 'wall.split', wall: 's', at: 4 }]);
    const h = hidden(r), rest = walls(r).at(-1).id;
    expect(h.low.in_wall).toEqual({ wall: 's', along: 1 });
    expect(h.across.in_wall).toEqual({ wall: 's', along: [3, 4], depth: 0.05, side: 'left' });
    expect(h.across_2).toMatchObject({ kind: 'pipe', z: 0.5, in_wall: { wall: rest, along: [0, 1], depth: 0.05, side: 'left' } });
    expect(h.far.in_wall).toEqual({ wall: rest, points: [[0.5, 2], [1.5, 2], [1.5, 1]] });
    expect(h.east.in_wall).toEqual({ wall: 'main.walls[1]', along: 1 });
    expect(r.document.toString()).toContain('# a spot');
  });

  test('a bent run crossing the cut is divided there', () => {
    const h = hidden(run([{ op: 'wall.split', wall: 's', at: 5 }]));
    expect(h.far.in_wall.points).toEqual([[4.5, 2], [5, 2]]);
    expect(h.far_2.in_wall.points).toEqual([[0, 2], [0.5, 2], [0.5, 1]]);
  });

  test('a trim keeps what is on the wall and draws the rest on the plan where it was', () => {
    const r = run([{ op: 'wall.trim', wall: 's', at: 'cut', keep: 'from' }]);
    const h = hidden(r);
    expect(h.across.in_wall.along).toEqual([3, 4]);
    // 5 cm in from the left face of a 30 cm wall running east
    expect(h.across_2.path).toEqual([[4, 0.1], [5, 0.1]]);
    expect(h.across_2.in_wall).toBeUndefined();
    expect(h.far.path).toEqual([[4.5, 0], [5.5, 0]]);
    expect(h.far.z).toEqual([1, 2]);
    expect(h.far.note).toContain('was bent in wall s');
    const change = r.changes[0] as any;
    expect(change.runs_off.sort()).toEqual(['across', 'across_2', 'far']);
    expect(runNotes(r.changes as any)[0]).toContain('3 wires or pipes are no longer in their wall');
  });

  test('trimming the other end keeps every run at its place in the plan', () => {
    const h = hidden(run([{ op: 'wall.trim', wall: 's', at: 'cut', keep: 'to' }]));
    expect(h.low.path).toEqual([[1, 0]]);
    expect(h.low.note).toBe('keep me');
    expect(h.across.in_wall.along).toEqual([0, 1]);
    expect(h.across_2.path).toEqual([[3, 0.1], [4, 0.1]]);
    expect(h.far.in_wall.points).toEqual([[0.5, 2], [1.5, 2], [1.5, 1]]);
  });

  test('a wall end dragged in does the same, and no run is left past a wall end', () => {
    const r = run([{ op: 'wall.move-end', wall: 's', end: 'to', at: [2, 0] }]);
    for (const h of Object.values(hidden(r))) if (h.in_wall?.wall === 's') expect(Math.max(...[h.in_wall.along].flat())).toBeLessThanOrEqual(2);
    expect(hidden(r).across.path).toEqual([[3, 0.1], [5, 0.1]]);
  });

  test('a deleted wall takes its runs, as it takes its openings, and a later wall named by place gets named by id', () => {
    const r = run([{ op: 'wall.delete', wall: 's' }]);
    expect(Object.keys(hidden(r))).toEqual(['east']);
    expect(hidden(r).east.in_wall.wall).toBe(walls(r)[0].id);
    expect(walls(r)[0].from).toEqual([6, 0]);
    expect((r.changes[0] as any).runs_removed).toEqual(['low', 'across', 'far']);
  });
});

describe('confirmed runs and the certainty guard (#654)', () => {
  const marked = HOUSE.replace('along: [3, 5], depth: 0.05, side: left}, z: 0.5', 'along: [3, 5], depth: 0.05, side: left}, z: 0.5, size: 0.02, confirmed: [position, depth, size]');
  const unlock = (q: string, reconfirm = false) => ({ op: 'unlock', quantities: [`across:${q}`], reconfirm });

  test('a split or trim that rewrites a confirmed run is refused without unlock', () => {
    for (const cmd of [{ op: 'wall.split', wall: 's', at: 4 }, { op: 'wall.trim', wall: 's', at: 'cut', keep: 'from' }]) {
      expect(() => run([cmd], marked)).toThrow(/Hidden run across position is confirmed/);
    }
    const h = hidden(run([unlock('position', true), { op: 'wall.split', wall: 's', at: 4 }], marked));
    expect(h.across.confirmed).toEqual(['position', 'depth', 'size']);
    expect(h.across_2.confirmed).toEqual(['depth', 'size']);
    const skipped = (run([{ op: 'wall.split-joints', wall: 's' }], marked).changes[0] as any).skipped;
    expect(skipped[0].why).toContain('across:position');
  });

  test('deleting the wall or the run lists it as deleted confirmed measurements', () => {
    for (const cmd of [{ op: 'wall.delete', wall: 's' }, { op: 'hidden.delete', id: 'across' }]) {
      const c = run([cmd], marked).changes.find((x: any) => x.op === 'certainty') as any;
      expect(c.deleted).toEqual([{ id: 'across', kind: 'hidden', confirmed: ['position', 'depth', 'size'] }]);
    }
  });

  test('a change made any other way is caught too', () => {
    const before = HouseDocument.parse(marked).raw();
    for (const [from, to, q] of [['along: [3, 5]', 'along: [3, 4]', 'position'], ['depth: 0.05', 'depth: 0.06', 'depth'], ['size: 0.02', 'size: 0.03', 'size']]) {
      const r = certaintyCheck(before, HouseDocument.parse(marked.replace(from!, to!)).raw());
      expect(r.violations.map((v) => `${v.id}:${v.quantity}`)).toEqual([`across:${q}`]);
    }
  });

  test('a mirror in place swaps the side without an unlock, and a group move of its wall needs none', () => {
    const house = marked.replace('confirmed: [position, depth, size]', 'confirmed: [depth, position]').replace('      - {id: cut, from: [4, -1], to: [4, 1]}\n', '    rooms:\n      - {key: a, rects: [[0.15, 0.15, 5.85, 3.85]]}\n').replace(/    rooms:\n(.*\n)/, (m) => m);
    const r = run([{ op: 'select.mirror', ids: ['main.rooms[0]'], axis: 'x' }], house);
    expect(hidden(r).across.in_wall.side).toBe('right');
    expect(hidden(r).across.confirmed).toEqual(['depth', 'position']);
    expect(() => run([{ op: 'group.move', refs: ['s', 'e', 'n', 'w'], by: [1, 1] }], house)).not.toThrow();
  });
});

describe('building.refresh keeps confirmed runs (#654, #641)', () => {
  const HOST = makeHouse('villa');
  const SRC = makeHouse('cottage').replace('  - id: ground\n', `  - id: ground
    hidden:
      - {id: feed, kind: wire, in_wall: {wall: g-s, along: [1, 2], depth: 0.04, side: left}, size: 0.015}
      - {id: loop, kind: heating, path: [[1, 1], [2, 1]], size: 0.016}
`);
  const placed = run([{ op: 'building.import', text: SRC, file: 'parts/c.yaml', name: 'Guest', at: [40, 0] }], HOST).document.toString();
  const sure = run([
    { op: 'hidden.set', id: 'feed', in_wall: { along: [1, 3], depth: 0.06 }, size: 0.02, confirmed: ['position', 'depth', 'size'] },
    { op: 'hidden.set', id: 'loop', confirmed: ['position', 'size'] },
  ], placed).document.toString();
  const here = (text: string) => Object.fromEntries((HouseDocument.parse(text).raw() as any).floors.find((f: any) => f.building === 'Guest').hidden.map((h: any) => [h.id, h]));
  const refresh = (file: string) => run([{ op: 'building.refresh', building: 'Guest', text: file }], sure);

  test('a file that says otherwise does not replace them', () => {
    const r = refresh(SRC);
    expect(here(r.document.toString())).toEqual(here(sure));
    const c = r.changes[0] as any;
    expect(c.conflicts.map((x: any) => `${x.id}:${x.quantity}`).sort()).toEqual(['feed:depth', 'feed:position', 'feed:size']);
  });

  test('a file that deleted them does not delete them', () => {
    const r = refresh(makeHouse('cottage'));
    expect(here(r.document.toString())).toEqual(here(sure));
    expect((r.changes[0] as any).conflicts.map((x: any) => [x.id, x.removed_in_file]).sort()).toEqual([['feed', true], ['loop', true]]);
  });
});
