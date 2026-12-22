// Item commands (F07): move several at once, copy and delete with the reference checks of C05, and the
// behaviour the old edits.ts helpers covered (comments kept, short wall forms, undo as text).
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { stripIds } from './stable-id-strip.ts';

const TEXT = `# a test house
house: Test
floors:
  - id: ground   # the ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [10, 0], to: [10, 8], outer: true}
      - [4, 0, 4, 8]
    furniture:
      - {type: sofa, at: [2, 1], size: [2, 0.9], name: Sofa}
      - {id: tv, type: box, at: [2, 6], size: [1.2, 0.4], name: TV, entity: media_player.tv}  # the telly
      - {id: lamp1, type: box, at: [8, 6], size: [0.4, 0.4], name: Lamp}
      - {type: rug, rect: [1, 3, 3, 4], name: Rug}
`;
const stage = (cmds: unknown[], text = TEXT) => stageCommands(text, cmds as any);
const fur = (r: any) => r.document.raw().floors[0].furniture;
const fails = (cmds: unknown[], re: RegExp, text = TEXT) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};

describe('item.copy', () => {
  test('copies to `at` or `by`, appended so no other item changes identity; a new explicit id', () => {
    const r = stage([{ op: 'item.copy', id: 'lamp1', by: [0.5, -1] }]);
    expect(fur(r)).toHaveLength(5);
    expect(fur(r)[4]).toEqual({ id: 'lamp1_2', type: 'box', at: [8.5, 5], size: [0.4, 0.4], name: 'Lamp' });
    expect(r.changes[0]).toMatchObject({ op: 'item.copy', id: 'lamp1_2', from: 'lamp1' });
    const again = stage([{ op: 'item.copy', id: 'lamp1', at: [1, 1] }, { op: 'item.copy', id: 'lamp1', at: [2, 2] }]);
    expect(fur(again).slice(4).map((x: any) => x.id)).toEqual(['lamp1_2', 'lamp1_3']);
    expect(r.document.toString()).toContain('# the telly');
  });

  test('a derived-id item copies without an id; a rect moves whole', () => {
    const r = stage([{ op: 'item.copy', id: 'ground:rug:rug', by: [1, 0] }]);
    expect(fur(r)[4]).toEqual({ type: 'rug', rect: [2, 3, 4, 4], name: 'Rug' });
    expect(r.changes[0].id).toBe('ground:rug:rug-2');
  });

  test('an item with an HA entity is never copied silently', () => {
    fails([{ op: 'item.copy', id: 'tv', by: [1, 0] }], /media_player\.tv.*drop_refs/);
    const r = stage([{ op: 'item.copy', id: 'tv', by: [1, 0], drop_refs: true }]);
    expect(fur(r)[4].entity).toBeUndefined();
    expect(fur(r)[1].entity).toBe('media_player.tv');
    expect(r.changes[0].refs).toEqual([{ kind: 'device', ref: 'media_player.tv', effect: 'dropped' }]);
  });

  test('needs exactly one of at, by; an alias names the copy for later commands', () => {
    fails([{ op: 'item.copy', id: 'lamp1' }], /exactly one of at, by/);
    fails([{ op: 'item.copy', id: 'lamp1', at: [1, 1], by: [1, 1] }], /exactly one of at, by/);
    fails([{ op: 'item.copy', id: 'nothing', by: [1, 1] }], /unknown item/);
    const r = stage([{ op: 'item.copy', id: 'lamp1', by: [0, 1], as: 'c' }, { op: 'turn', id: '@c', deg: 45 }]);
    expect(fur(r)[4]).toMatchObject({ id: 'lamp1_2', at: [8, 7], rot: 45 });
  });
});

describe('item.delete', () => {
  test('deletes; an HA entity needs drop_refs', () => {
    const r = stage([{ op: 'item.delete', id: 'lamp1' }]);
    expect(fur(r).map((x: any) => x.name)).toEqual(['Sofa', 'TV', 'Rug']);
    expect(r.changes[0]).toEqual({ op: 'item.delete', id: 'lamp1' });
    fails([{ op: 'item.delete', id: 'tv' }], /media_player\.tv.*drop_refs/);
    const d = stage([{ op: 'item.delete', id: 'tv', drop_refs: true }]);
    expect(fur(d)).toHaveLength(3);
    expect(d.changes[0].refs).toEqual([{ kind: 'device', ref: 'media_player.tv', effect: 'dropped' }]);
  });

  test('a later command cannot use a deleted item', () => {
    fails([{ op: 'item.delete', id: 'lamp1' }, { op: 'move', id: 'lamp1', at: [1, 1] }], /unknown item/);
  });
});

describe('several items in one batch', () => {
  test('move several together: one staged change, each reported', () => {
    const r = stage([{ op: 'move', id: 'lamp1', at: [7, 5] }, { op: 'move', id: 'tv', at: [1, 5] }]);
    expect(fur(r)[2].at).toEqual([7, 5]);
    expect(fur(r)[1].at).toEqual([1, 5]);
    expect(r.changes.map((c: any) => c.id)).toEqual(['lamp1', 'tv']);
  });

  test('move and turn: free angles, rects keep quarter turns', () => {
    const uid = 'ground:sofa:sofa';
    const r = stage([{ op: 'move', id: uid, at: [3, 2] }, { op: 'turn', id: uid, deg: 37.5 }]);
    expect(fur(r)[0]).toMatchObject({ at: [3, 2], rot: 37.5 });
    const q = stage([{ op: 'turn', id: 'ground:rug:rug', deg: 90 }]);
    expect(fur(q)[3].rect).toEqual([1.5, 2.5, 2.5, 4.5]);
    fails([{ op: 'turn', id: 'ground:rug:rug', deg: 15 }], /quarter turns/);
  });
});

// Kept from the old edits.ts helper tests (test/app-edits.test.ts) where the commands had no test yet.
describe('walls, openings and rooms through the commands', () => {
  test('wall.add keeps comments', () => {
    const r = stage([{ op: 'wall.add', floor: 'ground', from: [0, 8], to: [10, 8], outer: true }]);
    expect(stripIds(r.document.raw().floors[0].walls[3])).toEqual({ from: [0, 8], to: [10, 8], outer: true });
    expect(r.document.toString()).toContain('# the ground floor');
    expect(r.document.toString()).toContain('# a test house');
  });

  test('wall.move-end drags the corner along and keeps a window measured from `from`', () => {
    const r = stage([{ op: 'wall.move-end', wall: 'ground.walls[0]', end: 'to', at: [11, 0] }]);
    const w = r.document.raw().floors[0].walls;
    expect(w[0].to).toEqual([11, 0]);
    expect(w[1].from).toEqual([11, 0]);
    expect(w[0].openings[0].offset).toBe(2);
  });

  test('wall.move keeps a short-form wall short', () => {
    const r = stage([{ op: 'wall.move', wall: 'ground.walls[2]', by: [0.25, 0], detach: true }]);
    expect(r.document.raw().floors[0].walls[2]).toEqual([4.25, 0, 4.25, 8]);
  });

  test('opening.add on a short-form wall makes it {from, to}', () => {
    const r = stage([{ op: 'opening.add', wall: 'ground.walls[2]', kind: 'open', width: 1, centre: 4 }]);
    expect(r.document.raw().floors[0].walls[2]).toMatchObject({ from: [4, 0], to: [4, 8], openings: [{ type: 'open', offset: 3.5, width: 1 }] });
  });

  test('opening.add and opening.set take a shape (round, hex, arch with rise); rect or null removes it', () => {
    const add = stage([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', width: 0.5, centre: 6, sill: 0.9, head: 1.8, shape: 'hex' }]);
    expect(stripIds(add.document.raw().floors[0].walls[0].openings[1])).toEqual({ type: 'window', offset: 5.75, width: 0.5, sill: 0.9, head: 1.8, shape: 'hex' });
    const arch = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: 'arch', rise: 0.3 }]);
    expect(stripIds(arch.document.raw().floors[0].walls[0].openings[0])).toEqual({ type: 'window', offset: 2, width: 1.2, shape: 'arch', rise: 0.3 });
    const back = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: 'round' }], arch.document.toString());
    expect(stripIds(back.document.raw().floors[0].walls[0].openings[0])).toEqual({ type: 'window', offset: 2, width: 1.2, shape: 'round' });
    const plain = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: null }], back.document.toString());
    expect(stripIds(plain.document.raw().floors[0].walls[0].openings[0])).toEqual({ type: 'window', offset: 2, width: 1.2 });
    fails([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: 'star' }], /shape is rect, round, hex, arch or polygon/);
    fails([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', rise: 0.3 }], /rise is the height of an arch/);
    fails([{ op: 'opening.add', wall: 'ground.walls[1]', kind: 'door', centre: 4, shape: 'round' }], /a door has no shape/);
  });

  test('opening.add and opening.set take a polygon with points; another shape or null removes them', () => {
    const pts = [[0, 0.9], [1.2, 0.9], [1.2, 1.6], [0.6, 2.2], [0, 1.6]];
    const add = stage([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon', points: pts }]);
    expect(stripIds(add.document.raw().floors[0].walls[0].openings[1])).toEqual({ type: 'window', offset: 5.4, shape: 'polygon', points: pts });
    const set = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: 'polygon', points: [[0, 1], [1, 1], [0.5, 2]] }]);
    expect(stripIds(set.document.raw().floors[0].walls[0].openings[0])).toEqual({ type: 'window', offset: 2, shape: 'polygon', points: [[0, 1], [1, 1], [0.5, 2]] });
    const round = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: 'round' }], set.document.toString());
    // leaving the polygon keeps its box: its points' reach and height
    expect(stripIds(round.document.raw().floors[0].walls[0].openings[0])).toEqual({ type: 'window', offset: 2, width: 1, sill: 1, head: 2, shape: 'round' });
    const plain = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', shape: null }], set.document.toString());
    expect(stripIds(plain.document.raw().floors[0].walls[0].openings[0])).toEqual({ type: 'window', offset: 2, width: 1, sill: 1, head: 2 });
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon' }], /needs points/);
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon', points: [[0, 1], [1, 1]] }], /at least three/);
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon', points: [[0, 1], ['1', 1], [0.5, 2]] }], /two numbers/);
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon', points: [[0, 1], [1.5, 1], [0.5, 2]] }], /along 1\.5 m is outside the opening's width/);
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon', points: [[0, 1], [1, 2.5], [0.5, 2]] }], /height 2\.5 m is outside/);
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, sill: 0.9, head: 2.2, shape: 'polygon', points: [[0, 1], [1, 2], [0, 2], [1, 1]] }], /crosses itself/);
    fails([{ op: 'opening.add', wall: 'ground.walls[1]', kind: 'door', centre: 4, shape: 'polygon', points: pts }], /a door has no shape/);
    fails([{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', centre: 6, shape: 'round', points: pts }], /points are for shape polygon/);
  });

  test('room.add normalises a reversed rect', () => {
    const r = stage([{ op: 'room.add', floor: 'ground', rect: [10, 8, 4, 0] }]);
    expect(r.document.raw().floors[0].rooms[0].rects).toEqual([[4, 0, 10, 8]]);
  });

  test('undo and redo are text snapshots of a committed batch', () => {
    const h = new History();
    const before = TEXT;
    h.push(before);
    const after = stage([{ op: 'wall.add', floor: 'ground', from: [0, 8], to: [10, 8] }]).document.toString();
    expect(h.undo(after)).toBe(before);
    expect(h.redo(before)).toBe(after);
    expect(h.canRedo).toBe(false);
  });
});

test('setBase is floor-relative, keeps XY and reports the resulting offset', () => {
  const r = stage([{ op: 'setBase', id: 'tv', z: '12 cm' }]);
  expect(fur(r)[1]).toMatchObject({at:[2,6], z:0.12});
  expect(r.changes).toEqual([{id:'tv',fields:{z:0.12}}]);
});

describe('power sensor label', () => {
  test('sensor.add and sensor.set take a label for a power sensor; null removes; others refuse it', async () => {
    const add = stage([{ op: 'sensor.add', floor: 'ground', kind: 'power', at: [2, 2], entity: 'sensor.washer_power', label: 'Washer', as: 'p' }]);
    expect(add.document.raw().floors[0].power[0]).toEqual({ sensor: 'sensor.washer_power', at: [2, 2], label: 'Washer' });
    const set = stage([{ op: 'sensor.set', sensor: 'ground.power[0]', label: 'Dryer' }], add.document.toString());
    expect(set.document.raw().floors[0].power[0].label).toBe('Dryer');
    const off = stage([{ op: 'sensor.set', sensor: 'ground.power[0]', label: null }], set.document.toString());
    expect(off.document.raw().floors[0].power[0].label).toBeUndefined();
    fails([{ op: 'sensor.add', floor: 'ground', kind: 'leak', at: [2, 2], label: 'x' }], /only a power sensor/);
  });
  test('the plan draws the label beside the symbol', async () => {
    const { devicesSvg } = await import('../src/app/plan-devices.ts');
    const svg = devicesSvg({ lamps: [], devices: [], motion: [], leaks: [], power: [{ at: [1, 1], label: 'Washer <1>' }] } as any);
    expect(svg).toContain('data-power-label="1">Washer &lt;1></text>');
  });
});
