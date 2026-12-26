// #678: new walls with the outside on one side are marked outer; what may be outer but does not show is left and said.
import { describe, expect, test } from 'bun:test';
import { stringify } from 'yaml';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { allOps, suggestAll, type CaptureSet } from '../src/core/capture-suggest.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { markOuter } from '../src/core/outer-walls.ts';
import { houseOfScan, reviewScan, stageScan, takenOf } from '../src/core/scan-review.ts';
import { tracePlan } from '../src/core/trace-plan.ts';
import { traceSuggestions } from '../src/core/trace-suggest.ts';
import type { CapOpening, Capture } from '../src/io/capture-import.ts';
import { roomFloorArea } from '../src/geom/stairwell.ts';
import { readScan } from '../src/io/scan-read.ts';
import { roomPlan, type MadeUp } from './fixtures/scan/made-up.ts';
import { draw, type Plan, type PlanWall } from './fixtures/trace/draw.ts';

type L = [number, number, number, number, number?];
const E = 0.3, I = 0.12;
const empty = (walls: unknown[] = [], rooms: unknown[] = []) => HouseDocument.parse(stringify({ house: 'T', floors: [{ id: 'main', z: 0, walls, rooms }] }));
/** A plan (or a scan, with windows on the walls numbered) of straight walls as suggestions on an empty floor. */
function plan(lines: L[], o: { format?: Capture['format']; windows?: number[]; house?: HouseDocument } = {}): CaptureSet {
  const openings = (o.windows ?? []).map((i): CapOpening => { const [a, b, c, d] = lines[i]!; return { type: 'window', wall: i, at: [(a + c) / 2, (b + d) / 2], width: 1, height: 1.2, sill: 0.9, confidence: 1, src: { file: 'p', kind: 'opening', index: i } }; });
  const cap: Capture = { file: 'p', format: o.format ?? 'plan-csv', walls: lines.map(([a, b, c, d, t], index) => ({ from: [a, b], to: [c, d], thickness: t ?? E, confidence: 1, src: { file: 'p', kind: 'wall', index } })), openings, objects: [], warnings: [], alignment: { rotate: 0, translate: [0, 0], scale: 1 } };
  return suggestAll((o.house ?? empty()).raw(), cap, {});
}
/** The numbers of the walls marked outer, and the others that are spoken of. */
const told = (set: CaptureSet) => {
  const index = (id: string) => set.suggestions.find((s) => s.id === id)!.source[0]!.index;
  return { outer: set.suggestions.filter((s) => s.data.outer).map((s) => s.source[0]!.index).sort((a, b) => a - b), left: Object.fromEntries((set.outside?.unmarked ?? []).map((u) => [index(u.id), u.why])) };
};
const BOX: L[] = [[0, 0, 10, 0], [10, 0, 10, 8], [10, 8, 0, 8], [0, 8, 0, 0]];

describe('a plan', () => {
  test('a box with inner walls: only the four round it, and the edit writes them', () => {
    const set = plan([...BOX, [4, 0, 4, 8, I], [4, 4, 10, 4, I]]);
    expect(told(set)).toEqual({ outer: [0, 1, 2, 3], left: {} });
    const doc = empty();
    applyCommands(doc, allOps(set, doc.raw()) as EditCommand[]);
    expect((doc.raw().floors[0].walls as any[]).map((w) => w.outer)).toEqual([true, true, true, true, undefined, undefined]);
  });
  test('an L: the walls in its notch too', () => {
    expect(told(plan([[0, 0, 10, 0], [10, 0, 10, 4], [10, 4, 5, 4], [5, 4, 5, 8], [5, 8, 0, 8], [0, 8, 0, 0], [5, 0, 5, 4, I]]))).toEqual({ outer: [0, 1, 2, 3, 4, 5], left: {} });
  });
  test('a closed court has "rooms" on both sides: not marked, but spoken of', () => {
    const set = plan([[0, 0, 12, 0], [12, 0, 12, 12], [12, 12, 0, 12], [0, 12, 0, 0], [4, 4, 8, 4], [8, 4, 8, 8], [8, 8, 4, 8], [4, 8, 4, 4], [0, 6, 4, 6, I], [8, 6, 12, 6, I]]);
    expect(told(set)).toEqual({ outer: [0, 1, 2, 3], left: {} });
    expect(set.outside!.courts).toEqual([[6, 6]]);
    // open to one side it is outside, and wide enough to be no passage
    const open = plan([[0, 0, 12, 0], [12, 0, 12, 12], [12, 12, 8, 12], [8, 12, 8, 4], [8, 4, 4, 4], [4, 4, 4, 12], [4, 12, 0, 12], [0, 12, 0, 0]]);
    expect(told(open)).toEqual({ outer: [0, 1, 2, 3, 4, 5, 6, 7], left: {} });
  });
  test('one line that is outer first and then runs on inside is left, with where to split it', () => {
    // y = 4 from x 0 to 10: north of it lies a room for x under 5 only
    const set = plan([[0, 0, 10, 0], [10, 0, 10, 4], [0, 4, 10, 4], [0, 0, 0, 8], [0, 8, 5, 8], [5, 8, 5, 4]]);
    expect(told(set)).toEqual({ outer: [0, 1, 3, 4, 5], left: { 2: 'mixed' } });
    expect(Math.abs(set.outside!.unmarked[0]!.at! - 5)).toBeLessThan(0.3);
  });
  test('a part of a floor: a wall toward an area that is not closed is left', () => {
    // a closed room, and to its east the beginning of more
    const set = plan([[0, 0, 5, 0], [5, 0, 5, 4], [5, 4, 0, 4], [0, 4, 0, 0], [5, 0, 9, 0], [5, 4, 9, 4]]);
    const { outer, left } = told(set);
    expect(outer).not.toContain(1);
    expect(left[1]).toBe('beyond');
    // the south wall goes on past the room: it is one line that is outer along the room only
    expect(left[0]).toBe('beyond');
    expect(outer).toEqual([3]);
    expect(told(plan([[0, 0, 5, 0], [5, 0, 5, 4], [0, 4, 0, 0]])).outer).toEqual([]);
    expect(told(plan([[0, 0, 5, 0], [5, 0, 5, 4], [0, 4, 0, 0]])).left).toEqual({ 0: 'open', 1: 'open', 2: 'open' });
  });
  test('the house keeps what it has, and its rooms are inside', () => {
    const house = empty([{ id: 'mine', from: [10, 0], to: [10, 8] }], [{ key: 'r', name: 'R', points: [[10, 0], [14, 0], [14, 8], [10, 8]] }]), before = JSON.stringify(house.raw().floors[0].walls);
    const set = plan([BOX[0]!, BOX[2]!, BOX[3]!, [4, 0, 4, 8, I], [10, 8, 14, 8]], { house });
    expect(told(set)).toEqual({ outer: [0, 1, 2], left: {} });       // the two in the north are one line, one wall
    applyCommands(house, allOps(set, house.raw()) as EditCommand[]);
    expect(JSON.stringify(house.raw().floors[0].walls.slice(0, 1))).toBe(before);
  });
  test('marks follow the walls that are kept', () => {
    const set = plan(BOX);
    markOuter(empty().raw(), set, (s) => s.source[0]!.index !== 1);
    expect(told(set)).toEqual({ outer: [], left: { 0: 'open', 2: 'open', 3: 'open' } });
    markOuter(empty().raw(), set);
    expect(told(set).outer).toEqual([0, 1, 2, 3]);
  });
});

describe('a room scan sees only the inside', () => {
  test('a wall with a window is outer, and those in line with it; the rest are left and said', () => {
    expect(told(plan(BOX, { format: 'roomplan', windows: [0] }))).toEqual({ outer: [0], left: { 1: 'unseen', 2: 'unseen', 3: 'unseen' } });
    // two rooms side by side: the south walls are one line
    const two = plan([[0, 0, 4, 0, 0.3], [4, 0, 4, 4, I], [4, 4, 0, 4], [0, 4, 0, 0], [4, 0, 8, 0, 0.2], [8, 0, 8, 4], [8, 4, 4, 4]], { format: 'room-scan', windows: [0, 5] });
    const { outer, left } = told(two);
    expect(outer).toContain(0); expect(outer).toContain(5);
    expect(outer).not.toContain(1); expect(left[1]).toBeUndefined();
  });
});

describe('a traced picture', () => {
  const wall = (x0: number, y0: number, x1: number, y1: number, t: number, gaps?: PlanWall['gaps']): PlanWall => ({ from: [x0, y0], to: [x1, y1], t, ...(gaps ? { gaps } : {}) });
  const L_SHAPE: Plan = { size: [10, 8], furniture: 'none', rooms: [], walls: [
    wall(0, 0, 5, 0, E, [{ at: 1.5, w: 1.4, as: 'window' }]), wall(5, 0, 5, 3.5, E), wall(5, 3.5, 10, 3.5, E, [{ at: 2, w: 1.2, as: 'window' }]), wall(10, 3.5, 10, 8, E), wall(0, 8, 10, 8, E, [{ at: 6, w: 1, as: 'door' }]), wall(0, 0, 0, 8, E),
    wall(5, 3.5, 5, 8, I, [{ at: 1.5, w: 0.9, as: 'door' }]), wall(0, 4.5, 5, 4.5, I),
  ] };
  const mpp = 0.0125, d = draw({ plan: L_SHAPE, style: 'solid', mpp, text: false }), pic = { width: d.width, height: d.height, aspect: d.height / d.width }, place = { at: [0, 0] as [number, number], width: d.width * mpp, rot: 0 };
  const raw = empty().raw();
  test('an L-shaped plan with doors and windows, and with every gap left open', () => {
    for (const openings of [true, false]) {
      const set = traceSuggestions(raw, 'main', tracePlan(d, mpp), place, pic, 'plan.png', { openings }), walls = set.suggestions.filter((s) => s.kind === 'wall' && s.confidence >= 0.5);
      expect(walls.length).toBeGreaterThanOrEqual(7);
      for (const s of walls) expect([s.data.thickness > 0.2, s.data.outer === true]).toEqual([s.data.thickness > 0.2, s.data.thickness > 0.2]);
      expect(set.outside!.unmarked).toEqual([]);
    }
  });
  test('cropped through the house: the wall at the cut is not taken for an outer one', () => {
    // the picture ends 5 cm right of the wall at x = 5 (its lower part an inner wall)
    const w = Math.round((5 + 2.2 + 0.11) / mpp), data = new Uint8Array(w * d.height);
    for (let y = 0; y < d.height; y++) data.set(d.data.subarray(y * d.width, y * d.width + w), y * w);
    const set = traceSuggestions(raw, 'main', tracePlan({ width: w, height: d.height, data }, mpp), { at: [0, 0], width: w * mpp, rot: 0 }, { width: w, height: d.height, aspect: d.height / w }, 'plan.png');
    const right = set.suggestions.filter((s) => s.kind === 'wall' && s.data.from[0] === s.data.to[0]).sort((a, b) => b.data.from[0] - a.data.from[0])[0]!;
    expect(right.data.outer).toBeUndefined();
    expect(set.outside!.unmarked.find((u) => u.id === right.id)?.why).toBe('edge');
    expect(set.outside!.marked).toBeGreaterThanOrEqual(2);
  });
});

describe('a scan with no thicknesses: marking outer walls moves no face and changes no room', () => {
  /** counter-clockwise rooms, the scanned lines being the walls' faces */
  const ring = (p: [number, number][]): MadeUp['walls'] => p.map((a, i) => { const b = p[(i + 1) % p.length]!; return [a[0], a[1], b[0], b[1]]; });
  const SHAPES: [string, MadeUp, number][] = [
    ['a rectangle', { walls: ring([[0, 0], [5, 0], [5, 4], [0, 4]]), windows: [[0, 2, 1.2, 1.2, 0.9], [1, 2, 1.2, 1.2, 0.9], [2, 2, 1.2, 1.2, 0.9], [3, 2, 1.2, 1.2, 0.9]] }, 4],
    ['an L', { walls: ring([[0, 0], [6, 0], [6, 3], [3, 3], [3, 5], [0, 5]]), windows: [[0, 2, 1.2, 1.2, 0.9], [2, 1.5, 1, 1.2, 0.9], [3, 1, 0.8, 1.2, 0.9]] }, 3],
    ['one wall with a window', { walls: ring([[0, 0], [5, 0], [5, 4], [0, 4]]), windows: [[2, 1.5, 1.4, 1.2, 0.9]], doors: [[0, 1.3, 0.9]] }, 1],
  ];
  /** The same house as it was before marks: outer walls and their thickness not written. */
  const unmarked = (text: string) => { const raw = HouseDocument.parse(text).raw(); for (const f of raw.floors) for (const w of f.walls) if (w.outer && w.id !== 'mine') { delete w.outer; delete w.thickness; delete w.guessed; delete w.provenance; } return loadHouse(stringify(raw)).house; };
  const built = (h: ReturnType<typeof unmarked>) => h.floors.map((f) => ({ walls: f.walls.map((w) => [w.rect, w.ops.map((o) => [o.kind, o.a, o.b])]), rooms: f.rooms.map((r) => [r.points, r.rects, roomFloorArea(f, r).area]) }));
  const same = (text: string, marked: number) => {
    const walls = HouseDocument.parse(text).raw().floors[0].walls.filter((w: any) => w.outer && w.id !== 'mine'), now = loadHouse(text).house;
    expect(walls.length).toBe(marked);
    for (const w of walls) { expect(w.guessed).toContain('thickness'); expect(w.confirmed).toBeUndefined(); expect([w.provenance.thickness.kind, w.provenance.thickness.source]).toEqual(['estimated', undefined]); }
    expect(built(now)).toEqual(built(unmarked(text)));
    expect(now.floors[0]!.rooms.length).toBeGreaterThan(0);
    return now;
  };
  for (const [name, room, marked] of SHAPES) {
    const cap = readScan(JSON.stringify(roomPlan(room, { deg: 20, ox: 3, oy: -2 })));
    test(`${name}: as a new house, and through the review into a house with its own sizes`, () => {
      const now = same(houseOfScan(cap, 'x').text, marked), f = now.floors[0]!;
      // the inside from face to face is what was scanned, whichever walls are marked
      const xs = f.walls.filter((w) => !w.horiz).map((w) => w.rect), ys = f.walls.filter((w) => w.horiz).map((w) => w.rect);
      const wide = Math.max(...xs.map((r) => r[0])) - Math.min(...xs.map((r) => r[2])), deep = Math.max(...ys.map((r) => r[1])) - Math.min(...ys.map((r) => r[3]));
      const all = room.walls.flatMap((w) => [[w[0], w[1]], [w[2], w[3]]]), size = [0, 1].map((k) => Math.max(...all.map((p) => p[k]!)));
      expect([wide, deep].map((v) => Math.round(v * 100) / 100).sort()).toEqual(size.sort());

      const house = stringify({ house: 'H', defaults: { wall: 0.1, outer_wall: 0.4 }, floors: [{ id: 'main', z: 0, wall: 0.14, walls: [{ id: 'mine', from: [30, 0], to: [36, 0], outer: true, confirmed: ['length'] }], rooms: [], furniture: [] }] });
      const doc = HouseDocument.parse(house), before = JSON.stringify(doc.raw().floors[0].walls[0]), r = reviewScan(doc.raw(), cap, { rotate: -20, dx: 0, dy: 0 }, 'main');
      const staged = stageScan(doc, takenOf(r.things, () => true));
      expect(staged.refused).toEqual([]);
      const raw = staged.doc.raw();
      expect(JSON.stringify(raw.floors[0].walls[0])).toBe(before);
      expect(raw.floors[0].walls.filter((w: any) => w.outer && w.id !== 'mine').map((w: any) => w.thickness)).toEqual(Array(marked).fill(0.14));     // the floor's own usual size
      same(staged.doc.toString(), marked);
    });
  }
  test('through the command line\'s suggestions too; a thickness the file gives is kept', () => {
    const cap = readScan(JSON.stringify(roomPlan(SHAPES[0]![1]))), doc = empty(), set = suggestAll(doc.raw(), cap, {});
    applyCommands(doc, allOps(set, doc.raw()) as EditCommand[]);
    same(doc.toString(), 4);
    const own = plan(BOX, { format: 'room-scan', windows: [0] });
    expect(own.suggestions.find((s) => s.data.outer)!.data).toMatchObject({ thickness: 0.3 });
    expect(own.suggestions.some((s) => s.data.usual)).toBe(false);
  });
});
