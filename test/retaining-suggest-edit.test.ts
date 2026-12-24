// Suggested retaining walls, part 2 (#383): edit before inserting, heights varying along a wall, decks and ramps as sources,
// parcel/house cross-checks. Fictional fixtures only.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { stageCommands } from '../src/app/commands.ts';
import { crossCheck, editSuggestion, suggestionCommand, suggestWalls } from '../src/geom/retaining-suggest.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';
import { cutFill, siteBreaks, siteSurface } from '../src/geom/cut-fill.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import { buildFeature } from '../src/geom/site-features.ts';
import { runSuggestWalls } from '../src/cli/suggest-walls.ts';

const BASE = readFileSync(join(import.meta.dir, 'fixtures/terrain/suggest-walls.yaml'), 'utf8');
const load = (t: string) => loadHouse(t, { lenient: true }).house;
const withSite = (t: string, extra: string) => t.replace('site:\n', `site:\n${extra}\n`);

describe('edit a suggestion before inserting', () => {
  const run = async (args: string[]) => {
    const out: string[] = [], log = console.log, err = console.error;
    console.log = (...a: unknown[]) => { out.push(a.join(' ')); }; console.error = (...a: unknown[]) => { out.push(a.join(' ')); };
    try { const code = await runSuggestWalls(args); return { code, out: out.join('\n') }; } finally { console.log = log; console.error = err; }
  };
  const copy = (t = BASE) => { const f = join(mkdtempSync(join(tmpdir(), 'sw-')), 'h.yaml'); writeFileSync(f, t); return f; };

  test('top and thickness become the wall height (parapet) and width', () => {
    const h = load(BASE), s = suggestWalls(h)[0];
    const e = editSuggestion(h, s, { top: 1.9, thickness: 0.4 });
    expect(e.parapet).toBeCloseTo(0.4, 6);
    const w = load(stageCommands(BASE, [suggestionCommand(e)] as never).document.toString()).site.features!.find((f) => f.uid === s.id)!;
    expect(w.height).toBeCloseTo(0.4, 6);
    expect(w.width).toBeCloseTo(0.4, 6);
    expect(() => editSuggestion(h, s, { top: 1.0 })).toThrow(/below the higher ground/);
    expect(() => editSuggestion(h, s, { thickness: 3 })).toThrow(/thickness/);
  });

  test('a new path is re-read and re-validated', () => {
    const h = load(BASE), s = suggestWalls(h).find((w) => w.path[0][1] < 0)!;
    const e = editSuggestion(h, s, { path: [[-5, -3.5], [5, -3.5]] });
    expect(e.path).toEqual([[-5, -3.5], [5, -3.5]]);
    expect(e.length).toBeCloseTo(10, 6);
    expect(e.retain.upper).toBeCloseTo(1.5, 1);
    expect(e.retain.lower).toBeLessThan(e.retain.upper - 0.8);
    expect(e.ends!.length).toBe(2);
    // on level ground there is nothing to hold
    const level = load(BASE.replace(/    lines:\n(      - .*\n)+/, '    lines: []\n'));
    expect(() => editSuggestion(level, s, { path: [[-5, -3.5], [5, -3.5]] })).toThrow(/no level difference/);
    expect(() => editSuggestion(h, s, { path: [[0, 0]] })).toThrow(/at least 2 points/);
  });

  test('CLI: --accept id with --top/--path inserts the edited wall in one edit; --path without one id fails', async () => {
    const f = copy();
    const id = JSON.parse((await run([f, '--json'])).out).suggestions.find((w: { path: number[][] }) => w.path[0][1] < 0).id;
    const r = await run([f, '--accept', id, '--top', '2', '--thickness', '0.35', '--path', '-5,-3.5 5,-3.5', '--json']);
    expect(r.code).toBe(0);
    const w = load(readFileSync(f, 'utf8')).site.features!.find((x) => x.uid === id)!;
    expect(w.points).toEqual([[-5, -3.5], [5, -3.5]]);
    expect(w.width).toBe(0.35);
    expect(w.height).toBeGreaterThan(0.4);
    expect((await run([f, '--accept', 'all', '--top', '2'])).code).toBe(2);
    expect((await run([f, '--top', '2'])).code).toBe(2);
  });
});

describe('heights varying along one wall', () => {
  // the foot of the slope north of the pad is at 0 in the west and 0.9 in the east: the drop to the pad (1.5) varies
  const VARY = BASE.replace('- {id: north-foot, name: North foot, points: [[-10, 5], [10, 5]], h: 0}',
    '- {id: north-foot-w, name: North foot west, points: [[-10, 5], [0, 5]], h: 0}\n      - {id: north-foot-e, name: North foot east, points: [[0.5, 5], [10, 5]], h: 0.9}');

  test('a suggestion over ground that changes gets stations; the heights follow the ground', () => {
    const s = suggestWalls(load(VARY)).find((w) => w.path[0][1] > 0)!;
    expect(s.retain.stations!.length).toBeGreaterThanOrEqual(2);
    const lows = s.retain.stations!.map((t) => t.lower);
    expect(Math.max(...lows) - Math.min(...lows)).toBeGreaterThan(0.2);
    expect(s.warnings.some((m) => m.includes('holds the mean'))).toBe(false);
  });

  const FEAT = `    - {id: w, type: wall, name: W, points: [[-6, 0], [6, 0]], height: 0.2, retain: {upper: 1, lower: 0, stations: [{at: 0, upper: 1, lower: 0}, {at: 12, upper: 1.8, lower: 0.2}]}}`;
  const HOUSE = `house: Stepped
site:
  grade: 0
  plot: [-10, -5, 20, 10]
  terrain: {corners: [0, 0, 0, 0], step: 0.5}
  features:
${FEAT}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [20, 20], to: [21, 20], outer: true}
      - {from: [21, 20], to: [21, 21], outer: true}
      - {from: [21, 21], to: [20, 20], outer: true}
`;

  test('terrain steps by the interpolated heights at each point of the wall', () => {
    const g = solveTerrain(load(HOUSE).site)!;
    for (const [x, up, lo] of [[-5, 1.0 + 0.8 / 12, 0.2 / 12], [0, 1.4, 0.1], [5, 1.8 - 0.8 / 12, 0.2 - 0.2 / 12]] as const) {
      expect(groundAt(g, x, 0.001)).toBeCloseTo(up, 1);
      expect(groundAt(g, x, -0.001)).toBeCloseTo(lo, 1);
    }
  });

  test('the wall mesh slopes: low at the start, high at the end; the cut-and-fill sees the same step', () => {
    const h = load(HOUSE), n = buildFeature(h, h.site.features![0], new Materials(h.materials))[0];
    const at = (x: number) => { const z: number[] = []; for (const grp of n.mesh!.groups.values()) for (let k = 0; k < grp.pos.length; k += 3) if (Math.abs(grp.pos[k] + n.loc![0] - x) < 1e-6) z.push(grp.pos[k + 2] + n.loc![2]); return [Math.min(...z), Math.max(...z)]; };
    const [a0, a1] = at(-6), [b0, b1] = at(6);
    expect(a0).toBeCloseTo(-0.1, 3); expect(a1).toBeCloseTo(1.2, 3);   // 1 + parapet 0.2
    expect(b0).toBeCloseTo(0.1, 3); expect(b1).toBeCloseTo(2.0, 3);
    const flat = load(HOUSE.replace(/ +- \{id: w,.*\n/, '')), plot: [number, number][] = [[-8, -3], [8, -3], [8, 3], [-8, 3]];
    const r = cutFill(siteSurface(flat.site), siteSurface(h.site), plot, 0.5, { breaks: siteBreaks(h.site) });
    expect(r.fill).toBeGreaterThan(5);
  });

  test('validation: stations must run along the wall', () => {
    expect(() => loadHouse(HOUSE.replace('{at: 12, upper: 1.8, lower: 0.2}', '{at: 0, upper: 1.8, lower: 0.2}'))).toThrow(/run along the wall/);
  });
});

describe('decks and ramps as sources', () => {
  const FLAT = `house: Flat
site:
  grade: 0
  plot: [-12, -12, 24, 12]
  terrain: {corners: [0, 0, 0, 0], step: 0.5}
  features:
    - {id: dk, type: deck, name: High deck, points: [[-3, -3], [3, -3], [3, 3], [-3, 3]], z: 0.9, height: 0.1}
  ramps:
    - {id: rp, name: Raised ramp, points: [[8, -8], [8, 0]], levels: [1.0, 0], width: 2.5}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [20, 20], to: [21, 20], outer: true}
      - {from: [21, 20], to: [21, 21], outer: true}
      - {from: [21, 21], to: [20, 20], outer: true}
`;
  test('a raised deck gets a closed wall holding the deck height', () => {
    const d = suggestWalls(load(FLAT)).filter((s) => s.kind === 'deck');
    expect(d.length).toBe(1);
    expect(d[0].closed).toBe(true);
    expect(d[0].retain.upper).toBeCloseTo(1.0, 2);
    expect(d[0].retain.lower).toBeCloseTo(0, 2);
    expect(d[0].reason).toContain('stands');
  });

  test('a ramp edge above grade gets a wall that eases out where the ramp meets the ground', () => {
    const r = suggestWalls(load(FLAT)).filter((s) => s.kind === 'ramp');
    expect(r.length).toBe(2);   // both edges
    for (const s of r) {
      expect(s.retain.upper).toBeGreaterThan(0.5);
      expect(s.length).toBeLessThan(8);   // the part where it stands less than 0.5 m high is left out
    }
  });

  test('a deck at ground level suggests nothing', () => {
    expect(suggestWalls(load(FLAT.replace('z: 0.9', 'z: 0.1'))).filter((s) => s.kind === 'deck')).toEqual([]);
  });
});

describe('parcel and house cross-checks', () => {
  test('a wall outside the parcel is rejected with the reason; one inside is not', () => {
    const inner = suggestWalls(load(withSite(BASE, '  parcel: {outline: [[-9, -4], [9, -4], [9, 4], [-9, 4]], setbacks: {default: 1}}')));
    expect(inner.every((s) => s.rejected.length === 0)).toBe(true);
    const tight = suggestWalls(load(withSite(BASE, '  parcel: {outline: [[-9, -3.2], [9, -3.2], [9, 3.2], [-9, 3.2]], setbacks: {default: 1}}')));
    expect(tight.length).toBe(2);
    for (const s of tight) expect(s.rejected[0]).toMatch(/outside the parcel/);
  });

  test('a wall that crosses the parcel boundary (both ends inside) is rejected', () => {
    const h = load(withSite(BASE, '  parcel: {outline: [[-9, -6], [9, -6], [9, 6], [-9, 6]], setbacks: {default: 1}}'));
    expect(crossCheck(h, [[-5, 0], [5, 0]], false, undefined)).toEqual([]);
    expect(crossCheck(h, [[-5, 0], [12, 0], [12, 1], [5, 1]], false, undefined)[0]).toMatch(/outside the parcel/);
    const notch = load(withSite(BASE, '  parcel: {outline: [[-9, -6], [9, -6], [9, 6], [3, 6], [3, 1], [-3, 1], [-3, 6], [-9, 6]], setbacks: {default: 1}}'));
    expect(crossCheck(notch, [[-5, 3], [5, 3]], false, undefined)).toEqual(['crosses the parcel boundary']);
  });

  test('a wall across the house footprint is rejected, and --accept refuses it', async () => {
    const house = BASE.replace(/floors:[\s\S]*$/, `floors:
  - id: ground
    z: 0
    walls:
      - {from: [-2, -4.2], to: [2, -4.2], outer: true}
      - {from: [2, -4.2], to: [2, -2.8], outer: true}
      - {from: [2, -2.8], to: [-2, -2.8], outer: true}
      - {from: [-2, -2.8], to: [-2, -4.2], outer: true}
`);
    const s = suggestWalls(load(house)), south = s.find((w) => w.path[0][1] < 0)!, north = s.find((w) => w.path[0][1] > 0)!;
    expect(south.rejected).toEqual(['crosses the house footprint']);
    expect(north.rejected).toEqual([]);
    const f = join(mkdtempSync(join(tmpdir(), 'sw-')), 'h.yaml'); writeFileSync(f, house);
    const err = console.error, errs: string[] = [];
    console.error = (...a: unknown[]) => { errs.push(a.join(' ')); };
    try {
      expect(await runSuggestWalls([f, '--accept', south.id])).toBe(2);
      expect(errs.join('\n')).toContain('crosses the house footprint');
      expect(readFileSync(f, 'utf8')).toBe(house);
      const log = console.log; console.log = () => {};
      try { expect(await runSuggestWalls([f, '--accept', 'all'])).toBe(0); } finally { console.log = log; }
    } finally { console.error = err; }
    const after = load(readFileSync(f, 'utf8')).site.features!.map((x) => x.uid);
    expect(after).toContain(north.id);
    expect(after).not.toContain(south.id);
  });
});
