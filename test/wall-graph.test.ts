import { describe, expect, test } from 'bun:test';
import type { Wall } from '../src/core/spec.ts';
import { normalize } from '../src/core/normalize.ts';
import { analyzeWalls, wallSegment } from '../src/geom/wall-graph.ts';

type Raw = Record<string, unknown>;
/** Normalized walls of a raw wall list, the way the builder sees them. */
const walls = (raw: Raw[]): Wall[] => normalize({ house: 'T', floors: [{ id: 'ground', walls: raw }] }).floors[0].walls;
const w = (from: number[], to: number[], extra: Raw = {}): Raw => ({ from, to, ...extra });
const room = (x0: number, y0: number, x1: number, y1: number): Raw[] => [w([x0, y0], [x1, y0]), w([x1, y0], [x1, y1]), w([x1, y1], [x0, y1]), w([x0, y1], [x0, y0])];
const codes = (g: ReturnType<typeof analyzeWalls>) => g.diagnostics.map((d) => d.code).sort();

describe('segments', () => {
  test('straight walls use the real end points, not the extended rectangle', () => {
    const [a] = walls([w([1, 2], [4, 2], { outer: true })]);
    const s = wallSegment(a, 0);
    expect(s.a).toEqual([1, 2]); expect(s.b).toEqual([4, 2]);
    expect(s.length).toBe(3); expect(s.thickness).toBe(0.3); expect(s.ext).toEqual([0.15, 0.15]);
    expect(s.id).toBe('ground.walls[0]');
  });
  test('reversed and vertical walls keep their direction', () => {
    const [a] = walls([w([2, 5], [2, 1])]);
    const s = wallSegment(a, 0);
    expect(s.a).toEqual([2, 5]); expect(s.dir[1]).toBeCloseTo(-1);
  });
  test('angled walls', () => {
    const [a] = walls([w([0, 0], [3, 4])]);
    const s = wallSegment(a, 0);
    expect(s.angled).toBe(true);
    expect(s.b[0]).toBeCloseTo(3, 3); expect(s.b[1]).toBeCloseTo(4, 3); expect(s.length).toBeCloseTo(5, 3);
  });
  test('a hand-made wall without line falls back to its rectangle', () => {
    const s = wallSegment({ rect: [0, 0, 4, 0.2], horiz: true, ops: [], outer: false, material: 'wall', src: 'x' }, 3);
    expect(s.a).toEqual([0, 0.1]); expect(s.b).toEqual([4, 0.1]); expect(s.thickness).toBeCloseTo(0.2); expect(s.index).toBe(3);
  });
});

describe('closed room', () => {
  const g = analyzeWalls(walls(room(0, 0, 4, 3)));
  test('four corners, one component, nothing to report', () => {
    expect(g.nodes.length).toBe(4);
    expect(g.ends.flat().every((e) => e.kind === 'corner')).toBe(true);
    expect(g.components).toEqual([[0, 1, 2, 3]]);
    expect(g.diagnostics).toEqual([]);
    expect(g.neighbours(0)).toEqual([1, 3]);
  });
  test('corner ends name the other wall', () => {
    expect(g.ends[0][1].joins.map((j) => j.index)).toEqual([1]);
    expect(g.ends[0][1].joins[0].id).toBe('ground.walls[1]');
  });
});

describe('junctions', () => {
  test('T: a stem ends on the body of a through wall', () => {
    const g = analyzeWalls(walls([w([0, 0], [6, 0]), w([3, 0], [3, 4])]));
    expect(g.ends[1][0].kind).toBe('t');
    expect(g.ends[1][0].hosts.map((h) => h.index)).toEqual([0]);
    expect(g.ends[1][1].kind).toBe('free');
    expect(g.tJunctions).toHaveLength(1);
    expect(g.tJunctions[0]).toMatchObject({ stem: { index: 1 }, host: { index: 0 }, hostOffset: 3 });
    expect(g.components).toEqual([[0, 1]]);
    expect(codes(g)).toEqual(['free-end', 'free-end', 'free-end', 't-junction']);
  });
  test('T at a reversed host: offset is measured from the host\'s own from end', () => {
    const g = analyzeWalls(walls([w([6, 0], [0, 0]), w([2, 0], [2, 4])]));
    expect(g.tJunctions[0].hostOffset).toBe(4);
  });
  test('three ends at a point make a junction', () => {
    const g = analyzeWalls(walls([w([0, 0], [2, 0]), w([2, 0], [4, 0]), w([2, 0], [2, 3])]));
    expect(g.ends[0][1].kind).toBe('junction');
    expect(g.ends[2][0].kind).toBe('junction');
    expect(g.nodes.find((n) => n.ends.length === 3)).toBeTruthy();
  });
  test('end on a wall\'s end plus a body is a junction', () => {
    const g = analyzeWalls(walls([w([0, 0], [4, 0]), w([2, -1], [2, 1]), w([2, 1], [5, 1])]));
    expect(g.ends[1][1].kind).toBe('corner');
    expect(g.crossings).toHaveLength(1);
  });
  test('ends within the tolerance join, beyond it do not', () => {
    const j = analyzeWalls(walls([w([0, 0], [2, 0]), w([2.005, 0], [2.005, 3])]));
    expect(j.ends[0][1].kind).toBe('corner');
    expect(j.nearMisses).toEqual([]);
    const k = analyzeWalls(walls([w([0, 0], [2, 0]), w([2.05, 0], [2.05, 3])]));
    expect(k.ends[0][1].kind).toBe('free');
    const k2 = analyzeWalls(walls([w([0, 0], [2, 0]), w([2.05, 0], [2.05, 3])]), { tolerance: 0.06 });
    expect(k2.ends[0][1].kind).toBe('corner');
  });
});

describe('crossings', () => {
  test('two walls through each other', () => {
    const g = analyzeWalls(walls([w([0, 0], [4, 0]), w([2, -2], [2, 2])]));
    expect(g.crossings).toHaveLength(1);
    expect(g.crossings[0].at).toEqual([2, 0]);
    expect(g.crossings[0].walls.map((r) => r.index)).toEqual([0, 1]);
    expect(g.components).toEqual([[0, 1]]);
    expect(g.diagnostics.find((d) => d.code === 'crossing')!.walls.map((r) => r.index)).toEqual([0, 1]);
  });
  test('angled wall across a straight one', () => {
    const g = analyzeWalls(walls([w([0, 0], [6, 0]), w([1, -1], [4, 2])]));
    expect(g.crossings).toHaveLength(1);
    expect(g.crossings[0].at[0]).toBeCloseTo(2, 3);
  });
  test('a T or corner is not a crossing', () => {
    expect(analyzeWalls(walls([w([0, 0], [4, 0]), w([2, 0], [2, 2])])).crossings).toEqual([]);
    expect(analyzeWalls(walls(room(0, 0, 2, 2))).crossings).toEqual([]);
  });
  test('parallel walls never cross', () => {
    expect(analyzeWalls(walls([w([0, 0], [4, 0]), w([0, 1], [4, 1])])).crossings).toEqual([]);
  });
});

describe('duplicates and overlaps', () => {
  test('exact duplicate, also reversed', () => {
    const g = analyzeWalls(walls([w([0, 0], [4, 0]), w([4, 0], [0, 0]), w([0, 0], [4, 0], { thickness: 0.2 })]));
    expect(g.duplicates.map((d) => [d.walls[0].index, d.walls[1].index, d.sameThickness])).toEqual([[0, 1, true], [0, 2, false], [1, 2, false]]);
    expect(g.overlaps).toEqual([]);
    expect(g.diagnostics.filter((d) => d.code === 'duplicate').every((d) => d.severity === 'error')).toBe(true);
  });
  test('partial collinear overlap', () => {
    const g = analyzeWalls(walls([w([0, 0], [4, 0]), w([3, 0], [6, 0])]));
    expect(g.overlaps).toHaveLength(1);
    expect(g.overlaps[0].length).toBeCloseTo(1);
    expect(g.overlaps[0].from).toEqual([3, 0]); expect(g.overlaps[0].to).toEqual([4, 0]);
    expect(g.duplicates).toEqual([]);
  });
  test('a shorter wall inside a longer one overlaps over its whole length', () => {
    const g = analyzeWalls(walls([w([0, 0], [10, 0]), w([6, 0], [3, 0])]));
    expect(g.overlaps[0].length).toBeCloseTo(3);
  });
  test('walls end to end on a line are neighbours, not overlaps', () => {
    const g = analyzeWalls(walls([w([0, 0], [2, 0]), w([2, 0], [5, 0])]));
    expect(g.overlaps).toEqual([]);
    expect(g.ends[0][1].kind).toBe('corner');
  });
  test('parallel walls a wall-thickness apart do not overlap', () => {
    expect(analyzeWalls(walls([w([0, 0], [4, 0]), w([0, 0.12], [4, 0.12])])).overlaps).toEqual([]);
  });
  test('zero-length wall is reported by index and id', () => {
    const g = analyzeWalls(walls([w([0, 0], [4, 0]), w([2, 2], [2, 2])]));
    expect(g.zeroLength).toEqual([{ index: 1, id: 'ground.walls[1]' }]);
    expect(codes(g)).toContain('zero-length');
  });
});

describe('near misses', () => {
  test('a free end just short of a wall body', () => {
    const g = analyzeWalls(walls([w([0, 0], [6, 0]), w([3, 0.1], [3, 4])]));
    expect(g.nearMisses).toHaveLength(1);
    expect(g.nearMisses[0]).toMatchObject({ wall: { index: 1 }, end: 'from', target: { index: 0 }, targetKind: 'body' });
    expect(g.nearMisses[0].distance).toBeCloseTo(0.1);
    expect(g.nearMisses[0].targetAt).toEqual([3, 0]);
    const d = g.diagnostics.find((x) => x.code === 'near-miss')!;
    expect(d.walls.map((r) => r.index)).toEqual([1, 0]);
    expect(d.severity).toBe('warning');
  });
  test('a free end just short of another end', () => {
    const g = analyzeWalls(walls([w([0, 0], [2, 0]), w([2.08, 0.05], [2.08, 3])]));
    expect(g.nearMisses[0].targetKind).toBe('end');
    expect(g.nearMisses[0].distance).toBeCloseTo(Math.hypot(0.08, 0.05), 3);
  });
  test('beyond the near-miss distance is only a free end', () => {
    const g = analyzeWalls(walls([w([0, 0], [6, 0]), w([3, 0.5], [3, 4])]));
    expect(g.nearMisses).toEqual([]);
    expect(codes(g).filter((c) => c === 'free-end')).toHaveLength(4);
    expect(analyzeWalls(walls([w([0, 0], [6, 0]), w([3, 0.5], [3, 4])]), { nearMiss: 0.6 }).nearMisses).toHaveLength(1);
  });
  test('closed corners report nothing', () => {
    expect(analyzeWalls(walls(room(0, 0, 4, 3))).nearMisses).toEqual([]);
  });
});

describe('openings', () => {
  test('door and window gaps never break connectivity', () => {
    const raw = room(0, 0, 4, 3);
    raw[0] = w([0, 0], [4, 0], { openings: [{ type: 'door', offset: 0.1, width: 3.8 }] });
    raw[1] = w([4, 0], [4, 3], { openings: [{ type: 'open', offset: 0.2, width: 2.6 }, { type: 'window', offset: 1, width: 0.5 }] });
    const g = analyzeWalls(walls(raw));
    expect(g.components).toEqual([[0, 1, 2, 3]]);
    expect(g.diagnostics).toEqual([]);
    expect(g.ends.flat().every((e) => e.kind === 'corner')).toBe(true);
  });
  test('walls are only reported, never changed', () => {
    const ws = walls([...room(0, 0, 4, 3), w([0, 0], [4, 0])]);
    const before = JSON.stringify(ws);
    analyzeWalls(ws);
    expect(JSON.stringify(ws)).toBe(before);
  });
});

describe('components and a floor plan', () => {
  test('separate buildings are separate components', () => {
    const g = analyzeWalls(walls([...room(0, 0, 4, 3), ...room(10, 0, 12, 2)]));
    expect(g.components).toEqual([[0, 1, 2, 3], [4, 5, 6, 7]]);
  });
  test('an empty floor', () => {
    const g = analyzeWalls([]);
    expect(g.components).toEqual([]); expect(g.diagnostics).toEqual([]);
  });
  test('house with a partition: T junctions only, no errors', () => {
    const g = analyzeWalls(walls([...room(0, 0, 6, 4).map((r) => ({ ...r, outer: true })), w([3, 0], [3, 4])]));
    expect(g.tJunctions).toHaveLength(2);
    expect(g.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
    expect(g.components).toEqual([[0, 1, 2, 3, 4]]);
  });
});
