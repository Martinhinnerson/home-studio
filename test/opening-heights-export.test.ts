// #911: an opening with a sill and head of its own has them in the building data, the elements (twin.json: tap boxes,
// sizes) and the IFC file; before, every window got the floor's usual ones.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { makeElements } from '../src/export/elements.ts';
import { writeIfc } from '../src/export/ifc.ts';
import type { BimFloor } from '../src/geom/scene.ts';

const made = async (openings: string, wall = '{from: [0, 0], to: [8, 0]') => {
  const l = loadHouse(`house: T
floors:
  - id: main
    z: 0.5
    height: 2.6
    facade: render
    walls:
      - ${wall}, outer: true, openings: [${openings}]}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: hall, rects: [[0, 0, 8, 4]]}]
`, { lenient: true });
  expect(l.problems).toEqual([]);
  const r = await build(l.house, { readFile: async () => { throw new Error('no models'); } });
  const floors = r.building.floors as Record<string, BimFloor>;
  return { floors, windows: makeElements(floors).filter((e) => e.kind === 'window') as any[], ifc: writeIfc(l.house, r, { name: 'T', now: new Date(0) }).split('\n') };
};
/** Height and width of each window in the file, and how tall each hole is. */
const ifcWindows = (ifc: string[]) => ifc.filter((l) => /=IFCWINDOW\(/.test(l)).map((l) => l.match(/,([\d.]+),([\d.]+),\.WINDOW\./)!.slice(1).map(Number));

const TWO = '{type: window, offset: 1, width: 1, sill: 0.2, head: 2.3}, {type: window, offset: 3, width: 2, sill: 1.5, head: 1.9}';

test('windows with heights of their own', async () => {
  const { floors, windows, ifc } = await made(TWO);
  expect(floors.main!.walls.filter((w) => w.src === 'main.walls[0]').map((w) => [w.kind, w.op_heights])).toEqual([['wall', [[0.2, 2.3], [1.5, 1.9]]], ['skin', [[0.2, 2.3], [1.5, 1.9]]]]);
  expect(windows.map((e) => [e.box[2], e.box[5], e.size.sill, e.size.height])).toEqual([[0.7, 2.8, 0.2, 2.1], [2, 2.4, 1.5, 0.4]]);
  expect(ifcWindows(ifc)).toEqual([[2.1, 1], [0.4, 2]]);
});

test('a wall at an angle has them too', async () => {
  const l = await made('{type: window, offset: 1, width: 1, sill: 0.2, head: 2.3}', '{from: [0, 0], to: [8, -1]');
  expect(ifcWindows(l.ifc)).toEqual([[2.1, 1]]);
});

test('usual heights, also written out, leave the building data as it was', async () => {
  const plain = await made('{type: window, offset: 1, width: 1}, {type: door, offset: 3, width: 0.9}, {type: open, offset: 5, width: 1}');
  expect(JSON.stringify(plain.floors)).not.toContain('op_heights');
  const { sill, head } = plain.floors.main!;
  expect(plain.windows.map((e) => [e.size.sill, e.size.height])).toEqual([[sill, Number((head - sill).toFixed(3))]]);
  expect(JSON.stringify((await made(`{type: window, offset: 1, width: 1, sill: ${sill}, head: ${head}}, {type: door, offset: 3, width: 0.9}, {type: open, offset: 5, width: 1}`)).floors)).not.toContain('op_heights');
});

test('a low passage and a tall door', async () => {
  const { floors, ifc } = await made('{type: open, offset: 1, width: 1, head: 2}, {type: door, offset: 3, width: 0.9, head: 2.4}');
  expect(floors.main!.walls[0]!.op_heights).toEqual([[0, 2], [0, 2.4]]);
  expect(ifc.filter((l) => /=IFCDOOR\(/.test(l)).map((l) => Number(l.match(/,([\d.]+),([\d.]+),\.DOOR\./)![1]))[0]).toBeGreaterThan(2.2);
});
