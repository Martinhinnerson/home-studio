// Mirroring about any line (#210): shapes that have a left and a right, and whole rooms with their walls.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { HANDED, mirrorShape, mirrorSpec, NO_MIRRORED_FORM, SAME_ACROSS_ANTIDIAGONAL, SAME_ACROSS_DIAGONAL } from '../src/core/mirror-shapes.ts';
import { MirrorRefusal } from '../src/core/ops/mirror.ts';
import { planSelect } from '../src/core/ops/select.ts';
import { kitchenProblem, kitchenUnits } from '../src/geom/furniture-built-in.ts';
import { load } from '../src/geom/furniture-library.ts';

// Two rooms side by side and a free-standing outbuilding (a room of its own, joined to nothing).
const HOUSE = `# mirror test
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [4, 0], outer: true, finish: {left: white}} # south
      - {id: mid, from: [4, 0], to: [4, 3]}
      - {id: n, from: [4, 3], to: [0, 3], outer: true}
      - {id: w, from: [0, 3], to: [0, 0], outer: true}
      - {id: s2, from: [4, 0], to: [6, 0], outer: true}
      - {id: e2, from: [6, 0], to: [6, 3], outer: true}
      - {id: n2, from: [6, 3], to: [4, 3], outer: true}
      - {id: shed-s, from: [10, 0], to: [13, 0], openings: [{id: shed-door, type: door, offset: 0.4, width: 0.9, door: {name: Shed, entity: binary_sensor.shed, hinge: start, opens: n}}, {id: shed-win, type: window, shape: polygon, offset: 1.8, points: [[0, 1], [0.8, 1], [0.8, 1.6], [0, 2]]}], electrical: [{id: sw, type: switch, offset: 0.2}]} # the door
      - {id: shed-e, from: [13, 0], to: [13, 2]}
      - {id: shed-n, from: [13, 2], to: [10, 2]}
      - {id: shed-w, from: [10, 2], to: [10, 0], confirmed: [length]}
    rooms:
      - {key: a, name: Living, rects: [[0, 0, 4, 3]]}
      - {key: b, name: Kitchen, rects: [[4, 0, 6, 3]]}
      - {key: shed, name: Shed, rects: [[10, 0, 13, 2]], area: shed} # the shed
    furniture:
      - {id: bench, type: box, at: [10.6, 0.6], size: [0.8, 0.4, 0.5], entity: switch.bench}
      - {id: run, type: kitchen, at: [11.5, 1.6], size: [2.4, 0.6, 2.2], rot: 180, units: [0.6, {w: 0.5, kind: drawers}, 0.4], sink: false}
      - {id: corner, type: sofa, model: loungeSofaCorner, at: [2, 1.5], size: [2.4, 1.8, 0.8], rot: 30}
    lamps:
      - {kind: spots, points: [[11, 1], [12, 1]]}
`;

function run(batch: any[], text = HOUSE) {
  const r = stageCommands(text, batch);
  return { ...r, raw: r.document.raw(), text: r.document.toString() };
}
const floor = (r: { raw: any }) => r.raw.floors[0];
const wall = (r: { raw: any }, id: string) => floor(r).walls.find((w: any) => w.id === id);
const item = (r: { raw: any }, id: string) => floor(r).furniture.find((f: any) => f.id === id);
const line = (a: number[], b: number[]) => ({ line: [a, b] });

describe('walls and rooms', () => {
  test('in place: walls, door, window, switch, faces and contents mirror; offsets and comments stay', () => {
    const r = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: 'x' }]);
    expect(wall(r, 'shed-s')).toMatchObject({ from: [13, 0], to: [10, 0] });
    const [door, win] = wall(r, 'shed-s').openings;
    // the offset is from `from`, which moved to the other end: the hinge stays at `from`'s side, the door still opens north
    expect(door).toMatchObject({ offset: 0.4, door: { hinge: 'start', opens: 'n', entity: 'binary_sensor.shed' } });
    expect(win.points).toEqual([[0, 1], [0.8, 1], [0.8, 1.6], [0, 2]]);
    expect(wall(r, 'shed-s').electrical[0]).toMatchObject({ offset: 0.2, side: 'right' });
    expect(wall(r, 'shed-w')).toMatchObject({ from: [13, 2], to: [13, 0], confirmed: ['length'] });
    expect(floor(r).rooms[2]).toMatchObject({ rects: [[10, 0, 13, 2]], area: 'shed' });
    expect(item(r, 'bench')).toMatchObject({ at: [12.4, 0.6], entity: 'switch.bench' });
    expect(floor(r).lamps[0].points).toEqual([[12, 1], [11, 1]]);
    expect(r.text).toContain('# the door');
    expect(r.text).toContain('# the shed');
    const built = r.document.house().floors[0];
    const d = built.doors.find((x) => x.name === 'Shed')!;
    expect([d.hinge, d.free, d.opens]).toEqual([[12.6, 0], [11.7, 0], 'n']);
  });
  test('mirroring twice gives the start position', () => {
    for (const axis of ['x', 'y', line([10, 0], [12, 2]), line([10, 0], [10, 1])]) {
      const once = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis }]);
      const b = once.raw.floors[0].walls[7];
      const pivot = axis === 'x' || axis === 'y' ? { pivot: [(10 + 13) / 2, 1] } : {};
      const twice = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis, ...pivot }], once.text);
      const same = (x: any) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'side' || k === 'hob' || (k === 'rot' && v === 0) || (k === 'id' && /^r-/.test(v)) ? undefined : v)));
      expect(b).toBeDefined();
      expect(same(twice.raw.floors[0])).toEqual(same(HouseDocument.parse(HOUSE).raw().floors[0]));
    }
  });
  test('walls picked alone bring the room they close', () => {
    const r = run([{ op: 'select.mirror', ids: ['shed-s', 'shed-e', 'shed-n', 'shed-w'], axis: 'y' }]);
    expect(wall(r, 'shed-s')).toMatchObject({ from: [10, 2], to: [13, 2] });
    expect(wall(r, 'shed-s').openings[0].door.opens).toBe('s');
    expect(item(r, 'bench').at).toEqual([10.6, 1.4]);
  });
  test('a shared wall refuses, naming it and the other room', () => {
    for (const copy of [false, true]) {
      let error: unknown;
      try { planSelect(HouseDocument.parse(HOUSE).raw(), { op: 'select.mirror', ids: ['main.rooms[0]'], axis: 'x', copy }); } catch (e) { error = e; }
      expect(error).toBeInstanceOf(MirrorRefusal);
      expect((error as MirrorRefusal).vars).toMatchObject({ wall: 'mid', room: 'Kitchen' });
    }
    expect(() => run([{ op: 'select.mirror', ids: ['s'], axis: 'y' }])).toThrow(/wall s is also Living's/);
  });
  test('a wall that would be left behind refuses in place', () => {
    const joined = HOUSE.replace('    rooms:\n', '      - {id: fence, from: [13, 2], to: [15, 2]}\n    rooms:\n');
    expect(() => run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: line([9, 0], [9, 1]) }], joined)).toThrow(/wall fence joins/);
    // about the room's own middle the joint is still there afterwards
    expect(() => run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: 'x' }], joined)).not.toThrow();
  });
  test('a confirmed position refuses in place', () => {
    const marked = HOUSE.replace('confirmed: [length]', 'confirmed: [length, position]');
    expect(() => run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: 'x' }], marked)).toThrow(/confirmed/);
  });
  test('a copy about a line: new ids, no Home Assistant links, the originals untouched', () => {
    const r = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: line([15, 0], [15, 1]), copy: true }]);
    const walls = floor(r).walls;
    expect(walls).toHaveLength(15);
    expect(walls.slice(0, 11)).toEqual(HouseDocument.parse(HOUSE).raw().floors[0].walls);
    const s = walls[11];
    expect(s).toMatchObject({ from: [20, 0], to: [17, 0] });
    expect(s.id).not.toBe('shed-s');
    expect(s.openings[0].id).not.toBe('shed-door');
    expect(s.openings[0].door).toMatchObject({ name: 'Shed 2', hinge: 'start', opens: 'n' });
    expect(s.openings[0].door.entity).toBeUndefined();
    expect(walls[14].confirmed).toBeUndefined();
    const room = floor(r).rooms[3];
    expect(room).toMatchObject({ name: 'Shed', rects: [[17, 0, 20, 2]] });
    expect([room.key === 'shed', room.area]).toEqual([false, undefined]);
    expect(floor(r).furniture.filter((f: any) => f.entity)).toHaveLength(1);
    expect(floor(r).furniture).toHaveLength(5);
    expect(floor(r).lamps[1].points).toEqual([[19, 1], [18, 1]]);
  });
  test('the wall on the line is its own image and is not doubled', () => {
    const r = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: line([13, 0], [13, 2]), copy: true }]);
    expect(floor(r).walls).toHaveLength(14);
    expect(floor(r).rooms[3].rects).toEqual([[13, 0, 16, 2]]);
  });
  test('a copy onto a room is refused', () => {
    expect(() => run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: 'x', copy: true }])).toThrow(/already has that place/);
  });
  test('across a 45 degree line and across any other line', () => {
    const r = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: line([10, 0], [11, 1]) }]);
    expect(wall(r, 'shed-s')).toMatchObject({ from: [10, 0], to: [10, 3] });
    expect(wall(r, 'shed-s').openings[0].door.opens).toBe('e');
    const odd = run([{ op: 'select.mirror', ids: ['main.rooms[2]'], axis: line([10, 0], [11, 0.3]) }]);
    expect(wall(odd, 'shed-s').openings[0].door.opens).toBe('right');
    expect(floor(odd).rooms[2].points).toHaveLength(4);
    odd.document.house();
  });
});

describe('shapes with a left and a right', () => {
  test('a kitchen run: units end over end with the leftover, and the hob at the other end', () => {
    const r = run([{ op: 'select.mirror', ids: ['run'], axis: 'x' }]);
    const k = item(r, 'run');
    expect(k.units).toEqual([{ w: 0.9, kind: 'filler' }, 0.4, { w: 0.5, kind: 'drawers' }, 0.6]);
    expect(k.hob).toBe('right');
    expect(kitchenProblem(k)).toBeNull();
    // built: every unit is where its mirror image was
    const at = (units: unknown) => kitchenUnits(2.4, units).map((u) => [Math.round(u.cx * 1000) / 1000 + 0, u.kind]);
    expect(at(k.units)).toEqual(at(HouseDocument.parse(HOUSE).raw().floors[0].furniture[1].units).map(([x, kind]) => [-(x as number) + 0, kind]).reverse());
    const back = item(run([{ op: 'select.mirror', ids: ['run'], axis: 'x' }], r.text), 'run');
    expect(back.units).toEqual([0.6, { w: 0.5, kind: 'drawers' }, 0.4]);
    expect(back.hob).toBe(true);
  });
  test('a corner sofa is its mirror image turned, width and depth swapped; twice is the start', () => {
    const once = run([{ op: 'select.mirror', ids: ['corner'], axis: 'x' }]);
    expect(item(once, 'corner')).toMatchObject({ at: [2, 1.5], size: [1.8, 2.4, 0.8], rot: 60 });
    expect(item(run([{ op: 'select.mirror', ids: ['corner'], axis: 'x' }], once.text), 'corner')).toMatchObject({ size: [2.4, 1.8, 0.8], rot: 30 });
  });
  test('parts, a closet, a pergola and a house model', () => {
    expect(mirrorShape({}, { type: 'parts', parts: [{ box: [0, 0, 0, 1, 0.5, 1] }, { cyl: [0.5, 0, 0.1, 0, 1] }] }).set)
      .toEqual({ parts: [{ box: [-1, 0, 0, 0, 0.5, 1] }, { cyl: [-0.5, 0, 0.1, 0, 1] }] });
    expect(mirrorShape({}, { type: 'closet', doors: 4, sensor_doors: [1, 2] }).set).toEqual({ sensor_doors: [3, 4] });
    expect(mirrorShape({}, { type: 'pergola', open: 'e' }).set).toEqual({ open: 'w' });
    const spec = { name: 'L', category: 'Living', size: [1, 1, 0.5], materials: { a: { color: '#aaaaaa', role: 'frame' } }, parts: [{ shape: 'box', material: 'a', at: [0.25, 0, 0], size: [0.5, 1, 0.5] }] };
    const m = mirrorShape({ models: { seat: spec } }, { type: 'box', model: 'house:seat' });
    expect(m.set).toEqual({ model: 'house:seat-mirrored' });
    expect(m.model!.spec.parts[0]!.at).toEqual([-0.25, 0, 0]);
    expect(mirrorShape({ models: { seat: spec, 'seat-mirrored': m.model!.spec } }, { type: 'box', model: 'house:seat-mirrored' }).set).toEqual({ model: 'house:seat' });
    expect(mirrorSpec(mirrorSpec(spec as never))).toEqual(spec as never);
  });
  test('a library piece with a left and a right keeps its shape and the result says so', () => {
    const house = HOUSE.replace('    lamps:\n', '      - {id: desk, type: desk, at: [1, 1]}\n    lamps:\n');
    const r = run([{ op: 'select.mirror', ids: ['desk', 'bench'], axis: 'x', pivot: [3, 0] }], house);
    expect(item(r, 'desk').at).toEqual([5, 1]);
    expect((r.changes.find((c) => c.op === 'select.mirror') as any).kept).toEqual([{ ref: 'desk', why: NO_MIRRORED_FORM }]);
    expect(mirrorShape({ defaults: { furniture: 'simple' } }, { type: 'desk' })).toEqual({});
  });
  test('the lists of library pieces match the files', async () => {
    const root = join(import.meta.dir, '..');
    const readFile = async (p: string) => new Uint8Array(readFileSync(join(root, p.replace('library:', 'library/'))));
    const points = async (name: string) => {
      const mesh = (await load(name, readFile)).unit, out: number[][] = [];
      for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push(g.pos.slice(i, i + 3));
      return out;
    };
    // every corner has one at its image
    const onto = (p: number[][], f: (q: number[]) => number[]) => p.every((q) => { const [x, y, z] = f(q); return p.some((o) => Math.hypot(o[0]! - x!, o[1]! - y!, o[2]! - z!) < 0.05); });
    for (const name of SAME_ACROSS_DIAGONAL) expect([name, onto(await points(name), ([x, y, z]) => [y!, x!, z!])]).toEqual([name, true]);
    for (const name of SAME_ACROSS_ANTIDIAGONAL) expect([name, onto(await points(name), ([x, y, z]) => [1 - y!, 1 - x!, z!])]).toEqual([name, true]);
    for (const name of HANDED) await load(name, readFile);
  });
});
