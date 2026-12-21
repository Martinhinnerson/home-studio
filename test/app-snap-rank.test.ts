import { describe, expect, test } from 'bun:test';
import {
  bestSnap, buildSnapContext, footprintCorners, nearestGridNode, snapCandidates, wallLinesFromWalls,
  type P, type SnapContext, type WallLine,
} from '../src/app/snap.ts';

const wl = (src: string, from: P, to: P, thickness = 0.2): WallLine => ({ src, index: 0, from, to, thickness, outer: false });
const kinds = (c: { kind: string }[]) => c.map((x) => x.kind);

describe('snapCandidates: walls', () => {
  const ctx = buildSnapContext({ walls: [wl('w0', [0, 0], [4, 0]), wl('w1', [4, 0], [4, 3])] });
  test('wall end and shared corner', () => {
    const c = snapCandidates([3.97, 0.02], ctx, { tolerance: 0.1 });
    expect(c[0]).toMatchObject({ kind: 'endpoint', point: [4, 0] });
    expect(c.filter((x) => x.kind === 'endpoint').map((x) => x.target)).toEqual(['w0', 'w1']); // tie: by target id
    expect(c[0].distance).toBeCloseTo(Math.hypot(0.03, 0.02), 9);
    expect(c.some((x) => x.kind === 'intersection')).toBe(false); // an L corner is only an endpoint
  });
  test('midpoint, then centre-less wall faces', () => {
    const c = snapCandidates([2.02, 0.06], ctx, { tolerance: 0.1 });
    expect(c[0]).toMatchObject({ kind: 'midpoint', target: 'w0', point: [2, 0] });
    const faces = c.filter((x) => x.kind === 'on-wall-face');
    expect(faces).toHaveLength(1);
    expect(faces[0]).toMatchObject({ detail: 'left', point: [2.02, 0.1] });
    expect(faces[0].distance).toBeCloseTo(0.04, 9);
  });
  test('both faces and negative coordinates', () => {
    const neg = buildSnapContext({ walls: [wl('n', [-6, -2], [-2, -2], 0.3)] });
    const c = snapCandidates([-3.5, -2.0], neg, { tolerance: 0.2, enabled: { grid: false } });
    expect(c.filter((x) => x.kind === 'on-wall-face').map((x) => [x.detail, x.point])).toEqual([['left', [-3.5, -1.85]], ['right', [-3.5, -2.15]]]);
    expect(bestSnap([-6.01, -2.01], neg, { tolerance: 0.1 })).toMatchObject({ kind: 'endpoint', point: [-6, -2] });
  });
  test('T foot is an intersection at the host', () => {
    const t = buildSnapContext({ walls: [wl('host', [0, 0], [6, 0]), wl('stem', [3, 0], [3, 4])] });
    expect(t.intersections).toEqual([{ target: 'host|stem', point: [3, 0] }]);
    const c = snapCandidates([3.02, 0.03], t, { tolerance: 0.1 });
    expect(c[0]).toMatchObject({ kind: 'endpoint', target: 'stem', detail: 'from' }); // the stem's own end outranks
    const noEnd = snapCandidates([3.02, 0.03], t, { tolerance: 0.1, enabled: { endpoint: false } });
    expect(noEnd[0]).toMatchObject({ kind: 'intersection', target: 'host|stem', point: [3, 0] });
  });
  test('crossing', () => {
    const x = buildSnapContext({ walls: [wl('a', [0, 0], [4, 4]), wl('b', [0, 4], [4, 0])] });
    expect(x.intersections).toEqual([{ target: 'a|b', point: [2, 2] }]);
    expect(bestSnap([2.05, 1.97], x, { tolerance: 0.1 })).toMatchObject({ kind: 'intersection', point: [2, 2] });
    expect(bestSnap([3, 2], x, { tolerance: 0.1, enabled: { grid: false } })).toBeNull();
  });
  test('parallel and near-miss walls make no intersection', () => {
    const x = buildSnapContext({ walls: [wl('a', [0, 0], [4, 0]), wl('b', [0, 1], [4, 1]), wl('c', [2, 0.5], [2, 3])] });
    expect(x.intersections).toEqual([{ target: 'b|c', point: [2, 1] }]);
  });
  test('perpendicular needs the anchor', () => {
    const a = buildSnapContext({ walls: [wl('w', [0, 0], [10, 0])] });
    expect(snapCandidates([6.03, 0.5], a, { tolerance: 0.1, enabled: { grid: false } })).toEqual([]);
    const c = snapCandidates([6.03, 0.02], a, { tolerance: 0.1, anchor: [6, 5], enabled: { 'on-wall-face': false, 'on-wall-line': false, grid: false } });
    expect(c.map((x) => [x.kind, x.point])).toEqual([['perpendicular', [6, 0]]]);
    // the anchor on the wall itself has no perpendicular
    expect(kinds(snapCandidates([6, 0], a, { tolerance: 0.1, anchor: [3, 0] }))).not.toContain('perpendicular');
  });
  test('extension beyond an end only', () => {
    const a = buildSnapContext({ walls: [wl('w', [0, 0], [4, 0])] });
    const c = snapCandidates([7, 0.04], a, { tolerance: 0.1, enabled: { grid: false } });
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: 'extension', detail: 'to', point: [7, 0] });
    expect(snapCandidates([-2.5, -0.05], a, { tolerance: 0.1 }).find((x) => x.kind === 'extension')).toMatchObject({ detail: 'from', point: [-2.5, 0] });
  });
  test('zero-length walls are ignored', () => {
    const z = buildSnapContext({ walls: [wl('z', [1, 1], [1, 1]), wl('tiny', [2, 2], [2, 2.00001]), wl('ok', [0, 0], [2, 0])] });
    expect(z.walls.map((w) => w.src)).toEqual(['ok']);
    expect(snapCandidates([1, 1], z, { tolerance: 0.2 }).some((x) => x.target === 'z')).toBe(false);
    const raw: SnapContext = { ...z, walls: [wl('z', [1, 1], [1, 1])] };
    expect(snapCandidates([1, 1], raw, { tolerance: 0.2, enabled: { grid: false } })).toEqual([]);
  });
  test('exclude leaves out a dragged wall', () => {
    const c = snapCandidates([4, 0], ctx, { tolerance: 0.1, exclude: ['w1'], enabled: { grid: false } });
    expect(new Set(c.map((x) => x.target))).toEqual(new Set(['w0']));
  });
  test('wallLinesFromWalls reads the normalized walls', () => {
    const lines = wallLinesFromWalls([
      { rect: [0, -0.1, 4, 0.1], horiz: true, ops: [], outer: true, material: 'm', line: [[0, 0], [4, 0], 0.2], src: 'g.walls[0]' },
      { rect: [1, 1, 1.2, 1], horiz: false, ops: [], outer: false, material: 'm', line: [[1, 1], [1, 1], 0.2], src: 'g.walls[1]' },
    ] as never);
    expect(lines).toEqual([{ src: 'g.walls[0]', index: 0, from: [0, 0], to: [4, 0], thickness: 0.2, outer: true }]);
  });
});

describe('snapCandidates: rooms and items', () => {
  const room = { id: 'hall', points: [[0, 0], [4, 0], [4, 2], [0, 2], [0, 0]] as P[] }; // repeated closing point
  test('room corners, side midpoints and centre', () => {
    const c = buildSnapContext({ rooms: [room] });
    expect(bestSnap([3.98, 2.03], c, { tolerance: 0.1 })).toMatchObject({ target: 'hall', kind: 'endpoint', detail: 'corner2', point: [4, 2] });
    expect(bestSnap([2.01, -0.02], c, { tolerance: 0.1 })).toMatchObject({ kind: 'midpoint', detail: 'side0', point: [2, 0] });
    expect(bestSnap([2.03, 1.02], c, { tolerance: 0.1 })).toMatchObject({ kind: 'centre', point: [2, 1] });
  });
  test('an L room centroid', () => {
    const l = buildSnapContext({ rooms: [{ id: 'l', points: [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]] }] });
    const c = bestSnap([0.83, 0.83], l, { tolerance: 0.05, enabled: { grid: false } })!;
    expect(c.kind).toBe('centre');
    expect(c.point[0]).toBeCloseTo(5 / 6, 9);
  });
  test('rotated footprint', () => {
    const it = { id: 'sofa', at: [-3, -1] as P, size: [2, 1] as [number, number], rot: 90 };
    expect(footprintCorners(it)).toEqual([[-2.5, -2], [-2.5, 0], [-3.5, 0], [-3.5, -2]]);
    const c = buildSnapContext({ items: [it] });
    expect(bestSnap([-3.48, 0.02], c, { tolerance: 0.1 })).toMatchObject({ target: 'sofa', kind: 'endpoint', detail: 'corner2', point: [-3.5, 0] });
    expect(bestSnap([-2.5, -1.02], c, { tolerance: 0.1 })).toMatchObject({ kind: 'midpoint', detail: 'side0', point: [-2.5, -1] });
    expect(bestSnap([-3.02, -1.0], c, { tolerance: 0.1 })).toMatchObject({ kind: 'centre', point: [-3, -1] });
    // the unrotated corner place is empty now
    expect(bestSnap([-2, -0.5], c, { tolerance: 0.1, enabled: { grid: false } })).toBeNull();
  });
  test('an item with no size only offers its centre', () => {
    const c = buildSnapContext({ items: [{ id: 'dot', at: [1, 1], size: [0, 0] }] });
    expect(snapCandidates([1, 1], c, { tolerance: 0.1, enabled: { grid: false } }).map((x) => x.kind)).toEqual(['centre']);
  });
});

describe('grid', () => {
  test('offset origin and negative coordinates', () => {
    expect(nearestGridNode([1.12, -0.41], 0.25, [0.1, 0.05])).toEqual([1.1, -0.45]);
    expect(nearestGridNode([-1.3, -2.6], 0.5)).toEqual([-1.5, -2.5]);
    expect(nearestGridNode([-0.1, 0.1], 0.5)).toEqual([0, 0]);
    const c = buildSnapContext({ grid: 0.5, gridOrigin: [0.25, 0.25] });
    expect(bestSnap([1.3, 0.8], c, { tolerance: 0.05 })).toMatchObject({ kind: 'grid', target: 'grid', point: [1.25, 0.75] });
  });
  test('grid is the fallback even beyond the tolerance, and can be switched off', () => {
    const c = buildSnapContext({ walls: [wl('w', [0, 0], [4, 0])], grid: 1 });
    const near = snapCandidates([1.4, 0.45], c, { tolerance: 0.1 });
    expect(near.map((x) => x.kind)).toEqual(['grid']);
    expect(snapCandidates([1.4, 0.45], c, { tolerance: 0.1, enabled: { grid: false } })).toEqual([]);
    // geometry outranks a nearer grid node
    expect(kinds(snapCandidates([2.03, 0.04], c, { tolerance: 0.1 }))).toEqual(['midpoint', 'on-wall-line', 'on-wall-face', 'grid']);
    expect(snapCandidates([1, 1], buildSnapContext({ grid: 0 }), { tolerance: 1 })).toEqual([]);
  });
});

describe('ranking, ties, hysteresis', () => {
  test('kind beats distance, then distance, then target id', () => {
    const c = buildSnapContext({ walls: [wl('a', [0, 0], [4, 0]), wl('b', [0, 0.1], [4, 0.1], 0.02)] });
    const r = snapCandidates([0.02, 0.0], c, { tolerance: 0.2, enabled: { grid: false } });
    expect(r[0]).toMatchObject({ kind: 'endpoint', target: 'a', detail: 'from' }); // nearer end first
    expect(r[1]).toMatchObject({ kind: 'endpoint', target: 'b' });
  });
  test('exact tie goes by target, then detail; order never depends on input order', () => {
    const a = wl('a', [0, 0], [2, 0]), b = wl('b', [2, 0], [2, 2]);
    const p: P = [2, 0];
    const one = snapCandidates(p, buildSnapContext({ walls: [a, b] }), { tolerance: 0.1 });
    const two = snapCandidates(p, buildSnapContext({ walls: [b, a] }), { tolerance: 0.1 });
    expect(two).toEqual(one);
    expect(one.slice(0, 2).map((x) => [x.target, x.detail])).toEqual([['a', 'to'], ['b', 'from']]);
    // two corners equally far: lower id, then lower detail
    const eq = buildSnapContext({ walls: [wl('m', [0, 0], [1, 0]), wl('m2', [0.2, 0], [3, 0])] });
    const e = snapCandidates([0.1, 0], eq, { tolerance: 0.5, enabled: { grid: false } });
    expect(e.slice(0, 2).map((x) => [x.target, x.detail])).toEqual([['m', 'from'], ['m2', 'from']]);
  });
  test('repeated calls are identical', () => {
    const c = buildSnapContext({ walls: [wl('a', [0, 0], [4, 0]), wl('b', [2, -2], [2, 2])], grid: 0.1 });
    expect(snapCandidates([2.01, 0.01], c, { tolerance: 0.1 })).toEqual(snapCandidates([2.01, 0.01], c, { tolerance: 0.1 }));
  });
  // two vertical-ish corners at x=0 and x=0.2; the pointer moves across the middle
  const ctx = buildSnapContext({ walls: [wl('l', [0, 0], [0, 3]), wl('r', [0.2, 0], [0.2, 3])] });
  const opts = { tolerance: 0.15, enabled: { 'on-wall-face': false, extension: false, midpoint: false, grid: false } } as const;
  test('without a previous choice the nearer wins', () => {
    expect(bestSnap([0.109, 0], ctx, opts)).toMatchObject({ target: 'r' });
    expect(bestSnap([0.091, 0], ctx, opts)).toMatchObject({ target: 'l' });
  });
  test('the previous winner keeps a near tie', () => {
    const prevL = { target: 'l', kind: 'endpoint', detail: 'from' } as const;
    const prevR = { target: 'r', kind: 'endpoint', detail: 'from' } as const;
    expect(bestSnap([0.109, 0], ctx, { ...opts, previous: prevL, hysteresis: 0.02 })).toMatchObject({ target: 'l' });
    expect(bestSnap([0.091, 0], ctx, { ...opts, previous: prevR, hysteresis: 0.02 })).toMatchObject({ target: 'r' });
    // far from the tie the new nearest wins anyway
    expect(bestSnap([0.19, 0], ctx, { ...opts, previous: prevL, hysteresis: 0.02 })).toMatchObject({ target: 'r' });
  });
  test('the previous candidate stays valid just past the tolerance', () => {
    const c = buildSnapContext({ walls: [wl('w', [0, 0], [4, 0])] });
    const base = { tolerance: 0.1, hysteresis: 0.03, enabled: { grid: false, 'on-wall-face': false, midpoint: false, extension: false } } as const;
    expect(bestSnap([-0.12, 0], c, base)).toBeNull();
    expect(bestSnap([-0.12, 0], c, { ...base, previous: { target: 'w', kind: 'endpoint', detail: 'from' } })).toMatchObject({ target: 'w' });
    expect(bestSnap([-0.14, 0], c, { ...base, previous: { target: 'w', kind: 'endpoint', detail: 'from' } })).toBeNull();
  });
  test('a better kind still beats the previous one', () => {
    const c = buildSnapContext({ walls: [wl('w', [0, 0], [4, 0])] });
    const r = bestSnap([0.02, 0.0], c, { tolerance: 0.1, previous: { target: 'w', kind: 'on-wall-face', detail: 'left' } });
    expect(r).toMatchObject({ kind: 'endpoint' });
  });
});
