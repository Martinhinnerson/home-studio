// #869: a cropped drawing of a large plot crashed resvg, which panics on a layered group far outside the picture.
import { expect, test } from 'bun:test';
import { sitePreview, planPreview, rasterise, findFont } from '../src/cli/render-plan.ts';
import { anchorLayers } from '../src/cli/raster-safe.ts';
import { loadHouse } from '../src/core/index.ts';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 4 4" width="80" height="80"><rect x="-2" y="-2" width="4" height="4" fill="#ddd"/>${body}</svg>`;
const clip = '<clipPath id="a"><path d="M300 300h4v4h-4Z"/></clipPath>';

test('layered groups far outside the picture draw as nothing, however they are written', async () => {
  const plain = await rasterise(svg(''), 80);
  for (const body of [
    `${clip}<path d="M299 302L305 303" stroke="#000" stroke-width=".02" clip-path="url(#a)"/>`,
    `<g opacity=".5"><path d="M300 300h4v3Z"/></g>`,
    `<g transform="scale(1 -1)"><path transform="translate(300 40) rotate(30)" opacity=".5" d="M0 0h4v3Z"/></g>`,
    `<g transform="translate(-400 0) scale(2)"><g opacity=".5"><rect x="0" y="0" width="1" height="1"/></g></g>`,
    `<svg x="-1" y="-1" width="2" height="2" viewBox="0 0 10 10"><g opacity=".5"><path d="M900 900h4v3Z"/></g></svg>`,
  ]) expect(Buffer.from(await rasterise(svg(body), 80)).equals(Buffer.from(plain))).toBe(true);
});

test('what is inside the picture looks as before', async () => {
  const body = '<g transform="scale(1 -1)"><g opacity=".4"><path d="M-1 -1h2v2Z"/></g></g>';
  const bytes = await rasterise(svg(body), 80);
  expect(Buffer.from(bytes).equals(Buffer.from(await rasterise(svg(''), 80)))).toBe(false);
  expect(anchorLayers(svg('<path d="M0 0h1v1Z"/>'))).toBe(svg('<path d="M0 0h1v1Z"/>'));       // nothing layered: untouched
});

test('a small crop of a large plot with much ground renders, the site and the floor', async () => {
  const area = (x0: number, y0: number, x1: number, y1: number) => `[[${x0}, ${y0}], [${x1}, ${y0}], [${x1}, ${y1}], [${x0}, ${y1}]]`;
  const { house } = loadHouse(`house: Big plot
site:
  plot: [-150, -150, 150, 150]
  ground: grass
  terrain:
    corners: [-4, -2, 6, 3]
    step: 1
    points: [{at: [80, 90], h: 5}, {at: [-90, -60], h: -4}]
    lines: [{points: ${area(60, -100, 100, -70)}, h: 1, closed: true, flat: true}]
  features:
    - {id: lawn, type: lawn, name: Lawn, points: ${area(-140, -140, 140, 140)}}
    - {id: patio, type: paving, name: Patio, points: ${area(-100, -100, -60, -70)}}
    - {id: deck, type: deck, name: Deck, points: ${area(40, 40, 46, 45)}, height: 0.3}
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 6]}, {from: [8, 6], to: [0, 6]}, {from: [0, 6], to: [0, 0]}]
    rooms: [{key: room, name: Room, rects: [[0, 0, 8, 6]]}]
`, { lenient: true });
  for (const bounds of [[-2, -2, 2, 2], [70, -90, 71, -89], [900, 900, 901, 901]] as [number, number, number, number][]) {
    for (const r of [sitePreview(house, { bounds, layers: ['rooms', 'walls', 'furniture', 'labels', 'relief'] }), planPreview(house.floors[0], { bounds })]) {
      expect((await rasterise(r.svg, r.width, findFont())).byteLength).toBeGreaterThan(100);
    }
  }
});

test('another renderer failure is told in plain words', async () => {
  await expect(rasterise('<svg', 10)).rejects.toThrow('The PNG renderer failed on this drawing');
});
