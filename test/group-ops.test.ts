import { describe, expect, test } from 'bun:test';
import { applyCommands, stageCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stableIds } from '../src/core/stable-ids.ts';
import { uids } from '../src/core/normalize.ts';

const HOUSE = `# my house
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true} # south
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {from: [3, 0], to: [3, 4], openings: [{type: door, offset: 1.5, width: 0.9, door: {name: Study door, entity: binary_sensor.study_door}}]} # partition
    rooms:
      - {key: study, name: Study, rects: [[0, 0, 3, 4]], area: study_area, temperature: sensor.study_temp}
      - {key: hall, name: Hall, rects: [[3, 0, 6, 4]]}
    furniture:
      - {id: desk, type: desk, at: [1, 1], entity: switch.desk} # keep me
      - {type: chair, name: Seat, at: [1, 2], z: 0.1}
    devices:
      - {id: tv, type: tv, kind: screen, at: [2, 3], entity: media_player.tv, presence: binary_sensor.tv_presence}
    lamps:
      - {kind: spots, points: [[1, 1], [2, 1]], entity: light.spots}
    motion:
      - {entity: binary_sensor.motion, room: study, at: [1.5, 3.5]}
  - id: upper
    z: 3
    walls:
      - {from: [6, 0], to: [0, 0], outer: true}
    rooms:
      - {key: loft, name: Loft, rects: [[0, 0, 6, 4]]}
`;
const stage = (...c: EditCommand[]) => { const r = stageCommands(HOUSE, c); return { ...r, raw: r.document.raw(), text: r.document.toString(), change: r.changes[0] as any }; };
const main = (r: { raw: any }) => r.raw.floors[0];

describe('group.move', () => {
  test('moves every kind by the same distance and keeps comments, bindings and untouched entries', () => {
    const r = stage({ op: 'group.move', refs: ['desk', 'main:chair:seat', 'tv', 'main.lamps[0]', 'main.rooms[0]', 'main.motion[0]'], by: [0.5, 0.25] });
    expect(main(r).furniture.map((f: any) => f.at)).toEqual([[1.5, 1.25], [1.5, 2.25]]);
    expect(main(r).devices[0].at).toEqual([2.5, 3.25]);
    expect(main(r).lamps[0].points).toEqual([[1.5, 1.25], [2.5, 1.25]]);
    expect(main(r).rooms[0].rects).toEqual([[0.5, 0.25, 3.5, 4.25]]);
    expect(main(r).motion[0]).toEqual({ entity: 'binary_sensor.motion', room: 'study', at: [2, 3.75] });
    expect(main(r).furniture[0].entity).toBe('switch.desk');
    expect(r.text).toContain('# keep me');
    expect(r.text).toContain('- {from: [0, 0], to: [6, 0], outer: true} # south');
    expect(r.change.moved).toHaveLength(6);
  });
  test('walls joined to each other move once and the others stretch after them', () => {
    const r = stage({ op: 'group.move', refs: ['main.walls[0]', 'main.walls[1]'], by: [1, -1] });
    const w = main(r).walls;
    expect([w[0].from, w[0].to]).toEqual([[1, -1], [7, -1]]);
    expect([w[1].from, w[1].to]).toEqual([[7, -1], [7, 3]]);
    expect([w[2].from, w[2].to]).toEqual([[7, 3], [0, 4]]);
    expect([w[3].from, w[3].to]).toEqual([[0, 4], [1, -1]]);
    expect(w[4].from).toEqual([3, -1]);       // the stem on the south wall follows across it only
    expect(w[4].openings[0].offset).toBe(2.5);   // and its door stays where it was in the plan
  });
  test('the whole floor moves rigidly', () => {
    const refs = [0, 1, 2, 3, 4].map((i) => `main.walls[${i}]`);
    const r = stage({ op: 'group.move', refs, by: [2, 2] });
    expect(main(r).walls.map((w: any) => [...w.from, ...w.to])).toEqual([[2, 2, 8, 2], [8, 2, 8, 6], [8, 6, 2, 6], [2, 6, 2, 2], [5, 2, 5, 6]]);
    expect(main(r).walls[4].openings[0].offset).toBe(1.5);
  });
  test('fixed walls do not stretch, and what cannot move is reported', () => {
    const r = stage({ op: 'group.move', refs: ['main.walls[0]', 'main.walls[4].openings[0]'], by: [0, -1], fixed: ['main.walls[1]'] });
    expect(main(r).walls[1].from).toEqual([6, 0]);
    expect(main(r).walls[3].to).toEqual([0, -1]);
    expect(r.change.skipped).toEqual([{ ref: 'main.walls[4].openings[0]', why: 'moves only with its wall' }]);
  });
  test('a bad ref or distance changes nothing', () => {
    expect(() => stage({ op: 'group.move', refs: ['desk', 'nothing'], by: [1, 0] })).toThrow(/there is no 'nothing'/);
    expect(() => stage({ op: 'group.move', refs: [], by: [1, 0] })).toThrow(/refs/);
    expect(() => stage({ op: 'group.move', refs: ['desk'], by: [NaN, 0] })).toThrow();
  });
  test('derived refs need a revision on the command line', () => {
    const go = (refs: string[]) => applyCommands(HouseDocument.parse(HOUSE), [{ op: 'group.move', refs, by: [1, 0] }], true);
    expect(() => go(['main:chair:seat'])).toThrow(/--expect/);
    expect(() => go(['desk'])).not.toThrow();
  });
});

describe('group.copy', () => {
  const all = ['desk', 'main:chair:seat', 'tv', 'main.lamps[0]', 'main.motion[0]', 'main.walls[0]', 'main.walls[4]'];
  test('same coordinates, new ids, no Home Assistant bindings', () => {
    const r = stage({ op: 'group.copy', refs: all, floor: 'upper' });
    const up = r.raw.floors[1];
    expect(up.furniture).toEqual([{ id: 'desk_2', type: 'desk', at: [1, 1] }, { type: 'chair', name: 'Seat', at: [1, 2], z: 0.1 }]);
    expect(up.devices).toEqual([{ id: 'tv_2', type: 'tv', kind: 'screen', at: [2, 3] }]);
    expect(up.lamps).toEqual([{ kind: 'spots', points: [[1, 1], [2, 1]] }]);
    expect(up.motion).toEqual([{ room: 'loft', at: [1.5, 3.5] }]);
    expect(up.walls).toHaveLength(2);      // the south wall is there already, drawn the other way
    expect(up.walls[1]).toMatchObject({ from: [3, 0], to: [3, 4], openings: [{ type: 'door', offset: 1.5, width: 0.9, door: { name: 'Study door 2' } }] });
    expect(JSON.stringify(up)).not.toMatch(/sensor\.|switch\.|light\.|media_player\./);
    expect(r.change.dropped.sort()).toEqual(['binary_sensor.motion', 'binary_sensor.study_door', 'binary_sensor.tv_presence', 'light.spots', 'media_player.tv', 'switch.desk']);
    expect(r.change.skipped).toEqual([{ ref: 'main.walls[0]', why: 'floor upper already has a wall there' }]);
    for (const hits of stableIds(r.raw).values()) expect(hits).toHaveLength(1);
    expect(new Set(uids(r.raw).values()).size).toBe(uids(r.raw).size);
    // the source floor is as it was
    expect(r.text.slice(0, r.text.indexOf('- id: upper'))).toBe(HOUSE.slice(0, HOUSE.indexOf('- id: upper')));
  });
  test('a room gets its own key and no area; one already there is left out', () => {
    expect(() => stage({ op: 'group.copy', refs: ['main.rooms[0]'], floor: 'upper' })).toThrow(/already has a room there/);
    const r = stageCommands(HOUSE.replace('\n      - {key: loft, name: Loft, rects: [[0, 0, 6, 4]]}', ' []'), [{ op: 'group.copy', refs: ['main.rooms[0]'], floor: 'upper' }]);
    const room = r.document.raw().floors[1].rooms[0];
    expect(room).toMatchObject({ key: 'study_2', name: 'Study', rects: [[0, 0, 3, 4]] });
    expect(Object.keys(room).sort()).toEqual(['id', 'key', 'name', 'rects']);
  });
});

describe('group.delete', () => {
  test('names every binding at once, then deletes in any order given', () => {
    const refs = ['main.walls[4]', 'main.furniture[1]', 'main.rooms[0]', 'desk', 'main.motion[0]', 'main.walls[1]', 'main.walls[4].openings[0]'];
    expect(() => stage({ op: 'group.delete', refs })).toThrow(/binary_sensor\.motion.*drop_refs/);
    const r = stage({ op: 'group.delete', refs, drop_refs: true });
    expect(main(r).walls.map((w: any) => w.from)).toEqual([[0, 0], [6, 4], [0, 4]]);
    expect(main(r).furniture ?? []).toEqual([]);
    expect(main(r).rooms.map((x: any) => x.key)).toEqual(['hall']);
    expect(main(r).motion ?? []).toEqual([]);
    expect(r.text).toContain('# south');
  });
});
