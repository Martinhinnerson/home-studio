import { expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { headroomOf } from '../src/export/headroom.ts';
import { svgToPdf } from '../src/export/pdf.ts';

const YAML = (ceiling: string) => `house: Loft
site: {roof: {type: gable, ridge: x, pitch: 35}}
floors:
  - id: upper
    z: 0
    ${ceiling}
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 5], outer: true}
      - {from: [6, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: [{key: loft, rects: [[0.15, 0.15, 5.85, 4.85]]}]
`;
const load = (ceiling: string) => loadHouse(YAML(ceiling), { lenient: true }).house;

test('a sloped floor: the 1.9 m lines and the usable area match the build', async () => {
  const house = load('ceiling: {knee: 0.9}');
  const h = headroomOf(house.floors[0], house)!;
  const built = await build(house, { readFile: async () => new Uint8Array() });
  expect(h.areas.get('loft')!).toBeCloseTo((built.building as unknown as { floors: Record<string, { rooms: { area_190?: number }[] }> }).floors.upper.rooms[0].area_190!, 2);
  // one line under each long slope, parallel to the ridge, where knee + run * tan(35°) = 1.9
  const run = 1 / Math.tan(35 * Math.PI / 180);
  expect(h.lines).toHaveLength(2);
  const ys = h.lines.map((l) => l[0][1]).sort((a, b) => a - b);
  expect(ys[0]).toBeCloseTo(-0.15 + run, 2);
  expect(ys[1]).toBeCloseTo(5.15 - run, 2);
  for (const l of h.lines) for (const p of l) expect(p[1]).toBeCloseTo(l[0][1], 6);
});

test('the drawing shows the line, the legend and the area; the PDF takes it', () => {
  const d = drawingSvg(load('ceiling: {knee: 0.9}'), { date: '2026-12-22' });
  expect(d.svg).toContain('data-headroom=""');
  expect(d.svg).toContain('headroom 1.9 m');
  expect(d.svg).toMatch(/data-headroom-area="loft">≥ 1\.9 m: \d+\.\d m²</);
  expect(svgToPdf(d.svg).length).toBeGreaterThan(1000);
});

test('a flat ceiling, or areas off, draws no headroom', () => {
  const flat = load('height: 2.5');
  expect(headroomOf(flat.floors[0], flat)).toBeNull();
  expect(drawingSvg(flat).svg).not.toContain('headroom');
  expect(drawingSvg(load('ceiling: {knee: 0.9}'), { layers: ['walls', 'labels'] }).svg).not.toContain('headroom');
});

// #711: a room drawn by points has its bounding box as rects; the area under 1.9 m was counted over the whole box,
// and over the floor's voids, so the landing of the example villa read more headroom area than it has floor
test('an L-shaped room counts its own outline, without a void in the floor', async () => {
  const yaml = YAML('ceiling: {knee: 2.4}').replace("rooms: [{key: loft, rects: [[0.15, 0.15, 5.85, 4.85]]}]",
    'rooms: [{key: loft, points: [[0, 0], [6, 0], [6, 2], [3, 2], [3, 5], [0, 5]]}]\n    voids: [{rect: [1, 1, 2, 2]}]');
  const house = loadHouse(yaml, { lenient: true }).house;
  const h = headroomOf(house.floors[0], house)!;
  expect(h.areas.get('loft')!).toBeCloseTo(17.67, 1);   // not the box: inside the 0.3 m walls (#712) 5.7 x 1.85 + 2.85 x 2.85, less 1
  const built = await build(house, { readFile: async () => new Uint8Array() });
  const rooms = (built.building as unknown as { floors: Record<string, { rooms: { area_190?: number }[] }> }).floors.upper.rooms;
  expect(rooms[0].area_190!).toBeCloseTo(17.67, 1);
});
