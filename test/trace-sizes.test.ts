// #677: how near a traced plan's sizes come. A made-up house is drawn on a sheet by the program itself and traced again:
// opening widths and wall thicknesses are compared with the house. Before #677 openings came out 2 to 4 cm narrow.
import { expect, test, setDefaultTimeout } from 'bun:test';
import { parse } from 'yaml';
import { rasterise } from '../src/cli/render-plan.ts';
import { loadHouse } from '../src/core/index.ts';
import { greyOf } from '../src/core/trace-suggest.ts';
import { tracePlan, type Raster } from '../src/core/trace-plan.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { presetOptions } from '../src/export/presets.ts';
import { readPng } from '../src/io/png-read.ts';
import { draw } from './fixtures/trace/draw.ts';
import { openingPlan } from './fixtures/trace/openings.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const HOUSE = `house: Made up
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {id: s, from: [0.15, 0.15], to: [8.15, 0.15], thickness: 0.3, outer: true, openings: [{type: window, offset: 0.8, width: 1.0}, {type: window, offset: 4.9, width: 2.2}]}
      - {id: e, from: [8.15, 0.15], to: [8.15, 6.15], thickness: 0.3, outer: true, openings: [{type: window, offset: 3.6, width: 1.37}]}
      - {id: n, from: [8.15, 6.15], to: [0.15, 6.15], thickness: 0.3, outer: true, openings: [{type: window, offset: 1.5, width: 1.6}]}
      - {id: w, from: [0.15, 6.15], to: [0.15, 0.15], thickness: 0.3, outer: true, openings: [{type: window, offset: 1, width: 1.18}]}
      - {id: i1, from: [4.15, 0.15], to: [4.15, 6.15], thickness: 0.12, openings: [{type: door, offset: 1, width: 0.8, door: {hinge: start, opens: e}}, {type: door, offset: 4.4, width: 0.9, door: {hinge: end, opens: w}}]}
      - {id: i2, from: [4.15, 3.15], to: [8.15, 3.15], thickness: 0.1, openings: [{type: door, offset: 2, width: 0.8, door: {hinge: start, opens: n}}]}
    rooms: [{key: a, name: A, rects: [[0.15, 0.15, 4.15, 6.15]]}, {key: b, name: B, rects: [[4.15, 0.15, 8.15, 3.15]]}, {key: c, name: C, rects: [[4.15, 3.15, 8.15, 6.15]]}]
`;
const known = parse(HOUSE).floors[0].walls.flatMap((w: any) => w.openings.map((o: any) => o.width)).sort((a: number, b: number) => a - b);
/** The sheet as a grey picture, and its metres per pixel. */
async function sheet(scale: 50 | 100, dpi: number, preset = 'drawing'): Promise<{ picture: Raster; mpp: number }> {
  const d = drawingSvg(loadHouse(HOUSE).house, { sheet: 'A4', ...presetOptions(preset), layers: ['rooms', 'walls'], scale }), p = readPng(await rasterise(d.svg, Math.round(d.width / 25.4 * dpi)));
  return { picture: greyOf(p.rgba, p.width, p.height), mpp: d.width / 1000 * scale / p.width };
}
/** What was traced: the openings' widths, and the walls' thicknesses, sorted, metres. */
function sizes({ picture, mpp }: { picture: Raster; mpp: number }) {
  const r = tracePlan(picture, mpp);
  return { widths: (r.openings ?? []).map((o) => Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]) * mpp).sort((a, b) => a - b), thick: [...new Set(r.walls.filter((w) => w.confidence >= 0.5).map((w) => w.thickness))].sort((a, b) => a - b) };
}
/** Three by three pixels run together, twice: a soft scan. */
const soft = (p: Raster): Raster => {
  let data = p.data;
  for (let k = 0; k < 2; k++) data = data.map((v, i, d) => { const x = i % p.width; if (!x || x === p.width - 1 || i < p.width || i >= d.length - p.width) return v; let sum = 0; for (const j of [-p.width, 0, p.width]) sum += d[i + j - 1]! + d[i + j]! + d[i + j + 1]!; return Math.round(sum / 9); });
  return { ...p, data };
};
const off = (got: number[], want: number[]) => { expect(got.length).toBe(want.length); return Math.max(...got.map((v, i) => Math.abs(v - want[i]!))); };

for (const [name, make] of [
  ['1:50 at 150 dpi', () => sheet(50, 150)], ['1:100 at 200 dpi', () => sheet(100, 200)], ['1:50 with thick lines', () => sheet(50, 150, 'technical')],
  ['1:50, soft', async () => { const s = await sheet(50, 150); return { ...s, picture: soft(s.picture) }; }],
] as const) test(`a sheet ${name}: openings within 1 cm and walls within 5 mm, jamb lines and all`, async () => {
  const s = sizes(await make());
  expect(off(s.widths, known)).toBeLessThan(0.01);
  for (const t of s.thick) expect(Math.min(...[0.1, 0.12, 0.3].map((v) => Math.abs(t - v)))).toBeLessThan(0.005);
}, 90000);

test('a plan without jamb lines is not widened: the swing ends where the wall does', () => {
  for (const style of ['solid', 'lines'] as const) {
    const mpp = 0.0125, d = draw({ plan: openingPlan(), style, mpp, dims: false, text: false }), r = tracePlan(d, mpp);
    const at = (o: { from: number[]; to: number[] }) => [(o.from[0]! + o.to[0]!) / 2, (o.from[1]! + o.to[1]!) / 2];
    const errors = d.openings.flatMap((q) => (r.openings ?? []).filter((o) => Math.hypot(at(o)[0]! - q.at[0], at(o)[1]! - q.at[1]) * mpp < 0.03).map((o) => (Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]) - q.width) * mpp));
    expect(errors.length).toBeGreaterThanOrEqual(15);
    expect(Math.max(...errors.map(Math.abs))).toBeLessThan(0.0125);                       // the drawing itself is to half a pixel
    expect(Math.abs(errors.reduce((a, b) => a + b, 0) / errors.length)).toBeLessThan(0.005);
  }
});
