// Conflicting flat pads (#168): pads at different heights may not nest, overlap or pin the same grid node. And a
// pad's reach (#730): it shapes the ground only within its bank.
import { describe, expect, test } from 'bun:test';
import { normalize } from '../src/core/normalize.ts';
import { stageCommands } from '../src/app/commands.ts';
import { clearTerrainCache, groundAt, solveControls } from '../src/geom/terrain.ts';
import { cutFill } from '../src/geom/cut-fill.ts';

const pad = (name: string, pts: number[][], h: number) => ({ name, points: pts, closed: true, flat: true, h });
const sq = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b]];
const raw = (lines: unknown[], step = 0.5) => ({
  house: 'Pads', site: { grade: 0, plot: [0, 0, 20, 20], terrain: { step, lines } },
  floors: [{ id: 'main', z: 0, walls: [{ from: [8, 8], to: [9, 8], outer: true }, { from: [9, 8], to: [9, 9], outer: true }, { from: [9, 9], to: [8, 8], outer: true }] }],
});
const make = (lines: unknown[], step?: number) => () => normalize(raw(lines, step) as any);

describe('conflicting flat pads', () => {
  test('a nested pad at another height is refused, naming both pads and heights', () => {
    const f = make([pad('Terrace', sq(2, 18), 0), pad('Platform', sq(6, 14), 2)]);
    expect(f).toThrow(/Terrace, 0 m\).*Platform, 2 m\).*are nested/);
  });
  test('crossing pads at different heights are refused', () => {
    expect(make([pad('A', sq(2, 10), 0), pad('B', sq(6, 14), 1)])).toThrow(/A, 0 m\).*B, 1 m\).*overlap/);
  });
  test('disjoint pads at different heights, a grid step apart, share nodes and are refused', () => {
    expect(make([pad('A', sq(2, 8), 0), pad('B', [[8.2, 2], [14, 2], [14, 8], [8.2, 8]], 1)])).toThrow(/share grid nodes/);
  });
  test('nested and overlapping pads at the same height are fine', () => {
    expect(make([pad('A', sq(2, 18), 1), pad('B', sq(6, 14), 1)])).not.toThrow();
    expect(make([pad('A', sq(2, 10), 1), pad('B', sq(6, 14), 1)])).not.toThrow();
  });
  test('disjoint pads at different heights still work', () => {
    expect(make([pad('A', sq(2, 6), 0), pad('B', sq(10, 16), 2)])).not.toThrow();
  });
  test('a non-flat contour inside a pad is not a pad conflict', () => {
    expect(make([pad('A', sq(2, 18), 0), { name: 'Bank', points: [[8, 8], [12, 12]], h: 1 }])).not.toThrow();
  });
  test('terrain.line.add refuses a conflicting pad and leaves the document alone', () => {
    const text = `house: Box
site:
  plot: [0, 0, 20, 20]
  terrain:
    lines:
      - {name: Terrace, points: [[2, 2], [18, 2], [18, 18], [2, 18]], closed: true, flat: true, h: 0}
floors:
  - id: main
    z: 0
    walls:
      - {from: [8, 8], to: [9, 8], outer: true}
      - {from: [9, 8], to: [9, 9], outer: true}
      - {from: [9, 9], to: [8, 8], outer: true}
`;
    const cmd = { op: 'terrain.line.add', name: 'Platform', points: sq(6, 14), closed: true, flat: true, h: 2 };
    expect(() => stageCommands(text, [cmd] as any)).toThrow(/Terrace, 0 m\).*Platform, 2 m\)/);
    expect(() => stageCommands(text, [{ ...cmd, h: 0 }] as any)).not.toThrow();
  });
});

// #730: a pad shapes only the ground near it. The spline alone carried its height over the whole plot (on a plot
// with no other heights, all of it), so one 4 x 4 m pad at 0.5 m read as 300 m³ of fill.
describe('a pad reaches only its bank', () => {
  const plot = (corners: number[] | null) => normalize({
    house: 'Pad', site: { grade: 0, plot: [0, 0, 40, 24], terrain: { step: 0.5, ...(corners ? { corners } : {}), lines: [pad('P', [[18, 10], [22, 10], [22, 14], [18, 14]], 0.5)] } },
    floors: [{ id: 'main', z: 0, walls: [{ from: [1, 1], to: [2, 1], outer: true }, { from: [2, 1], to: [2, 2], outer: true }, { from: [2, 2], to: [1, 1], outer: true }] }],
  } as any);
  for (const corners of [null, [0, 0, 0, 0]]) test(`on an otherwise flat plot (corners ${corners ? 'at 0' : 'absent'})`, () => {
    clearTerrainCache();
    const g = solveControls(plot(corners).site)!;
    const at = (x: number, y: number) => groundAt(g, x, y);
    expect(at(20, 12)).toBeCloseTo(0.5, 3);
    expect(at(18.2, 10.2)).toBeCloseTo(0.5, 3);
    // the bank: 5 x the 0.5 m rise (2.5 m); past it (and a grid step) the ground is at grade
    for (let x = 0; x <= 40; x += 0.5) for (let y = 0; y <= 24; y += 0.5) {
      const d = Math.hypot(Math.max(18 - x, 0, x - 22), Math.max(10 - y, 0, y - 14));
      if (d > 3) expect(Math.abs(at(x, y))).toBeLessThan(1e-6);
      const h = at(x, y);
      expect(h).toBeGreaterThan(-1e-6);
      expect(h).toBeLessThan(0.5 + 1e-3);
    }
    expect(at(23, 12)).toBeGreaterThan(0.05);   // a smooth bank, not a step
    expect(at(23, 12)).toBeLessThan(0.45);
    // cut and fill over the whole plot: the pad's 8 m³ and its bank, not the whole garden
    const cf = cutFill(() => 0, (x, y) => at(x, y), [[0, 0], [40, 0], [40, 24], [0, 24]], 0.5);
    expect(cf.cut).toBeLessThan(0.01);
    expect(cf.fill).toBeGreaterThan(12);
    expect(cf.fill).toBeLessThan(30);   // about 22: 8 for the pad, the rest its bank; it was 300
  });
});
