// Suggested retaining walls (#252, F7): steep ground beside a raised pad, previewed, accepted as #160 walls, not suggested again.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { stageCommands } from '../src/app/commands.ts';
import { suggestionCommand, suggestWalls } from '../src/geom/retaining-suggest.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';
import { runSuggestWalls } from '../src/cli/suggest-walls.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/terrain/suggest-walls.yaml'), 'utf8');
const house = (text = TEXT) => loadHouse(text).house;

describe('suggestWalls', () => {
  test('a raised terrace with a steep drop on two sides gets two walls with the level difference', () => {
    const s = suggestWalls(house());
    expect(s.length).toBe(2);
    const south = s.find((w) => w.path[0][1] < 0)!, north = s.find((w) => w.path[0][1] > 0)!;
    for (const w of [south, north]) {
      expect(w.kind).toBe('pad');
      expect(w.retain.upper).toBeCloseTo(1.5, 2);
      expect(w.retain.lower).toBeLessThan(0.1);
      expect(w.heights.max).toBeCloseTo(1.5, 1);
      expect(w.length).toBeGreaterThan(10);
      expect(w.slope).toBeGreaterThan(0.5);
      expect(w.reason).toContain('below the pad');
    }
    // standing 0.5 m outside the pad, pad on the left of the way it runs
    expect(south.path.every((p) => Math.abs(p[1] + 3.5) < 1e-6)).toBe(true);
    expect(south.path[0][0]).toBeLessThan(south.path[south.path.length - 1][0]);
    expect(north.path.every((p) => Math.abs(p[1] - 3.5) < 1e-6)).toBe(true);
    expect(north.path[0][0]).toBeGreaterThan(north.path[north.path.length - 1][0]);
  });

  test('a gentle slope suggests nothing', () => {
    expect(suggestWalls(house(), { maxSlope: 2 })).toEqual([]);
    const gentle = TEXT.replace('h: 0}\n      - {id: north-foot', 'h: 1.2}\n      - {id: north-foot').replace('points: [[-10, 5], [10, 5]], h: 0}', 'points: [[-10, 5], [10, 5]], h: 1.2}');
    expect(suggestWalls(house(gentle))).toEqual([]);
  });

  test('both ends are checked: the terrace corners are open ends with the step left', () => {
    for (const w of suggestWalls(house())) {
      expect(w.ends).not.toBeNull();
      for (const e of w.ends!) { expect(e.status).toBe('open'); expect(e.step).toBeGreaterThan(0.5); }
      expect(w.warnings.some((m) => m.startsWith('open end'))).toBe(true);
    }
  });

  test('an end whose remaining step is within the tolerance meets the ground', () => {
    const s = suggestWalls(house(), { endTol: 2 });
    for (const w of s) for (const e of w.ends!) { expect(e.status).toBe('meets-ground'); expect(e.step).toBeLessThan(2); }
    expect(s.every((w) => w.warnings.every((m) => !m.startsWith('open end')))).toBe(true);
  });

  test('ids stay the same when another suggestion is accepted', () => {
    const [a, b] = suggestWalls(house());
    const next = suggestWalls(house(stageCommands(TEXT, [suggestionCommand(a)] as never).document.toString()));
    expect(next.map((w) => w.id)).toEqual([b.id]);
  });

  test('accepting inserts a #160 retaining wall, and the same edge is not suggested again', () => {
    const before = suggestWalls(house());
    const south = before.find((w) => w.path[0][1] < 0)!;
    const { document } = stageCommands(TEXT, [suggestionCommand(south)] as never);
    const h2 = loadHouse(document.toString()).house;
    const wall = h2.site.features!.find((f) => f.uid === south.id)!;
    expect(wall.type).toBe('wall');
    expect(wall.retain).toEqual(south.retain);
    const after = suggestWalls(h2);
    expect(after.length).toBe(1);
    expect(after[0].path[0][1]).toBeGreaterThan(0);   // only the north edge is left
    // the wall steps the ground: the pad side stays at the pad's height, the far side drops
    const g = solveTerrain(h2.site)!;
    expect(groundAt(g, 0, -3.5 + 0.01)).toBeCloseTo(1.5, 1);
    expect(groundAt(g, 0, -3.5 - 0.01)).toBeLessThan(0.2);
    // accepting both leaves nothing
    const both = stageCommands(TEXT, before.map(suggestionCommand) as never).document.toString();
    expect(suggestWalls(house(both))).toEqual([]);
  });

  test('nothing without terrain', () => {
    expect(suggestWalls(house(TEXT.replace(/  terrain:[\s\S]*?floors:/, 'floors:')))).toEqual([]);
  });

  test('an existing wall in the band is a breakline: nothing suggested across it (#518)', () => {
    // a wall 1.2 m south of the pad already holds its drop: the 2 m band must not read the low ground past it
    const held = TEXT.replace('floors:', '  features:\n    - {id: south-wall, type: wall, points: [[-7, -4.2], [7, -4.2]], retain: {upper: 1.5, lower: 0}}\nfloors:');
    const s = suggestWalls(house(held));
    expect(s.map((w) => w.path[0][1] > 0)).toEqual([true]);   // the north edge only
  });
});

describe('suggest-walls CLI', () => {
  const run = async (args: string[]) => {
    const out: string[] = [], log = console.log;
    console.log = (...a: unknown[]) => { out.push(a.join(' ')); };
    try { const code = await runSuggestWalls(args); return { code, out: out.join('\n') }; } finally { console.log = log; }
  };
  const copy = () => { const f = join(mkdtempSync(join(tmpdir(), 'sw-')), 'h.yaml'); writeFileSync(f, TEXT); return f; };

  test('previews by default and writes nothing', async () => {
    const f = copy();
    const r = await run([f, '--json']);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(j.suggestions.length).toBe(2);
    expect(j.written).toBe(false);
    expect(readFileSync(f, 'utf8')).toBe(TEXT);
  });

  test('--accept one inserts it; a re-run lists only the other; --accept all finishes', async () => {
    const f = copy();
    const id = JSON.parse((await run([f, '--json'])).out).suggestions[0].id;
    const a = JSON.parse((await run([f, '--accept', id, '--json'])).out);
    expect(a.written).toBe(true);
    expect(readFileSync(f, 'utf8')).toContain(id);
    const again = JSON.parse((await run([f, '--json'])).out);
    expect(again.suggestions.length).toBe(1);
    expect(again.suggestions[0].id).not.toBe(id);
    const all = JSON.parse((await run([f, '--accept', 'all', '--json'])).out);
    expect(all.accepted.length).toBe(1);
    expect(JSON.parse((await run([f, '--json'])).out).suggestions).toEqual([]);
  });

  test('--accept --dry-run and an unknown id leave the file alone', async () => {
    const f = copy();
    const id = JSON.parse((await run([f, '--json'])).out).suggestions[0].id;
    const d = JSON.parse((await run([f, '--accept', 'all', '--dry-run', '--json'])).out);
    expect(d.written).toBe(false);
    expect(readFileSync(f, 'utf8')).toBe(TEXT);
    const err = console.error; console.error = () => {};
    try { expect((await run([f, '--accept', 'nope'])).code).toBe(2); } finally { console.error = err; }
    expect(readFileSync(f, 'utf8')).toBe(TEXT);
    expect(id).toBeTruthy();
  });
});
