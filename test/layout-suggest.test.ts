import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFeasible } from '../src/cli/feasible.ts';
import { loadHouse } from '../src/core/index.ts';
import { layoutsText, roomProblems, suggestLayouts, type LayoutResult } from '../src/core/layout-suggest.ts';
import { layoutProblem, layoutWords } from '../src/app/fits-logic.ts';
import { stageCommands } from '../src/app/commands.ts';

// fictional rooms: the walls of an outline, with openings by wall number
const house = (points: [number, number][], openings: Record<number, string>, furniture: string[], more = '') => `house: Layouts   # keep me
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
${points.map((p, i) => `      - {id: w${i}, from: [${p}], to: [${points[(i + 1) % points.length]}], thickness: 0.1${openings[i] ? `, openings: [${openings[i]}]` : ''}}`).join('\n')}
    rooms:
      - {key: living, name: Living, points: [${points.map(p => `[${p}]`).join(', ')}]}
    furniture:
${furniture.map(f => `      - {${f}}`).join('\n')}
${more}`;
const BOX: [number, number][] = [[0, 0], [5, 0], [5, 4], [0, 4]];
const ELL: [number, number][] = [[0, 0], [6, 0], [6, 2.6], [3, 2.6], [3, 5], [0, 5]];
const DOOR = 'type: door, offset: 2, width: 0.9', WINDOW = '{type: window, offset: 1.5, width: 1.2, sill: 0.8, head: 2.1}';
// the sofa and its table block the door in the south wall, the bookcase the window in the east wall
const LIVING = [
  'id: sofa, name: Sofa, type: sofa, at: [2.4, 0.6], size: [2.2, 0.9, 0.8]', 'id: coffee, type: table, at: [2.4, 1.6], size: [1, 0.5, 0.4]',
  'id: books, type: bookcase, at: [4.75, 2.2], rot: 90, size: [0.9, 0.35, 2]', 'id: vase, type: box, at: [2.4, 1.6], z: 0.4, size: [0.1, 0.1, 0.3]',
];
const living = (extra: string[] = [], more = '') => house(BOX, { 0: `{id: d, ${DOOR}}`, 1: WINDOW }, [...LIVING, ...extra], more);

/** What is wrong in the room once a suggestion is applied, less what is left over. */
function wrongAfter(source: string, r: LayoutResult, n: number): string[] {
  const s = r.suggestions[n]!, { house: h } = loadHouse(stageCommands(source, s.ops).document.toString(), { lenient: true }), f = h.floors[0]!;
  const gone = new Set(s.left.flatMap(l => [l.id, ...l.with.map(w => w.id)]));
  f.furniture = f.furniture.filter(i => !gone.has(String(i.id ?? i.uid)));
  return roomProblems(h, f, new Set(f.furniture.map(i => String(i.id ?? i.uid)))).map(p => p.text);
}
const sizes = (text: string) => loadHouse(text, { lenient: true }).house.floors[0]!.furniture.map(i => [i.uid, i.type, i.size]);

describe('suggestLayouts', () => {
  test('reuses everything with moves and turns only, passes the checks, and gives the same answer twice', () => {
    const src = living(), r = suggestLayouts(src, { room: 'living' });
    expect(r.problems.map(p => p.check).sort()).toContain('windows');
    expect(r.problems.some(p => p.check === 'doors')).toBe(true);
    expect(r.suggestions.length).toBeGreaterThan(1);
    expect(r.suggestions.length).toBeLessThanOrEqual(3);
    r.suggestions.forEach((s, i) => {
      expect(s.ops.every(o => o.op === 'move' || o.op === 'turn')).toBe(true);
      expect(s.reused).toEqual({ used: 3, of: 3 });
      expect(s.left).toEqual([]);
      expect(s.solves.length).toBe(r.problems.length);
      expect(wrongAfter(src, r, i)).toEqual([]);
      expect(sizes(stageCommands(src, s.ops).document.toString())).toEqual(sizes(src));
    });
    // the sofa takes its table along, and the table what stands on it
    const sofa = r.suggestions[0]!.moves.find(m => m.id === 'sofa')!;
    expect(sofa.with.map(w => w.id).sort()).toEqual(['coffee', 'vase']);
    expect(suggestLayouts(src, { room: 'main/living' })).toEqual(r);
    expect(layoutsText(r)).toContain('not load-bearing walls, not building rules');
  });

  test('in plain words, without ids', () => {
    const src = living(), r = suggestLayouts(src, { room: 'living' }), h = loadHouse(src, { lenient: true }).house;
    expect(r.problems.map(p => layoutProblem(p, h, 'main'))).toContain('Bookcase stands in front of a window.');
    const w = layoutWords(r.suggestions[0]!, r);
    expect(w.why).toMatch(/^Everything passes the checks\. Uses all 3 things that can be moved\. \d are moved\.$/);
    expect(w.moves[0]).toMatch(/^Sofa and 2 things with it: [\d.]+ m(, turned \d+°)?$/);
    expect(w.left).toBe('');
    const over = layoutWords({ ...r.suggestions[0]!, reused: { used: 2, of: 3 }, solves: [], left: [{ id: 'x', type: 'bookcase', with: [], outline: [] }], notes: [{ note: 'tv', type: 'sofa' }, { note: 'way' }] }, r);
    expect(over.left).toStartWith('Left over: Bookcase. It finds no place here.');
    expect(over.notes).toEqual(['Sofa no longer faces the TV.', 'There is less than 0.60 m to walk between the doors.']);
  });

  test('confirmed, built-in, plumbed, hung and ruled things stay, and say why', () => {
    const r = suggestLayouts(living([
      'id: stove, type: radiator, at: [0.7, 3.88], size: [1, 0.1, 0.6]', 'id: basin, type: washbasin, at: [4.6, 3.7], rot: 180',
      'id: picture, type: box, at: [1, 3.92], z: 1.4, size: [0.6, 0.04, 0.5]', 'id: chest, type: sideboard, at: [2.6, 3.7], rot: 180, size: [1.2, 0.4, 0.7], confirmed: [position]',
      'id: p1, type: plant, at: [0.4, 2.2]', 'id: p2, type: plant, at: [0.4, 1.4]',
    ], 'constraints:\n  - {id: k, kind: gap, a: p1, b: p2, axis: y, distance: 0.416}\n'), { room: 'living' });
    expect(Object.fromEntries(r.stays.map(s => [s.id, s.why]))).toEqual({ stove: 'built-in', basin: 'plumbing', picture: 'hung', chest: 'confirmed', p1: 'rule', p2: 'rule' });
    expect(r.feasible).toBe(true);
    const moved = new Set(r.suggestions.flatMap(s => s.ops.map(o => (o as { id: string }).id)));
    for (const id of ['stove', 'basin', 'picture', 'chest', 'p1', 'p2']) expect(moved.has(id)).toBe(false);
  });

  test('chairs go with their table and keep room to be pulled out', () => {
    const src = house(BOX, { 0: `{id: d, ${DOOR}}` }, ['id: table, type: table, at: [2.5, 3.2], size: [1.4, 0.8, 0.74]',
      'id: c1, type: chair, at: [2.5, 3.72], rot: 180, size: [0.44, 0.44, 0.9]', 'id: c2, type: chair, at: [2.5, 2.68], size: [0.44, 0.44, 0.9]']);
    const r = suggestLayouts(src, { room: 'living' });
    expect(r.problems.map(p => p.check)).toContain('seating');
    expect(r.suggestions[0]!.moves[0]).toMatchObject({ id: 'table' });
    expect(r.suggestions[0]!.moves[0]!.with.map(w => w.id).sort()).toEqual(['c1', 'c2']);
    r.suggestions.forEach((_, i) => expect(wrongAfter(src, r, i)).toEqual([]));
  });

  test('an L-shaped room: everything stays inside the outline', () => {
    const src = house(ELL, { 0: `{id: d, ${DOOR}}` }, ['id: sofa, type: sofa, at: [2.5, 0.6], size: [2, 0.9, 0.8]', 'id: desk, type: desk, at: [3.2, 3], size: [1.2, 0.6, 0.74]', 'id: books, type: bookcase, at: [0.25, 4], rot: -90, size: [0.9, 0.35, 2]']);
    const r = suggestLayouts(src, { room: 'living' });
    expect(r.suggestions.length).toBeGreaterThan(0);
    r.suggestions.forEach((s, i) => {
      expect(wrongAfter(src, r, i)).toEqual([]);
      for (const m of s.moves) for (const [x, y] of m.is.flat()) expect(x > 0 && y > 0 && x < 6 && y < 5 && !(x > 3 && y > 2.6)).toBe(true);
    });
  });

  test('a crowded room: what finds no place is left over by name, never dropped', () => {
    const src = house([[0, 0], [3, 0], [3, 2.8], [0, 2.8]], { 0: '{id: d, type: door, offset: 1, width: 0.8}' }, ['id: bed, type: bed, at: [1.4, 1.7], size: [1.6, 2.05, 0.75], rot: 180',
      'id: sofa, type: sofa, at: [1.5, 0.6], size: [2.2, 0.9, 0.8]', 'id: ward, type: wardrobe, at: [1.4, 1.4], size: [1.2, 0.6, 2.2]']);
    const r = suggestLayouts(src, { room: 'living' });
    expect(r.feasible).toBe(true);
    r.suggestions.forEach((s, i) => {
      expect(s.left.length).toBeGreaterThan(0);
      expect(s.reused.used + s.left.length).toBe(3);
      expect(s.reason).toContain('left over: ');
      expect(s.ops.some(o => s.left.some(l => l.id === (o as { id: string }).id))).toBe(false);
      expect(sizes(stageCommands(src, s.ops).document.toString()).length).toBe(3);
      expect(wrongAfter(src, r, i)).toEqual([]);
    });
    expect(layoutsText(r)).toContain('LEFT OVER');
  });

  test('an impossible room and one with nothing to move say so and suggest nothing', () => {
    const tiny = suggestLayouts(house([[0, 0], [2, 0], [2, 1.8], [0, 1.8]], { 0: '{id: d, type: door, offset: 0.5, width: 0.8}' }, ['id: sofa, type: sofa, at: [1, 0.8], size: [2.4, 0.95, 0.8]']), { room: 'living' });
    expect(tiny).toMatchObject({ feasible: false, why: 'no-room', suggestions: [] });
    expect(tiny.problems.length).toBeGreaterThan(0);
    const bath = suggestLayouts(house(BOX, {}, ['id: wc, type: toilet, at: [0.5, 3.6], rot: 180']), { room: 'living' });
    expect(bath).toMatchObject({ feasible: false, why: 'nothing-to-move', suggestions: [] });
    expect(bath.stays.map(s => s.id)).toEqual(['wc']);
  });

  test('a normal room takes about a second at most', () => {
    const src = living(['id: table, type: table, at: [1.2, 3.1], size: [1.4, 0.8, 0.74]', 'id: c1, type: chair, at: [1.2, 2.55]', 'id: plant, type: plant, at: [4.6, 3.6]', 'id: easy, type: armchair, at: [3.4, 3.3], rot: 180']);
    let best = Infinity;
    for (let i = 0; i < 3; i++) { const t = performance.now(); suggestLayouts(src, { room: 'living' }); best = Math.min(best, performance.now() - t); if (best < 1000) break; }
    expect(best).toBeLessThan(8000);          // about 0.5 s on an idle machine; the shared one is up to ten times slower
  });
});

describe('feasible layouts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'layouts-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const run = async (...args: string[]) => {
    const log = console.log, err = console.error, out: string[] = [];
    console.log = console.error = (s: unknown) => { out.push(String(s)); };
    try { return { code: await runFeasible(args), out: out.join('\n') }; } finally { console.log = log; console.error = err; }
  };
  test('a dry run by default, then written over the revision it was worked out from, or kept as an alternative', async () => {
    const file = join(dir, 'house.yaml'), src = living();
    writeFileSync(file, src);
    const all = await run(file, 'layouts', '--room', 'living', '--json'), r = JSON.parse(all.out);
    expect(all.code).toBe(0);
    expect(r.suggestions.length).toBeGreaterThan(1);
    const dry = await run(file, 'layouts', '--room', 'living', '--pick', '1', '--json');
    expect(JSON.parse(dry.out)).toMatchObject({ dryRun: true, ops: r.suggestions[0].ops });
    expect(readFileSync(file, 'utf8')).toBe(src);

    expect((await run(file, 'layouts', '--room', 'living', '--write')).code).toBe(2);
    const stale = await run(file, 'layouts', '--room', 'living', '--pick', '1', '--write', '--expect', 'other', '--json');
    expect(stale.code).toBe(3);
    expect(readFileSync(file, 'utf8')).toBe(src);

    expect((await run(file, 'layouts', '--room', 'living', '--pick', '2', '--keep', 'other-way', '--json')).code).toBe(0);
    expect(loadHouse(readFileSync(file, 'utf8')).house.floors[0]!.furniture[0]!.at).toEqual([2.4, 0.6]);
    expect(readFileSync(join(dir, 'house.alts', 'other-way.yaml'), 'utf8')).toContain('sofa');
    const inAlt = await run(file, 'layouts', '--room', 'living', '--alternative', 'other-way', '--json');
    expect(JSON.parse(inAlt.out).problems).toEqual([]);
    expect((await run(file, 'layouts', '--room', 'living', '--alternative', 'other-way', '--pick', '1', '--write')).code).toBe(2);

    const wrote = await run(file, 'layouts', '--room', 'living', '--pick', '1', '--write', '--json');
    expect(wrote.code).toBe(0);
    expect(JSON.parse(wrote.out).dryRun).toBe(false);
    expect(readFileSync(file, 'utf8')).toContain('# keep me');
    expect(JSON.parse((await run(file, 'layouts', '--room', 'living', '--json')).out).problems).toEqual([]);
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
});
