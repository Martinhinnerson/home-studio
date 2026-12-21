import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/normalize.ts';
import { parse } from 'yaml';

// the bungalow's ground floor shape: the north wall (walls[3], from x=12 to x=0) with the hall between
// stems at x=7 (kitchen | hall) and x=4.5 (hall | bedroom)
const text = `house: T
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [12, 0], outer: true}
      - {from: [12, 0], to: [12, 9], outer: true}
      - {from: [0, 9], to: [0, 0], outer: true}
      - from: [12, 9]
        to: [0, 9]
        outer: true
        finish: {s: "#ffffff"}
      - {from: [4.5, 0], to: [4.5, 9]}
      - {from: [7, 5.5], to: [7, 9]}
`;
const stage = (cmds: unknown[], src = text) => stageCommands(src, cmds as any);
const north = (r: any) => r.document.raw().floors[0].walls[3];

describe('wall.paint', () => {
  test('paints only the hall segment of the north wall, as a band', () => {
    const r = stage([{ op: 'wall.paint', wall: 'ground.walls[3]', side: 's', material: '#3366cc', at: 6 }]);
    expect(north(r).finish.s).toEqual(['#ffffff', { material: '#3366cc', offset: 5, width: 2.5 }]);
    expect(r.changes[0]).toMatchObject({ op: 'wall.paint', id: 'ground.walls[3]', a: 5, b: 7.5, whole: false });
    // the builder's model: the band covers x 4.5 .. 7 (the wall runs from x=12 towards x=0)
    const w = normalize(parse(r.document.toString())).floors[0].walls[3];
    expect(w.bands?.s).toEqual([{ material: '#3366cc', a: 4.5, b: 7 }]);
    expect(w.finish?.s).toBe('#ffffff');
  });

  test('repainting replaces, neighbours merge, the whole face stays a plain finish', () => {
    let r = stage([{ op: 'wall.paint', wall: 'ground.walls[3]', side: 's', material: '#3366cc', at: 6 },
                   { op: 'wall.paint', wall: 'ground.walls[3]', side: 's', material: '#aa0000', at: 6 }]);
    expect(north(r).finish.s).toEqual(['#ffffff', { material: '#aa0000', offset: 5, width: 2.5 }]);
    r = stage([{ op: 'wall.paint', wall: 'ground.walls[3]', side: 's', material: '#aa0000', at: 2 },
               { op: 'wall.paint', wall: 'ground.walls[3]', side: 's', material: '#aa0000', at: 10 }], r.document.toString());
    expect(north(r).finish.s).toBe('#aa0000');
    // the outside has no junction: the whole face
    r = stage([{ op: 'wall.paint', wall: 'ground.walls[3]', side: 'n', material: 'render', at: 6 }]);
    expect(north(r).finish).toEqual({ s: '#ffffff', n: 'render' });
    // no `at`: the whole face
    r = stage([{ op: 'wall.paint', wall: 'ground.walls[3]', side: 's', material: '#aa0000' }]);
    expect(north(r).finish.s).toBe('#aa0000');
  });

  test('a wrong side is refused', () => {
    expect(() => stage([{ op: 'wall.paint', wall: 'ground.walls[3]', side: 'e', material: 'x', at: 1 }])).toThrow(/side/);
  });
});
