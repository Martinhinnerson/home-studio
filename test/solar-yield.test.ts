// Shade and clear-sky yield of solar panels (#962). Every house, tree and neighbour here is made up.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { solarLine } from '../src/app/solar-live.ts';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { sunPosition, sunVector, zonedTime } from '../src/core/solar.ts';
import { about, clearSky, shareText, solarDay, solarMoment, solarNow, solarSetup, solarStudy, solarYear, wattText, type SolarSetup } from '../src/core/solar-yield.ts';
import type { Place } from '../src/core/sun-study.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const file = (name: string) => readFileSync(join(import.meta.dir, 'fixtures/solar', name), 'utf8');
const TREE = file('house.yaml'), FREE = TREE.replace(/ {2}outdoor:\n.*\n/, ''), DORMER = file('dormer.yaml');
const PLACE: Place = { latitude: 59, longitude: 18, north: 0, tz: 'Europe/Stockholm' };
const setup = (text: string, place = PLACE, near: Parameters<typeof solarSetup>[2] = []) => solarSetup(loadHouse(text).house, place, near);
const litAt = (s: SolarSetup, date: string, minutes: number, g = 0) => solarMoment(s, s.groups[g]!, zonedTime(date, minutes, s.place.tz));

test('the clear sky is the published model, and near what has been measured', () => {
  // pvlib-python's own test of simplified_solis at 80 degrees (its default air): ghi 1064.653145, dni 959.335463, dhi 129.125602
  const { ghi, dni, dhi } = clearSky(80, 1364);
  expect(ghi).toBeCloseTo(1064.653145, 3);
  expect(dni).toBeCloseTo(959.335463, 3);
  expect(dhi).toBeCloseTo(129.125602, 3);
  expect(clearSky(0)).toEqual({ dni: 0, dhi: 0, ghi: 0 });
  // NASA POWER's climatology 2001-2025 for a clear sky on level ground at 59 N 17 E, kWh a square metre and day
  const nasa = [0.5935, 1.6106, 3.4159, 5.4271, 7.1616, 7.9493, 7.332, 5.7799, 3.8854, 2.0335, 0.7946, 0.355], middle = [17, 16, 16, 15, 15, 11, 17, 16, 15, 15, 14, 10];
  nasa.forEach((want, m) => {
    let sum = 0;
    for (let min = 0; min < 1440; min += 10) {
      const t = Date.UTC(2026, m, middle[m]!, 0, min), day = (t - Date.UTC(2026, 0, 1)) / 86400000 + 1;
      sum += clearSky(sunPosition(new Date(t), 59, 17).elevation, 1361 * (1 + 0.033 * Math.cos((2 * Math.PI * day) / 365))).ghi / 6000;
    }
    expect(Math.abs(sum / want - 1)).toBeLessThan(0.1);
  });
});

test('a tree to the south-west shades the south slope on a December afternoon and not at midsummer', () => {
  const s = setup(TREE);
  expect(s.groups).toHaveLength(1);
  expect(s.groups[0]).toMatchObject({ id: 'roof.roofs[0].solar[0]', facing: 'S', bearing: 180, tilt: 30, count: 10, assumed: true, entity: 'sensor.solar_power' });
  expect(litAt(s, '2026-06-21', 12 * 60 + 50).lit).toBe(1);
  const noon = litAt(s, '2026-12-21', 13 * 60 + 30);
  expect(noon.lit!).toBeLessThan(0.5);
  expect(noon.by.tree).toBeGreaterThan(0);
  expect(noon.w).toBeLessThan(noon.free);
  expect(noon.w).toBeGreaterThan(0);                                   // the light from the sky is left
  // 16:00 in December the sun has gone down at latitude 59: nothing in the sun, nothing made
  const four = litAt(s, '2026-12-21', 16 * 60);
  expect(four.elevation).toBeLessThan(0);
  expect([four.lit, four.w]).toEqual([null, 0]);
  const day = solarDay(s, s.groups[0]!, '2026-12-21');
  expect(day.shaded.map((x) => x.by)).toEqual([['tree']]);
  // the panels nearest the tree lose most: the lowest row, from the left as one looks at the roof
  const year = solarYear(s, s.groups[0]!, 2026);
  expect(year.panels[0]).toMatchObject({ row: 1, column: 1 });
  expect(year.by.map((b) => b.what)).toEqual(['tree']);
  expect(year.free - year.kwh).toBeCloseTo(year.by[0]!.kwh, 6);
});

test('with nothing in the way the curve is smooth and highest when the sun is', () => {
  const s = setup(FREE), g = s.groups[0]!;
  for (const date of ['2026-03-20', '2026-06-21', '2026-12-21']) {
    const at = (min: number) => litAt(s, date, min), w = Array.from({ length: 288 }, (_, i) => at(i * 5));
    for (const m of w) { expect(m.w).toBeCloseTo(m.free, 9); if (m.lit !== null) expect(m.lit).toBe(1); }
    const top = w.reduce((a, b) => (b.w > a.w ? b : a)), high = w.reduce((a, b) => (b.elevation > a.elevation ? b : a));
    expect(Math.abs(top.t - high.t)).toBeLessThanOrEqual(5 * 60000);
    const k = w.indexOf(top);
    w.forEach((m, i) => { if (i) expect(i <= k ? m.w - w[i - 1]!.w : w[i - 1]!.w - m.w).toBeGreaterThanOrEqual(-1e-9); });
  }
  expect(solarYear(s, g, 2026).by).toEqual([]);
});

test('a north slope gives much less', () => {
  const south = setup(FREE), north = setup(FREE.replace('side: s, at', 'side: n, at')), y = (s: SolarSetup) => solarYear(s, s.groups[0]!, 2026).kwh;
  expect(north.groups[0]!.facing).toBe('N');
  expect(y(north)).toBeLessThan(y(south) * 0.5);
  expect(litAt(north, '2026-12-21', 720).lit).toBeNull();              // the sun is behind the roof
  // the whole plan turned half a turn: the same slope faces north
  expect(y(setup(FREE, { ...PLACE, north: 180 }))).toBeCloseTo(y(north), -1);
});

test('the numbers stay as they are', () => {
  const [g] = solarStudy(loadHouse(TREE).house, PLACE, ['2026-12-21']).groups, r = (v: number) => Math.round(v);
  expect({ peak: r(g!.peak), day: [about(g!.days[0]!.kwh), about(g!.days[0]!.free)], shaded: g!.days[0]!.shaded, year: [r(g!.year.kwh / 20) * 20, r(g!.year.free / 20) * 20], months: g!.year.months.map((m) => about(m.kwh)) }).toEqual({
    peak: 3905, day: [2.5, 3.7], shaded: [{ from: '10:40', to: '14:40', by: ['tree'] }], year: [5800, 6460],
    months: [110, 210, 440, 670, 850, 870, 870, 760, 520, 290, 140, 83] });
});

test('a day follows the clock: 23 and 25 hours when it changes, and the same sums', () => {
  const s = setup(FREE), g = s.groups[0]!;
  const spring = solarDay(s, g, '2026-03-29'), before = solarDay(s, g, '2026-03-28');
  expect(spring.hours.map((h) => h.hour)).not.toContain('02:00');
  expect(Math.abs(spring.kwh / before.kwh - 1)).toBeLessThan(0.02);
  const autumn = solarDay(s, g, '2026-10-25'), sat = solarDay(s, g, '2026-10-24');
  expect(Math.abs(autumn.kwh / sat.kwh - 1)).toBeLessThan(0.02);
  const top = (d: typeof spring) => d.hours.reduce((a, b) => (b.w > a.w ? b : a)).hour;
  expect([top(before), top(spring)]).toEqual(['11:00', '12:00']);
});

test("a panel's own watts, and the text of numbers", () => {
  const s = setup(DORMER), own = s.groups[3]!, by = s.groups[2]!;
  expect([own.peak, own.assumed, by.assumed]).toEqual([4 * 440, false, true]);
  expect(by.peak).toBeCloseTo(by.count * 1.722 * 1.134 * 200, -1);
  expect([wattText(3316), wattText(12345), wattText(107), wattText(4.4), wattText(0), wattText(996)]).toEqual(['3.3 kW', '12 kW', '110 W', '4 W', '0 W', '1.0 kW']);
  expect([0, 0.001, 0.52, 0.999, 1].map(shareText)).toEqual(['0 %', '5 %', '50 %', '95 %', '100 %']);
});

test('neighbours and the ground shade too', () => {
  // a high house close by to the south: no direct sun in December, all of it at midsummer noon
  const s = setup(FREE, PLACE, [{ p: [[-20, -20], [30, -20], [30, -12], [-20, -12]], h: 14 }] as never), dec = litAt(s, '2026-12-21', 720), jun = litAt(s, '2026-06-21', 780);
  expect(s.counted).toContain('neighbour');
  expect([dec.lit, Object.keys(dec.by), jun.lit]).toEqual([0, ['neighbour'], 1]);
});

test('no panels, or a roof without any: nothing to say', () => {
  expect(setup(FREE.replace(/ {8}solar:\n.*\n/, ''))).toMatchObject({ groups: [], blockers: [] });
});

test('what they make against a clear sky: by the unit, once for a sensor, unknown is not 0', () => {
  const two = FREE.replace(/( {10}- )\{side: s, at: 5(.*)\n/, '$1{side: s, at: 5$2\n$1{side: n, at: 5$2\n'), s = setup(two), t = zonedTime('2026-06-21', 720, PLACE.tz);
  expect(s.groups).toHaveLength(2);
  const read = (state: string, unit?: string) => solarNow(s, { 'sensor.solar_power': { state, attributes: { unit_of_measurement: unit } } }, t);
  const [now] = read('1.9', 'kW');
  expect(now).toMatchObject({ entity: 'sensor.solar_power', ids: s.groups.map((g) => g.id), w: 1900 });
  expect(now!.expected).toBeCloseTo(s.groups.reduce((n, g) => n + solarMoment(s, g, t).w, 0), 6);
  for (const [state, unit] of [['unavailable', 'W'], ['', 'W'], ['12', 'kWh'], ['12', undefined]] as const) expect(read(state, unit)[0]!.w).toBeNull();
  expect(read('850', 'W')[0]!.w).toBe(850);
  expect(solarNow(s, {}, t)[0]!.w).toBeNull();
});

test('dormers, chimneys, gables and knee walls shade as the model itself does', async () => {
  const { house } = loadHouse(DORMER), s = solarSetup(house, PLACE), built = await build(house, { lenient: true, readFile: async () => { throw new Error('no files here'); } }), tri: number[][] = [];
  const walk = (nodes: SceneNode[], off: number[]) => { for (const n of nodes) {
    const o = [0, 1, 2].map((i) => off[i]! + (n.loc?.[i] ?? 0));
    if (n.extras?.part !== 'solar' && !/ceil|floor|room|label|plot|lawn|site/i.test(n.name)) for (const g of n.mesh?.groups.values() ?? []) for (let i = 0; i < g.pos.length; i += 9) tri.push([...Array(9).keys()].map((k) => g.pos[i + k]! + o[k % 3]!));
    walk((n as { children?: SceneNode[] }).children ?? [], o);
  } };
  walk(built.nodes, [0, 0, 0]);
  const meets = (o: number[], d: number[]) => tri.some((q) => {
    const a = [q[3]! - q[0]!, q[4]! - q[1]!, q[5]! - q[2]!], b = [q[6]! - q[0]!, q[7]! - q[1]!, q[8]! - q[2]!], r = [o[0]! - q[0]!, o[1]! - q[1]!, o[2]! - q[2]!];
    const cross = (x: number[], y: number[]) => [x[1]! * y[2]! - x[2]! * y[1]!, x[2]! * y[0]! - x[0]! * y[2]!, x[0]! * y[1]! - x[1]! * y[0]!], dot = (x: number[], y: number[]) => x[0]! * y[0]! + x[1]! * y[1]! + x[2]! * y[2]!;
    const p = cross(d, b), det = dot(a, p);
    if (Math.abs(det) < 1e-12) return false;
    const u = dot(r, p) / det, c = cross(r, a), v = dot(d, c) / det;
    return u >= 0 && u <= 1 && v >= 0 && u + v <= 1 && dot(b, c) / det > 0.02;
  });
  let rays = 0, both = 0, apart = 0;
  for (const g of s.groups) for (let az = 0; az < 360; az += 30) for (const elevation of [5, 20, 40]) {
    const v = sunVector({ azimuth: az, elevation }, 0);
    if (v[0] * g.normal[0] + v[1] * g.normal[1] + v[2] * g.normal[2] <= 0) continue;
    for (const p of g.panels) for (const o of p.points) { rays++; const mine = s.blockers.some((b) => b.hit(o, v)), own = meets(o, v); if (mine && own) both++; else if (mine !== own) apart++; }
  }
  expect(rays).toBeGreaterThan(1500);
  expect(both).toBeGreaterThan(20);
  expect(apart).toBeLessThan(both * 0.25);                             // points at the very edge of a shadow
}, 60000);

test('the line in Live: only from a value of now, and only while the sun gives something', () => {
  const { house } = loadHouse(TREE), noon = zonedTime('2026-06-21', 780, PLACE.tz), night = zonedTime('2026-06-21', 0, PLACE.tz), sensor = 'sensor.solar_power';
  const say = (state: string, t = noon, h = house) => solarLine(h, null, { [sensor]: { state, attributes: { unit_of_measurement: 'W' } } }, t);
  expect(say('1900')).toBe('Solar panels: making 1.9 kW. A clear sky would give about 3.3 kW here now (modelled).');
  expect(say('0')).toContain('making 0 W');
  expect([say('unknown'), say('1900', night), solarLine(house, null, {}, noon), solarLine(null, null, {}, noon)]).toEqual(['', '', '', '']);
  expect(say('1900', noon, loadHouse(TREE.replace(/ {2}l(at|ong)itude.*\n/g, '')).house)).toBe('');
  expect(say('1900', noon, loadHouse(TREE.replace(', entity: sensor.solar_power', '')).house)).toBe('');
});
