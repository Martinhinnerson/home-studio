import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { studyDay } from '../src/core/sun-study.ts';
import { incidenceOf, isSun, rle, sunAt, sunMinutes, sunTable, unrle, DAYS, SLOTS, type SunTable } from '../src/core/sun-table.ts';
import { makeDraft } from '../src/cli/publish.ts';

const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

// a box with a south window (west half) and a north window; a tall wing east of the south facade shades the morning;
// a terrace on the south side
const HOUSE = (site = 'geo: {lat: 59.3, lon: 18.1}', sun = '[windows, terraces]') => `house: Sun fixture
site:
  ground: false
  ${site}
  features:
    - {type: terrace, id: deck, name: Deck, points: [[1, -6], [5, -6], [5, -2], [1, -2]], height: 0.2}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, id: south, name: South window, offset: 1, width: 1, sill: 0.9, head: 2.1}, {type: window, id: nook, offset: 6, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true, openings: [{type: window, id: north, offset: 3.5, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [0, 5], to: [0, 0], outer: true}
      - {from: [8.0, 0], to: [8.0, -6], thickness: 0.3}   # a garden wall east of the south facade
ha_entities:
  sun: ${sun}
`;
const NOW = '2026-06-01T00:00:00.000Z';
const table = (t = HOUSE(), o: Parameters<typeof sunTable>[2] = {}) => {
  const l = loadHouse(t, { lenient: true });
  expect(l.problems).toEqual([]);
  return { l, t: sunTable(l.house, l.document.raw(), { now: NOW, ...o })! };
};
const el = (t: SunTable, ref: string) => t.elements.find((e) => e.ref === ref)!;
const day = (d: string) => Date.parse(d + 'T00:00:00Z');
const minutes = (t: SunTable, ref: string, d: string) => sunMinutes(el(t, ref), day(d), day(d) + 86400000);

test('rle round-trips and the table is compact and location-free', () => {
  expect(rle('....--AB')).toBe('4.2-AB');
  expect(unrle('4.2-AB')).toBe('....--AB');
  const { t } = table();
  expect(t.available).toBe(true);
  expect(t.elements.map((e) => e.ref).sort()).toEqual(['deck', 'main.nook', 'main.north', 'main.south']);
  for (const e of t.elements) { expect(e.days!.length).toBe(DAYS); for (const r of e.days!) expect(unrle(r).length).toBe(SLOTS); }
  const json = JSON.stringify(t);
  expect(json).not.toContain('59.3');
  expect(json).not.toContain('18.1');
  expect(json).not.toMatch(/lat|lon/);
  expect(json.length).toBeLessThan(4 * 6000);
  expect(t.revision).toMatch(/^[0-9a-f]{12}$/);
  expect(Date.parse(t.valid_until) - Date.parse(t.computed_at)).toBe(730 * 86400000);
});

test('exposed vs shaded: the wing shades the window next to it in the morning; the north window gets no winter sun', () => {
  const { t } = table();
  const south = minutes(t, 'main.south', '2026-03-20'), nook = minutes(t, 'main.nook', '2026-03-20');
  expect(south).toBeGreaterThan(5 * 60);
  expect(nook).toBeLessThan(south - 60);   // the wing east of it takes the morning
  // a shaded slot is '#', not '-'
  expect(unrle(el(t, 'main.nook').days![11])).toContain('#');
  expect(minutes(t, 'main.north', '2026-12-21')).toBe(0);
  expect(minutes(t, 'main.north', '2026-06-21')).toBeGreaterThan(60);
});

test('night, now and incidence: a moment looked up as the integration does', () => {
  const { t } = table();
  const s = el(t, 'main.south');
  expect(sunAt(s, Date.parse('2026-03-20T23:00:00Z'))).toBe('.');
  const noon = sunAt(s, Date.parse('2026-03-20T10:50:00Z'));   // solar noon near 10:48 UTC at 18.1 E
  expect(isSun(noon)).toBe(true);
  expect(Math.abs(incidenceOf(noon)! - 31)).toBeLessThanOrEqual(5);   // the sun 31° up, straight in front: 31° off the normal
  // the terrace: incidence is from the vertical, 90 - elevation
  expect(Math.abs(incidenceOf(sunAt(el(t, 'deck'), Date.parse('2026-06-21T10:50:00Z')))! - 36)).toBeLessThanOrEqual(5);
});

test('seasons: more sun in summer than in winter, and it agrees with the H6 sun study', () => {
  const { l, t } = table();
  expect(minutes(t, 'deck', '2026-06-21')).toBeGreaterThan(minutes(t, 'deck', '2026-12-21') + 6 * 60);
  const place = { latitude: 59.3, longitude: 18.1, north: 0, tz: 0 };
  for (const d of ['2026-03-20', '2026-06-21', '2026-12-21']) {
    const h6 = studyDay(l.house, d, place).windows;
    // the table samples the bucket's middle day, up to three days off: compare loosely
    for (const [ref, src] of [['main.south', 'ops[0]'], ['main.north', 'walls[2]']] as const) {
      const w = h6.find((x) => x.id.includes(src))!;
      expect(Math.abs(minutes(t, ref, d) - w.hours * 60)).toBeLessThanOrEqual(45);
    }
  }
});

test('neighbours block the sun; turning the plan turns the facings', () => {
  const free = table().t;
  const block = { p: [[-10, -12], [10, -12], [10, -10], [-10, -10]] as [number, number][], h: 15 };
  const shaded = table(HOUSE(), { neighbours: [block] }).t;
  expect(shaded.obstructions).toContain('neighbours');
  expect(minutes(shaded, 'main.south', '2026-12-21')).toBeLessThan(minutes(free, 'main.south', '2026-12-21'));
  const turned = table(HOUSE('geo: {lat: 59.3, lon: 18.1, north_deg: 180}')).t;
  expect(el(turned, 'main.south').facing).toBe('N');
  expect(minutes(turned, 'main.south', '2026-12-21')).toBe(0);
});

test('no location: listed but unavailable; selection by reference; unknown references reported', () => {
  const { t } = table(HOUSE('grade: 0'));
  expect(t.available).toBe(false);
  expect(t.reason).toMatch(/no location/);
  expect(t.elements.every((e) => e.days === null)).toBe(true);
  expect(sunAt(t.elements[0], Date.now())).toBeNull();
  const some = table(HOUSE(undefined, '[main.south, Deck, "main.walls[2].openings[0]", nowhere]')).t;
  expect(some.elements.map((e) => e.ref).sort()).toEqual(['deck', 'main.north', 'main.south']);
  expect(some.unresolved).toEqual(['nowhere']);
  const l = loadHouse(HOUSE().replace(/ha_entities:\n.*\n/, ''), { lenient: true });
  expect(sunTable(l.house, l.document.raw())).toBeNull();
});

test('the publish draft ships sun.json without coordinates, with the build id as revision, the same bytes twice', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hs-sun-')); tmp.push(d);
  const f = join(d, 'house.yaml'); writeFileSync(f, HOUSE());
  const a = await makeDraft(f), b = await makeDraft(f);
  const bytes = a.files.get('sun.json')!;
  expect(new TextDecoder().decode(bytes)).toBe(new TextDecoder().decode(b.files.get('sun.json')!));
  const t = JSON.parse(new TextDecoder().decode(bytes)) as SunTable;
  expect(t.revision).toBe(a.manifest.buildId);
  expect(JSON.stringify(t)).not.toMatch(/59\\.3|18\\.1/);
  // opting in does not change the model's build id
  const g = join(d, 'plain.yaml'); writeFileSync(g, HOUSE().replace(/ha_entities:\n.*\n/, ''));
  const c = await makeDraft(g);
  expect(c.files.has('sun.json')).toBe(false);
  expect(c.manifest.buildId).toBe(a.manifest.buildId);
});

test('cli: sun --table shows each element now and its minutes', () => {
  const d = mkdtempSync(join(tmpdir(), 'hs-sun-')); tmp.push(d);
  const f = join(d, 'house.yaml'); writeFileSync(f, HOUSE());
  const r = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'sun', f, '--table', '--at', '2026-03-20T10:50:00Z']);
  expect(r.exitCode).toBe(0);
  const out = r.stdout.toString();
  expect(out).toMatch(/South window +window +S +sun \(incidence \d+°\)/);
  expect(out).toMatch(/Deck +terrace/);
});
