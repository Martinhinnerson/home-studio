// Walls split where other walls meet them (#363), and moving one part of a straight line leaves the others
// straight.
import { describe, expect, test, setDefaultTimeout } from 'bun:test';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import { roomRing } from '../src/core/ops/room-follow.ts';
import { buildFloor, floorOptions } from '../src/geom/floor.ts';
import { butted } from '../src/geom/butt.ts';
import { Materials } from '../src/geom/materials.ts';
import { ceilingOf } from '../src/geom/site.ts';
import type { House, P2 } from '../src/core/spec.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const w = (x0: number, y0: number, x1: number, y1: number, extra = '') => `{from: [${x0}, ${y0}], to: [${x1}, ${y1}]${extra}}`;
const wrap = (walls: string[], rooms: string[] = []) => `# a made-up floor
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
${walls.map((x) => `      - ${x}`).join('\n')}
${rooms.length ? `    rooms:\n${rooms.map((r) => `      - ${r}`).join('\n')}\n` : ''}`;
const stage = (text: string, ...c: unknown[]) => {
  const r = stageCommands(text, c as EditCommand[]);
  const floor = r.document.raw().floors[0];
  return { text: r.document.toString(), change: r.changes[0] as any, changes: r.changes as any[], walls: floor.walls as any[], rooms: (floor.rooms ?? []) as any[] };
};
const lines = (walls: any[]) => walls.map((x) => (Array.isArray(x) ? x : [...x.from, ...x.to]));

const SHELL = [w(0, 0, 10, 0), w(10, 0, 10, 8), w(10, 8, 0, 8), w(0, 8, 0, 0)];
// the long wall y=4 in three parts (4, 5, 6); a wall below at x=3 (7) and one above at x=7 (8)
const PARTS = [...SHELL, w(0, 4, 3, 4), w(3, 4, 7, 4, ', openings: [{type: door, offset: 1, width: 0.9}]'), w(7, 4, 10, 4), w(3, 0, 3, 4), w(7, 4, 7, 8)];
const ROOMS = [
  '{key: a, rects: [[0, 0, 3, 4]]}', '{key: b, rects: [[3, 0, 10, 4]]}',
  '{key: c, rects: [[0, 4, 7, 8]]}', '{key: d, rects: [[7, 4, 10, 8]]}',
];
const HOUSE = wrap(PARTS, ROOMS);
const UP = [[0, 4, 3, 4], [3, 4.5, 7, 4.5], [7, 4, 10, 4], [3, 0, 3, 4.5], [7, 4, 7, 8]];

describe('moving one part of a straight line', () => {
  test('the other parts stay; a crossing wall stretches, or already reaches the moved end', () => {
    for (const cmd of [
      { op: 'wall.move', wall: 'main.walls[5]', by: [0, 0.5] },
      { op: 'group.move', refs: ['main.walls[5]'], by: [0, 0.5] },
      { op: 'room.move-side', room: 'a', side: 'n', by: 0.5 },
    ]) {
      const r = stage(HOUSE, cmd);
      // room a's side is wall 4: it moves instead of wall 5
      if (cmd.op === 'room.move-side') { expect(lines(r.walls).slice(4)).toEqual([[0, 4.5, 3, 4.5], [3, 4, 7, 4], [7, 4, 10, 4], [3, 0, 3, 4.5], [7, 4, 7, 8]]); continue; }
      // x=3 runs behind the move: pulled along. x=7 runs ahead: it already reaches the moved end
      expect(lines(r.walls).slice(4)).toEqual(UP);
      expect(r.walls[5].openings).toEqual([{ type: 'door', offset: 1, width: 0.9 }]);
    }
    const down = stage(HOUSE, { op: 'wall.move', wall: 'main.walls[5]', by: [0, -0.5] });
    expect(lines(down.walls).slice(4)).toEqual([[0, 4, 3, 4], [3, 3.5, 7, 3.5], [7, 4, 10, 4], [3, 0, 3, 4], [7, 3.5, 7, 8]]);
    expect(down.change.moved.sort()).toEqual(['main.walls[5]', 'main.walls[8]']);
  });

  test('the rooms take the jogs', () => {
    const r = stage(HOUSE, { op: 'wall.move', wall: 'main.walls[5]', by: [0, 0.5] });
    expect(r.rooms[0].rects).toEqual([[0, 0, 3, 4]]);
    expect(roomRing(r.rooms[1])).toEqual([[3, 0], [10, 0], [10, 4], [7, 4], [7, 4.5], [3, 4.5]]);
    expect(roomRing(r.rooms[2])).toEqual([[0, 4], [3, 4], [3, 4.5], [7, 4.5], [7, 8], [0, 8]]);
    expect(r.rooms[3].rects).toEqual([[7, 4, 10, 8]]);
    expect(r.text).toContain('# a made-up floor');
  });

  test('a wall crossing right through, and walls on both sides of one joint', () => {
    const cross = wrap([w(0, 4, 3, 4), w(3, 4, 7, 4), w(3, 0, 3, 8)]);
    expect(lines(stage(cross, { op: 'wall.move', wall: 'main.walls[1]', by: [0, 0.5] }).walls)).toEqual([[0, 4, 3, 4], [3, 4.5, 7, 4.5], [3, 0, 3, 8]]);
    const both = wrap([w(0, 4, 3, 4), w(3, 4, 7, 4), w(3, 0, 3, 4), w(3, 4, 3, 8)]);
    expect(lines(stage(both, { op: 'wall.move', wall: 'main.walls[1]', by: [0, 0.5] }).walls)).toEqual([[0, 4, 3, 4], [3, 4.5, 7, 4.5], [3, 0, 3, 4.5], [3, 4.5, 3, 8]]);
    expect(() => stage(both, { op: 'wall.move', wall: 'main.walls[1]', by: [0, 4] })).toThrow('no length');
  });

  test('a short crossing wall ahead is lengthened, unless other walls are joined at its end', () => {
    const stub = wrap([w(0, 4, 3, 4), w(3, 4, 7, 4), w(3, 4, 3, 4.2)]);
    expect(lines(stage(stub, { op: 'wall.move', wall: 'main.walls[1]', by: [0, 0.5] }).walls)).toEqual([[0, 4, 3, 4], [3, 4.5, 7, 4.5], [3, 4, 3, 4.5]]);
    const held = wrap([w(0, 4, 3, 4), w(3, 4, 7, 4), w(3, 4, 3, 4.2), w(3, 4.2, 1, 4.2)]);
    expect(() => stage(held, { op: 'wall.move', wall: 'main.walls[1]', by: [0, 0.5] })).toThrow('past the end');
  });

  test('without a crossing wall the whole line moves, by all three commands', () => {
    const text = wrap([...SHELL, w(0, 4, 5, 4), w(5, 4, 10, 4)], ['{key: a, rects: [[0, 0, 10, 4]]}', '{key: b, rects: [[0, 4, 10, 8]]}']);
    for (const cmd of [
      { op: 'wall.move', wall: 'main.walls[4]', by: [0, 0.5] },
      { op: 'group.move', refs: ['main.walls[4]'], by: [0, 0.5] },
      { op: 'room.move-side', room: 'a', side: 'n', by: 0.5 },
    ]) {
      const r = stage(text, cmd);
      expect(lines(r.walls).slice(4)).toEqual([[0, 4.5, 5, 4.5], [5, 4.5, 10, 4.5]]);
      expect(r.rooms.map((x) => x.rects)).toEqual([[[0, 0, 10, 4.5]], [[0, 4.5, 10, 8]]]);
    }
  });

  test('along its own line, detach, keep_rooms and fixed', () => {
    expect(lines(stage(HOUSE, { op: 'wall.move', wall: 'main.walls[5]', by: [0.5, 0] }).walls).slice(4)).toEqual([[0, 4, 3.5, 4], [3.5, 4, 7.5, 4], [7.5, 4, 10, 4], [3, 0, 3.5, 4], [7.5, 4, 7, 8]]);      // joined corners follow, as before
    const alone = stage(HOUSE, { op: 'wall.move', wall: 'main.walls[5]', by: [0, 0.5], detach: true });
    expect(lines(alone.walls).slice(4)).toEqual([[0, 4, 3, 4], [3, 4.5, 7, 4.5], [7, 4, 10, 4], [3, 0, 3, 4], [7, 4, 7, 8]]);
    expect(alone.rooms.map((x) => x.rects)).toEqual(stage(HOUSE, { op: 'wall.move', wall: 'main.walls[5]', by: [0, 0.5], keep_rooms: true }).rooms.map((x) => x.rects));
    expect(alone.rooms[1].rects).toEqual([[3, 0, 10, 4]]);
    const fixed = stage(wrap([w(0, 4, 5, 4), w(5, 4, 10, 4)]), { op: 'group.move', refs: ['main.walls[0]'], by: [0, 0.5], fixed: ['main.walls[1]'] });
    expect(lines(fixed.walls)).toEqual([[0, 4.5, 5, 4.5], [5, 4, 10, 4]]);
  });
});

// a T on the south wall from inside, and a long divider
const PLAIN = wrap([
  w(0, 0, 10, 0, ', outer: true, id: south, material: "#ddccbb", openings: [{type: window, offset: 1, width: 1.2, id: o-1}, {type: door, offset: 7, width: 0.9, door: {entity: binary_sensor.back}}]'),
  w(10, 0, 10, 8, ', outer: true'), w(10, 8, 0, 8, ', outer: true'), w(0, 8, 0, 0, ', outer: true'),
]);

describe('wall.add with split', () => {
  test('a wall that ends on another splits it there, only when asked', () => {
    const plain = stage(PLAIN, { op: 'wall.add', floor: 'main', from: [4, 0], to: [4, 8] });
    expect(plain.walls).toHaveLength(5);
    const r = stage(PLAIN, { op: 'wall.add', floor: 'main', from: [4, 0], to: [4, 8], split: true });
    expect(lines(r.walls)).toEqual([[0, 0, 4, 0], [10, 0, 10, 8], [10, 8, 4, 8], [0, 8, 0, 0], [4, 0, 4, 8], [4, 0, 10, 0], [4, 8, 0, 8]]);
    expect(r.change.split.map((c: any) => [c.wall, c.at])).toEqual([['main.walls[0]', [4, 0]], ['main.walls[2]', [4, 8]]]);
    expect(r.change.skipped).toBeUndefined();
    // ids, openings and the door's HA name stay; the new piece is like the old
    expect(r.walls[0]).toMatchObject({ id: 'south', openings: [{ type: 'window', offset: 1, width: 1.2, id: 'o-1' }] });
    expect(r.walls[5]).toMatchObject({ outer: true, material: '#ddccbb', openings: [{ type: 'door', offset: 3, width: 0.9, door: { entity: 'binary_sensor.back', name: expect.any(String) } }] });
    expect(r.walls[5].id).not.toBe('south');
  });

  test('a wall drawn across another splits both', () => {
    const r = stage(wrap([w(0, 4, 10, 4)]), { op: 'wall.add', floor: 'main', from: [5, 0], to: [5, 8], split: true });
    expect(lines(r.walls)).toEqual([[0, 4, 5, 4], [5, 0, 5, 4], [5, 4, 10, 4], [5, 4, 5, 8]]);
  });

  test('a wall drawn past the end of another is split there itself', () => {
    const r = stage(wrap([w(0, 4, 5, 4)]), { op: 'wall.add', floor: 'main', from: [5, 0], to: [5, 8], split: true });
    expect(lines(r.walls)).toEqual([[0, 4, 5, 4], [5, 0, 5, 4], [5, 4, 5, 8]]);
  });

  test('joints between walls that were there already are left', () => {
    const r = stage(wrap([w(0, 4, 10, 4), w(5, 0, 5, 4)]), { op: 'wall.add', floor: 'main', from: [0, 6], to: [3, 6], split: true });
    expect(r.walls).toHaveLength(3);
  });

  test('never inside an opening: that joint stays whole and is reported', () => {
    const text = wrap([w(0, 4, 10, 4, ', openings: [{type: open, offset: 4, width: 2}]'), w(5, 0, 5, 2)]);
    const r = stage(text, { op: 'wall.split-joints', floor: 'main' });
    expect(r.walls).toHaveLength(2);
    const inside = wrap([w(0, 4, 10, 4, ', openings: [{type: open, offset: 4, width: 2}]'), w(5, 0, 5, 4)]);
    const s = stage(inside, { op: 'wall.split-joints', wall: 'main.walls[0]' });
    expect(s.text).toBe(inside);
    expect(s.change.split).toEqual([]);
    expect(s.change.skipped).toEqual([{ wall: 'main.walls[0]', at: [5, 4], why: expect.stringContaining('inside the open') }]);
    // a window in the way of a new wall is refused as before
    expect(() => stage(PLAIN, { op: 'wall.add', floor: 'main', from: [1.5, 0], to: [1.5, 8], split: true })).toThrow('inside another wall');
  });
});

describe('wall.split-joints', () => {
  test('one wall or a whole floor; finish bands are cut with the wall', () => {
    const text = wrap([
      w(0, 4, 10, 4, ', finish: {n: ["#ffffff", {material: tiles, offset: 1, width: 5}, {material: wood, z: [0, 1]}], s: paint}'),
      w(3, 0, 3, 4), w(8, 4, 8, 8),
    ]).replace('floors:', 'materials: {paint: {color: "#eeeeee"}, tiles: {color: "#dddddd"}, wood: {color: "#aa8855"}}\nfloors:');
    const one = stage(text, { op: 'wall.split-joints', wall: 'main.walls[0]' });
    expect(one.change.split.map((c: any) => c.at)).toEqual([[8, 4], [3, 4]]);
    expect(lines(one.walls)).toEqual([[0, 4, 3, 4], [3, 0, 3, 4], [8, 4, 8, 8], [8, 4, 10, 4], [3, 4, 8, 4]]);
    const band = { material: 'wood', z: [0, 1] };
    expect(one.walls[0].finish).toEqual({ n: ['#ffffff', { material: 'tiles', offset: 1 }, band], s: 'paint' });
    expect(one.walls[4].finish).toEqual({ n: ['#ffffff', { material: 'tiles', width: 3 }, band], s: 'paint' });
    expect(one.walls[3].finish).toEqual({ n: ['#ffffff', band], s: 'paint' });
    expect(stage(text, { op: 'wall.split-joints', floor: 'main' }).walls).toHaveLength(5);
    // nothing left to split
    expect(stage(one.text, { op: 'wall.split-joints', floor: 'main' }).text).toBe(one.text);
    expect(() => stage(text, { op: 'wall.split-joints' })).toThrow('wall or floor');
  });

  test('a confirmed length stays whole without an unlock, and the new piece is not confirmed', () => {
    const text = wrap([w(0, 4, 10, 4, ', id: long, confirmed: [length, thickness]'), w(5, 0, 5, 4)]);
    const r = stage(text, { op: 'wall.split-joints', floor: 'main' });
    expect(r.text).toBe(text);
    expect(r.change.skipped).toEqual([{ wall: 'main.walls[0]', at: [5, 4], why: expect.stringContaining('long:length') }]);
    const drawn = stage(text, { op: 'wall.add', floor: 'main', from: [3, 4], to: [3, 8], split: true });
    expect(lines(drawn.walls)).toEqual([[0, 4, 10, 4], [5, 0, 5, 4], [3, 4, 3, 8]]);
    expect(drawn.change.skipped[0].why).toContain('long:length');
    const u = stage(text, { op: 'unlock', quantities: ['long:length'] }, { op: 'wall.split-joints', wall: 'long' });
    expect(u.walls).toHaveLength(3);
    expect(u.walls[0].confirmed).toEqual(['thickness']);
    expect(u.walls[2].confirmed).toEqual(['thickness']);
    expect(() => stage(text, { op: 'wall.split', wall: 'long', at: 5 })).toThrow('confirmed');
  });
});

/** Where walls stand: per floor and height, the sample points of a grid inside a wall and not in an opening. */
function solids(house: House): string[] {
  return house.floors.map((f) => {
    const walls = butted(f.walls).filter((x) => x.angle == null), hits: string[] = [];
    for (const z of [0.05, 1, 1.5, 2.2]) for (let x = -0.3; x < 12.4; x += 0.031) for (let y = -0.3; y < 9.4; y += 0.031) {
      let inside = false, hole = false;
      for (const wall of walls) {
        const [x0, y0, x1, y1] = wall.rect;
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const along = wall.horiz ? x : y;
        const open = wall.ops.some((o) => along > o.a && along < o.b && z > (o.kind === 'window' ? o.sill ?? f.sill : 0) && z < (o.kind === 'window' ? o.head ?? f.head : f.head));
        if (open) hole = true; else inside = true;
      }
      if (inside) hits.push(`${z} ${x.toFixed(3)} ${y.toFixed(3)}${hole ? ' h' : ''}`);
    }
    return hits.join('\n');
  });
}
/** The bounding box of everything built of walls, per floor. */
function boxes(house: House): number[][] {
  const mats = new Materials(house.materials);
  return house.floors.map((f, i) => {
    const opts = floorOptions(house, i), c = ceilingOf(f, house), box = [99, 99, 99, -99, -99, -99];
    if (c) Object.assign(opts, { ceil: c.ceil, ceilKinks: c.kinks, knee: c.knee });
    for (const node of buildFloor(f, house, mats, opts).objects) {
      if (!/^wall/.test(String(node.extras?.role))) continue;
      for (const g of node.mesh?.groups.values() ?? []) g.pos.forEach((v, k) => { const a = k % 3; box[a] = Math.min(box[a], v); box[a + 3] = Math.max(box[a + 3], v); });
    }
    return box.map((v) => Math.round(v * 1000) / 1000);
  });
}

type Line = [number, number, number, number];
const off = (p: P2, [ax, ay, bx, by]: Line) => {
  const L = Math.hypot(bx - ax, by - ay), u = Math.max(0, Math.min(L, ((p[0] - ax) * (bx - ax) + (p[1] - ay) * (by - ay)) / L));
  return Math.hypot(p[0] - ax - ((bx - ax) * u) / L, p[1] - ay - ((by - ay) * u) / L);
};
const contains = (ring: P2[], [x, y]: P2) => ring.reduce((n, a, i) => {
  const b = ring[(i + 1) % ring.length];
  return (a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !n : n;
}, false);

/** Ends that touched a wall still do, level and upright walls stay so, no two rooms overlap, and the room
 *  outlines that ran along walls still do. */
function sound(before: { walls: Line[]; rings: P2[][] }, after: { walls: Line[]; rings: P2[][] }, what: string) {
  const problems: string[] = [];
  before.walls.forEach((l, i) => {
    const n = after.walls[i]!;
    if (l[0] === l[2] && n[0] !== n[2] || l[1] === l[3] && n[1] !== n[3]) problems.push(`wall ${i} slants`);
    if (Math.hypot(n[2] - n[0], n[3] - n[1]) < 0.01) problems.push(`wall ${i} has no length`);
    for (const k of [0, 2]) {
      const touched = before.walls.some((o, j) => j !== i && off([l[k]!, l[k + 1]!], o) < 0.005);
      if (touched && !after.walls.some((o, j) => j !== i && off([n[k]!, n[k + 1]!], o) < 0.005)) problems.push(`wall ${i} came loose at [${n[k]}, ${n[k + 1]}]`);
    }
  });
  for (let x = 0.0517; x < 12; x += 0.1) for (let y = 0.0517; y < 9; y += 0.1) if (after.rings.filter((r) => contains(r, [x, y])).length > 1) { problems.push(`rooms overlap at ${x.toFixed(2)}, ${y.toFixed(2)}`); x = 99; break; }
  const onWalls = (s: typeof before) => s.rings.map((r) => r.every((a, i) => {
    const b = r[(i + 1) % r.length]!;
    return [0.1, 0.3, 0.5, 0.7, 0.9].every((t) => s.walls.some((o) => off([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], o) < 0.16));
  }));
  const was = onWalls(before);
  onWalls(after).forEach((ok, i) => { if (was[i] && !ok) problems.push(`room ${i} left its walls`); });
  expect({ what, problems }).toEqual({ what, problems: [] });
}

describe('the sample houses, split everywhere', () => {
  for (const name of ['small-villa', 'bungalow', 'hillside-house', 'city-apartment']) {
    test(name, async () => {
      const text = await Bun.file(`${import.meta.dir}/../examples/${name}/house.yaml`).text();
      const house = loadHouse(text, { lenient: true }).house;
      const split = stageCommands(text, house.floors.map((f) => ({ op: 'wall.split-joints' as const, floor: f.id })));
      expect(split.changes.flatMap((c: any) => c.skipped ?? [])).toEqual([]);
      const after = loadHouse(split.document.toString(), { lenient: true }).house;
      expect(boxes(after)).toEqual(boxes(house));
      expect(solids(after)).toEqual(solids(house));

      // every part, 0.3 m to both sides
      const cut = split.document.toString(), raw = split.document.raw();
      const view = (r: any, fi: number) => ({ walls: lines(r.floors[fi].walls) as Line[], rings: (r.floors[fi].rooms ?? []).map(roomRing) as P2[][] });
      let moved = 0, refused = 0;
      raw.floors.forEach((f: any, fi: number) => lines(f.walls ?? []).forEach(([ax, ay, bx, by]: number[], wi) => {
        const L = Math.hypot(bx! - ax!, by! - ay!);
        if (ax !== bx && ay !== by) return;                  // an angled wall's neighbours slant when it moves
        for (const d of [0.3, -0.3]) {
          let r;
          try { r = stageCommands(cut, [{ op: 'wall.move', wall: `${f.id}.walls[${wi}]`, by: [(-(by! - ay!) / L) * d, ((bx! - ax!) / L) * d] }]); } catch (e) {
            // a move that would strand an opening or close a room is refused
            expect((e as Error).message).toMatch(/another wall|overlap|stick out|no longer fit|close the room|no length|past the end|run past|off the end/);
            refused++;
            continue;
          }
          // walls joined to an angled wall turn it; only level and upright ones are checked for that
          sound(view(raw, fi), view(r.document.raw(), fi), `${name} ${f.id}.walls[${wi}] ${d}`);
          moved++;
        }
      }));
      expect(moved).toBeGreaterThan(refused * 3);
    }, 60000);
  }
});

describe('splitting a wall with electrical points (#506)', () => {
  const text = wrap([w(0, 0, 10, 0, `, electrical: [{id: o-a, type: outlet, offset: 2}, {id: o-b, type: outlet, offset: 7}, {id: sw-b, type: switch, offset: 9}]`), w(10, 0, 10, 8), w(10, 8, 0, 8), w(0, 8, 0, 0)])
    + `circuits:\n  - {id: c1, points: [o-a, o-b], switches: {sw-b: []}}\n`;
  test('each point goes to the piece it lies on, offset re-based, ids unique', () => {
    const r = stage(text, { op: 'wall.split', wall: 'main.walls[0]', at: 5 });
    expect(r.walls[0].electrical.map((q: any) => [q.id, q.offset])).toEqual([['o-a', 2]]);
    expect(r.walls[4].electrical.map((q: any) => [q.id, q.offset])).toEqual([['o-b', 2], ['sw-b', 4]]);
    const h = loadHouse(r.text).house;
    expect(h.floors[0].electrical!.map((q) => q.id).sort()).toEqual(['o-a', 'o-b', 'sw-b']);
  });
});
describe('rooms that share an open edge (#514)', () => {
  // a gallery and a landing meet along y=4.6 from x=3.5 to 6 with no wall between them
  const OPEN = wrap([
    ...SHELL.slice(0, 0), w(0, 0, 10, 0), w(10, 0, 10, 8), w(10, 8, 0, 8), w(0, 8, 0, 0),
    w(6, 0, 6, 4.6), w(0, 4.6, 3.5, 4.6), w(3.5, 4.6, 3.5, 8), w(6.5, 4.6, 6.5, 8), w(6.5, 4.6, 10, 4.6),
  ], [
    '{key: gallery, rects: [[0, 0, 6, 4.6]]}', '{key: bedroom, rects: [[6, 0, 10, 4.6]]}', '{key: kids, rects: [[0, 4.6, 3.5, 8]]}',
    '{key: landing, rects: [[3.5, 4.6, 6.5, 8]]}', '{key: bath, rects: [[6.5, 4.6, 10, 8]]}',
  ]);
  test('moving any wall leaves no two rooms overlapping', () => {
    const raw = loadHouse(OPEN, { lenient: true }).document.raw();
    const view = (r: any) => ({ walls: lines(r.floors[0].walls) as Line[], rings: (r.floors[0].rooms ?? []).map(roomRing) as P2[][] });
    let moved = 0;
    (lines(raw.floors[0].walls) as Line[]).forEach(([ax, ay, bx, by], wi) => {
      const L = Math.hypot(bx - ax, by - ay);
      for (const d of [0.3, -0.3, 0.9, -0.9]) {
        let r;
        try { r = stageCommands(OPEN, [{ op: 'wall.move', wall: `main.walls[${wi}]`, by: [(-(by - ay) / L) * d, ((bx - ax) / L) * d] }]); } catch { continue; }
        const after = view(r.document.raw()), bad: string[] = [];
        for (let x = 0.0517; x < 12; x += 0.1) for (let y = 0.0517; y < 9; y += 0.1) if (after.rings.filter((ring) => contains(ring, [x, y])).length > 1) { bad.push(`${x.toFixed(2)}, ${y.toFixed(2)}`); x = 99; break; }
        expect({ move: `walls[${wi}] ${d}`, overlap: bad }).toEqual({ move: `walls[${wi}] ${d}`, overlap: [] });
        moved++;
      }
    });
    expect(moved).toBeGreaterThan(10);
  });
});

describe('slanted walls (#986)', () => {
  test('two that cross are cut at one and the same corner', () => {
    let crossings = 0;
    for (let k = 0; k < 40; k++) {
      const s = (n: number) => Math.round((((k * 37 + n * 53) % 97) / 97) * 1700) / 1000;      // corners in whole millimetres
      const text = wrap([w(s(1), s(2), 6 + s(3), 4 + s(4)), w(s(5), 4 + s(6), 6 + s(7), s(8))]);
      const { walls } = stage(text, { op: 'wall.split-joints', floor: 'main' });
      if (walls.length !== 4) continue;
      crossings++;
      const ends = lines(walls).flatMap((l) => [`${l[0]},${l[1]}`, `${l[2]},${l[3]}`]);
      expect(Math.max(...ends.map((e) => ends.filter((x) => x === e).length)), text).toBe(4);
      expect(new Set(ends).size, text).toBe(5);                       // the four outer ends and the one corner
    }
    expect(crossings).toBeGreaterThan(30);
  });
});
