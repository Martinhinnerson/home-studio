import { expect, test, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands, COMMANDS, commandHelp } from '../src/app/commands.ts';
import { allOps, opFamily, opList, opTopic } from '../src/cli/op-help.ts';
import { loadHouse } from '../src/core/index.ts';
import { referenceImpact } from '../src/core/references.ts';
import { stripIds, stripIdText } from './stable-id-strip.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const raw = (r: { document: { raw(): any } }) => stripIds(r.document.raw());   // durable ids: test/stable-ids.test.ts
const walls = (r: any, fi = 0) => raw(r).floors[fi].walls;
const fails = (cmds: unknown[], re: RegExp, text = source) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
  return err;
};

// a door with an HA contact on the north wall, a window on the south wall
const withOpenings = stage([
  { op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1.2, from_start: 1 },
  { op: 'opening.add', wall: 'main.walls[2]', kind: 'door', width: 0.9, centre: 3, door: { entity: 'binary_sensor.front', name: 'Front' } },
]).document.toString();

describe('walls', () => {
  test('wall.add draws a chain, parses lengths and names the neighbours it joins', () => {
    const r = stage([{ op: 'wall.add', floor: 'main', points: [[6, 0], [9, 0], [9, 4], [6, 4]], thickness: '12 cm' }]);
    const w = walls(r);
    expect(w).toHaveLength(7);
    expect(w[4]).toEqual({ from: [6, 0], to: [9, 0], thickness: 0.12 });
    expect(w[6]).toEqual({ from: [9, 4], to: [6, 4], thickness: 0.12 });
    const c = r.changes.filter((x: any) => x.op === 'wall.add');
    expect(c.map((x: any) => x.id)).toEqual(['main.walls[4]', 'main.walls[5]', 'main.walls[6]']);
    expect(c[0].joins).toEqual(expect.arrayContaining(['main.walls[0]', 'main.walls[1]', 'main.walls[5]']));
    expect(c[0].length).toBe(3);
  });

  test('wall.add rejects zero length and exact duplicates (either direction), leaving the text', () => {
    fails([{ op: 'wall.add', floor: 'main', from: [1, 1], to: [1, 1] }], /zero length|two different points/);
    fails([{ op: 'wall.add', floor: 'main', from: [6, 0], to: [0, 0] }], /A wall is already there/);
    fails([{ op: 'wall.add', floor: 'main', points: [[0, 6], [2, 6], [0, 6]] }], /same wall/);
    fails([{ op: 'wall.add', floor: 'nowhere', from: [0, 0], to: [1, 0] }], /floor/);
  });

  test('wall.add closed chain on an empty floor', () => {
    const r = stage([{ op: 'wall.add', floor: 'upper', points: [[0, 0], [4, 0], [4, 3], [0, 3]], closed: true, outer: true }]);
    expect(walls(r, 1)).toHaveLength(4);
    expect(walls(r, 1)[3]).toEqual({ from: [0, 3], to: [0, 0], outer: true });
  });

  test('wall.move-end drags connected ends unless detached', () => {
    const r = stage([{ op: 'wall.move-end', wall: 'main.walls[0]', end: 'to', at: [6, -1] }]);
    expect(walls(r)[0].to).toEqual([6, -1]);
    expect(walls(r)[1].from).toEqual([6, -1]);
    expect(r.changes[0].moved).toEqual(['main.walls[0]', 'main.walls[1]']);
    const d = stage([{ op: 'wall.move-end', wall: 'main.walls[0]', end: 'to', at: [7, 0], detach: true }]);
    expect(walls(d)[0].to).toEqual([7, 0]);
    expect(walls(d)[1].from).toEqual([6, 0]);
  });

  test('a geometry change that strands an opening is blocked and the text is unchanged', () => {
    // the window on walls[0] runs 1..2.2 from (0,0)
    fails([{ op: 'wall.move-end', wall: 'main.walls[0]', end: 'to', at: [2, 0] }], /strand|window/, withOpenings);
    // moving `from` along the wall keeps the window in place: its offset shrinks; past it, blocked
    const ok = stage([{ op: 'wall.move-end', wall: 'main.walls[0]', end: 'from', at: [0.5, 0], detach: true }], withOpenings);
    expect(walls(ok)[0].openings[0].offset).toBe(0.5);
    fails([{ op: 'wall.move-end', wall: 'main.walls[0]', end: 'from', at: [1.5, 0], detach: true }], /strand|window/, withOpenings);
  });

  test('wall.move translates, stretches joined walls and keeps openings and finishes in place', () => {
    const base = stage([{ op: 'wall.set', wall: 'main.walls[2]', finish: { n: 'brick' } }], withOpenings).document.toString();
    // walls[1] is the east wall x=6; walls[2] runs (6,4)->(0,4) with the door centred at 3
    const r = stage([{ op: 'wall.move', wall: 'main.walls[1]', by: [1, 0] }], base);
    const w = walls(r);
    expect(w[1]).toMatchObject({ from: [7, 0], to: [7, 4] });
    expect(w[0].to).toEqual([7, 0]);
    expect(w[2].from).toEqual([7, 4]);
    expect(w[2].openings[0].offset).toBe(3.55);           // was 2.55: the door stays at x 2.55..3.45
    expect(w[2].finish).toEqual({ n: 'brick' });
    expect(w[2].openings[0].door).toEqual({ entity: 'binary_sensor.front', name: 'Front' });
  });

  test('wall.set changes fields, merges finish sides, null removes', () => {
    const r = stage([
      { op: 'wall.set', wall: 'main.walls[0]', thickness: 0.3, outer: true, finish: { s: 'render', n: 'tiles' } },
      { op: 'wall.set', wall: 'main.walls[0]', finish: { n: null }, material: 'render' },
    ]);
    expect(walls(r)[0]).toEqual({ from: [0, 0], to: [6, 0], thickness: 0.3, outer: true, finish: { s: 'render' }, material: 'render' });
    fails([{ op: 'wall.set', wall: 'main.walls[0]', thickness: 0 }], /thickness/);
    fails([{ op: 'wall.set', wall: 'main.walls[0]', finish: { e: 'x' } }], /side|finish/);
    fails([{ op: 'wall.set', wall: 'main.walls[0]', colour: 'red' }], /unknown field/);
  });

  test('wall.set finish takes a list of bands (a tiled splashback); the house checks them', () => {
    const bands = [{ material: 'render', width: 2 }, { material: 'wall_tiles', z: [0.9, 1.5], offset: 3 }];
    const r = stage([{ op: 'wall.set', wall: 'main.walls[0]', finish: { n: bands } }]);
    expect(walls(r)[0].finish).toEqual({ n: bands });
    expect(() => loadHouse(r.document.toString())).not.toThrow();
    fails([{ op: 'wall.set', wall: 'main.walls[0]', finish: { n: [{ material: 'render', colour: 'red' }] } }], /a band has material/);
    fails([{ op: 'wall.set', wall: 'main.walls[0]', finish: { n: [] } }], /list of bands/);
    fails([{ op: 'wall.set', wall: 'main.walls[0]', finish: { n: [{ material: 'render', z: [1.5, 0.9] }] } }], /z|band/);
  });

  test('wall.delete needs drop_refs to drop an HA door, and pins shifted generated door names', () => {
    fails([{ op: 'wall.delete', wall: 'main.walls[2]' }], /binary_sensor\.front.*drop_refs/, withOpenings);
    const r = stage([{ op: 'wall.delete', wall: 'main.walls[2]', drop_refs: true }], withOpenings);
    expect(walls(r)).toHaveLength(3);
    expect(r.changes[0]).toMatchObject({ op: 'wall.delete', id: 'main.walls[2]', refs: [{ ref: 'binary_sensor.front', effect: 'dropped' }] });
    // an unnamed door with a sensor on walls[3] would become "Door main 3.1": its name is pinned
    const t = stage([{ op: 'opening.add', wall: 'main.walls[3]', kind: 'door', centre: 2, door: { name: null, entity: 'binary_sensor.side' } }]).document.toString();
    const before = loadHouse(t).house.floors[0].doors.find((d) => d.entity === 'binary_sensor.side')!.name;
    expect(before).toBe('Door main 4.1');
    const p = stage([{ op: 'wall.delete', wall: 'main.walls[0]' }], t);
    expect(walls(p)[2].openings[0].door.name).toBe('Door main 4.1');
    expect(p.changes.some((c: any) => c.op === 'door.pin')).toBe(true);
  });
});

describe('openings', () => {
  test('opening.add places by centre or either end, validates, appends and names doors', () => {
    const r = stage([
      { op: 'opening.add', wall: 'main.walls[1]', kind: 'window', width: '80cm', from_end: 0.5, sill: 1.0, head: 2.0 },
      { op: 'opening.add', wall: 'main.walls[1]', kind: 'door', centre: 1 },
    ]);
    const ops = walls(r)[1].openings;
    expect(ops[0]).toEqual({ type: 'window', offset: 2.7, width: 0.8, sill: 1, head: 2 });
    expect(ops[1]).toMatchObject({ type: 'door', offset: 0.55, width: 0.9, door: { name: 'Door 1' } });
    expect(r.changes[1]).toMatchObject({ op: 'opening.add', id: 'main.walls[1].openings[1]', offset: 0.55, width: 0.9 });
    expect((r.changes[1] as any).spans.after.width).toBeCloseTo(1.25, 6);
    fails([{ op: 'opening.add', wall: 'main.walls[1]', kind: 'window', width: 1, centre: 3.9 }], /past the end|clearance|too close/);
    fails([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'door', centre: 1.5 }], /[Oo]verlaps/, withOpenings);
    fails([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1, centre: 3, from_start: 1 }], /exactly one/);
    fails([{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1, centre: 3, sill: 2, head: 1.9 }], /head/);
  });

  test('opening.move and opening.set validate, keep door metadata and flip hinge or swing', () => {
    const r = stage([
      { op: 'opening.move', opening: 'main.walls[2].openings[0]', from_start: 1 },
      { op: 'opening.set', opening: 'main.walls[2].openings[0]', flip: ['hinge', 'swing'], width: 1 },
    ], withOpenings);
    const op = walls(r)[2].openings[0];
    expect(op).toEqual({ type: 'door', offset: 0.95, width: 1, door: { entity: 'binary_sensor.front', name: 'Front', hinge: 'end', opens: 's' } });
    const back = stage([{ op: 'opening.set', opening: 'main.walls[2].openings[0]', flip: 'hinge' }], r.document.toString());
    expect(walls(back)[2].openings[0].door.hinge).toBe('start');
    fails([{ op: 'opening.move', opening: 'main.walls[2].openings[0]', centre: 5.9 }], /past the end|clearance|too close/, withOpenings);
    fails([{ op: 'opening.set', opening: 'main.walls[0].openings[0]', flip: 'hinge' }], /door/, withOpenings);
    fails([{ op: 'opening.move', opening: 'main.walls[0].openings[3]', centre: 1 }], /no opening/, withOpenings);
  });

  test('opening.delete drops the opening; a door with a sensor needs drop_refs', () => {
    const r = stage([{ op: 'opening.delete', opening: 'main.walls[0].openings[0]' }], withOpenings);
    expect(walls(r)[0].openings ?? []).toHaveLength(0);
    fails([{ op: 'opening.delete', opening: 'main.walls[2].openings[0]' }], /drop_refs/, withOpenings);
  });
});

describe('rooms', () => {
  test('room.add from a rect, points or a click inside walls', () => {
    const r = stage([
      { op: 'room.add', floor: 'upper', name: 'Loft', rect: [0, 0, 4, 3], area: 'loft' },
      { op: 'room.add', floor: 'upper', key: 'nook', points: [[4, 0], [6, 0], [4, 2]], material: null },
    ]);
    const rooms = raw(r).floors[1].rooms;
    expect(rooms[0]).toEqual({ key: 'loft', name: 'Loft', rects: [[0, 0, 4, 3]], area: 'loft' });
    expect(rooms[1]).toEqual({ key: 'nook', name: 'Nook', points: [[4, 0], [6, 0], [4, 2]], floor: null });
    fails([{ op: 'room.add', floor: 'main', key: 'studio', rect: [0, 0, 1, 1] }], /already/);
    fails([{ op: 'room.add', floor: 'main', points: [[0, 0], [2, 2], [2, 0], [0, 2]] }], /intersect.*edges/);

    const c = stage([{ op: 'room.add', floor: 'main', key: 'hall', from_click: [3, 2] }]);
    expect(raw(c).floors[0].rooms[1]).toMatchObject({ key: 'hall', rects: [[0, 0, 6, 4]] });
  });

  test('room.add from_click reports a leak with its position', () => {
    const t = stage([{ op: 'wall.add', floor: 'upper', points: [[0, 0], [4, 0], [4, 3], [0, 3], [0, 0.5]] }]).document.toString();
    const e = fails([{ op: 'room.add', floor: 'upper', from_click: [2, 1] }], /not closed.*gap/, t);
    expect(e.field).toBe('from_click');
  });

  test('room.reshape keeps the representation; rename keeps key and area; delete guards refs', () => {
    const t = source.replace("rects: [[0, 0, 6, 4]], floor: wood_floor}", "rects: [[0, 0, 6, 4]], floor: wood_floor, area: studio}\n    motion: [{entity: binary_sensor.m, room: studio}]");
    const r = stage([
      { op: 'room.reshape', room: 'studio', points: [[0, 0], [5, 0], [5, 4], [0, 4]] },
      { op: 'room.rename', room: 'studio', name: 'Workshop' },
    ], t);
    expect(raw(r).floors[0].rooms[0]).toEqual({ key: 'studio', name: 'Workshop', rects: [[0, 0, 5, 4]], floor: 'wood_floor', area: 'studio' });
    const err = fails([{ op: 'room.delete', room: 'studio' }], /binary_sensor\.m|area/, t);
    expect(err.field).toBe('drop_refs');
    const d = stage([{ op: 'room.delete', room: 'studio', drop_refs: true }], t);
    expect(raw(d).floors[0].rooms ?? []).toHaveLength(0);
    expect(raw(d).floors[0].motion ?? []).toHaveLength(0);
    expect((d.changes[0] as any).refs.map((x: any) => x.ref)).toEqual(expect.arrayContaining(['binary_sensor.m', 'studio']));
  });
});

describe('batches', () => {
  test('aliases follow new walls and openings; a failing later operation throws with its index', () => {
    const r = stage([
      { op: 'wall.add', floor: 'upper', points: [[0, 0], [5, 0], [5, 4]], as: 'w' },
      { op: 'opening.add', wall: '@w.1', kind: 'window', centre: 2, width: 1, as: 'win' },
      { op: 'opening.move', opening: '@win', centre: 2.5 },
    ]);
    expect(walls(r, 1)[1].openings[0].offset).toBe(2);
    const e = fails([
      { op: 'wall.add', floor: 'upper', from: [0, 0], to: [5, 0] },
      { op: 'wall.delete', wall: 'upper.walls[7]' },
    ], /no wall/);
    expect(e.index).toBe(1);
  });

  test('index targets need an explicit revision when requireExplicit', () => {
    expect(() => stageCommands(source, [{ op: 'wall.delete', wall: 'main.walls[0]' }] as any, true)).toThrow(/--expect/);
    expect(() => stageCommands(source, [{ op: 'room.rename', room: 'studio', name: 'x' }] as any, true)).not.toThrow();
  });

  test('starts from an empty file', () => {
    const r = stageCommands('', [
      { op: 'house.init', name: 'Demo' },
      { op: 'floor.add', id: 'ground', height: 2.6 },
      { op: 'wall.add', floor: 'ground', points: [[0, 0], [4, 0], [4, 3], [0, 3]], closed: true },
    ] as any);
    expect(stripIdText(r.document.toString())).toBe(`format: 1
house: Demo
floors:
  - id: ground
    z: 0
    height: 2.6
    walls:
      - {from: [0, 0], to: [4, 0]}
      - {from: [4, 0], to: [4, 3]}
      - {from: [4, 3], to: [0, 3]}
      - {from: [0, 3], to: [0, 0]}
`);
  });

  test('every command is in the help with an example that parses', () => {
    const help = commandHelp();
    // edit --help lists op names by family (#443); the family help has each op's fields, summary and example
    const list = opList();
    for (const c of allOps()) {
      expect(list.split(/\s+/)).toContain(c.op);
      const family = opTopic(opFamily(c.op))!;
      expect(family).toContain(`${c.op} {${c.fields.join(', ')}}: ${c.summary}`);
      expect(family).toContain(c.example);
      expect(opTopic(c.op)).toContain(c.example);
      expect(() => JSON.parse(c.example)).not.toThrow();
    }
    for (const c of COMMANDS) expect(help).toContain(c.op);
    expect(opTopic('no-such-op')).toBeUndefined();
    expect(opTopic('gate')).toBe(opTopic('garden'));
    for (const op of ['move', 'turn', 'house.init', 'floor.add', 'wall.add', 'wall.move-end', 'wall.move', 'wall.set', 'wall.delete',
      'opening.add', 'opening.move', 'opening.set', 'opening.delete', 'room.add', 'room.reshape', 'room.rename', 'room.delete']) {
      expect(COMMANDS.map((c) => c.op)).toContain(op);
    }
  });
});

describe('reference impact', () => {
  test('lists room, sensor, device and identity references', () => {
    const t = source
      .replace("floor: wood_floor}", "floor: wood_floor, area: studio, temperature: sensor.t}\n    motion: [{entity: binary_sensor.m, room: studio}]")
      .replace("z: 0.12} # preserve", "z: 0.12, entity: switch.cab} # preserve");
    const r = loadHouse(t).document.raw();
    const room = referenceImpact(r, { kind: 'room', floor: 'main', key: 'studio' }, 'delete');
    expect(room.map((x) => x.ref).sort()).toEqual(['binary_sensor.m', 'sensor.t', 'studio']);
    expect(referenceImpact(r, { kind: 'room', floor: 'main', key: 'studio' }, 'rename')).toEqual([]);
    const copy = referenceImpact(r, { kind: 'item', id: 'cabinet' }, 'copy');
    expect(copy).toEqual([expect.objectContaining({ kind: 'device', ref: 'switch.cab', effect: 'duplicated', blocking: true })]);
    const ren = referenceImpact(loadHouse(source.replace('id: cabinet, ', '')).document.raw(), { kind: 'item', id: 'main:box:cabinet' }, 'rename');
    expect(ren).toEqual([expect.objectContaining({ kind: 'identity', ref: 'main:box:cabinet', effect: 'renamed' })]);
  });
});
