// What small things stand on (#492): src/core/ops/rest.ts.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { LOOKS } from '../src/core/device-looks.ts';
import { restCommands, standingOn, surfaceUnder } from '../src/core/ops/rest.ts';
import { changeLookCommand, placeCommands } from '../src/core/ops/place-guide.ts';

const HOUSE = `house: Rest
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 6]}, {from: [8, 6], to: [0, 6]}, {from: [0, 6], to: [0, 0]}]
    rooms: [{key: living, rects: [[0, 0, 8, 6]]}]
    furniture:
      - {id: dining, type: table, at: [2, 2], rot: 90}                       # 1.6 x 0.9, turned: 0.9 x 1.6
      - {id: low, type: table, model: tableCoffee, size: [1, 0.6, 0.4], at: [5, 2], name: Coffee table}
      - {id: run, type: kitchen, at: [6, 5.6], size: [2.4, 0.62, 2.2]}       # wall units: things stand on the worktop
      - {id: cupboard, type: wardrobe, at: [1, 5.5]}
      - {id: glass, type: box, model: lib:display-cabinet, size: [0.7, 0.36, 2.1], at: [3, 5.5]}
      - {id: sofa, type: sofa, at: [5, 3.6]}
      - {id: rug, type: rug, at: [2, 2]}
      - {id: shelf, type: box, at: [7.8, 2], size: [0.3, 1, 0.03], z: 1.1}
    lamps:
      - {id: lamp, kind: table, at: [2, 2.6], z: 0.74}
      - {id: tall, kind: floor, at: [2, 2.2]}
      - {id: loose, kind: table, at: [4, 5]}
    devices:
      - {id: speaker, kind: speaker, type: speaker, at: [2, 1.4], z: 0.74}
      - {id: clock, kind: meter, type: box, size: [0.1, 0.05, 0.1], at: [5, 2], z: 1.4}
`;
const raw = () => HouseDocument.parse(HOUSE).raw();
const under = (x: number, y: number) => { const r = raw(), s = surfaceUnder(r, r.floors[0], [x, y]); return s && [s.id, s.top]; };
const apply = (cmds: unknown[]) => stageCommands(HOUSE, cmds as any).document.raw().floors[0];
const move = (id: string, at: [number, number]) => { const m = { op: 'move', id, at }; return apply([m, ...restCommands(raw(), [m])]); };

test('the top under a point: turned tables, worktops and shelves, never sofas, cupboards or rugs', () => {
  expect(under(2, 2.7)).toEqual(['dining', 0.74]);
  expect(under(2.7, 2)).toBeNull();                     // beside the turned table
  expect(under(5.4, 2.2)).toEqual(['low', 0.4]);
  expect(under(6, 5.6)).toEqual(['run', 0.91]);
  expect(under(7.8, 2.3)).toEqual(['shelf', 1.13]);
  for (const [x, y] of [[1, 5.5], [3, 5.5], [5, 3.6], [4, 4]] as const) expect(under(x, y)).toBeNull();
});

describe('placing', () => {
  const lamp = { id: 'light.a', name: 'Lamp', manufacturer: null, model: null, area: null, suggest: null, kind: 'lamp', label: 'lamp', entity: 'light.a', entities: ['light.a'] } as any;
  test('a table lamp stands on the table under it, else it keeps its own height', () => {
    const on = placeCommands(raw(), lamp, { at: [5, 2], look: LOOKS['lamp:table'] });
    expect(on.commands[0]).toMatchObject({ op: 'lamp.add', z: 0.4 });
    expect(on.box).toMatchObject({ z: 0.4, on: 'Coffee table' });
    const off = placeCommands(raw(), lamp, { at: [4, 4], look: LOOKS['lamp:table'] });
    expect(off.commands[0]!.z).toBeUndefined();
    expect(off.box!.on).toBeUndefined();
    expect(placeCommands(raw(), lamp, { at: [5, 2], look: LOOKS['lamp:pendant'] }).commands[0]!.z).toBeUndefined();
  });
  test('a speaker on the worktop, and another look keeps standing there', () => {
    const p = placeCommands(raw(), { ...lamp, kind: 'speaker', entity: 'media_player.a' }, { at: [6, 5.6], look: LOOKS['device:speaker'] });
    expect(apply(p.commands).devices.at(-1).z).toBe(0.91);
    const r = raw();
    expect(changeLookCommand(r, r.floors[0], 'tall', 'lamps', r.floors[0].lamps[1], LOOKS['lamp:mushroom']!)).toMatchObject({ kind: 'mushroom', z: 0.74 });
  });
});

describe('moving', () => {
  test('a lamp takes the height of the table it is moved to, and keeps its own off every table', () => {
    expect(move('lamp', [5, 2]).lamps[0]).toMatchObject({ at: [5, 2], z: 0.4 });
    expect(move('loose', [2, 2]).lamps[2].z).toBe(0.74);
    expect(move('lamp', [4, 4]).lamps[0].z).toBe(0.74);
  });
  test('what did not stand on anything keeps its height: a clock on the wall, a floor lamp', () => {
    expect(move('clock', [2, 2]).devices[1].z).toBe(1.4);
    expect(move('tall', [5, 2]).lamps[1].z).toBeUndefined();
    expect(move('speaker', [5, 2]).devices[0].z).toBe(0.4);
  });
  test('a table takes along what stands on it, at the same height', () => {
    expect(standingOn(raw(), ['dining']).sort()).toEqual(['lamp', 'speaker']);
    expect(standingOn(raw(), ['dining', 'lamp'])).toEqual(['speaker']);
    expect(standingOn(raw(), ['low', 'rug', 'sofa'])).toEqual([]);     // the clock hangs above it
    expect(restCommands(raw(), [{ id: 'dining', at: [5, 2] }, { id: 'lamp', at: [5, 2.6] }])).toEqual([]);
  });
});
