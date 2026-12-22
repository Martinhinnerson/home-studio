import { describe, expect, test } from 'bun:test';
import type { Wall } from '../src/core/spec.ts';
import { normalize } from '../src/core/normalize.ts';
import { faceCuts as cuts, faceSegmentAt as segmentAt, faceSegments as segments, sideNormal } from '../src/geom/face-segment.ts';
import { wallSegment } from '../src/geom/wall-graph.ts';
import { paintFace } from '../src/geom/face-paint.ts';

type Raw = Record<string, unknown>;
const walls = (raw: Raw[]): Wall[] => normalize({ house: 'T', floors: [{ id: 'ground', walls: raw }] }).floors[0].walls;
const floor = { height: 2.5, sill: 0.9, head: 2.1, door_height: 2.05 };
const faceCuts = (...args: [Wall[], number, Parameters<typeof cuts>[2]]) => cuts(...args, floor);
const faceSegments = (...args: [Wall[], number, Parameters<typeof segments>[2]]) => segments(...args, floor);
const faceSegmentAt = (...args: [Wall[], number, Parameters<typeof segmentAt>[2], number]) => segmentAt(...args, floor);
const w = (from: number[], to: number[], extra: Raw = {}): Raw => ({ from, to, ...extra });

describe('face segments', () => {
  // a 10 m wall along x, two stems below it (south) at x=3 and x=7, one above (north) at x=5
  const ws = walls([w([0, 0], [10, 0]), w([3, 0], [3, -4]), w([7, -4], [7, 0]), w([5, 0], [5, 3])]);

  test('a face with no junction is the whole face', () => {
    const one = walls([w([0, 0], [10, 0])]);
    const s = faceSegmentAt(one, 0, 's', 4);
    expect(s).toMatchObject({ a: 0, b: 10, whole: true, atStart: true, atEnd: true });
    expect(faceCuts(one, 0, 'n')).toEqual([]);
  });

  test('T-joins cut only the side the stem is on, whichever way the stem is drawn', () => {
    expect(faceCuts(ws, 0, 's')).toEqual([3, 7]);
    expect(faceCuts(ws, 0, 'n')).toEqual([5]);
    expect(faceSegmentAt(ws, 0, 's', 5)).toMatchObject({ a: 3, b: 7, whole: false, atStart: false, atEnd: false });
    expect(faceSegmentAt(ws, 0, 's', 1)).toMatchObject({ a: 0, b: 3, atStart: true, atEnd: false });
    expect(faceSegmentAt(ws, 0, 's', 9)).toMatchObject({ a: 7, b: 10, atEnd: true });
    expect(faceSegmentAt(ws, 0, 'n', 9)).toMatchObject({ a: 5, b: 10 });
    expect(faceSegments(ws, 0, 's').map((s) => [s.a, s.b])).toEqual([[0, 3], [3, 7], [7, 10]]);
  });

  test('offsets run from the wall\'s `from`, also on a reversed wall', () => {
    const rev = walls([w([10, 0], [0, 0]), w([3, 0], [3, -4])]);
    expect(faceCuts(rev, 0, 's')).toEqual([7]);
    expect(faceSegmentAt(rev, 0, 's', 2)).toMatchObject({ a: 0, b: 7 });
    // left/right names: seen from `from` (x=10) towards x=0, south is on the left
    expect(faceCuts(rev, 0, 'left')).toEqual([7]);
    expect(sideNormal(wallSegment(rev[0], 0).dir, 'left')[1]).toBeCloseTo(-1);
  });

  test('a stem drawn to the face (not the centre line) still cuts', () => {
    const f = walls([w([0, 0], [10, 0], { thickness: 0.2 }), w([4, -0.1], [4, -3])]);
    expect(faceCuts(f, 0, 's')).toEqual([4]);
    expect(faceCuts(f, 0, 'n')).toEqual([]);
  });

  test('a crossing cuts both faces', () => {
    const c = walls([w([0, 0], [10, 0]), w([6, -2], [6, 2])]);
    expect(faceCuts(c, 0, 'n')).toEqual([6]);
    expect(faceCuts(c, 0, 's')).toEqual([6]);
    expect(faceCuts(c, 1, 'e')).toEqual([2]);
  });

  test('only full-height openings cut both faces of a reversed wall alongside its junctions', () => {
    const rev = walls([w([10, 0], [0, 0], { openings: [
      { type: 'door', offset: 2, width: 1 },
      { type: 'window', offset: 4, width: 1 },
      { type: 'open', offset: 6, width: 1 },
    ] }), w([2, 0], [2, -4])]);
    expect(faceCuts(rev, 0, 's')).toEqual([6, 7, 8]);
    expect(faceCuts(rev, 0, 'n')).toEqual([6, 7]);
    expect(faceSegmentAt(rev, 0, 'n', 1)).toMatchObject({ a: 0, b: 6 });
    expect(faceSegmentAt(rev, 0, 'n', 2.5)).toMatchObject({ a: 0, b: 6 });
    expect(faceSegmentAt(rev, 0, 'n', 6.5)).toBeUndefined();
    expect(faceSegmentAt(rev, 0, 'n', 7.5)).toMatchObject({ a: 7, b: 10 });
  });

  test('resolved heights distinguish full-height cuts from lintels and sills', () => {
    const openings = walls([w([0, 0], [10, 0], { openings: [
      { type: 'door', offset: 1, width: 1 },
      { type: 'window', offset: 3, width: 1, sill: 0, head: 2.5 },
      { type: 'window', offset: 5, width: 1, sill: 0.01, head: 2.5 },
      { type: 'open', shape: 'round', offset: 7, width: 1, sill: 0, head: 2.5 },
    ] })]);
    expect(faceCuts(openings, 0, 'n')).toEqual([3, 4]);
    expect(cuts(openings, 0, 'n', { ...floor, head: 2.5 })).toEqual([1, 2, 3, 4]);
  });

  test('opening edges on an angled wall are already local offsets', () => {
    const angled = walls([w([12, 14], [6, 6], { openings: [{ type: 'open', offset: 3, width: 2 }] })]);
    expect(faceCuts(angled, 0, 'left')).toEqual([3, 5]);
    expect(faceCuts(angled, 0, 'right')).toEqual([3, 5]);
  });

  test('corners at the wall\'s ends do not cut', () => {
    const room = walls([w([0, 0], [4, 0]), w([4, 0], [4, 3]), w([4, 3], [0, 3]), w([0, 3], [0, 0])]);
    for (let i = 0; i < 4; i++) for (const side of ['n', 's', 'e', 'w'] as const) {
      if ((i % 2 === 0) !== (side === 'n' || side === 's')) continue;
      expect(faceCuts(room, i, side)).toEqual([]);
    }
  });

  test('angled walls: host at an angle and an angled stem', () => {
    // host from (0,0) to (6,8): 10 m long; a stem from its midpoint (3,4) out to the right (south-east)
    const a = walls([w([0, 0], [6, 8]), w([3, 4], [7, 1])]);
    expect(faceCuts(a, 0, 'right')).toEqual([5]);
    expect(faceCuts(a, 0, 'left')).toEqual([]);
    // a straight host, an angled stem meeting it at x=4
    const b = walls([w([0, 0], [10, 0]), w([2, 3], [4, 0])]);
    expect(faceCuts(b, 0, 'n')).toEqual([4]);
    expect(faceCuts(b, 0, 's')).toEqual([]);
  });
});

describe('painting a face segment', () => {
  const seg = (a: number, b: number, length = 10) => ({ a, b, length, whole: a <= 0 && b >= length });

  test('the whole face sets the face as before', () => {
    expect(paintFace(undefined, seg(0, 10), 'red')).toBe('red');
    const tiled = ['blue', { material: 'tiles', z: [0, 1] }];
    expect(paintFace(tiled, seg(0, 10), 'red', true)).toEqual(['red', tiled[1]]);
    expect(paintFace(['blue', { material: 'tiles', z: [0, 1] }], seg(0, 10), 'red')).toBe('red');
  });

  test('a middle segment is a full-height band over the face', () => {
    expect(paintFace(undefined, seg(3, 7), 'red')).toEqual([{ material: 'red', offset: 3, width: 4 }]);
    expect(paintFace('white', seg(3, 7), 'red')).toEqual(['white', { material: 'red', offset: 3, width: 4 }]);
  });

  test('a segment at an end runs to that end (offset alone / width alone)', () => {
    expect(paintFace('white', seg(0, 3), 'red')).toEqual(['white', { material: 'red', width: 3 }]);
    expect(paintFace('white', seg(7, 10), 'red')).toEqual(['white', { material: 'red', offset: 7 }]);
  });

  test('repainting the same segment replaces its band', () => {
    const v1 = paintFace('white', seg(3, 7), 'red');
    expect(paintFace(v1, seg(3, 7), 'green')).toEqual(['white', { material: 'green', offset: 3, width: 4 }]);
  });

  test('bands of different segments sit side by side, in order, and merge when equal', () => {
    let v = paintFace('white', seg(7, 10), 'red');
    v = paintFace(v, seg(3, 7), 'green');
    expect(v).toEqual(['white', { material: 'green', offset: 3, width: 4 }, { material: 'red', offset: 7 }]);
    v = paintFace(v, seg(3, 7), 'red');
    expect(v).toEqual(['white', { material: 'red', offset: 3 }]);
    // painting back to the face's own material drops the band
    expect(paintFace(v, seg(3, 10), 'white')).toBe('white');
    // every segment the same: the face's own finish
    v = paintFace('white', seg(0, 3), 'red');
    v = paintFace(v, seg(3, 7), 'red');
    expect(paintFace(v, seg(7, 10), 'red')).toBe('red');
  });

  test('tiles and other banded heights stay over the paint', () => {
    const v = paintFace(['white', { material: 'tiles', z: [0, 1.2], offset: 1, width: 2 }], seg(0, 5), 'red');
    expect(v).toEqual(['white', { material: 'red', width: 5 }, { material: 'tiles', z: [0, 1.2], offset: 1, width: 2 }]);
  });

  test('a partly covered band is clipped, not stacked', () => {
    const v = paintFace(['white', { material: 'red', offset: 2, width: 6 }], seg(5, 10), 'green');
    expect(v).toEqual(['white', { material: 'red', offset: 2, width: 3 }, { material: 'green', offset: 5 }]);
  });
});

describe('the format', () => {
  test('a band with `width` alone runs from the wall\'s start (like `offset` alone runs to its end)', () => {
    const [a] = walls([w([0, 0], [10, 0], { outer: true, finish: { s: ['white', { material: 'red', width: 3 }, { material: 'blue', offset: 7 }] } })]);
    expect(a.bands?.s).toEqual([{ material: 'red', b: 3 }, { material: 'blue', a: 7 }]);
    const [r] = walls([w([10, 0], [0, 0], { finish: { s: [{ material: 'red', width: 3 }] } })]);
    expect(r.bands?.s).toEqual([{ material: 'red', a: 7 }]);
  });
});
