// #383: the editor's review of suggested retaining walls over the core's suggestions: choices, words, commands.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands } from '../src/app/commands.ts';
import { leastHeight, openEndText, pathRefusal, rejectedText, reviewCommands, reviewWalls, sourceText, toWall, wallHeight, wallLine, wallThickness, whyText, withChoice, type Choice } from '../src/app/retain-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { crossCheck, editSuggestion, suggestionCommand, suggestWalls } from '../src/geom/retaining-suggest.ts';

const read = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/terrain', `${name}.yaml`), 'utf8');
const house = (text: string) => loadHouse(text, { dir: '.', lenient: true }).house;
const HILL = read('hillside-walkout'), hill = house(HILL);
const review = (choices: Record<string, Choice> = {}, h = hill) => reviewWalls(h, new Map(Object.entries(choices)));

describe('choices', () => {
  test('without any, everything the core does not hold back is kept, and the commands are the core\'s', () => {
    const { rows } = review(), all = suggestWalls(hill);
    expect(rows.length).toBe(4);
    expect(rows.filter((r) => !r.keep).map((r) => r.id)).toEqual(['rw-site-terrain-entry-terrace-pad-120']);
    expect(reviewCommands(rows)).toEqual(all.filter((s) => !s.rejected.length).map(suggestionCommand) as never);
  });

  test('one left out is not added; adding is one batch that one parse holds', () => {
    const first = suggestWalls(hill).find((s) => !s.rejected.length), { rows } = review({ [first!.id]: { keep: false } });
    const doc = HouseDocument.parse(HILL), had = hill.site.features?.length ?? 0;
    applyCommands(doc, reviewCommands(rows));
    const after = house(doc.toString()).site.features!;
    expect(after.length).toBe(had + 2);
    expect(after.some((f) => f.uid === first!.id)).toBe(false);
    // what was added is not suggested again
    const ids = new Set(reviewWalls(house(doc.toString()), new Map()).rows.map((r) => r.id));
    expect(rows.filter((r) => r.keep && ids.has(r.id))).toEqual([]);
  });

  test('height is the whole wall: more than the ground it holds becomes the parapet', () => {
    const s = suggestWalls(hill)[0]!, r = withChoice(hill, s, { height: s.heights.max + 0.4, thickness: 0.35 });
    expect(r.s.parapet).toBeCloseTo(0.4, 3);
    expect(wallHeight(r.s)).toBeCloseTo(s.heights.max + 0.4, 3);
    expect(wallThickness(r.s)).toBe(0.35);
    expect(suggestionCommand(r.s)).toMatchObject({ height: r.s.parapet, width: 0.35 });
    expect(wallThickness(s)).toBe(0.25);
  });

  test('a height as shown, rounded to the centimetre, is taken; a lower one is left out and named', () => {
    for (const s of suggestWalls(hill)) expect(withChoice(hill, s, { height: leastHeight(s) }).lost).toEqual([]);
    const s = suggestWalls(hill)[0]!, r = withChoice(hill, s, { height: s.heights.max - 0.1 });
    expect(r.lost).toEqual(['height']);
    expect(r.s.parapet).toBeUndefined();
  });

  test('moved corners are read from the ground again; corners that no longer fit are left out and named', () => {
    const s = suggestWalls(hill)[0]!, path = s.path.map(([x, y], i): [number, number] => (i ? [x, y] : [x, y + 0.25]));
    const r = withChoice(hill, s, { path });
    expect(r.s.path).toEqual(path);
    expect(r.s).toEqual(editSuggestion(hill, s, { path }));
    const lost = withChoice(hill, s, { path: [s.path[0]!, s.path[0]!] });
    expect(lost.lost).toEqual(['path']);
    expect(lost.s).toEqual(s);
  });

  test('one the core rejects cannot be kept, whatever was chosen', () => {
    const garden = house(read('garden')), { rows } = reviewWalls(garden, new Map());
    const bad = rows.filter((r) => r.s.rejected.length);
    expect(bad.length).toBe(2);
    expect(review({ [bad[0]!.id]: { keep: true } }, garden).rows.find((r) => r.id === bad[0]!.id)!.keep).toBe(false);
    expect(reviewCommands(rows).length).toBe(rows.length - 2);
  });

  test('no terrain: nothing', () => {
    expect(reviewWalls(house('house: Flat\nfloors:\n  - {id: g, z: 0, walls: [{from: [0, 0], to: [4, 0]}]}\n'), new Map()).rows).toEqual([]);
  });
});

test('the wall\'s line has its corners and bends, and its length', () => {
  for (const s of suggestWalls(hill)) {
    const line = wallLine(s);
    let L = 0;
    for (let i = 1; i < line.length; i++) L += Math.hypot(line[i]!.p[0] - line[i - 1]!.p[0], line[i]!.p[1] - line[i - 1]!.p[1]);
    expect(L).toBeCloseTo(s.length, 2);
    for (const q of line) { expect(q.high).toBeGreaterThanOrEqual(q.low); expect(toWall(s, q.p)).toBeLessThan(1e-6); }
  }
});

describe('words', () => {
  test('every reason the core gives has its own words here', () => {
    const parcel = { ...hill, site: { ...hill.site, footprint: [100, 100, 101, 101] as [number, number, number, number], parcel: { outline: [[0, 0], [10, 0], [10, 10], [5, 1], [0, 10]] } } } as typeof hill;
    const outside = crossCheck(parcel, [[-1, 1], [2, 1]], false, undefined), across = crossCheck(parcel, [[1, 5], [9, 5]], false, undefined);
    const [x0, y0, x1, y1] = hill.site.footprint, through = crossCheck({ ...hill, site: { ...hill.site, parcel: undefined } } as typeof hill, [[x0 - 1, (y0 + y1) / 2], [x1 + 1, (y0 + y1) / 2]], false, undefined);
    expect([...outside, ...across, ...through].map(rejectedText)).toEqual(['It goes outside the property line.', 'It crosses the property line.', 'It runs through the house.']);
  });

  test('a wall held back for the ground it would move says how much', () => {
    const s = suggestWalls(hill).find((q) => q.rejected.length)!;
    expect(rejectedText(s.rejected[0]!)).toMatch(/^The ground farther than 2(\.0+)? m from it would move by 1\.\d+ m\.$/);
    expect(rejectedText('moves the ground by 0.80 m at 1, 2, more than 2.00 m from it, together with the other suggested walls (limit 0.60 m)')).toBe('With the other walls added too, the ground farther than 2.00 m from it would move by 0.80 m.');
  });

  test('every refusal of a moved corner too', () => {
    const s = suggestWalls(hill)[0]!, refusal = (path: [number, number][], h = hill) => { try { editSuggestion(h, s, { path }); return ''; } catch (e) { return pathRefusal((e as Error).message); } };
    expect(refusal([[0, 0], [0, 0]])).toBe('Two corners would lie on the same spot.');
    expect(refusal([[0, 0], [0.5, 0]])).toBe('The wall would be too short.');
    const flat = house(read('suggest-walls')), pad = suggestWalls(flat)[0]!;
    expect(() => editSuggestion(flat, pad, { path: [[-2, 0], [2, 0]] })).toThrow('no level difference');
    expect(pathRefusal('the ground has no level difference along that path (under 0.1 m)')).toBe('The ground is level there: a wall would hold nothing back.');
  });

  test('why, by what it stands beside', () => {
    const all = suggestWalls(hill), ramp = all.find((s) => s.kind === 'ramp')!, pad = all.find((s) => s.kind === 'pad')!;
    expect(sourceText(ramp)).toBe('Lower approach (right edge)');
    expect(whyText(ramp, false)).toMatch(/^The edge stands up to \d\.\d\d m above/);
    expect(whyText(pad, false)).toMatch(/^The ground beside it slopes \d+ % and (drops|rises) up to \d\.\d\d m\.$/);
    expect(whyText(pad, true)).toMatch(/^You moved it/);
    for (const s of all) expect(!!openEndText(s)).toBe(!!s.ends?.some((e) => e.status === 'open'));
  });
});
