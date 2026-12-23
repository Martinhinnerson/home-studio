// "Add room by dimensions" (#402): sizes, the shared wall, the refusals; and the lesson's steps.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { floorWalls } from '../src/app/edits.ts';
import { houseSteps, PRACTICE_HOUSE } from '../src/app/lesson-steps.ts';
import { addRoomBySize, planRoom, SIDES, type RoomRequest } from '../src/app/room-by-size.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { findEnclosure } from '../src/geom/enclosure.ts';

const req = (o: Partial<RoomRequest> = {}): RoomRequest => ({ floor: 0, name: 'Room', width: 4, depth: 3, walls: true, near: [0, 0], ...o });
function add(doc: HouseDocument, o: Partial<RoomRequest>) {
  const r = req(o), p = planRoom(doc.raw(), r);
  if (!p.ok) throw new Error(p.message);
  addRoomBySize(doc, r, p.plan);
  return p.plan;
}
const walls = (doc: HouseDocument) => floorWalls(doc.raw(), 0);
/** The clear floor area inside the walls round a room's middle. */
function clear(doc: HouseDocument, i: number) {
  const [x0, y0, x1, y1] = (doc.raw() as any).floors[0].rooms[i].rects[0] as number[];
  const c: [number, number] = [(x0! + x1!) / 2, (y0! + y1!) / 2];
  return findEnclosure(normalize(doc.raw()).floors[0]!.walls, c).area!;
}
/** No two walls run along each other. */
function doubled(doc: HouseDocument) {
  const w = walls(doc);
  return w.some((a, i) => w.slice(i + 1).some((b) => [0, 1].some((k) => {
    const o = 1 - k;
    return Math.abs(a.from[k]! - a.to[k]!) < 1e-6 && Math.abs(b.from[k]! - b.to[k]!) < 1e-6 && Math.abs(a.from[k]! - b.from[k]!) < 0.3 &&
      Math.min(Math.max(a.from[o]!, a.to[o]!), Math.max(b.from[o]!, b.to[o]!)) - Math.max(Math.min(a.from[o]!, a.to[o]!), Math.min(b.from[o]!, b.to[o]!)) > 0.01;
  })));
}

describe('add room by dimensions', () => {
  test('the first room has the asked inside size, with four outer walls; the house keeps its comment', () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE);
    add(doc, { name: 'Living room', height: 2.6 });
    expect(walls(doc)).toHaveLength(4);
    expect(walls(doc).every((w) => w.outer)).toBe(true);
    expect(clear(doc, 0)).toBeCloseTo(12, 2);
    expect((doc.raw() as any).floors[0].height).toBe(2.6);
    expect(doc.toString()).toContain('# A made-up house');
  });

  for (const side of SIDES) for (const depth of [2, 3, 4.5]) {
    test(`beside, ${side}, ${depth} m: one shared inner wall, no doubled wall, both rooms keep their sizes`, () => {
      const doc = HouseDocument.parse(PRACTICE_HOUSE);
      add(doc, {});
      add(doc, { width: depth === 3 ? 2.5 : depth, depth, beside: { room: 0, side } });
      expect(doubled(doc)).toBe(false);
      expect(clear(doc, 0)).toBeCloseTo(12, 2);
      expect(clear(doc, 1)).toBeCloseTo((depth === 3 ? 2.5 : depth) * depth, 2);
      expect(walls(doc).filter((w) => !w.outer).length).toBe(1);
      expect(houseSteps(doc.raw()).second).toBe(true);
    });
  }

  test('a free room goes clear of the others', () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE);
    add(doc, {});
    add(doc, { near: [0, 0] });
    expect(walls(doc)).toHaveLength(8);
    expect(houseSteps(doc.raw()).second).toBe(false);
  });

  test('without walls only the room, at the asked size', () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE);
    const plan = add(doc, { walls: false });
    expect(walls(doc)).toHaveLength(0);
    expect(plan.rect[2] - plan.rect[0]).toBeCloseTo(4, 3);
  });

  test('refused where a room already is', () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE);
    add(doc, { name: 'Living room' });
    add(doc, { name: 'Hall', beside: { room: 0, side: 'east' } });
    expect(planRoom(doc.raw(), req({ beside: { room: 0, side: 'east' } }))).toEqual({ ok: false, message: 'That would overlap Hall. Choose another side or a smaller size.' });
  });

  test('a confirmed length is never changed: the wall is left whole', () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE);
    add(doc, {});
    const w = walls(doc).find((x) => x.from[0] === x.to[0] && x.from[0] > 0)!;
    applyCommands(doc, [{ op: 'confirm', id: w.src, quantities: 'length' } as never]);
    const before = JSON.stringify((doc.raw() as any).floors[0].walls[w.index]);
    add(doc, { depth: 2, beside: { room: 0, side: 'east' } });
    expect(JSON.stringify((doc.raw() as any).floors[0].walls[w.index])).toBe(before);
  });

  test('a ceiling height against a confirmed floor height is refused', () => {
    const doc = HouseDocument.parse(PRACTICE_HOUSE + '    height: 2.5\n    confirmed: [height]\n');
    const r = req({ height: 3 }), p = planRoom(doc.raw(), r);
    expect(p.ok).toBe(true);
    if (p.ok) expect(() => addRoomBySize(doc, r, p.plan)).toThrow(/confirmed/);
  });
});

test('the lesson steps read the house', () => {
  const doc = HouseDocument.parse(PRACTICE_HOUSE);
  expect(Object.values(houseSteps(doc.raw())).some(Boolean)).toBe(false);
  add(doc, {});
  add(doc, { beside: { room: 0, side: 'east' } });
  const shared = walls(doc).find((w) => !w.outer)!, outer = walls(doc).find((w) => w.outer)!;
  applyCommands(doc, [
    { op: 'opening.add', wall: shared.src, kind: 'door', centre: 1.5 },
    { op: 'opening.add', wall: outer.src, kind: 'window', centre: 1.5 },
    { op: 'item.add', floor: 'ground', type: 'sofa', at: [0, 0] },
  ]);
  expect(houseSteps(doc.raw())).toEqual({ room: true, second: true, door: true, window: true, furniture: true });
});
