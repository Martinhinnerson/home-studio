// #389: the review of a room scan against a house: where the scan lies, what is new, different or the same, what is taken
// and what it does to the file. Made-up scans only (test/fixtures/scan/made-up.ts, test/fixtures/capture).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCAN_WORDS } from '../src/app/scan-open.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { polyArea } from '../src/core/capture-rooms.ts';
import { FITS, fitScan, nudgeScan } from '../src/core/scan-fit.ts';
import { houseOfScan, reviewScan, runStaged, stageScan, takenOf, type ScanReview, type ScanThing } from '../src/core/scan-review.ts';
import { readScan, SCAN_LIMITS, SCAN_REFUSALS, ScanError } from '../src/io/scan-read.ts';
import { BIG_ROOM, HOUSE, roomPlan, WIDER, type MadeUp } from './fixtures/scan/made-up.ts';

const scan = (m: MadeUp, from = {}) => readScan(JSON.stringify(roomPlan(m, from)));
const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/capture', name), 'utf8');
const look = (house: string, cap: ReturnType<typeof scan>, floor?: string) => {
  const doc = HouseDocument.parse(house), fit = fitScan(doc.raw(), cap, floor)!;
  return { doc, fit, r: reviewScan(doc.raw(), cap, fit, fit.floor) };
};
const names = (r: ScanReview, state: ScanThing['state']) => r.things.filter((x) => x.state === state).map((x) => `${x.s.kind}${x.s.kind === 'opening' ? ' ' + x.s.data.kind : ''}`).sort();
const usual = (x: ScanThing) => x.keep;

describe('where the scan lies', () => {
  test.each([[0, 0, 0], [17, 3, -40], [90, 2, 2], [203.5, -9, 1]])('a room turned %p° and moved is laid on its own walls', (deg, ox, oy) => {
    const { fit, r } = look(HOUSE, scan(BIG_ROOM, { deg, ox, oy }));
    expect(fit.share).toBeGreaterThan(0.95);
    expect(names(r, 'differs')).toEqual([]);
    // the room's own walls, its door and the room are known; the window and the furniture are new
    expect(names(r, 'same')).toEqual(['floor', 'opening door', 'room', 'wall', 'wall', 'wall', 'wall']);
    expect(names(r, 'new')).toEqual(['object', 'object', 'opening window']);
  });
  test('a room the house does not have fits nowhere; put down near a wall it is laid on it', () => {
    const other = scan({ walls: [[0, 0, 11, 0], [11, 0, 11, 2], [11, 2, 0, 2], [0, 2, 0, 0]] });
    expect(fitScan(HouseDocument.parse(HOUSE).raw(), other)!.share).toBeLessThan(FITS);
    const at = nudgeScan(HouseDocument.parse(HOUSE).raw(), scan(BIG_ROOM), { rotate: 0, dx: 0.12, dy: -0.09 }, 'main');
    expect([at.dx, at.dy]).toEqual([0, 0]);
    const far = nudgeScan(HouseDocument.parse(HOUSE).raw(), scan(BIG_ROOM), { rotate: 0, dx: 30, dy: 0 }, 'main');
    expect([far.dx, far.dy, far.share]).toEqual([30, 0, 0]);
  });
  test('a house without walls gives no place', () => { expect(fitScan({ floors: [{ id: 'g', z: 0, walls: [] }] }, scan(BIG_ROOM))).toBeNull(); });
});

describe('what is taken', () => {
  test('new things are ticked, what the scan was unsure of is not; one batch of commands adds them and a second scan finds nothing new', () => {
    const { doc, r } = look(HOUSE, scan(BIG_ROOM, { deg: 40, ox: 1, oy: 2 })), things = takenOf(r.things, usual);
    expect(things.map((x) => x.s.label)).toEqual(['new window on north', 'new sofa']);
    expect(r.things.find((x) => x.s.data.category === 'chair')!.notes).toEqual(['unsure']);
    const staged = stageScan(doc, things);
    expect([staged.refused, staged.measured]).toEqual([[], []]);
    expect(doc.toString()).toBe(HOUSE);                        // staging is on a copy
    runStaged(doc, staged);
    const text = doc.toString();
    expect(text).toBe(staged.doc.toString());
    expect(text).toContain('# a comment that must survive');
    const north = doc.raw().floors[0].walls.find((w: any) => w.id === 'north');
    expect([north.from, north.to]).toEqual([[8, 5], [0, 5]]);   // the long wall is not cut down to the room
    expect(north.openings[0]).toMatchObject({ type: 'window', width: 1.4, sill: 0.9, head: 2.1 });
    expect(Math.abs(north.openings[0].offset + 0.7 - 5.06)).toBeLessThan(0.02);    // 2 m from the room's corner, at x = 2.94
    loadHouse(text);
    const again = look(text, scan(BIG_ROOM, { deg: -110, ox: 7, oy: 0 }));
    expect(names(again.r, 'new')).toEqual(['object']);         // only the chair that was left out
    expect(names(again.r, 'differs')).toEqual([]);
    expect(takenOf(again.r.things, usual)).toEqual([]);
  });

  test('a wall somewhere else differs, both measurements shown, and is left alone unless ticked', () => {
    const { doc, r } = look(HOUSE, scan(WIDER)), differs = r.things.filter((x) => x.state === 'differs');
    expect(differs.map((x) => [x.s.data.ref, x.keep, x.shows])).toEqual([['between', false, [{ what: 'moved', now: null, scan: 0.3 }]]]);
    expect(takenOf(r.things, usual)).toEqual([]);
    const staged = stageScan(doc, takenOf(r.things, (x) => x.state === 'differs'));
    expect(staged.refused).toEqual([]);
    const f = staged.doc.raw().floors[0], w = (id: string) => f.walls.find((x: any) => x.id === id);
    expect([w('between').from, w('between').to]).toEqual([[5.3, 0], [5.3, 5]]);
    expect([w('south').to, w('north').from]).toEqual([[8, 0], [8, 5]]);
    expect(f.rooms.map((x: any) => Math.abs(polyArea(x.points)))).toEqual([26.5, 13.5]);      // the rooms follow their wall
  });

  test('a door of another width shows both; only that changes', () => {
    const { doc, r } = look(HOUSE, scan({ ...BIG_ROOM, doors: [[0, 1.3, 1.2, 2.07]] })), door = r.things.find((x) => x.state === 'differs')!;
    expect(door.shows).toEqual([{ what: 'width', now: 0.9, scan: 1.2 }]);
    const staged = stageScan(doc, [door]), front = staged.doc.raw().floors[0].walls[0].openings[0];
    expect([staged.refused.length, front.width, front.offset, front.door, front.guessed]).toEqual([0, 1.2, 0.85, undefined, ['width']]);
  });

  test('confirmed measurements are named and never change without the unlock', () => {
    const held = HOUSE.replace('{id: between,', '{id: between, confirmed: [position, length],');
    const { doc, r } = look(held, scan(WIDER)), wall = r.things.find((x) => x.state === 'differs')!;
    expect(wall.confirmed).toEqual(['position', 'length']);
    const staged = stageScan(doc, [wall]);
    expect(staged.measured.map((v) => `${v.id}:${v.quantity}`)).toEqual(['between:position']);
    expect(() => runStaged(doc.clone(), staged)).toThrow(/confirmed/);
    const d = doc.clone();
    runStaged(d, staged, ['between:position']);
    expect(d.raw().floors[0].walls[4]).toMatchObject({ from: [5.3, 0], confirmed: ['length'] });
  });

  test('a window where the house has a door cannot be taken; a door needs its new wall', () => {
    const { r } = look(HOUSE, scan({ ...BIG_ROOM, doors: [], windows: [[0, 1.3, 0.9, 1.2, 0.9]] }));
    expect(r.things.find((x) => x.s.kind === 'opening')).toMatchObject({ state: 'new', barred: true, keep: false, notes: ['other-opening'] });
    const annex: MadeUp = { walls: [...BIG_ROOM.walls, [2, 0.15, 2, 4.85]], doors: [[4, 2, 0.8]] }, s = look(HOUSE, scan(annex));
    const wall = s.r.things.find((x) => x.state === 'new' && x.s.kind === 'wall')!, door = s.r.things.find((x) => x.state === 'new' && x.s.kind === 'opening')!;
    expect(door.needs).toEqual([wall.key]);
    expect(takenOf(s.r.things, (x) => x !== wall).includes(door)).toBe(false);
    const staged = stageScan(s.doc, takenOf(s.r.things, usual)), added = staged.doc.raw().floors[0].walls.at(-1);
    expect(staged.refused).toEqual([]);
    expect([added.from, added.to]).toEqual([[2, 0], [2, 5]]);     // to the middles of the walls it meets
    expect(added.openings.length).toBe(1);
  });

  test('two rooms scanned on either side of a wall are that one wall', () => {
    const both: MadeUp = { walls: [...BIG_ROOM.walls, [5.06, 0.15, 7.85, 0.15], [7.85, 0.15, 7.85, 4.85], [7.85, 4.85, 5.06, 4.85], [5.06, 4.85, 5.06, 0.15]] };
    const { r } = look(HOUSE, scan(both, { deg: 12 }));
    expect([names(r, 'new'), names(r, 'differs')]).toEqual([[], []]);
  });

  test('a storey above the house is a new floor with all on it; without the floor nothing of it is taken', () => {
    const up = scan({ ...BIG_ROOM, story: 1 }), low = scan(BIG_ROOM);
    const cap = { ...low, walls: [...low.walls, ...up.walls], openings: low.openings, objects: [...low.objects, ...up.objects], levels: { ...low.levels, ...up.levels } };
    const { doc, r } = look(HOUSE, cap), floor = r.things.find((x) => x.s.kind === 'floor' && x.state === 'new')!;
    expect(r.floors.map((f) => f.isNew)).toEqual([false, true]);
    expect(takenOf(r.things, (x) => x !== floor && x.keep).every((x) => x.floor === 'main')).toBe(true);
    const staged = stageScan(doc, takenOf(r.things, usual));
    expect(staged.refused).toEqual([]);
    expect(staged.doc.raw().floors.map((f: any) => [f.id, f.walls.length])).toEqual([['main', 5], ['scan-f1', 4]]);
    expect(names(look(staged.doc.toString(), cap).r, 'new')).toEqual(['object', 'object']);      // the two unsure chairs
  });
});

describe('a scan as a new house', () => {
  test('two storeys come in, straight and named; the same scan on it finds everything the same', () => {
    const cap = readScan(fixture('roomplan.json')), made = houseOfScan(cap, 'Scan: "one"', (w, n) => (w === 'storey' ? `Storey ${n}` : w)), raw = HouseDocument.parse(made.text).raw();
    loadHouse(made.text);
    expect(made.refused).toEqual([]);
    expect(raw.house).toBe('Scan: "one"');
    expect(raw.floors.map((f: any) => [f.name, f.walls.length, f.rooms.length, f.furniture.length])).toEqual([['Storey 1', 4, 1, 1], ['Storey 2', 6, 1, 1]]);
    expect(made.text).not.toMatch(/confirmed|roomplan\.json/);
    expect(new Set(look(made.text, cap).r.things.map((x) => x.state))).toEqual(new Set(['same']));
  });
  test('a turned scan is straightened, its corner at the origin', () => {
    const made = houseOfScan(scan(BIG_ROOM, { deg: 25, ox: 50, oy: 9 }), 'x'), raw = HouseDocument.parse(made.text).raw();
    expect(made.turned).toBeCloseTo(-25, 1);
    expect(raw.floors[0].walls.flatMap((w: any) => [...w.from, ...w.to]).every((v: number) => v >= -0.062 && v < 4.9)).toBe(true);
    expect(raw.floors[0].walls.every((w: any) => Math.min(Math.abs(w.from[0] - w.to[0]), Math.abs(w.from[1] - w.to[1])) < 0.002)).toBe(true);
  });
});

describe('a scan sees faces, a house has middles', () => {
  test('two rooms scanned become walls to the middle, the one between them as thick as it is', () => {
    const made = houseOfScan(scan({ walls: [[0, 0, 4, 0], [4, 0, 4, 3], [4, 3, 0, 3], [0, 3, 0, 0], [4.2, 0, 7, 0], [7, 0, 7, 3], [7, 3, 4.2, 3], [4.2, 3, 4.2, 0]], sections: [['kitchen', 1, 1]] }), 'x'), f = HouseDocument.parse(made.text).raw().floors[0];
    expect(made.refused).toEqual([]);
    const upright = f.walls.filter((w: any) => w.from[0] === w.to[0]).map((w: any) => [w.from[0], w.thickness ?? null]).sort((a: any, b: any) => a[0] - b[0]);
    expect(upright).toEqual([[-0.06, null], [4.1, 0.2], [7.06, null]]);
    expect(made.things.filter((x) => x.s.kind === 'room').map((x) => Math.round(x.shows[0]!.scan * 100) / 100).sort()).toEqual([12.98, 9.24]);
  });
});

describe('files that are no room scan', () => {
  const key = (text: string) => { try { readScan(text); return 'read'; } catch (e) { if (e instanceof ScanError) return e.key; throw e; } };
  const room = () => roomPlan(BIG_ROOM) as any;
  test('each is refused in plain words', () => {
    expect(key('{"walls": [')).toBe('text');
    expect([key('[]'), key('null'), key('7'), key('{"name": "x", "dependencies": {}}')]).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
    expect([key('{"walls": [], "doors": []}'), key('{"format": "room-scan", "walls": []}')]).toEqual(['empty', 'empty']);
    const bent = room(); bent.walls[1].transform = [1, 2]; expect(key(JSON.stringify(bent))).toBe('damaged');
    const odd = room(); odd.walls[0].confidence = { toString: {} }; expect(key(JSON.stringify(odd))).toBe('damaged');
    const far = room(); far.walls[0].transform[12] = 1e9; expect(key(JSON.stringify(far))).toBe('size');
    const many = room(); many.walls = Array.from({ length: SCAN_LIMITS.walls + 1 }, (_, i) => ({ ...many.walls[0], identifier: `w${i}` })); expect(key(JSON.stringify(many))).toBe('big');
    const tower = room(); tower.walls = Array.from({ length: 9 }, (_, i) => ({ ...tower.walls[0], identifier: `w${i}`, story: i * 1000 })); expect(key(JSON.stringify(tower))).toBe('size');
    expect(key('x'.repeat(SCAN_LIMITS.bytes + 1))).toBe('big');
  });
  test('names from the file that JavaScript objects have are only names', () => {
    const sly = room(); sly.objects[0].category = { constructor: {} }; sly.sections[0].label = '__proto__';
    const made = houseOfScan(readScan(JSON.stringify(sly)), 'x');
    expect(HouseDocument.parse(made.text).raw().floors[0].furniture[0]).toMatchObject({ type: 'box', name: 'constructor' });
  });
  test('every refusal is in the list the language check reads', () => { expect([...SCAN_WORDS].sort()).toEqual(Object.values(SCAN_REFUSALS).slice().sort()); });
});
