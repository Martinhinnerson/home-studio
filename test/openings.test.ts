import { describe, expect, test } from 'bun:test';
import type { Floor, Wall } from '../src/core/spec.ts';
import { normalize } from '../src/core/normalize.ts';
import {
  settleOffset, axisRange, freeSpans, hostsAt, offsetsOf, openingHost, openingSpan, placeOpening, pointAt, positionAlong, resolveOpening,
  solidSpans, spansBeside, type Solid, toAxis, toOffset, validateOpening, wallFrame,
} from '../src/geom/openings.ts';

type Raw = Record<string, unknown>;
const house = (walls: Raw[], floor: Raw = {}, defaults: Raw = {}): Floor => normalize({ house: 'T', defaults, floors: [{ id: 'ground', walls, ...floor }] }).floors[0];
const w = (from: number[], to: number[], extra: Raw = {}): Raw => ({ from, to, ...extra });
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 4);

describe('frames: reversed, vertical and angled hosts', () => {
  const cases: [string, Raw][] = [
    ['east', w([1, 2], [7, 2])],
    ['west (reversed)', w([7, 2], [1, 2])],
    ['north', w([3, 0], [3, 6])],
    ['south (reversed)', w([3, 6], [3, 0])],
    ['angled', w([0, 0], [3, 4])],
    ['angled reversed', w([3, 4], [0, 0])],
  ];
  for (const [name, raw] of cases) {
    test(`${name}: offsets read back what the file says`, () => {
      const f = house([{ ...raw, openings: [{ type: 'door', offset: 1, width: 0.9 }, { type: 'window', offset: 2.5, width: 1.2 }] }]);
      const wall = f.walls[0];
      const fr = wallFrame(wall);
      const byStart = wall.ops.map((o) => offsetsOf(fr, o)).sort((p, q) => p.fromStart - q.fromStart);
      near(byStart[0].fromStart, 1); near(byStart[0].width, 0.9);
      near(byStart[1].fromStart, 2.5); near(byStart[1].width, 1.2);
      near(byStart[1].fromEnd, fr.length - 3.7);
      near(byStart[1].centre, 3.1);
    });
    test(`${name}: placeOpening reproduces the normalizer's a/b`, () => {
      const f = house([{ ...raw, openings: [{ type: 'window', offset: 2.5, width: 1.2 }] }]);
      const fr = wallFrame(f.walls[0]);
      const made = placeOpening(fr, { kind: 'window', width: 1.2, at: { fromStart: 2.5 } });
      near(made.a, f.walls[0].ops[0].a); near(made.b, f.walls[0].ops[0].b);
      const c = placeOpening(fr, { kind: 'window', width: 1.2, at: { centre: 3.1 } });
      near(c.a, made.a); near(c.b, made.b);
      const e = placeOpening(fr, { kind: 'window', width: 1.2, at: { fromEnd: fr.length - 3.7 } });
      near(e.a, made.a); near(e.b, made.b);
    });
  }
  test('axis conversions invert each other', () => {
    for (const raw of [w([7, 2], [1, 2]), w([3, 6], [3, 0]), w([0, 0], [3, 4])]) {
      const fr = wallFrame(house([raw]).walls[0]);
      for (const v of [0, 0.7, 2.2]) near(toOffset(fr, toAxis(fr, v)), v);
      const [a, b] = axisRange(fr, { from: 1, to: 2 });
      expect(a).toBeLessThan(b);
      const s = openingSpan(fr, { a, b });
      near(s.from, 1); near(s.to, 2); near(s.width, 1);
    }
  });
  test('axis kinds', () => {
    expect(wallFrame(house([w([0, 0], [4, 0])]).walls[0])).toMatchObject({ axis: 'x', sign: 1, origin: 0 });
    expect(wallFrame(house([w([4, 0], [0, 0])]).walls[0])).toMatchObject({ axis: 'x', sign: -1, origin: 4 });
    expect(wallFrame(house([w([1, 5], [1, 0])]).walls[0])).toMatchObject({ axis: 'y', sign: -1, origin: 5 });
    expect(wallFrame(house([w([0, 0], [3, 4])]).walls[0])).toMatchObject({ axis: 'u', sign: 1, origin: 0 });
  });
  test('a door leaf hinge matches the offset from the near end on a reversed wall', () => {
    const f = house([w([7, 2], [1, 2], { openings: [{ type: 'door', offset: 1, width: 0.9, door: { hinge: 'start' } }] })]);
    near(f.doors[0].hinge[0], 6);               // 1 m from the `from` end at x = 7
  });
});

describe('positions from a point', () => {
  const f = house([w([7, 2], [1, 2], { thickness: 0.2 }), w([0, 0], [3, 4])]);
  test('along a reversed wall', () => {
    const p = positionAlong(wallFrame(f.walls[0]), [5, 2.05]);
    near(p.offset, 2); near(p.axis, 5); near(p.distance, 0.05);
    expect(p.inside).toBe(true);
    expect(p.side).toBe('right');      // looking west, south is on the left... north (+y) is right
    expect(positionAlong(wallFrame(f.walls[0]), [5, 1.9]).side).toBe('left');
    expect(positionAlong(wallFrame(f.walls[0]), [5, 2]).side).toBe('on');
  });
  test('beyond the ends', () => {
    const p = positionAlong(wallFrame(f.walls[0]), [8, 2]);
    expect(p.inside).toBe(false); near(p.offset, -1); near(p.distance, 1);
  });
  test('along an angled wall', () => {
    const fr = wallFrame(f.walls[1], 1);
    const p = positionAlong(fr, [1.5, 2]);
    near(p.offset, 2.5); near(p.distance, 0);
    const q = pointAt(fr, 2.5);
    near(q[0], 1.5); near(q[1], 2);
  });
  test('hostsAt returns the near walls, nearest first, with index and id', () => {
    const hs = hostsAt(f.walls, [5, 2.12]);
    expect(hs).toHaveLength(1);
    expect(hs[0]).toMatchObject({ index: 0, id: 'ground.walls[0]' });
    near(hs[0].offset, 2);
    expect(hostsAt(f.walls, [5, 3])).toEqual([]);
    expect(hostsAt(f.walls, [5, 3], 1).map((h) => h.index)).toEqual([0]);
    expect(hostsAt(f.walls, [1.5, 2.04]).map((h) => h.index)).toEqual([1, 0]);
  });
});

describe('resolved defaults', () => {
  const floor = house([w([0, 0], [4, 0])]);
  test('default floor', () => {
    expect(floor).toMatchObject({ sill: 0.9, head: 2.1, door_height: 2.05, height: 2.5 });
    const win = resolveOpening({ a: 1, b: 2.2, kind: 'window' }, floor);
    expect(win).toMatchObject({ sill: 0.9, head: 2.1, height: 1.2, width: 1.2 }); expect(win.leaf).toBeNull();
    const door = resolveOpening({ a: 1, b: 1.9, kind: 'door' }, floor);
    expect(door).toMatchObject({ sill: 0, head: 2.1, leaf: 2.05 });
    expect(resolveOpening({ a: 1, b: 2, kind: 'open' }, floor)).toMatchObject({ sill: 0, head: 2.5, height: 2.5 });
  });
  test('window own values win; the floor\'s own values are the defaults', () => {
    const f = house([w([0, 0], [4, 0])], { sill: 0.8, head: 2.2, door_height: 2.1, height: 2.7 });
    expect(resolveOpening({ a: 0, b: 1, kind: 'window' }, f)).toMatchObject({ sill: 0.8, head: 2.2 });
    expect(resolveOpening({ a: 0, b: 1, kind: 'window', sill: 0.3, head: 1.5 }, f)).toMatchObject({ sill: 0.3, head: 1.5, height: 1.2 });
    expect(resolveOpening({ a: 0, b: 1, kind: 'door' }, f)).toMatchObject({ head: 2.2, leaf: 2.1 });
    expect(resolveOpening({ a: 0, b: 1, kind: 'open' }, f).head).toBe(2.7);
  });
  test('house defaults flow through normalize', () => {
    const f = house([w([0, 0], [4, 0])], {}, { sill: 1, head: 2 });
    expect(resolveOpening({ a: 0, b: 1, kind: 'window' }, f)).toMatchObject({ sill: 1, head: 2 });
  });
  test('reversed a/b still resolves', () => {
    expect(resolveOpening({ a: 2, b: 1, kind: 'window' }, floor)).toMatchObject({ a: 1, b: 2, width: 1 });
  });
});

describe('validation on a plain wall', () => {
  const f = house([w([0, 0], [6, 0], { openings: [{ type: 'window', offset: 2, width: 1 }] })]);
  const host = openingHost(f.walls, 0, f);
  const codes = (v: { issues: { code: string }[] }) => v.issues.map((i) => i.code);
  test('a good opening', () => {
    const v = host.check({ kind: 'door', width: 0.9, at: { fromStart: 4 } });
    expect(v.ok).toBe(true); expect(v.issues).toEqual([]);
    near(v.sides.before.width, 4 - 3); near(v.sides.after.width, 6 - 4.9);
  });
  test('width limits', () => {
    expect(codes(host.check({ kind: 'window', width: 0.2, at: { centre: 4.5 } }))).toEqual(['min-width']);
    expect(codes(host.check({ kind: 'door', width: 0.4, at: { centre: 4.5 } }))).toEqual(['min-width']);
    expect(host.check({ kind: 'door', width: 0.4, at: { centre: 4.5 } }, undefined, { minDoorWidth: 0.4 }).ok).toBe(true);
  });
  test('host length: past either end', () => {
    expect(codes(host.check({ kind: 'door', width: 0.9, at: { fromStart: 5.5 } }))).toContain('outside-host');
    expect(codes(host.check({ kind: 'door', width: 0.9, at: { fromStart: -0.2 } }))).toContain('outside-host');
    expect(codes(host.check({ kind: 'open', width: 7, at: { centre: 3 } }))).toContain('outside-host');
  });
  test('jamb clearance at the ends', () => {
    expect(codes(host.check({ kind: 'door', width: 0.9, at: { fromStart: 0.05 } }))).toEqual(['end-clearance']);
    expect(codes(host.check({ kind: 'door', width: 0.9, at: { fromEnd: 0.05 } }))).toEqual(['end-clearance']);
    expect(host.check({ kind: 'door', width: 0.9, at: { fromStart: 0.1 } }).ok).toBe(true);
    expect(host.check({ kind: 'door', width: 0.9, at: { fromStart: 0.05 } }, undefined, { jamb: 0.05 }).ok).toBe(true);
  });
  test('overlap and neighbour clearance', () => {
    const o = host.check({ kind: 'door', width: 0.9, at: { fromStart: 2.5 } });
    expect(codes(o)).toEqual(['overlap']); expect(o.issues[0].other).toBe(0);
    expect(codes(host.check({ kind: 'door', width: 0.9, at: { fromStart: 3.05 } }))).toEqual(['neighbour-clearance']);
    expect(host.check({ kind: 'door', width: 0.9, at: { fromStart: 3.1 } }).ok).toBe(true);
    expect(codes(host.check({ kind: 'door', width: 0.9, at: { fromEnd: 4.05 } }))).toEqual(['neighbour-clearance']);   // 1.05..1.95, 5 cm before the window
  });
  test('moving: the opening being moved does not collide with itself', () => {
    const slide = host.check({ kind: 'window', width: 1, at: { fromStart: 2.3 } }, 0);
    expect(slide.ok).toBe(true);
    expect(host.check({ kind: 'window', width: 1, at: { fromStart: 2.3 } }).ok).toBe(false);
    near(slide.sides.before.width, 2.3); near(slide.sides.after.width, 6 - 3.3);
  });
  test('window heights', () => {
    const win = (sill?: number, head?: number) => host.check({ kind: 'window', width: 1, at: { fromStart: 4 }, sill, head });
    expect(win().ok).toBe(true);
    expect(codes(win(-0.1))).toEqual(['negative-sill']);
    expect(codes(win(1.5, 1.5))).toEqual(['head-below-sill']);
    expect(codes(win(2, 1.5))).toEqual(['head-below-sill']);
    expect(codes(win(1.0, 1.2))).toEqual(['min-height']);
    expect(codes(win(0.9, 2.6))).toEqual(['above-ceiling']);
    expect(win(0, 2.5).ok).toBe(true);
    expect(codes(win(Number.NaN))).toEqual(['not-finite']);
  });
  test('a window default that does not fit a low ceiling', () => {
    const low = house([w([0, 0], [6, 0])], { height: 2.0 });
    const h = openingHost(low.walls, 0, low);
    expect(h.check({ kind: 'window', width: 1, at: { centre: 3 } }).issues.map((i) => i.code)).toEqual(['above-ceiling']);
    expect(h.check({ kind: 'window', width: 1, at: { centre: 3 }, head: 1.9 }).ok).toBe(true);
  });
  test('doors and open passages: own sill/head are ignored with a warning', () => {
    const v = host.check({ kind: 'door', width: 0.9, at: { fromStart: 4 }, sill: 0.2 });
    expect(v.ok).toBe(true); expect(codes(v)).toEqual(['ignored-field']); expect(v.issues[0].severity).toBe('warning');
    expect(codes(host.check({ kind: 'open', width: 1, at: { fromStart: 4 }, head: 2 }))).toEqual(['ignored-field']);
  });
  test('a leaf taller than its hole warns', () => {
    const odd = house([w([0, 0], [6, 0])], { door_height: 2.3 });
    const v = openingHost(odd.walls, 0, odd).check({ kind: 'door', width: 0.9, at: { centre: 3 } });
    expect(v.ok).toBe(true); expect(codes(v)).toEqual(['leaf-above-head']);
  });
  test('messages are in centimetres and name the problem', () => {
    const v = host.check({ kind: 'door', width: 0.9, at: { fromStart: 0.05 } });
    expect(v.issues[0].message).toContain('5.0 cm');
    expect(v.issues[0].field).toBe('position');
  });
  test('validateOpening works without a host helper', () => {
    const v = validateOpening(f.walls[0], { a: 4, b: 4.9, kind: 'door' }, { floor: f });
    expect(v.ok).toBe(true);
  });
});

describe('validation on reversed and angled hosts', () => {
  const run = (raw: Raw) => {
    const f = house([{ ...raw, openings: [{ type: 'window', offset: 2, width: 1 }] }]);
    const h = openingHost(f.walls, 0, f);
    const L = h.frame.length;
    return { h, L };
  };
  for (const [name, raw] of [['reversed', w([6, 0], [0, 0])], ['reversed vertical', w([0, 6], [0, 0])], ['angled', w([0, 0], [3.6, 4.8])], ['angled reversed', w([3.6, 4.8], [0, 0])]] as [string, Raw][]) {
    test(`${name}: the same verdicts as a plain wall`, () => {
      const { h, L } = run(raw);
      near(L, name.startsWith('angled') ? 6 : 6);
      expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 4 } }).ok).toBe(true);
      expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 0.05 } }).issues[0].code).toBe('end-clearance');
      expect(h.check({ kind: 'door', width: 0.9, at: { fromEnd: 0.05 } }).issues[0].code).toBe('end-clearance');
      expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 2.5 } }).issues[0].code).toBe('overlap');
      expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 3.05 } }).issues[0].code).toBe('neighbour-clearance');
      expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 5.5 } }).issues.map((i) => i.code)).toContain('outside-host');
      expect(h.check({ kind: 'window', width: 1, at: { fromStart: 2.3 } }, 0).ok).toBe(true);
    });
  }
  test('an a/b candidate given in axis coordinates on a reversed wall', () => {
    const f = house([w([6, 0], [0, 0], { openings: [{ type: 'window', offset: 2, width: 1 }] })]);
    // offset 2 from x = 6 is x 3..4; a door at x 4.05..4.95 is 0.05 from it
    const v = validateOpening(f.walls[0], { a: 4.05, b: 4.95, kind: 'door' }, { floor: f });
    expect(v.issues.map((i) => i.code)).toEqual(['neighbour-clearance']);
    near(v.span.from, 1.05);
  });
});

describe('other walls beside the host', () => {
  const f = house([...[[0, 0, 5, 0], [5, 0, 5, 4], [5, 4, 0, 4], [0, 4, 0, 0]].map(([a, b, c, d]) => w([a, b], [c, d])), w([2, 0], [2, 4])]);
  test('corners and T feet take half the joining wall\'s thickness', () => {
    const s = solidSpans(f.walls, 0);
    expect(s.map((x) => [x.kind, x.by.index])).toEqual([['end-from', 3], ['stem', 4], ['end-to', 1]]);
    near(s[0].to, 0.06); near(s[1].from, 1.94); near(s[1].to, 2.06); near(s[2].from, 5 - 0.06);
  });
  test('an opening may not sit in a T foot or too close to it', () => {
    const h = openingHost(f.walls, 0, f);
    const v = h.check({ kind: 'door', width: 0.9, at: { fromStart: 1.5 } });
    expect(v.issues.map((i) => i.code)).toEqual(['blocked']);
    expect(v.issues[0].other).toMatchObject({ index: 4, id: 'ground.walls[4]' });
    expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 0.9 } }).ok).toBe(true);        // 0.9..1.8, 14 cm of wall before the foot
    expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 1.0 } }).issues.map((i) => i.code)).toEqual(['end-clearance']);
    expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 0.1 } }).issues.map((i) => i.code)).toEqual(['end-clearance']);   // 0.04 m beside the corner wall's face
    expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 0.2 } }).ok).toBe(true);
  });
  test('a crossing wall blocks', () => {
    const g = house([w([0, 0], [6, 0]), w([3, -2], [3, 2])]);
    const sp = solidSpans(g.walls, 0);
    expect(sp.map((x) => x.kind)).toEqual(['crossing']);
    near(sp[0].from, 2.94);
  });
  test('a joining wall at an angle takes more of the host', () => {
    const g = house([w([0, 0], [6, 0]), w([0, 0], [3, 3])]);
    const sp = solidSpans(g.walls, 0);
    near(sp[0].to, 0.06 / Math.sin(Math.PI / 4));
  });
  test('a wall that continues straight takes nothing', () => {
    const g = house([w([0, 0], [3, 0]), w([3, 0], [6, 0])]);
    expect(solidSpans(g.walls, 0)).toEqual([]);
  });
});

describe('spans', () => {
  const f = house([w([6, 0], [0, 0], { openings: [{ type: 'door', offset: 0.5, width: 0.9 }, { type: 'window', offset: 3, width: 1.2 }] })]);
  const fr = wallFrame(f.walls[0]);
  test('free spans in wall order, from the from end', () => {
    const s = freeSpans(fr, f.walls[0].ops);
    expect(s.map((x) => [x.from, x.to].map((v) => Math.round(v * 1e4) / 1e4))).toEqual([[0, 0.5], [1.4, 3], [4.2, 6]]);
    near(s[1].width, 1.6);
  });
  test('remaining spans either side of an existing opening', () => {
    const win = f.walls[0].ops.findIndex((o) => o.kind === 'window');
    const b = spansBeside(fr, f.walls[0].ops, win);
    near(b.before.width, 3 - 1.4); near(b.before.from, 1.4); near(b.after.width, 6 - 4.2);
    const door = f.walls[0].ops.findIndex((o) => o.kind === 'door');
    const d = spansBeside(fr, f.walls[0].ops, door);
    near(d.before.width, 0.5); near(d.after.width, 3 - 1.4);
  });
  test('either side of a candidate and with solids', () => {
    const corner: Solid = { from: 0, to: 0.06, width: 0.06, by: { index: 9, id: 'x' }, kind: 'end-from' };
    const b = spansBeside(fr, [], { a: 3, b: 4 }, { solids: [corner] });
    near(b.before.from, 0.06); near(b.before.width, 2 - 0.06); near(b.after.to, 6); near(b.after.width, 3);
  });
  test('solids shorten the free spans', () => {
    const s = freeSpans(fr, [], { solids: [{ from: -0.06, to: 0.06, width: 0.12 }] });
    near(s[0].from, 0.06);
  });
  test('ignore leaves one opening out', () => {
    expect(freeSpans(fr, f.walls[0].ops, { ignore: 0 })).toHaveLength(2);
  });
  test('openingHost summarises', () => {
    const h = openingHost(f.walls, 0, f);
    expect(h.spans).toHaveLength(2); expect(h.free).toHaveLength(3); expect(h.solids).toEqual([]);
  });
});

test('walls are never modified', () => {
  const f = house([w([0, 0], [6, 0], { openings: [{ type: 'window', offset: 2, width: 1 }] })]);
  const before = JSON.stringify(f.walls);
  const h = openingHost(f.walls, 0, f);
  h.check({ kind: 'door', width: 0.9, at: { centre: 4 } }); h.free;
  expect(JSON.stringify(f.walls)).toBe(before);
});

describe('#353: an opening may go right up to a joining wall\'s face', () => {
  const g = house([w([0, 0], [6, 0], { thickness: 0.2 }), w([0, 0], [0, 4], { thickness: 0.3 })]);
  const h = openingHost(g.walls, 0, g);
  test('a door pushed into the corner stops flush with the face and is accepted', () => {
    const face = h.solids.find((q) => q.kind === 'end-from')!.to;
    near(face, 0.15);
    const centreOnJoint = settleOffset(h.solids, 6, 0, 0.9);   // dragged to the centre line of the corner
    near(centreOnJoint, face);
    near(settleOffset(h.solids, 6, face + 0.04, 0.9), face);    // a sliver of wall under 10 cm snaps flush
    near(settleOffset(h.solids, 6, face + 0.3, 0.9), face + 0.3);   // further out it stays
    const v = h.check({ kind: 'door', width: 0.9, at: { fromStart: centreOnJoint } });
    expect(v.ok).toBe(true);
    expect(v.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
  test('inside the joining wall is refused', () => {
    expect(h.check({ kind: 'door', width: 0.9, at: { fromStart: 0.05 } }).issues.map((i) => i.code)).toContain('blocked');
  });
});
