// #638: no accepted suggestion moves the ground far from its wall. Over every public terrain fixture and example: each
// suggestion alone and all together, added with the real commands and solved again.
import { describe, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { runSuggestWalls } from '../src/cli/suggest-walls.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { checkSet, editSuggestion, GROUND_MOVES, suggestionCommand, suggestWalls, toWall, type WallSuggestion } from '../src/geom/retaining-suggest.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';

const root = join(import.meta.dir, '..'), BAND = 2;
const files = ['test/fixtures/**/*.yaml', 'examples/*/house.yaml'].flatMap((g) => [...new Glob(g).scanSync(root)])
  .filter((f) => /^ {2}terrain:/m.test(readFileSync(join(root, f), 'utf8'))).sort();
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const load = (text: string, f: string) => loadHouse(text, { dir: dirname(join(root, f)), lenient: true }).house;

/** The most the ground moves farther than BAND from every one of these walls, read each quarter metre of the plot. */
function moved(f: string, text: string, walls: WallSuggestion[]): number {
  const doc = HouseDocument.parse(text), site = load(text, f).site, was = solveTerrain(site)!;
  applyCommands(doc, walls.map(suggestionCommand) as unknown as EditCommand[]);
  const now = solveTerrain(load(doc.toString(), f).site)!, [x0, y0, x1, y1] = site.plot;
  let most = 0;
  for (let x = x0; x <= x1; x += 0.25) for (let y = y0; y <= y1; y += 0.25) {
    const by = Math.abs(groundAt(now, x, y) - groundAt(was, x, y));
    if (by > most && walls.every((s) => toWall(s, [x, y]) > BAND)) most = by;
  }
  return most;
}

test('the fixtures that have suggestions are among those looked at', () => {
  expect(files.filter((f) => suggestWalls(load(read(f), f)).some((s) => !s.rejected.length)).length).toBeGreaterThanOrEqual(5);
}, 60_000);

for (const f of files) test(`${f}: each suggestion alone, and all together, leave the ground beyond ${BAND} m within ${GROUND_MOVES} m of what it was`, () => {
  const text = read(f), fit = suggestWalls(load(text, f)).filter((s) => !s.rejected.length);
  for (const s of fit) expect({ id: s.id, fits: moved(f, text, [s]) <= GROUND_MOVES + 0.01 }).toEqual({ id: s.id, fits: true });
  if (fit.length > 1) expect(moved(f, text, fit)).toBeLessThanOrEqual(GROUND_MOVES + 0.01);
}, 60_000);

describe('the terrace with a contour line half a metre behind its wall', () => {
  const f = 'test/fixtures/terrain/hillside-walkout.yaml', text = read(f), house = load(text, f), entry = suggestWalls(house).find((s) => s.source === 'Entry terrace pad')!;

  test('the ground is read up to the line, not past it', () => {
    expect(entry.retain.lower).toBeGreaterThan(2.2);
    expect(entry.retain.lower).toBeLessThanOrEqual(2.41);   // the line's own height is 2.4
  });

  test('it still moves the ground too much, so it is held back, with the reason; a higher wall does not free it', () => {
    expect(moved(f, text, [entry])).toBeGreaterThan(GROUND_MOVES);
    expect(entry.rejected.length).toBe(1);
    expect(entry.rejected[0]).toMatch(/^moves the ground by 1\.\d+ m at .+ \(limit 0\.6/);
    expect(editSuggestion(house, entry, { top: 3, thickness: 0.4 }).rejected).toEqual(entry.rejected);
    expect(editSuggestion(house, entry, { path: entry.path }).rejected[0]).toMatch(/^moves the ground/);
  });
});

describe('the exact set that is added', () => {
  const f = 'test/fixtures/terrain/walls-lean.yaml', text = read(f), house = load(text, f), all = suggestWalls(house), fit = all.filter((s) => !s.rejected.length);
  const without = fit.filter((s) => s.id !== 'rw-p1-105');

  test('passes as suggested, and is held back once one wall is left out', () => {
    expect(fit.length).toBe(3);
    expect(without.length).toBe(2);
    expect(checkSet(house, fit, all).size).toBe(0);
    expect(moved(f, text, fit)).toBeLessThanOrEqual(GROUND_MOVES + 0.01);
    expect(moved(f, text, without)).toBeGreaterThan(GROUND_MOVES);
    const held = checkSet(house, without, all);
    expect([...held.keys()]).toEqual(['rw-p0-80']);
    expect(held.get('rw-p0-80')).toMatch(/^moves the ground by 0\.\d+ m at .+, together with the other walls \(limit 0\.6/);
    expect(checkSet(house, without.filter((s) => s.id !== 'rw-p0-80'), all).size).toBe(0);
  });

  test('a changed wall is part of the set, a higher or thicker one needs no new look', () => {
    const [s] = fit as [WallSuggestion];
    expect(checkSet(house, [editSuggestion(house, s, { top: 5, thickness: 0.4 }), ...fit.slice(1)], all).size).toBe(0);
    const entry = suggestWalls(load(read('test/fixtures/terrain/hillside-walkout.yaml'), 'test/fixtures/terrain/hillside-walkout.yaml')).find((q) => q.rejected.length)!;
    const hill = load(read('test/fixtures/terrain/hillside-walkout.yaml'), 'test/fixtures/terrain/hillside-walkout.yaml');
    expect([...checkSet(hill, [entry], suggestWalls(hill)).keys()]).toEqual([entry.id]);
  });

  test('the command line: --accept with some of them writes nothing and says which wall and why; all of them go in', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'set-')), 'house.yaml'), log = console.log, error = console.error, said: string[] = [];
    writeFileSync(file, text);
    console.log = () => {}; console.error = (...a: unknown[]) => { said.push(a.join(' ')); };
    try {
      expect(await runSuggestWalls([file, '--accept', without.map((s) => s.id).join(',')])).toBe(2);
      expect(said.join('\n')).toMatch(/nothing inserted: rw-p0-80 moves the ground by 0\.\d+ m/);
      expect(readFileSync(file, 'utf8')).toBe(text);
      expect(await runSuggestWalls([file, '--accept', 'all'])).toBe(0);
      expect(load(readFileSync(file, 'utf8'), f).site.features!.length).toBe(3);
    } finally { console.log = log; console.error = error; }
  });
});

test('a spot height beside an edge ends what is read there', () => {
  const base = read('test/fixtures/terrain/suggest-walls.yaml'), f = 'test/fixtures/terrain/suggest-walls.yaml';
  const h = load(base, f), south = suggestWalls(h).find((s) => s.path[0]![1] < 0)!;
  const spot = { ...h, site: { ...h.site, terrain: { ...h.site.terrain!, points: [{ uid: 'spot', src: '', name: '', at: [0, -4] as [number, number], h: 1.2 }] } } };
  const over = (s: WallSuggestion) => Math.min(...s.path.map((p) => p[0])) < 0 && Math.max(...s.path.map((p) => p[0])) > 0;
  expect(over(south)).toBe(true);
  // the ground falls gently to the spot height, so no wall is suggested there; the low ground past it is not read
  expect(suggestWalls(spot).filter((s) => s.path[0]![1] < 0 && over(s))).toEqual([]);
});
