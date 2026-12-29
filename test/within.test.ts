// The building the home is in (#917): the format, the ground it gives, its storeys and moving the home about in it.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, parseDocument } from 'yaml';
import { stageCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/normalize.ts';
import { validate } from '../src/core/validate.ts';
import { inOutline } from '../src/core/map-fit.ts';
import { guessWithin, layHome, moveHome, outlineAfter, rawGrade, rectangleRound, withinStoreys } from '../src/core/within.ts';
import { houseToBatch } from '../src/core/house-batch.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/within/house.yaml'), 'utf8');
const house = (more: Record<string, unknown> = {}, drop: string[] = []) => {
  const raw = parse(text);
  Object.assign(raw.site.within, more);
  for (const k of drop) delete raw.site.within[k];
  return raw;
};
const stage = (cmds: unknown[], t = text) => { const r = stageCommands(t, cmds as never); return { ...r, text: String(r.document) }; };
const why = (f: () => unknown): string => { try { f(); } catch (e) { return (e as Error).message; } return ''; };

describe('the file', () => {
  test('is read, with what is left out filled in, and passes the schema', () => {
    expect(validate(parse(text))).toEqual([]);
    const w = normalize(parse(text)).site.within!;
    expect(w).toMatchObject({ floors: 6, on_floor: 3, floor_height: 2.9, ground_height: 3.4, plinth: 0.4, roof: { type: 'gable', height: 3, overhang: 0.4 }, color: '#f4f3ef', guessed: ['floor_height', 'roof'] });
    expect(w.windows).toMatchObject({ spacing: 3, sides: { 5: false } });
    const bare = normalize(house({}, ['floor_height', 'ground_height', 'plinth', 'roof', 'windows', 'guessed', 'name'])).site.within!;
    expect(bare).toMatchObject({ floor_height: 2.9, plinth: 0, roof: { type: 'flat', height: 0 }, guessed: [] });
    expect(normalize(house({ windows: false })).site.within!.windows).toBe(false);
  });
  test('the ground lies the storeys below and the plinth under the home, also in the raw file', () => {
    expect(normalize(parse(text)).site.grade).toBe(-9.6);         // 3.4 + 2 x 2.9 is 9.2, and 0.4
    expect(rawGrade(parse(text))).toBe(-9.6);
    expect(normalize(house({ on_floor: 0 })).site.grade).toBe(-0.4);
    const up = parse(text); up.floors[0].z = 5;
    expect(normalize(up).site.grade).toBe(-4.6);
    expect(rawGrade({ site: { grade: -0.3 } })).toBe(-0.3);
    expect(rawGrade({})).toBe(0);
  });
  test('says plainly what is wrong', () => {
    expect(why(() => normalize(house({ on_floor: 6 })))).toContain('on_floor is 6, but the building has 6 floors: 0 (the ground floor) to 5');
    expect(why(() => normalize(house({ outline: [[0, 0], [4, 4], [4, 0], [0, 4]] })))).toContain('crosses itself');
    expect(why(() => normalize(house({ roof: { type: 'dome' } })))).toContain('flat, gable or hip');
    expect(why(() => normalize(house({ windows: { sides: { 9: false } } })))).toContain('a side is 0 to 5');
    expect(why(() => normalize(house({ storeys: 3 })))).toContain('unknown key');
    const both = parse(text); both.site.grade = -1;
    expect(why(() => normalize(both))).toContain('Remove grade');
  });
  test('the home counts as closed under and over where the building goes on', () => {
    const f = (h: unknown) => { const x = normalize(h).floors[0]!; return [x.below, x.above]; };
    expect(f(parse(text))).toEqual(['closed', 'closed']);
    expect(f(house({ on_floor: 0 }))).toEqual([undefined, 'closed']);
    expect(f(house({ on_floor: 5 }))).toEqual(['closed', undefined]);
  });
});

describe('site.set within', () => {
  test('changes keys, keeps the comments, and a key set is no longer a guess', () => {
    const r = stage([{ op: 'site.set', within: { floors: 7, floor_height: '3 m', roof: { height: 2.5 } } }]);
    expect(r.text).toContain('# its name');
    expect(r.text).toContain('# counted from the ground floor, 0');
    expect(r.document.raw().site.within).toMatchObject({ floors: 7, floor_height: 3, roof: { type: 'gable', height: 2.5 } });
    expect(r.document.raw().site.within.guessed).toBeUndefined();
  });
  test('writing it removes grade; null removes it; grade beside it is refused', () => {
    const plain = parse(text), w = plain.site.within;
    const off = stage([{ op: 'site.set', within: null }]);
    expect(off.document.raw().site.within).toBeUndefined();
    const low = stage([{ op: 'site.set', grade: -0.5 }], off.text);
    const on = stage([{ op: 'site.set', within: w }], low.text);
    expect(on.document.raw().site.grade).toBeUndefined();
    expect(on.document.raw().site.within).toEqual(w);
    expect(why(() => stage([{ op: 'site.set', grade: -1 }]))).toContain('not grade');
    expect(why(() => stage([{ op: 'site.set', grade: -1, within: w }], low.text))).toContain('not grade');
    expect(why(() => stage([{ op: 'site.set', within: { floors: 2 } }]))).toContain('on_floor is 3');
    expect(why(() => stage([{ op: 'site.set', within: { floors: 2 } }], low.text))).toContain('outline');
  });
  test('an outline with fewer corners drops what was said of the sides that are gone', () => {
    const r = stage([{ op: 'site.set', within: { outline: [[-14, -6], [22, -6], [22, 8], [-14, 8]] } }]);
    expect(r.document.raw().site.within.windows).toEqual({ spacing: 3, width: 1.4, height: 1.4, sill: 0.8 });
  });
  test('a change between two files is told as site.set', () => {
    const d = parseDocument(text);
    d.setIn(['site', 'within', 'floors'], 8);
    const r = houseToBatch(text, String(d));
    expect(r.batches).toEqual([[{ op: 'site.set', within: { floors: 8 } }]]);
    expect(houseToBatch(text, stage([{ op: 'site.set', within: null }]).text).batches).toEqual([[{ op: 'site.set', within: null }]]);
  });
});

describe('storeys', () => {
  test('bottom up, the home on its own', () => {
    const h = normalize(parse(text)), s = withinStoreys(h.site.within!, h.floors);
    expect(s.map((x) => x.z)).toEqual([-9.2, -5.8, -2.9, 0, 2.9, 5.8]);
    expect(s.map((x) => x.home.join())).toEqual(['', '', '', 'flat', '', '']);
  });
  test('a home of two floors follows its own levels; one that reaches over the top is in the roof', () => {
    const raw = house({ on_floor: 4 });
    raw.floors.push({ id: 'up', z: 3.1, height: 2.6, walls: [], rooms: [] });
    let h = normalize(raw), s = withinStoreys(h.site.within!, h.floors);
    expect(s.slice(4).map((x) => [x.z, x.height, x.home.join()])).toEqual([[0, 3.1, 'flat'], [3.1, 2.9, 'up']]);
    raw.site.within.on_floor = 5;
    h = normalize(raw); s = withinStoreys(h.site.within!, h.floors);
    expect(s).toHaveLength(7);
    expect(s[6]).toMatchObject({ home: ['up'], attic: true });
  });
});

describe('moving the home', () => {
  const site = { ...normalize(parse(text)).site, geo: { lat: 10, lon: 20, north: 30, anchor: [1, 2] as [number, number] } };
  test('moves the building the other way, and its place on the map with it', () => {
    const m = moveHome(site, { by: [2, -1] });
    expect(m.within.outline[0]).toEqual([-16, -5]);
    expect(m.geo).toEqual({ anchor: [-1, 3] });
  });
  test('turning the home a quarter turns the building back; four quarters are none', () => {
    const o = site.within!.outline, about: [number, number] = [5, -2];
    const t = moveHome(site, { turn: 90, about });
    expect(t.within.outline[0]).toEqual([1, 17]);
    expect(t.geo!.north_deg).toBe(300);
    let p = o; for (let i = 0; i < 4; i++) p = outlineAfter(p, { turn: 90, about });
    expect(p).toEqual(o);
  });
  test('the building stays where it stands on the earth', async () => {
    const { modelToLatLon } = await import('../src/core/geo.ts');
    const m = moveHome(site, { by: [3, 1], turn: 90, about: [5, -2] }), geo = { ...site.geo, anchor: m.geo!.anchor, north: m.geo!.north_deg! };
    site.within!.outline.forEach((p, i) => {
      const a = modelToLatLon(site.geo, p), b = modelToLatLon(geo, m.within.outline[i]!);
      expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])).toBeLessThan(1e-7);
    });
  });
  test('laid against the walls by itself, four ways', () => {
    const home: [number, number][] = [[0, 0], [10, 0], [10, 8], [0, 8]], building: [number, number][] = [[100, 50], [136, 50], [136, 64], [100, 64]];
    const ways = layHome(home, building)!;
    expect(ways).toHaveLength(4);
    const xs = ways[0]!.outline.map((p) => p[0]), ys = ways[0]!.outline.map((p) => p[1]);
    expect([Math.min(...xs), Math.max(...xs) - 10].some((v) => Math.abs(v) < 0.01)).toBe(true);     // a gable end
    expect([Math.min(...ys), Math.max(...ys) - 8].some((v) => Math.abs(v) < 0.01)).toBe(true);      // and a long side
  });
  const HOME: [number, number][] = [[0, 0], [10.3, 0], [10.3, 7.3], [0, 7.3]];
  const south = [{ at: [2, 0] as [number, number], n: [0, -1] as [number, number] }, { at: [8, 0] as [number, number], n: [0, -1] as [number, number] }];
  /** How far the home's walls reach out through the outline, every 5 cm. */
  const out = (home: [number, number][], ring: [number, number][]) => Math.max(...home.flatMap((a, i) => { const b = home[(i + 1) % home.length]!; return Array.from({ length: 200 }, (_, k): [number, number] => [a[0] + (b[0] - a[0]) * k / 200, a[1] + (b[1] - a[1]) * k / 200]); })
    .map((p) => (inOutline(p, ring) ? 0 : Math.min(...ring.map((a, i) => { const b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy); })))));
  const askew = (r: [number, number][], deg: number) => r.map(([x, y]): [number, number] => { const a = deg * Math.PI / 180; return [500 + x * Math.cos(a) - y * Math.sin(a), 300 + x * Math.sin(a) + y * Math.cos(a)]; });
  const shapes: [string, [number, number][]][] = [
    ['a wing a little too narrow', [[-14, 0], [22, 0], [22, 20], [12, 20], [12, 12], [-14, 12]]],
    ['a traced outline, no wall quite straight', [[0, 0], [36, 0.35], [35.8, 13.1], [18, 12.8], [-0.2, 13]]],
    ['a yard inside a U', [[0, 0], [40, 0], [40, 30], [28, 30], [28, 12], [12, 12], [12, 30], [0, 30]]],
    ['two wings at 45 degrees', [[0, 0], [24, 0], [45, 21], [36.5, 29.5], [19, 12], [0, 12]]],
    ['no larger than it must be', [[0, 0], [10.31, 0], [10.31, 7.31], [0, 7.31]]],
  ];
  for (const [name, ring] of shapes) for (const deg of [0, 33.3]) test(`the first place is wholly inside, its windows looking out: ${name}, ${deg} degrees`, () => {
    const [first] = layHome(HOME, askew(ring, deg), { windows: south })!;
    expect(first).toMatchObject({ inside: true, inward: 0 });
    expect(first!.flush).toBeGreaterThan(0.2);
    expect(out(HOME, first!.outline)).toBeLessThan(0.015);
  });
  test('a home that fits nowhere is laid where the outlines agree best, and says so', () => {
    const [first] = layHome(HOME, [[0, 0], [10, 0], [10, 7], [0, 7]])!;
    expect(first!.inside).toBe(false);
    expect(first!.flush).toBeGreaterThan(0.9);
  });
  test('a rectangle round the home', () => expect(rectangleRound([[0, 0], [10, 8]], 30, 12)).toEqual([[-10, -2], [20, -2], [20, 10], [-10, 10]]));
});

test('what a map says is taken, the rest is guessed', () => {
  expect(guessWithin({ 'building:levels': '5', height: '18', 'roof:shape': 'gabled', 'roof:height': '3' })).toEqual({ floors: 5, floor_height: 3, roof: { type: 'gable', height: 3 }, guessed: [] });
  expect(guessWithin({}, 4)).toEqual({ floors: 5, floor_height: 2.9, roof: { type: 'flat' }, guessed: ['floor_height', 'floors', 'roof'] });
  expect(guessWithin({ 'building:levels': '2', 'roof:shape': 'flat' }, 3)).toMatchObject({ floors: 4, guessed: ['floor_height', 'floors'] });
});
