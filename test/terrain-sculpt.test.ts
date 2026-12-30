// #246: the sculpting brushes. terrain.sculpt and its offsets grid (site.terrain.sculpt).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { groundAt, solveControls, solveTerrain } from '../src/geom/terrain.ts';

const fixture = readFileSync(join(import.meta.dir, 'fixtures/terrain/house.yaml'), 'utf8');
const open = (text = fixture) => HouseDocument.parse(text);
const run = (doc: HouseDocument, c: Record<string, unknown>) => applyCommands(doc, [c as EditCommand])[0] as Record<string, any>;
const stroke = (doc: HouseDocument, brush: string, points: number[][], more: Record<string, unknown> = {}) => run(doc, { op: 'terrain.sculpt', brush, points, ...more });
/** The ground above the garden's level. */
const at = (doc: HouseDocument, x: number, y: number) => {
  const site = doc.house().site, g = solveTerrain(site);
  return g ? groundAt(g, x, y) - site.grade : 0;
};
const SPOT = [-6, 2];      // open ground, away from every control

test('raise and lower move the ground by the strength at the centre, fading to nothing at the radius', () => {
  const doc = open(), before = [0, 1, 1.5, 2.5, 4].map((d) => at(doc, SPOT[0] + d, SPOT[1]));
  expect(stroke(doc, 'raise', [SPOT], { radius: 2, strength: 0.4, falloff: 0.5 }).nodes).toBeGreaterThan(20);
  const up = [0, 1, 1.5, 2.5, 4].map((d, k) => at(doc, SPOT[0] + d, SPOT[1]) - before[k]);
  expect(up[0]).toBeCloseTo(0.4, 3);
  expect(up[1]).toBeCloseTo(0.4, 3);                    // the full-strength core: radius * (1 - falloff)
  expect(up[2]).toBeCloseTo(0.2, 3);                    // half way through the fading part
  expect(up[3]).toBeCloseTo(0, 5);
  expect(up[4]).toBeCloseTo(0, 5);
  stroke(doc, 'lower', [SPOT], { radius: 2, strength: 0.4, falloff: 0.5 });
  expect(at(doc, SPOT[0], SPOT[1])).toBeCloseTo(before[0], 3);
  expect(doc.raw().site.terrain.sculpt).toBeUndefined();      // nothing left of it
});

test('a hard edge (falloff 0) is full strength out to the radius; a path is one stroke however densely sampled', () => {
  const hard = open();
  const base = at(hard, SPOT[0] + 1.5, SPOT[1]);
  stroke(hard, 'raise', [SPOT], { radius: 2, strength: 0.3, falloff: 0 });
  expect(at(hard, SPOT[0] + 1.5, SPOT[1]) - base).toBeCloseTo(0.3, 3);
  const a = open(), b = open();
  stroke(a, 'raise', [[-8, 2], [-4, 2]], { radius: 1.5 });
  stroke(b, 'raise', Array.from({ length: 41 }, (_, k) => [-8 + k * 0.1, 2]), { radius: 1.5 });
  expect(b.raw().site.terrain.sculpt).toEqual(a.raw().site.terrain.sculpt);
});

test('smooth takes the edge off a mound; flatten goes to its height', () => {
  const doc = open();
  stroke(doc, 'raise', [SPOT], { radius: 1.5, strength: 1, falloff: 0 });
  const peak = at(doc, SPOT[0], SPOT[1]), edge = () => at(doc, SPOT[0] + 1.5, SPOT[1]) - at(doc, SPOT[0] + 2, SPOT[1]);   // the mound's rim
  const sharp = edge();
  for (let k = 0; k < 4; k++) stroke(doc, 'smooth', [SPOT], { radius: 3, strength: 1 });
  expect(at(doc, SPOT[0], SPOT[1])).toBeLessThan(peak - 0.05);
  expect(edge()).toBeLessThan(sharp);
  const change = stroke(doc, 'flatten', [SPOT], { radius: 3, strength: 1, height: 0.25 });
  expect(change.height).toBe(0.25);
  for (const d of [0, 0.5, -0.5]) expect(at(doc, SPOT[0] + d, SPOT[1])).toBeCloseTo(0.25, 2);
  // without a height it takes the ground where the stroke starts
  const other = open(), start = at(other, -6, 2);
  expect(stroke(other, 'flatten', [[-6, 2]], { radius: 2, strength: 1 }).height).toBeCloseTo(start, 3);
  expect(at(other, -6, 2.5)).toBeCloseTo(start, 2);
});

test('spot heights, corners, contour lines, pads, walls and graded paths stay where they are', () => {
  const house = fixture.replace('  features:\n', `  features:
    - {id: bank, type: wall, points: [[10, -8], [10, -2]], retain: {upper: 0.5, lower: -0.3}}
    - {id: ramp-walk, type: path, points: [[-10, -2], [-4, -2]], width: 1, profile: {stations: [{at: 0, z: -0.2}, {at: 6, z: -0.5}]}}
`);
  const doc = open(house);
  const pins: [number, number][] = [
    [14, 10], [-12, -10], [18, -10], [18, 14], [-12, 14],                   // spot height and corners
    [-12, 8], [-2, 8.5], [3, 8], [8, 7.5], [13, 7.75], [18, 8],            // on the contour line
    [0, -5], [3, -3], [6, -1], [2.13, -1],                                 // the pad and its edge
    [10, -5], [10, -8], [10.02, -4], [9.98, -4],                           // beside the retaining wall
    [-10, -2], [-7, -2], [-7, -1.6], [-4, -2],                             // the graded path, across its width
  ];
  const before = pins.map(([x, y]) => at(doc, x, y));
  for (const [x, y] of pins) stroke(doc, 'raise', [[x, y]], { radius: 3, strength: 1, falloff: 0 });
  for (const brush of ['lower', 'smooth', 'flatten']) stroke(doc, brush, pins.map((p) => [...p]), { radius: 2.5, strength: brush === 'lower' ? 0.3 : 1 });
  pins.forEach(([x, y], k) => expect(Math.abs(at(doc, x, y) - before[k])).toBeLessThan(1e-5));
  expect(doc.raw().site.terrain.sculpt.rows.length).toBeGreaterThan(10);      // while the ground round them moved
  expect(doc.toString()).toContain('{name: Knoll, at: [14, 10], h: 1.4}');
});

test('a control placed after sculpting is met exactly', () => {
  const doc = open();
  stroke(doc, 'raise', [SPOT], { radius: 4, strength: 1 });
  run(doc, { op: 'terrain.point.add', at: SPOT, h: 0.2 });
  expect(at(doc, SPOT[0], SPOT[1])).toBeCloseTo(0.2, 2);
});

test('200 strokes in one place keep the file the same size', () => {
  const doc = open();
  const sizes: number[] = [];
  for (let k = 0; k < 200; k++) {
    stroke(doc, (['raise', 'raise', 'lower', 'smooth', 'flatten'] as const)[k % 5], [[-6, 2], [-4, 3]], { radius: 2 });
    sizes.push(doc.toString().length);
  }
  expect(Math.max(...sizes)).toBeLessThan(fixture.length + 3000);
  const rows = doc.raw().site.terrain.sculpt.rows as { h: number[] }[];
  expect(rows.length).toBeLessThanOrEqual(12);
  expect(rows.every((r) => r.h.length <= 14)).toBe(true);
  // and raising for ever stops at the limit
  for (let k = 0; k < 6; k++) stroke(doc, 'raise', [SPOT], { strength: 5 });
  expect(Math.max(...doc.raw().site.terrain.sculpt.rows.flatMap((r: { h: number[] }) => r.h))).toBe(20);
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

test('comments stay: in the file, on a row and between rows; rows are added and removed in order', () => {
  const doc = open();
  stroke(doc, 'raise', [SPOT], { radius: 1.5 });
  const noted = doc.toString()
    .replace('    sculpt:\n', '    # shaped by hand\n    sculpt:   # the mound\n')
    .replace('- {y: 2, ', '# the crest\n        - {y: 2, ').replace(/(- \{y: 1\.5, .*\})\n/, '$1   # south of it\n');
  const two = open(noted);
  stroke(two, 'raise', [[-6, 3.5]], { radius: 1.5 });
  const text = two.toString();
  for (const c of ['# A small house on a sloping plot', '# shaped by hand', 'sculpt:   # the mound', '# the crest', '# south of it']) expect(text).toContain(c);
  const ys = two.raw().site.terrain.sculpt.rows.map((r: { y: number }) => r.y);
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
  expect(ys.at(-1)).toBeGreaterThan(4);
  stroke(two, 'raise', [[-6, 0]], { radius: 1.5 });           // rows before the first
  stroke(two, 'flatten', [[-6, 1], [-6, 5]], { radius: 3, strength: 1, height: at(open(), -6, 2) });
  two.house();
  run(two, { op: 'terrain.set', sculpt: null });
  expect(two.raw().site.terrain.sculpt).toBeUndefined();
  expect(two.toString()).toContain('# A small house on a sloping plot');
});

test('a house with no terrain can be sculpted, and is flat again when the sculpting goes', () => {
  const flat = 'house: Flat\nsite:\n  plot: [-10, -10, 10, 10]\nfloors:\n  - {id: main, z: 0, walls: [], rooms: []}\n';
  const doc = open(flat);
  stroke(doc, 'raise', [[5, 5]], { strength: 0.5 });
  expect(at(doc, 5, 5)).toBeCloseTo(0.5, 4);
  expect(at(doc, -5, -5)).toBeCloseTo(0, 6);
  run(doc, { op: 'terrain.set', sculpt: null });
  expect(doc.house().site.terrain).toBeFalsy();
  expect(doc.raw().site.terrain).toBeUndefined();
});

test('bad input is refused and changes nothing', () => {
  const doc = open();
  for (const [c, why] of [
    [{ brush: 'dig', points: [SPOT] }, /brush is one of/],
    [{ brush: 'raise', points: [] }, /points is the stroke/],
    [{ brush: 'raise', points: [[1]] }, /points is \[x, y\]/],
    [{ brush: 'raise', points: [[100, 0]] }, /outside the plot/],
    [{ brush: 'raise', points: [SPOT], radius: 0 }, /radius/],
    [{ brush: 'raise', points: [SPOT], radius: 500 }, /radius/],
    [{ brush: 'raise', points: [SPOT], strength: -1 }, /strength/],
    [{ brush: 'smooth', points: [SPOT], strength: 2 }, /strength/],
    [{ brush: 'raise', points: [SPOT], falloff: 3 }, /falloff/],
    [{ brush: 'raise', points: [SPOT], height: 1 }, /flatten brush only/],
    [{ brush: 'raise', points: [SPOT], size: 1 }, /unknown field 'size'/],
  ] as [Record<string, unknown>, RegExp][]) expect(() => run(doc, { op: 'terrain.sculpt', ...c })).toThrow(why);
  expect(() => run(doc, { op: 'terrain.set', sculpt: { cell: 1 } })).toThrow(/takes the sculpting away/);
  expect(doc.toString()).toBe(fixture);
  for (const [bad, why] of [
    ['{cell: 0.01}', /cell/], ['{cell: 0.5, rows: [{y: 0.3, x: 0, h: [1]}]}', /whole number of cells/],
    ['{cell: 0.5, rows: [{y: 0, x: 0, h: [99]}]}', /at most 20/], ['{cell: 0.5, rows: [{y: 0, x: 0, h: [1]}, {y: 0, x: 1, h: [1]}]}', /twice/],
  ] as [string, RegExp][]) expect(() => open(fixture.replace('    step: 0.5\n', `    step: 0.5\n    sculpt: ${bad}\n`)).house()).toThrow(why);
});

test('without sculpting the ground is the surface the controls make, as before', () => {
  const site = open().house().site;
  expect('sculpt' in site.terrain!).toBe(false);
  expect(solveTerrain(site)).toBe(solveControls(site));
  const doc = open(), grid = Float32Array.from(solveTerrain(doc.house().site)!.h);
  stroke(doc, 'raise', [SPOT]);
  run(doc, { op: 'terrain.set', sculpt: null });
  expect(solveTerrain(doc.house().site)!.h).toEqual(grid);
  expect(doc.toString()).toBe(fixture);
});
