// #797: the ready-made pieces' commands (src/app/piece-logic.ts): a balcony and a porch roof on an outer wall, a
// carport on the plot, each one existing command with defaults that build.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { carportCommand, carportRect, freeRoofName, rectSize, resizeRect, wallPieceSpot } from '../src/app/piece-logic.ts';

const box = `house: Box
site: {grade: -0.5}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25, openings: [{type: door, offset: 5, width: 1}]}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
      - {from: [4, 0], to: [4, 6], thickness: 0.1}
  - id: upper
    z: 2.7
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
`;
const house = () => HouseDocument.parse(box).house();

describe('wallPieceSpot', () => {
  test('a balcony centred where the wall was clicked, out of its outside face', () => {
    const s = wallPieceSpot(house(), 'upper.walls[1]', 3, 'balcony');
    expect('cmd' in s && s.cmd).toEqual({ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', offset: 1.625, width: 3, depth: 1.2 });
    const r = stageCommands(box, [(s as any).cmd]);
    expect(r.document.raw().floors[1].balconies).toEqual([{ rect: [8.125, 1.5, 9.325, 4.5], against: 'w' }]);
    expect((s as any).rect).toEqual([8.125, 1.5, 9.325, 4.5]);
  });
  test('kept inside the wall near its end, and narrower on a short wall', () => {
    const s = wallPieceSpot(house(), 'upper.walls[0]', 0.2, 'balcony') as any;
    expect(s.cmd.offset).toBe(0);
    const short = wallPieceSpot(house(), 'upper.walls[1]', 3, 'balcony', '', { width: 9 }) as any;
    expect(short.cmd.width).toBe(6.25);
  });
  test('a porch roof over the door it is pointed at: a lean-to on posts, low away from the house', () => {
    const s = wallPieceSpot(house(), 'ground.walls[0]', 5.2, 'porch', 'Porch roof') as any;
    expect(s.against).toBe('n');
    expect(s.cmd).toMatchObject({ op: 'canopy.add', name: 'Porch roof', floor: 'ground', type: 'shed', against: 'n', low: 's', pitch: 12, material: 'roof_seam' });
    expect(s.rect).toEqual([4.3, -1.625, 6.7, -0.125]);      // centred on the door (5 .. 6 along x, from the wall's outer corner)
    const r = stageCommands(box, [s.cmd]);
    const roof = r.document.house().site.roofs.find((x) => x.name === 'Porch roof')!;
    expect(roof.posts?.at.length).toBe(2);                   // under the two free corners
    expect(roof.eave! + 1.725 * Math.tan((12 * Math.PI) / 180)).toBeLessThanOrEqual(2.5);
  });
  test('refused on an inner wall', () => {
    expect(wallPieceSpot(house(), 'ground.walls[4]', 3, 'porch')).toEqual({ why: 'not-outer' });
    expect(wallPieceSpot(house(), 'ground.walls[9]', 3, 'porch')).toEqual({ why: 'no-wall' });
  });
});

describe('carport', () => {
  test('a flat roof on six posts on the garden, its eaves 2.3 m above it', () => {
    const cmd = carportCommand(house(), [12, 3], freeRoofName(house(), 'Carport'))!;
    expect(cmd).toEqual({ op: 'canopy.add', name: 'Carport', floor: 'ground', type: 'flat', rect: [10.5, 0.25, 13.5, 5.75], eave: 1.8, overhang: 0.15, material: 'roof_seam' } as any);
    const r = stageCommands(box, [cmd]);
    const roof = r.document.house().site.roofs.find((x) => x.name === 'Carport')!;
    expect(roof.posts?.at.length).toBe(6);                    // the corners and the middle of each long side
    expect(freeRoofName(r.document.house(), 'Carport')).toBe('Carport 2');
  });
  test('along x', () => expect(carportRect([0, 0], 'x')).toEqual([-2.75, -1.5, 2.75, 1.5]));
});

describe('resizeRect', () => {
  test('the side on the wall stays, and the middle along it', () => {
    expect(resizeRect([8.125, 1.5, 9.325, 4.5], 'w', 2, 1.5)).toEqual([8.125, 2, 9.625, 4]);
    expect(resizeRect([4.3, -1.625, 6.7, -0.125], 'n', 3, 2)).toEqual([4, -2.125, 7, -0.125]);
    expect(resizeRect([0, 0, 4, 6], null, 3, 5)).toEqual([0.5, 0.5, 3.5, 5.5]);
    expect(rectSize([8.125, 1.5, 9.325, 4.5], 'w')).toEqual({ width: 3, depth: 1.2 });
  });
});
