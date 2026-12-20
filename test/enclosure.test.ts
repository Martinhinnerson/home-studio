import { describe, expect, test } from 'bun:test';
import type { P2, Wall } from '../src/core/spec.ts';
import { normalize } from '../src/core/normalize.ts';
import { findEnclosure, type Enclosure } from '../src/geom/enclosure.ts';

type Raw = Record<string, unknown>;
const walls = (raw: Raw[]): Wall[] => normalize({ house: 'T', floors: [{ id: 'ground', walls: raw }] }).floors[0].walls;
const w = (from: number[], to: number[], extra: Raw = {}): Raw => ({ from, to, ...extra });
const ring = (x0: number, y0: number, x1: number, y1: number, extra: Raw = {}): Raw[] =>
  [w([x0, y0], [x1, y0], extra), w([x1, y0], [x1, y1], extra), w([x1, y1], [x0, y1], extra), w([x0, y1], [x0, y0], extra)];
const near = (a: number, b: number, d = 4) => expect(a).toBeCloseTo(b, d);
const area = (e: Enclosure) => e.area!;
const bounds = (e: Enclosure) => [Math.min(...e.polygon!.map((p) => p[0])), Math.min(...e.polygon!.map((p) => p[1])), Math.max(...e.polygon!.map((p) => p[0])), Math.max(...e.polygon!.map((p) => p[1]))];
const signed = (pts: P2[]) => pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const ids = (e: Enclosure) => e.walls!.map((r) => r.index);

describe('one room', () => {
  const ws = walls(ring(0, 0, 4, 3, { outer: true }));
  const e = findEnclosure(ws, [2, 1.5]);
  test('uses the outer walls\' real thickness', () => {
    expect(e.status).toBe('enclosed');
    near(area(e), 3.7 * 2.7);
    expect(bounds(e).map((v) => Math.round(v * 1e4) / 1e4)).toEqual([0.15, 0.15, 3.85, 2.85]);
    expect(e.polygon).toHaveLength(4);
    expect(signed(e.polygon!)).toBeGreaterThan(0);
    expect(ids(e)).toEqual([0, 1, 2, 3]);
    expect(e.issues).toEqual([]);
  });
  test('boundary edges carry wall refs, face lines and thickness', () => {
    expect(e.boundary).toHaveLength(4);
    for (const b of e.boundary!) { expect(b.thickness).toBe(0.3); expect(b.walls).toHaveLength(1); expect(b.openings).toEqual([]); }
    const south = e.boundary!.find((b) => b.walls[0].index === 0)!;
    expect(south.walls[0].id).toBe('ground.walls[0]');
    near(south.from[1], 0.15); near(south.to[1], 0.15);
    near(south.centreFrom[1], 0); near(south.centreTo[0], 4);
  });
  test('any click inside gives the same face; wall order and direction do not matter', () => {
    const e2 = findEnclosure(ws, [0.2, 0.2]);
    near(area(e2), area(e));
    const rev = walls([...ring(0, 0, 4, 3, { outer: true })].reverse().map((r) => ({ ...r, from: r.to, to: r.from })));
    near(area(findEnclosure(rev, [2, 1.5])), area(e));
  });
  test('the click on a wall, and outside', () => {
    const on = findEnclosure(ws, [2, 0.1]);
    expect(on.status).toBe('on-wall'); expect(on.onWall!.map((r) => r.index)).toEqual([0]);
    expect(findEnclosure(ws, [2, 0.151]).status).toBe('enclosed');
    expect(findEnclosure(ws, [2, 0.14]).status).toBe('on-wall');
    const out = findEnclosure(ws, [6, 1]);
    expect(out.status).toBe('exterior'); expect(out.polygon).toBeUndefined(); expect(out.leaks).toBeUndefined();
    expect(findEnclosure(ws, [2, -3]).status).toBe('exterior');
  });
  test('no walls at all', () => { expect(findEnclosure([], [0, 0]).status).toBe('exterior'); });
  test('walls are not modified', () => {
    const before = JSON.stringify(ws);
    findEnclosure(ws, [2, 1.5]); findEnclosure(ws, [9, 9]);
    expect(JSON.stringify(ws)).toBe(before);
  });
});

describe('shared wall', () => {
  const ws = walls([...ring(0, 0, 6, 4, { outer: true }), w([3, 0], [3, 4])]);
  test('each side stops at the shared wall\'s own face', () => {
    const l = findEnclosure(ws, [1.5, 2]), r = findEnclosure(ws, [4.5, 2]);
    near(area(l), 2.79 * 3.7); near(area(r), 2.79 * 3.7);
    expect(bounds(l)).toEqual([0.15, 0.15, 2.94, 3.85].map((v) => expect.closeTo(v, 4)));
    expect(bounds(r).map((v) => Math.round(v * 1e4) / 1e4)).toEqual([3.06, 0.15, 5.85, 3.85]);
    expect(ids(l)).toEqual([0, 2, 3, 4]); expect(ids(r)).toEqual([0, 1, 2, 4]);
    expect(l.polygon!.length).toBe(4);
  });
  test('the shared wall is on the boundary of both with different thickness neighbours', () => {
    const l = findEnclosure(ws, [1.5, 2]);
    const shared = l.boundary!.find((b) => b.walls[0].index === 4)!;
    expect(shared.thickness).toBe(0.12);
    near(shared.from[0], 2.94); near(shared.to[0], 2.94);
  });
});

describe('T junctions', () => {
  test('a wall that stops in the room is a notch in the outline', () => {
    const ws = walls([...ring(0, 0, 6, 4, { outer: true }), w([3, 0], [3, 2])]);
    const e = findEnclosure(ws, [1.5, 2]);
    expect(e.status).toBe('enclosed');
    near(area(e), 5.7 * 3.7 - 0.12 * (2.06 - 0.15));
    expect(e.polygon).toHaveLength(8);
    expect(ids(e)).toEqual([0, 1, 2, 3, 4]);
    expect(findEnclosure(ws, [4.5, 0.5]).area).toBe(e.area);          // the same space
    expect(findEnclosure(ws, [3, 1]).status).toBe('on-wall');
  });
  test('a T that closes off a corner room', () => {
    const ws = walls([...ring(0, 0, 6, 4, { outer: true }), w([3, 0], [3, 4]), w([3, 2], [6, 2])]);
    const tr = findEnclosure(ws, [4.5, 3]);
    near(area(tr), 2.79 * 1.79);
    near(area(findEnclosure(ws, [4.5, 1])), 2.79 * (1.94 - 0.15));
    near(area(findEnclosure(ws, [1.5, 2])), 2.79 * 3.7);
    expect(tr.polygon).toHaveLength(4);
  });
  test('a step where two thicknesses meet along one line', () => {
    const ws = walls([w([0, 0], [3, 0], { thickness: 0.3 }), w([3, 0], [6, 0]), w([6, 0], [6, 4]), w([6, 4], [0, 4]), w([0, 4], [0, 0])]);
    const e = findEnclosure(ws, [3, 2]);
    near(area(e), 5.88 * 3.94 - (2.94 * 0.15 + 2.94 * 0.06));
    expect(e.polygon).toHaveLength(6);
  });
  test('a crossing wall cuts the ring into four', () => {
    const ws = walls([...ring(0, 0, 6, 4), w([0, 2], [6, 2]), w([3, 0], [3, 4])]);
    for (const p of [[1, 1], [5, 1], [1, 3], [5, 3]] as P2[]) near(area(findEnclosure(ws, p)), 2.88 * 1.88);
  });
});

/** Intersection of half-planes: the polygon moved in by h on every edge (convex, counter-clockwise). */
function inset(poly: P2[], h: number): P2[] {
  let out = poly.map((p) => p.slice() as P2);
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(d[0], d[1]), n = [-d[1] / l, d[0] / l];
    const side = (p: P2) => (p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1] - h;
    const next: P2[] = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length], sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp * sq < 0) { const t = sp / (sp - sq); next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    });
    out = next;
  });
  return out;
}

describe('angled turn', () => {
  const pts: P2[] = [[0, 0], [4, 0], [4, 2], [2, 4], [0, 4]];
  const ws = walls(pts.map((p, i) => w(p, pts[(i + 1) % pts.length])));
  test('a diagonal wall closes a corner at its real inner mitre', () => {
    const e = findEnclosure(ws, [1, 1]);
    expect(e.status).toBe('enclosed');
    const expected = inset(pts, 0.06);
    near(area(e), Math.abs(signed(expected)), 3);
    expect(e.polygon).toHaveLength(5);
    expect(e.walls!.map((r) => r.index)).toEqual([0, 1, 2, 3, 4]);
  });
  test('a thick diagonal and a reflex corner', () => {
    const l: P2[] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 4], [0, 4]];
    const e = findEnclosure(walls(l.map((p, i) => w(p, l[(i + 1) % l.length], { thickness: 0.2 }))), [1, 1]);
    expect(e.status).toBe('enclosed');
    expect(e.polygon).toHaveLength(6);
    // L: 6x2 + 2x2, moved in by 0.1 on every edge: outer rectangle part
    near(area(e), 5.8 * 1.8 + 1.8 * 2);
  });
});

describe('a door', () => {
  const raw = (door: Raw) => [...ring(0, 0, 8, 3), w([4, 0], [4, 3], { openings: [door] })];
  const door = { type: 'door', offset: 0.5, width: 0.9 };
  test('is bridged by default: the rooms stay apart and the door is listed', () => {
    const ws = walls(raw(door));
    const l = findEnclosure(ws, [2, 1.5]);
    expect(l.status).toBe('enclosed');
    near(area(l), 3.88 * 2.88);
    expect(l.bridged).toEqual([{ wall: { index: 4, id: 'ground.walls[4]' }, opening: 0, kind: 'door' }]);
    const edge = l.boundary!.find((b) => b.walls[0].index === 4)!;
    expect(edge.openings).toHaveLength(1);
    near(area(findEnclosure(ws, [6, 1.5])), 3.88 * 2.88);
  });
  test('a door elsewhere on the room is not listed for this room', () => {
    const ws = walls([...ring(0, 0, 8, 3), w([4, 0], [4, 3]), w([0, 0], [8, 0], { openings: [{ type: 'door', offset: 5.5, width: 0.9 }] })].slice(0, 5));
    expect(findEnclosure(ws, [2, 1.5]).bridged).toEqual([]);
  });
  test('as a passage the space runs through', () => {
    const ws = walls(raw(door));
    const e = findEnclosure(ws, [2, 1.5], { passages: ['door'] });
    expect(e.status).toBe('enclosed');
    near(area(e), 7.88 * 2.88 - 0.12 * (0.5 - 0.06) - 0.12 * (2.94 - 1.4));
    expect(findEnclosure(ws, [6, 1.5], { passages: ['door'] }).area).toBe(e.area);
    expect(findEnclosure(ws, [4, 1], { passages: ['door'] }).status).toBe('enclosed');      // in the doorway
    expect(findEnclosure(ws, [4, 1], { passages: [] }).status).toBe('on-wall');
  });
  test('windows and open passages are bridged too, and only the listed kinds pass', () => {
    const ws = walls(raw({ type: 'open', offset: 0.5, width: 0.9 }));
    expect(findEnclosure(ws, [2, 1.5]).bridged![0].kind).toBe('open');
    expect(findEnclosure(ws, [2, 1.5], { passages: ['door'] }).area).toBeCloseTo(3.88 * 2.88, 4);
    expect(findEnclosure(ws, [2, 1.5], { passages: ['open'] }).area!).toBeGreaterThan(20);
    const win = walls(raw({ type: 'window', offset: 0.5, width: 0.9 }));
    near(area(findEnclosure(win, [2, 1.5])), 3.88 * 2.88);
  });
  test('an outer door as a passage shows the leak at the door', () => {
    const ws = walls([...ring(0, 0, 4, 3, { outer: true }).map((r, i) => (i === 0 ? { ...r, openings: [{ type: 'door', offset: 1, width: 0.9 }] } : r))]);
    expect(findEnclosure(ws, [2, 1.5]).status).toBe('enclosed');
    const e = findEnclosure(ws, [2, 1.5], { passages: ['door'] });
    expect(e.status).toBe('leak');
    near(e.leaks![0].width, 0.9); near(e.leaks![0].at[0], 1.45); near(e.leaks![0].at[1], 0);
    expect(e.leaks![0].walls.map((r) => r.index)).toEqual([0]);
  });
});

describe('a gap', () => {
  const gapRing = (gap: number): Raw[] => [
    w([0, 0], [4, 0]), w([4, 0], [4, 1.5 - gap / 2]), w([4, 1.5 + gap / 2], [4, 3]), w([4, 3], [0, 3]), w([0, 3], [0, 0]),
  ];
  test('reports where the space leaks', () => {
    const e = findEnclosure(walls(gapRing(0.8)), [2, 1.5]);
    expect(e.status).toBe('leak');
    expect(e.leaks).toHaveLength(1);
    const l = e.leaks![0];
    near(l.width, 0.8); near(l.at[0], 4); near(l.at[1], 1.5);
    expect(l.walls.map((r) => r.index)).toEqual([1, 2]);
    expect(l.alone).toBe(true);
    expect(e.polygon).toBeUndefined();
  });
  test('a small near miss at a corner', () => {
    const ws = walls([w([0, 0], [4, 0]), w([4.05, 0], [4.05, 3]), w([4.05, 3], [0, 3]), w([0, 3], [0, 0])]);
    const e = findEnclosure(ws, [2, 1.5]);
    expect(e.status).toBe('leak');
    near(e.leaks![0].width, 0.05); near(e.leaks![0].at[0], 4.025);
  });
  test('a free-standing wall floating in the room is a hole, not a leak', () => {
    const ws = walls([...ring(0, 0, 6, 4), w([3, 0.3], [3, 3.5])]);
    const e = findEnclosure(ws, [1.5, 2]);
    expect(e.status).toBe('unsupported'); expect(e.issues[0].code).toBe('island'); expect(e.issues[0].walls.map((r) => r.index)).toEqual([4]);
  });
  test('two gaps are reported together', () => {
    const ws = walls([w([0, 0], [4, 0]), w([4, 0.6], [4, 3]), w([4, 3], [0, 3]), w([0, 3], [0, 0.6])]);
    const e = findEnclosure(ws, [2, 1.5]);
    expect(e.status).toBe('leak');
    expect(e.leaks).toHaveLength(2);
    expect(e.leaks!.every((l) => !l.alone)).toBe(true);
    expect(e.leaks!.map((l) => Math.round(l.width * 100)).sort()).toEqual([60, 60]);
    expect(e.leaks!.map((l) => Math.round(l.at[0])).sort()).toEqual([0, 4]);
  });
  test('a gap wider than maxGap is not offered', () => {
    expect(findEnclosure(walls(gapRing(2)), [2, 1.5]).status).toBe('exterior');
    expect(findEnclosure(walls(gapRing(2)), [2, 1.5], { maxGap: 2.5 }).status).toBe('leak');
  });
  test('a gap between two closed rooms makes them one space, not a leak', () => {
    const ws = walls([...gapRing(0.8), w([4, 0], [8, 0]), w([8, 0], [8, 3]), w([8, 3], [4, 3])]);
    const e = findEnclosure(ws, [6, 1.5]);
    expect(e.status).toBe('enclosed');
    near(area(e), 7.88 * 2.88 - 0.12 * (1.1 - 0.06 + 0.06) - 0.12 * (2.94 - 1.9 + 0.06));   // each wall end runs half a thickness on, as built
    expect(findEnclosure(ws, [2, 1.5]).area).toBe(e.area);
  });
});

describe('a shaft', () => {
  test('free-standing: the space around it has a hole, which is not supported', () => {
    const ws = walls([...ring(0, 0, 6, 6), ...ring(2, 2, 3, 3)]);
    const e = findEnclosure(ws, [1, 1]);
    expect(e.status).toBe('unsupported');
    expect(e.issues).toHaveLength(1);
    expect(e.issues[0].code).toBe('island');
    expect(e.issues[0].walls.map((r) => r.index)).toEqual([4, 5, 6, 7]);
    near(area(e), 5.88 * 5.88);                                      // only the outer outline is given
    const inner = findEnclosure(ws, [2.5, 2.5]);
    expect(inner.status).toBe('enclosed'); near(area(inner), 0.88 * 0.88);
  });
  test('built onto a wall: just a bump in the outline', () => {
    const ws = walls([...ring(0, 0, 6, 6), w([6, 2], [5, 2]), w([5, 2], [5, 3]), w([5, 3], [6, 3])]);
    const e = findEnclosure(ws, [1, 1]);
    expect(e.status).toBe('enclosed'); near(area(e), 5.88 * 5.88 - 1.0 * 1.12);
    expect(e.polygon).toHaveLength(8);
    near(area(findEnclosure(ws, [5.5, 2.5])), 0.88 * 0.88);
  });
  test('two walls on top of each other with different thickness are flagged, equal ones are fine', () => {
    const dup = walls([...ring(0, 0, 4, 3), w([0, 0], [4, 0], { thickness: 0.3 })]);
    const e = findEnclosure(dup, [2, 1.5]);
    expect(e.status).toBe('unsupported'); expect(e.issues[0].code).toBe('overlap');
    expect(e.issues[0].walls.map((r) => r.index)).toEqual([0, 4]);
    const same = walls([...ring(0, 0, 4, 3), w([4, 0], [0, 0])]);
    const s = findEnclosure(same, [2, 1.5]);
    expect(s.status).toBe('enclosed'); near(area(s), 3.88 * 2.88);
    expect(s.walls!.map((r) => r.index)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('tolerance', () => {
  test('ends a few millimetres apart still close the room', () => {
    const ws = walls([w([0, 0], [4, 0]), w([4.004, 0], [4.004, 3]), w([4.004, 3], [0, 3]), w([0, 3], [0, 0.004])]);
    expect(findEnclosure(ws, [2, 1.5]).status).toBe('enclosed');
    expect(findEnclosure(ws, [2, 1.5], { tolerance: 0.001 }).status).toBe('leak');
  });
});

describe('the editor fixture house', () => {
  test('its room is enclosed by the walls, a little smaller than its centre-line rectangle', async () => {
    const { parse } = await import('yaml');
    const h = normalize(parse(await Bun.file(new URL('./fixtures/editor/house.yaml', import.meta.url)).text()));
    const f = h.floors[0];
    const [x0, y0, x1, y1] = f.rooms[0].rects[0];
    const e = findEnclosure(f.walls, [(x0 + x1) / 2, (y0 + y1) / 2]);
    expect(e.status).toBe('enclosed');
    expect(e.area!).toBeLessThan((x1 - x0) * (y1 - y0));
    expect(e.area!).toBeGreaterThan(0.8 * (x1 - x0) * (y1 - y0));
  });
});
