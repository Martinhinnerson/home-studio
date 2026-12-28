import { describe, expect, test } from 'bun:test';
import {
  centreOf, dragHandle, parseDraft, parseOffset, pickHandle, removeVertex, roomShape, segmentProblem, shapeArea,
  shapeCommand, shapeHandles, type RoomShape,
} from '../src/app/tool-logic.ts';
import { dryRun } from '../src/app/tool-dry.ts';
import { HouseDocument } from '../src/core/document.ts';

const close = (p: number[] | undefined, q: number[]) => {
  expect(p).toBeDefined();
  p!.forEach((v, i) => expect(v).toBeCloseTo(q[i], 6));
};

describe('parseDraft (G07)', () => {
  test('a bare length runs toward the pointer', () => {
    const d = parseDraft('3.5', [1, 1], [1, 9]);
    expect(d.ok).toBe(true);
    if (d.ok) { close(d.p, [1, 4.5]); expect(d.length).toBeCloseTo(3.5); expect(d.angle).toBeCloseTo(90); }
  });
  test('units and a decimal comma', () => {
    const d = parseDraft('150 cm', [0, 0], [5, 0]);
    expect(d.ok && d.p).toEqual([1.5, 0]);
    const c = parseDraft('2,5', [0, 0], [-1, 0]);
    expect(c.ok && c.p).toEqual([-2.5, 0]);
  });
  test('length and angle (degrees counter-clockwise from east) ignore the pointer', () => {
    for (const text of ['4 < 90', '4<90', '4@90', '4 90', '4 90°', '400cm 90']) {
      const d = parseDraft(text, [1, 1], [9, 9]);
      expect(d.ok).toBe(true);
      if (d.ok) close(d.p, [1, 5]);
    }
    const back = parseDraft('6 180', [6, 0], null);
    expect(back.ok && back.p).toEqual([0, 0]);
  });
  test('x and y distances', () => {
    expect(parseDraft('x 2', [1, 1], null)).toMatchObject({ ok: true, p: [3, 1] });
    expect(parseDraft('y -1.5', [1, 1], null)).toMatchObject({ ok: true, p: [1, -0.5] });
    expect(parseDraft('x 3 y 4', [0, 0], null)).toMatchObject({ ok: true, p: [3, 4], length: 5 });
    expect(parseDraft('x=30cm y=-40 cm', [0, 0], null)).toMatchObject({ ok: true, p: [0.3, -0.4] });
  });
  test('refuses what it cannot read', () => {
    expect(parseDraft('', [0, 0], [1, 0]).ok).toBe(false);
    expect(parseDraft('3', [0, 0], null)).toMatchObject({ ok: false });
    expect(parseDraft('3', [0, 0], [0, 0])).toMatchObject({ ok: false });
    expect(parseDraft('0', [1, 1], null)).toMatchObject({ ok: true, p: [1, 1], length: 0 });
    expect(parseDraft('-3', [0, 0], [1, 0])).toMatchObject({ ok: false });
    expect(parseDraft('abc', [0, 0], [1, 0])).toMatchObject({ ok: false });
    expect(parseDraft('3 4 5', [0, 0], [1, 0])).toMatchObject({ ok: false });
    expect(parseDraft('150', [0, 0], [1, 0])).toMatchObject({ ok: false });   // ambiguous unit
    expect(parseDraft('x 1 x 2', [0, 0], null)).toMatchObject({ ok: false });
  });
});

describe('segmentProblem (W02)', () => {
  const walls = [{ from: [0, 0] as [number, number], to: [4, 0] as [number, number] }];
  test('zero length and duplicates (either way round)', () => {
    expect(segmentProblem([1, 1], [1, 1.004], walls)).toMatch(/zero length/);
    expect(segmentProblem([0, 0], [4, 0], walls)).toMatch(/already a wall/);
    expect(segmentProblem([4, 0], [0, 0], walls)).toMatch(/already a wall/);
    expect(segmentProblem([0, 0], [4, 1], walls)).toBeNull();
  });
});

describe('parseOffset (W04)', () => {
  test('from start, end or centre', () => {
    expect(parseOffset('1.2')).toEqual({ ok: true, at: { from_start: 1.2 } });
    expect(parseOffset('s 30 cm')).toEqual({ ok: true, at: { from_start: 0.3 } });
    expect(parseOffset('e 0,8')).toEqual({ ok: true, at: { from_end: 0.8 } });
    expect(parseOffset('end 1')).toEqual({ ok: true, at: { from_end: 1 } });
    expect(parseOffset('c 2.4')).toEqual({ ok: true, at: { centre: 2.4 } });
    expect(parseOffset('0.8 e')).toEqual({ ok: true, at: { from_end: 0.8 } });
    expect(parseOffset('80 cm end')).toEqual({ ok: true, at: { from_end: 0.8 } });
    expect(parseOffset('2 c')).toEqual({ ok: true, at: { centre: 2 } });
    expect(parseOffset('e:1')).toEqual({ ok: true, at: { from_end: 1 } });
    expect(parseOffset('x 1').ok).toBe(false);
    expect(parseOffset('-1').ok).toBe(false);
    expect(parseOffset('').ok).toBe(false);
  });
  test('centreOf', () => {
    expect(centreOf({ from_start: 1 }, 0.8, 5)).toBeCloseTo(1.4);
    expect(centreOf({ from_end: 1 }, 0.8, 5)).toBeCloseTo(3.6);
    expect(centreOf({ centre: 2 }, 0.8, 5)).toBe(2);
  });
});

describe('room handles (R05)', () => {
  const rect: RoomShape = { rects: [[0, 0, 4, 3]] };
  const poly: RoomShape = { points: [[0, 0], [4, 0], [4, 3], [0, 3]] };
  test('shape from a house file room', () => {
    expect(roomShape({ key: 'a', rects: [[0, 0, 4, 3]] })).toEqual(rect);
    expect(roomShape({ key: 'a', points: [[0, 0], [4, 0], [4, 3], [0, 3]] })).toEqual(poly);
    expect(roomShape({ key: 'a' })).toBeNull();
  });
  test('handles: vertices, edges, and mid points on single shapes only', () => {
    const h = shapeHandles(rect);
    expect(h.filter((x) => x.kind === 'vertex')).toHaveLength(4);
    expect(h.filter((x) => x.kind === 'edge')).toHaveLength(4);
    expect(h.filter((x) => x.kind === 'mid')).toHaveLength(4);
    const multi = shapeHandles({ rects: [[0, 0, 2, 2], [2, 0, 4, 1]] });
    expect(multi.filter((x) => x.kind === 'mid')).toHaveLength(0);
    expect(multi.filter((x) => x.kind === 'vertex')).toHaveLength(8);
  });
  test('pick prefers a vertex, then a mid point, then an edge', () => {
    const h = shapeHandles(poly);
    expect(pickHandle(h, [4.02, 0.01], 0.1)).toMatchObject({ kind: 'vertex', i: 1 });
    expect(pickHandle(h, [2, 0.03], 0.1)).toMatchObject({ kind: 'mid', i: 0 });
    expect(pickHandle(h, [3, -0.05], 0.1)).toMatchObject({ kind: 'edge', i: 0 });
    expect(pickHandle(h, [2, 1.5], 0.1)).toBeNull();
  });
  test('a rect keeps being rects; edges and corners resize it', () => {
    const h = shapeHandles(rect);
    const right = h.find((x) => x.kind === 'edge' && x.i === 1)!;
    expect(dragHandle(rect, right, [4, 1], [5, 1.3])).toEqual({ rects: [[0, 0, 5, 3]] });
    const corner = h.find((x) => x.kind === 'vertex' && x.i === 2)!;
    expect(dragHandle(rect, corner, [4, 3], [5, 3.5])).toEqual({ rects: [[0, 0, 5, 3.5]] });
    // past the opposite side: the rect turns the right way out
    const left = h.find((x) => x.kind === 'edge' && x.i === 3)!;
    expect(dragHandle(rect, left, [0, 1], [5, 1])).toEqual({ rects: [[4, 0, 5, 3]] });
  });
  test('component rects of a multi-rect room stay rects', () => {
    const two: RoomShape = { rects: [[0, 0, 2, 2], [2, 0, 4, 1]] };
    const h = shapeHandles(two).find((x) => x.kind === 'edge' && x.rect === 1 && x.i === 2)!;
    expect(dragHandle(two, h, [3, 1], [3, 1.5])).toEqual({ rects: [[0, 0, 2, 2], [2, 0, 4, 1.5]] });
  });
  test('points: vertex, edge (along its normal) and inserting at a mid point', () => {
    const h = shapeHandles(poly);
    expect(dragHandle(poly, h.find((x) => x.kind === 'vertex' && x.i === 2)!, [4, 3], [5, 4])).toEqual({ points: [[0, 0], [4, 0], [5, 4], [0, 3]] });
    expect(dragHandle(poly, h.find((x) => x.kind === 'edge' && x.i === 1)!, [4, 1], [4.5, 2])).toEqual({ points: [[0, 0], [4.5, 0], [4.5, 3], [0, 3]] });
    expect(dragHandle(poly, h.find((x) => x.kind === 'mid' && x.i === 2)!, [2, 3], [2, 4])).toEqual({ points: [[0, 0], [4, 0], [4, 3], [2, 4], [0, 3]] });
    // a mid point of a single rect converts it to points (explicit)
    const m = shapeHandles(rect).find((x) => x.kind === 'mid' && x.i === 0)!;
    expect(dragHandle(rect, m, [2, 0], [2, -1])).toEqual({ points: [[0, 0], [2, -1], [4, 0], [4, 3], [0, 3]] });
  });
  test('removing a vertex keeps at least three', () => {
    expect(removeVertex(poly, 1)).toEqual({ points: [[0, 0], [4, 3], [0, 3]] });
    expect(removeVertex({ points: [[0, 0], [1, 0], [0, 1]] }, 0)).toMatch(/three corners/);
    expect(removeVertex(rect, 0)).toEqual({ points: [[4, 0], [4, 3], [0, 3]] });
    expect(removeVertex({ rects: [[0, 0, 1, 1], [1, 0, 2, 1]] }, 0)).toMatch(/rectangles/);
  });
  test('area and the command shape', () => {
    expect(shapeArea(rect)).toBeCloseTo(12);
    expect(shapeArea({ points: [[0, 0], [4, 0], [0, 3]] })).toBeCloseTo(6);
    expect(shapeCommand(rect)).toEqual({ rects: [[0, 0, 4, 3]] });
    expect(shapeCommand(poly)).toEqual({ points: [[0, 0], [4, 0], [4, 3], [0, 3]] });
  });
});

describe('dryRun', () => {
  const text = 'house: T\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {from: [0, 0], to: [4, 0]}\n      - {from: [4, 0], to: [4, 3]}\n';
  test('reports a change without touching the text', () => {
    const r = dryRun(text, [{ op: 'wall.add', floor: 'g', from: [4, 3], to: [0, 3] }]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.changes[0]).toMatchObject({ id: 'g.walls[2]', joins: ['g.walls[1]'] });
  });
  test('reports the command error and its field', () => {
    const r = dryRun(text, [{ op: 'wall.add', floor: 'g', from: [0, 0], to: [4, 0] }]);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.message).toMatch(/already there/); expect(r.field).toBe('points'); }
  });
  test('caches the last answer for the same batch', () => {
    const cmds = [{ op: 'wall.move-end', wall: 'g.walls[0]', end: 'to', at: [5, 0] }] as any;
    const a = dryRun(text, cmds), b = dryRun(text, cmds);
    expect(b).toBe(a);
  });
  test('asked with the editor\'s document: the same answer as with its text, from a copy, also after changes were made in it (#824)', () => {
    const doc = HouseDocument.parse(text);
    doc.set(['floors', 0, 'walls', 1, 'to'], [4, 3.5]);                    // patched into what it holds parsed
    doc.insert(['floors', 0, 'walls'], 2, { from: [9, 9], to: [12, 9] });
    doc.remove(['floors', 0, 'walls', 2]);
    const was = doc.toString();
    for (const cmds of [[{ op: 'wall.add', floor: 'g', from: [4, 3.5], to: [0, 3.5] }], [{ op: 'wall.delete', wall: 'g.walls[0]' }], [{ op: 'wall.add', floor: 'g', from: [0, 0], to: [4, 0] }]] as any[]) {
      const a = dryRun(doc, cmds);
      dryRun('house: Another\n', []);                                       // so the text is asked afresh, not answered from the last
      const b = dryRun(was, cmds);
      expect(b).not.toBe(a);
      expect(a.ok).toBe(b.ok);
      if (a.ok && b.ok) { expect(a.changes).toEqual(b.changes); expect(a.doc.toString()).toBe(b.doc.toString()); expect(a.doc).not.toBe(doc); }
      else if (!a.ok && !b.ok) expect(a.message).toBe(b.message);
      expect(doc.toString()).toBe(was);
    }
  });
});
