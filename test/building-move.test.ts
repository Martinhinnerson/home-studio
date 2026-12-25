// #601: building.move, building.copy and building.turn take a detached building as one rigid thing.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { certaintyCheck } from '../src/core/certainty.ts';
import { build } from '../src/build.ts';

/** A house and a two-storey cottage beside it with most things a building can hold. */
export const COTTAGE = `house: Plot
# the plot
site:
  plot: [-30, -20, 40, 30]
materials: {boards: {color: "#c8a24a"}}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, rects: [[0.15, 0.15, 7.85, 5.85]]}
  - id: cottage
    name: Cottage
    building: Cottage
    z: 0
    height: 2.4
    facade: boards
    walls:
      # the long south wall
      - {from: [12, 1], to: [19, 1], outer: true, id: w-south, confirmed: all, finish: {n: "#eeeeee", s: [{material: boards, z: [0, 1], offset: 1, width: 2}]}, openings: [{type: door, offset: 0.625, width: 0.9, id: o-door, name: Front door, confirmed: [width, offset]}, {type: window, offset: 3, width: 1.2, entity: binary_sensor.cottage_window}]}
      - {from: [19, 1], to: [19, 5], outer: true, openings: [{type: door, offset: 1.5, width: 0.9}]}
      - [19, 5, 12, 5]
      - {from: [12, 5], to: [12, 1], outer: true, electrical: [{id: s1, type: switch, offset: 0.5, height: 1.1, side: left}]}
      - {from: [14, 1], to: [15.5, 5]}
    rooms:
      - {key: kitchen, name: Cottage kitchen, rects: [[12.15, 1.15, 14, 4.85]], area: kitchen, floor: concrete}
      - key: parlour
        points: [[14.2, 1.15], [18.85, 1.15], [18.85, 4.85], [15.6, 4.85]]
    stairs:
      - {rect: [17.6, 2, 18.6, 4.6], steps: 12}
    voids: [{rect: [12.3, 4, 13, 4.7], kind: hatch}]
    blocks:
      - {rect: [16, 4.2, 16.8, 4.8], height: 2.4, cuts: [{side: s, at: [0.1, 0.5], size: [0.4, 0.4], depth: 0.1}, {side: top, at: [0.1, 0.2], size: [0.3, 0.1], depth: 0.2}, {side: 1, at: [0.1, 1], size: [0.2, 0.2], depth: 0.1}]}
    balconies: [{rect: [13, 0, 15, 1], against: n}]
    furniture:
      - {type: sofa, at: [16, 2], size: [2, 0.9], rot: 30, id: cottage-sofa, confirmed: [position, rot]}
      - {type: table, at: [13, 3]}
      - {type: rug, rect: [15, 2, 17.5, 3.2]}
    lamps:
      - {entity: light.cottage_porch, kind: wall, at: [13.5, 0.9]}
      - {entity: light.cottage_spots, kind: spots, points: [[13, 2], [13, 4]]}
    devices:
      - {type: box, kind: camera, size: [0.1, 0.1, 0.1], at: [12.3, 1.3], z: 2.1, facing: 45}
    motion: [{room: parlour, at: [18.5, 4.5], entity: binary_sensor.cottage_motion, facing: 200}]
    ceiling: {knee: 1, slope: 0.8, across: y, from: 1, to: 5, flat: [[13, 2, 14, 3]]}
    buildup_zones: [{rect: [12.15, 1.15, 13, 2], buildup: [{name: Tiles, thickness: 0.02}]}]
    dimensions:
      hide: ["ext:s", "room:kitchen:w"]
      adjust: {"ext:n": {offset: 0.4}, "room:parlour:w": {at: 3, offset: 0.2}}
      chains: [{key: mine, points: [[12, 3], [19, 3]], offset: 0.3}]
      linked: [{id: d1, a: {room: kitchen, side: w}, b: {room: kitchen, side: e}}]
    plan_dimensions: [{a: [12, 1], b: [19, 1], offset: -0.6}]
  - id: cottage_up
    building: Cottage
    z: 2.6
    height: 1.2
    walls:
      - {from: [12, 1], to: [19, 1], outer: true}
      - {from: [19, 1], to: [19, 5], outer: true}
      - {from: [19, 5], to: [12, 5], outer: true}
      - {from: [12, 5], to: [12, 1], outer: true}
    rooms:
      - {key: loft, rects: [[12.15, 1.15, 18.85, 4.85]]}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable}
      - name: Cottage roof
        floor: cottage_up
        type: gable
        pitch: 40
        overhang: {eaves: 0.3, gables: 0.2}
        chimney: {at: [14, 3], size: [0.5, 0.8]}
        dormers: [{type: gable, side: s, at: 16, width: 1.4, setback: 0.3, eave: 2.05, window: false}]
        windows: [{side: n, at: 14, up: 0.6}]
      - {name: Porch, floor: cottage, type: shed, rect: [12, -0.5, 15, 1], against: [n], posts: true}
constraints:
  - {id: c1, kind: centre, opening: o-door, on: room-side, room: kitchen, side: s}
`;

const stage = (cmds: unknown[], text = COTTAGE) => stageWithConstraints(text, cmds as any);
const textAfter = (cmds: unknown[], text = COTTAGE) => stage(cmds, text).document.toString();
const fails = (cmds: unknown[], re: RegExp, text = COTTAGE) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};
/** The normalized house as comparable data: numbers to the millimetre, what turns out the same left out. */
function norm(text: string): any {
  const walk = (v: any): any => {
    if (typeof v === 'number') return Math.round(v * 1000) / 1000 + 0;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== undefined && !(k === 'rot' && x === 0)).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(normalize(HouseDocument.parse(text).raw()));
}
const move = (by: [number, number]) => ({ op: 'building.move', building: 'Cottage', by });
const turn = (deg: number) => ({ op: 'building.turn', building: 'Cottage', deg });

describe('building.move and building.turn (#601)', () => {
  test('the start fixture holds its constraint', () => {
    expect(() => stage([move([0.001, 0])])).not.toThrow();
  });

  test('a move shifts every place and keeps lengths, marks and comments', () => {
    const r = stage([move([-3, 2])]);
    const text = r.document.toString();
    expect(text).toContain('# the long south wall');
    expect(text).toContain('# the plot');
    const raw = r.document.raw();
    const f = raw.floors[1];
    expect(f.walls[0].from).toEqual([9, 3]);
    expect(f.walls[0].confirmed).toBe('all');
    expect(f.walls[2]).toEqual([16, 7, 9, 7]);
    expect(f.furniture[0].at).toEqual([13, 4]);
    expect(f.furniture[0].confirmed).toEqual(['position', 'rot']);
    expect(f.z).toBe(0);
    const before = norm(COTTAGE), after = norm(text);
    expect(after.floors[0]).toEqual(before.floors[0]);
    expect(after.site.footprint).toEqual(before.site.footprint);
    expect(after.floors[1].walls.map((w: any) => w.ops)).not.toEqual(before.floors[1].walls.map((w: any) => w.ops));
    expect(certaintyCheck(HouseDocument.parse(COTTAGE).raw(), raw).violations.length).toBeGreaterThan(0);   // only the move is let through
  });

  test('to puts the south-west corner of the outer walls there', () => {
    const r = stage([{ op: 'building.move', building: 'Cottage', to: [20, 10] }]);
    const box = norm(r.document.toString()).floors[1].walls.filter((w: any) => w.outer).map((w: any) => w.rect);
    expect(Math.min(...box.map((b: number[]) => b[0]))).toBe(20);
    expect(Math.min(...box.map((b: number[]) => b[1]))).toBe(10);
  });

  test('a quarter turn turns sides, directions and the roof', () => {
    const r = stage([turn(90)]);
    const raw = r.document.raw(), f = raw.floors[1], roofs = raw.floors[3].roofs;
    expect(Object.keys(f.walls[0].finish).sort()).toEqual(['e', 'w']);
    expect(f.walls[0].openings[0].door.opens).toBe('w');           // a south wall's door opened north
    expect(f.stairs[0].up).toBe('w');
    expect(f.balconies[0].against).toBe('w');
    expect(f.furniture[0].rot).toBe(120);
    expect(f.furniture[1].rot).toBe(90);
    expect(f.lamps[0].out).toBe('e');
    expect(f.devices[0].facing).toBe(135);
    expect(f.ceiling.across).toBe('x');
    expect(roofs[1].ridge).toBeUndefined();                        // the long side still says it
    expect(roofs[1].chimney.size).toEqual([0.8, 0.5]);
    expect(roofs[1].dormers[0].side).toBe('e');
    expect(roofs[2].low).toBe('e');
    expect(roofs[2].against).toEqual(['w']);
    expect(raw.constraints[0].side).toBe('e');
    expect(normalize(raw).floors[1].dimensions!.linked![0]!.broken).toBeUndefined();
  });

  test('four turns and a move back give the same house', () => {
    const before = norm(COTTAGE);
    let text = COTTAGE;
    for (let i = 0; i < 4; i++) text = textAfter([turn(90)], text);
    const sw = [12 - 0.15, 1 - 0.15];
    const outer = before.floors[1].walls.filter((w: any) => w.outer).map((w: any) => w.rect);
    sw[0] = Math.min(...outer.map((r: number[]) => r[0])); sw[1] = Math.min(...outer.map((r: number[]) => r[1]));
    text = textAfter([{ op: 'building.move', building: 'Cottage', to: sw }], text);
    const after = norm(text);
    // the four turns write out what was only implied; the normalized house says the same
    expect(after).toEqual(before);
  });

  test('four turns in one batch, confirmed measurements and all', () => {
    expect(() => stage([turn(90), turn(90), move([5, 5]), turn(90), turn(90)])).not.toThrow();
    expect(() => stage([turn(180)])).not.toThrow();
    expect(() => stage([turn(-90)])).not.toThrow();
  });

  test('another change in the same batch is still guarded', () => {
    fails([move([1, 0]), { op: 'wall.move', wall: 'w-south', by: [0, -0.5] }], /confirmed/);
    fails([{ op: 'wall.move', wall: 'w-south', by: [0, -0.5] }, move([1, 0])], /confirmed/);
  });

  test('other angles are refused', () => {
    fails([turn(45)], /#603/);
    fails([{ op: 'building.turn', building: 'Cottage' }], /90/);
  });

  test('the house itself is refused with what was found', () => {
    fails([{ op: 'building.move', building: 'house', by: [1, 0] }], /house itself is not one: its floors \(ground\) have no `building:`.*Cottage/);
    fails([{ op: 'building.turn', building: 'ground', deg: 90 }], /house itself/);
    fails([{ op: 'building.move', building: 'Shed', by: [1, 0] }], /no detached building 'Shed'/);
  });

  test('a relationship to something outside refuses the move', () => {
    const text = `${COTTAGE}  - {id: c2, kind: gap, a: cottage-sofa, b: hall-chair, axis: x, distance: 1}\n`
      .replace("rooms:\n      - {key: hall", "furniture:\n      - {type: chair, at: [5, 2], id: hall-chair}\n    rooms:\n      - {key: hall");
    fails([move([1, 0])], /constraint c2.*only one of them is in Cottage/, text);
    fails([turn(90)], /constraint c2/, text);
  });

  test('a gap inside the building turns its axis and still holds', () => {
    const text = `${COTTAGE}  - {id: c2, kind: gap, a: cottage-sofa, b: stool, axis: x, distance: 1.2}\n`
      .replace('      - {type: table, at: [13, 3]}\n', '      - {type: table, at: [13, 3]}\n      - {type: box, at: [13.5, 2], size: [0.4, 0.4], id: stool}\n');
    const held = textAfter([{ op: 'constraint.remove', id: 'c2' }, { op: 'constraint.add', id: 'c2', kind: 'gap', a: 'cottage-sofa', b: 'stool', axis: 'x' }], text);
    const at = (t: string) => HouseDocument.parse(t).raw().floors[1].furniture.map((x: any) => x.at);
    const moved = textAfter([turn(90)], held);
    expect(HouseDocument.parse(moved).raw().constraints[1].axis).toBe('y');
    let back = moved;
    for (let i = 0; i < 3; i++) back = textAfter([turn(90)], back);
    const [a, b] = [at(held), at(back)];
    const d = [b[0]![0] - a[0]![0], b[0]![1] - a[0]![1]];
    a.forEach((p: number[], i: number) => { if (p) { expect(b[i]![0]).toBeCloseTo(p[0]! + d[0]!, 3); expect(b[i]![1]).toBeCloseTo(p[1]! + d[1]!, 3); } });
  });

  test('z follows the ground unless keep_z', () => {
    const text = COTTAGE.replace('  plot: [-30, -20, 40, 30]\n', '  plot: [-30, -20, 40, 30]\n  terrain: {corners: [0, 3, 3, 0]}\n');
    const free = text.replace('confirmed: all, ', '');
    const up = stage([move([10, 0])], free);
    const dz = up.changes[0]!.raised as number;
    expect(dz).toBeGreaterThan(0.2);
    expect(up.document.raw().floors[1].z).toBeCloseTo(dz, 3);
    expect(up.document.raw().floors[2].z).toBeCloseTo(2.6 + dz, 3);
    const back = stage([move([-10, 0])], up.document.toString());
    expect(back.document.raw().floors[1].z).toBe(0);
    expect(stage([{ ...move([10, 0]), keep_z: true }], free).document.raw().floors[1].z).toBe(0);
  });

  test('reports the garden things and views that stay', () => {
    const text = `${COTTAGE}views:\n  - {id: v1, name: Cottage front, floor: cottage, camera: {position: [15, -5, 3], target: [15, 2, 1]}}\n`
      .replace('  plot: [-30, -20, 40, 30]\n', '  plot: [-30, -20, 40, 30]\n  outdoor: [{type: box, name: Bench, at: [15, 0]}]\n');
    const c = stage([move([3, 0])], text).changes[0] as any;
    expect(c.stays).toEqual(['garden thing Bench', 'saved view Cottage front']);
  });
});

describe('building.copy (#601)', () => {
  const copy = { op: 'building.copy', building: 'Cottage', name: 'Guest house', by: [0, 12] };

  test('new ids and names, nothing of Home Assistant, the same shape', () => {
    const r = stage([copy]);
    const raw = r.document.raw();
    const change = r.changes[0] as any;
    expect(change.floors).toEqual(['guest-house', 'guest-house_up']);
    expect(change.dropped.entities).toContain('light.cottage_porch');
    expect(change.dropped.entities).toContain('binary_sensor.cottage_window');
    expect(change.dropped.areas).toEqual(['kitchen']);
    expect(change.dropped.certainty_marks).toBeGreaterThan(0);
    const [f, up] = [raw.floors.find((x: any) => x.id === 'guest-house'), raw.floors.find((x: any) => x.id === 'guest-house_up')];
    expect(f.building).toBe('Guest house');
    expect(up.building).toBe('Guest house');
    expect(raw.floors.at(-1).kind).toBe('roof');
    expect(f.walls[0].from).toEqual([12, 13]);
    expect(f.walls[0].id).toBe('w-south_2');
    expect(f.walls[0].openings[0].id).toBe('o-door_2');
    expect(f.walls[0].openings[0].name).toBe('Front door 2');
    expect(f.rooms.map((x: any) => x.key)).toEqual(['kitchen_2', 'parlour_2']);
    expect(f.rooms[0].name).toBe('Guest house kitchen');
    expect(f.motion[0].room).toBe('parlour_2');
    expect(f.furniture[0].id).toBe('cottage-sofa_2');
    expect(JSON.stringify([f, up])).not.toMatch(/light\.|binary_sensor\.|confirmed|"area"/);
    expect(raw.floors.at(-1).roofs.map((x: any) => x.name)).toEqual(['Main', 'Cottage roof', 'Porch', 'Guest house roof', 'Porch 2']);
    expect(raw.floors.at(-1).roofs[3].floor).toBe('guest-house_up');
    expect(raw.constraints).toHaveLength(2);
    expect(raw.constraints[1]).toEqual({ id: 'c2', kind: 'centre', opening: 'o-door_2', on: 'room-side', room: 'kitchen_2', side: 's' });
    // the original is as it was
    const before = norm(COTTAGE), after = norm(r.document.toString());
    expect(after.floors.filter((x: any) => x.building === 'Cottage')).toEqual(before.floors.filter((x: any) => x.building === 'Cottage'));
    // every id once
    const ids: string[] = [];
    const walk = (v: any) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (typeof v.id === 'string') ids.push(v.id); Object.values(v).forEach(walk); } };
    walk(raw.floors);
    expect(ids.length).toBe(new Set(ids).size);
  });

  test('copy, turn four times and move back: the same geometry as the original', () => {
    let text = textAfter([copy]);
    for (let i = 0; i < 4; i++) text = textAfter([{ op: 'building.turn', building: 'Guest house', deg: 90 }], text);
    const before = norm(COTTAGE);
    const outer = before.floors[1].walls.filter((w: any) => w.outer).map((w: any) => w.rect);
    const sw = [Math.min(...outer.map((r: number[]) => r[0])), Math.min(...outer.map((r: number[]) => r[1]))];
    text = textAfter([{ op: 'constraint.remove', id: 'c1' }, { op: 'building.delete', building: 'Cottage', drop_refs: true }, { op: 'building.move', building: 'Guest house', to: sw }], text);
    const after = norm(text);
    const shape = (h: any, b: string) => h.floors.filter((f: any) => f.building === b).map((f: any) => ({
      z: f.z, walls: f.walls.map((w: any) => [w.rect, w.ops.map((o: any) => [o.a, o.b, o.kind])]), rooms: f.rooms.map((x: any) => [x.rects, x.points]),
      stairs: f.stairs.map((x: any) => [x.rect, x.up]), furniture: f.furniture.map((x: any) => [x.at, x.rect, x.rot]),
    }));
    expect(shape(after, 'Guest house')).toEqual(shape(before, 'Cottage'));
    const roof = (h: any, i: number) => { const { name, src, floor, dormers, windows, ...r } = h.site.roofs[i]; return { ...r, d: dormers?.map((d: any) => [d.side, d.at]), w: windows?.map((d: any) => [d.side, d.at]) }; };
    expect(roof(after, 1)).toEqual(roof(before, 1));
  });

  test('the copy, both turned, builds', async () => {
    const r = stage([copy, { op: 'building.turn', building: 'Guest house', deg: 90 }, turn(180)]);
    const scene = await build({ ...r.document.house(), defaults: { ...r.document.house().defaults, furniture: 'simple' } }, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
    expect(scene).toBeDefined();
  }, 30000);

  test('refuses a name in use, a copy on the spot, and the house', () => {
    fails([{ ...copy, name: 'Cottage' }], /already a building/);
    fails([{ ...copy, by: [0, 0] }], /somewhere else/);
    fails([{ ...copy, building: 'house' }], /house itself/);
  });
});

/** An L-shaped workshop, and a round-ended pavilion with a curved wall. */
export const SHAPES = `house: Plot
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
  - id: workshop
    building: Workshop
    z: 0
    walls:
      - {from: [10, 0], to: [16, 0], outer: true, openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [16, 0], to: [16, 2.5], outer: true}
      - {from: [16, 2.5], to: [13, 2.5], outer: true}
      - {from: [13, 2.5], to: [13, 5], outer: true}
      - {from: [13, 5], to: [10, 5], outer: true}
      - {from: [10, 5], to: [10, 0], outer: true}
    rooms:
      - {key: shop, points: [[10.15, 0.15], [15.85, 0.15], [15.85, 2.35], [12.85, 2.35], [12.85, 4.85], [10.15, 4.85]]}
  - id: pavilion
    building: Pavilion
    z: 0
    walls:
      - {from: [20, 0], to: [24, 0], outer: true}
      - {from: [24, 0], to: [24, 4], outer: true, bulge: -1.2, openings: [{type: window, offset: 1.5, width: 1.2}]}
      - {from: [24, 4], to: [20, 4], outer: true}
      - {from: [20, 4], to: [20, 0], outer: true}
    rooms:
      - {key: round, rects: [[20.15, 0.15, 24, 3.85]]}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable}
      - {name: Workshop, floor: workshop, type: hip}
      - {name: Pavilion, floor: pavilion, type: flat}
`;

describe('an L-shaped and a curved-wall building (#601)', () => {
  for (const b of ['Workshop', 'Pavilion']) {
    test(`${b}: a turn keeps every length and area; four turns and a move back give it again`, () => {
      const before = norm(SHAPES);
      const mine = (h: any) => h.floors.find((f: any) => f.building === b);
      let text = textAfter([{ op: 'building.turn', building: b, deg: 90 }], SHAPES);
      const turned = mine(norm(text));
      expect(turned.walls.map((w: any) => w.arc?.length)).toEqual(mine(before).walls.map((w: any) => w.arc?.length));
      expect(turned.rooms[0].points?.length).toBe(mine(before).rooms[0].points?.length);
      for (let i = 0; i < 3; i++) text = textAfter([{ op: 'building.turn', building: b, deg: 90 }], text);
      const outer = mine(before).walls.filter((w: any) => w.outer).map((w: any) => w.rect);
      text = textAfter([{ op: 'building.move', building: b, to: [Math.min(...outer.map((r: number[]) => r[0])), Math.min(...outer.map((r: number[]) => r[1]))] }], text);
      expect(norm(text)).toEqual(before);
    });
  }
  test('a copy of each builds', () => {
    const r = stage([{ op: 'building.copy', building: 'Workshop', name: 'Studio', by: [0, 10] }, { op: 'building.copy', building: 'Pavilion', name: 'Orangery', by: [0, 10] }], SHAPES);
    expect(r.document.house().floors).toHaveLength(5);
  });
});
