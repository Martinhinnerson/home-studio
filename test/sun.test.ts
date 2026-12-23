import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { sunPosition, sunTimes, zonedMinutes, zonedTime } from '../src/core/solar.ts';
import { loadHouse } from '../src/core/index.ts';
import { studyDay } from '../src/core/sun-study.ts';

const utc = (s: string) => new Date(s + 'Z');
// solar noon at lon 18.1 is near 10:48 UTC (+ equation of time); take the day's maximum
function noonElevation(date: string, lat: number, lon: number) {
  let best = -90;
  for (let m = 0; m < 1440; m += 5) best = Math.max(best, sunPosition(new Date(Date.parse(date + 'T00:00:00Z') + m * 60000), lat, lon).elevation);
  return best;
}

test('noon elevation at 59.3N matches 90 - lat +- declination', () => {
  expect(Math.abs(noonElevation('2024-06-21', 59.3, 18.1) - 54.1)).toBeLessThan(0.5);
  expect(Math.abs(noonElevation('2024-12-21', 59.3, 18.1) - 7.2)).toBeLessThan(0.5);
  expect(Math.abs(noonElevation('2024-03-20', 59.3, 18.1) - 30.7)).toBeLessThan(0.7);
});

test('equator equinox noon is overhead; south at noon in the northern winter', () => {
  expect(noonElevation('2024-03-20', 0, 0)).toBeGreaterThan(89);
  const p = sunPosition(utc('2024-12-21T10:50:00'), 59.3, 18.1);
  expect(Math.abs(p.azimuth - 180)).toBeLessThan(3);
});

test('sunrise, sunset and polar states', () => {
  const t = sunTimes(utc('2024-03-20T00:00:00'), 0, 0);
  expect(t.state).toBe('normal');
  expect(Math.abs(t.sunrise!.getUTCHours() * 60 + t.sunrise!.getUTCMinutes() - 360)).toBeLessThan(10);
  expect(sunTimes(utc('2024-12-21T00:00:00'), 78, 15).state).toBe('polar-night');
  expect(sunTimes(utc('2024-06-21T00:00:00'), 78, 15).state).toBe('midnight-sun');
});

const HOUSE = `house: T
site: {ground: false, latitude: 59.3, longitude: 18.1}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 3.5, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true, openings: [{type: window, offset: 3.5, width: 1, sill: 0.9, head: 2.1}]}
      - {from: [0, 5], to: [0, 0], outer: true}
`;

test('south window gets more winter sun than the north one; north window gets none in winter', () => {
  const loaded = loadHouse(HOUSE, { lenient: true });
  const place = { latitude: 59.3, longitude: 18.1, north: 0, tz: 1 };
  const win = studyDay(loaded.house, '2024-12-21', place);
  expect(win.windows.length).toBe(2);
  const south = win.windows.find(w => w.facing === 'S')!, north = win.windows.find(w => w.facing === 'N')!;
  expect(south.hours).toBeGreaterThan(3);
  expect(north.hours).toBe(0);
  const sum = studyDay(loaded.house, '2024-06-21', place);
  expect(sum.windows.find(w => w.facing === 'N')!.hours).toBeGreaterThan(1);   // evening and morning sun round the north side
  // turning the plan: north = 180 swaps the facings
  const turned = studyDay(loaded.house, '2024-12-21', { ...place, north: 180 });
  expect(turned.windows.find(w => w.wall.includes('walls[0]'))!.facing).toBe('N');
});

test('cli: json output and missing location', () => {
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const f = join(import.meta.dir, 'fixtures/editor/house.yaml');
  const bad = Bun.spawnSync([process.execPath, cmd, 'sun', f]);
  expect(bad.exitCode).toBe(2);
  const ok = Bun.spawnSync([process.execPath, cmd, 'sun', f, '--lat', '59.3', '--lon', '18.1', '--date', '2024-06-21', '--json']);
  expect(ok.exitCode).toBe(0);
  expect(JSON.parse(ok.stdout.toString()).days[0].date).toBe('2024-06-21');
  const zoned = Bun.spawnSync([process.execPath, cmd, 'sun', f, '--lat', '59.3', '--lon', '18.1', '--date', '2024-06-21', '--tz', 'Europe/Stockholm']);
  expect(zoned.stdout.toString()).toContain('Europe/Stockholm');
  expect(zoned.stdout.toString()).toContain('sunrise 03:');
  expect(Bun.spawnSync([process.execPath, cmd, 'sun', f, '--lat', '59.3', '--lon', '18.1', '--tz', 'Mars/Base']).exitCode).toBe(2);
});

const STOCKHOLM = 'Europe/Stockholm';

test('a zone follows daylight saving: clock time to instant and back, and the days the clocks change', () => {
  const iso = (date: string, m: number) => new Date(zonedTime(date, m, STOCKHOLM)).toISOString();
  expect(iso('2024-01-15', 720)).toBe('2024-01-15T11:00:00.000Z');
  expect(iso('2024-07-15', 720)).toBe('2024-07-15T10:00:00.000Z');
  expect(iso('2024-03-31', 0)).toBe('2024-03-30T23:00:00.000Z');
  expect(iso('2024-03-31', 150)).toBe('2024-03-31T01:30:00.000Z');    // 02:30 is skipped: an hour later, 03:30
  expect(iso('2024-10-27', 150)).toBe('2024-10-27T00:30:00.000Z');    // 02:30 comes twice: the first
  expect((zonedTime('2024-03-31', 1440, STOCKHOLM) - zonedTime('2024-03-31', 0, STOCKHOLM)) / 3600000).toBe(23);
  expect((zonedTime('2024-10-27', 1440, STOCKHOLM) - zonedTime('2024-10-27', 0, STOCKHOLM)) / 3600000).toBe(25);
  expect(zonedMinutes(zonedTime('2024-07-15', 800, STOCKHOLM), STOCKHOLM)).toBe(800);
  expect(zonedTime('2024-07-15', 720, 1)).toBe(Date.parse('2024-07-15T11:00:00Z'));
});

test('a study in a zone tells clock times with daylight saving, and the same hours as the fixed offset', () => {
  const { house } = loadHouse(HOUSE, { lenient: true });
  const base = { latitude: 59.3, longitude: 18.1, north: 0 };
  const zoned = studyDay(house, '2024-06-21', { ...base, tz: STOCKHOLM }), fixed = studyDay(house, '2024-06-21', { ...base, tz: 2 });
  expect(zoned).toEqual(fixed);
  expect(zoned.sunrise!.startsWith('03:')).toBe(true);
});

/** The south window's hours on a day (default midsummer) in a house file. */
const southHours = (text: string, date = '2024-06-21') => studyDay(loadHouse(text, { lenient: true }).house, date,
  { latitude: 59.3, longitude: 18.1, north: 0, tz: 1 }).windows.find(w => w.facing === 'S')!.hours;

test('a roof overhang shades the window under it; a wider one shades more', () => {
  const roofed = (overhang: number) => HOUSE.replace('longitude: 18.1}', `longitude: 18.1, roof: {type: flat, eave: 2.4, overhang: ${overhang}}}`);
  const open = southHours(HOUSE), narrow = southHours(roofed(0.3)), wide = southHours(roofed(2));
  expect(narrow).toBeLessThanOrEqual(open);
  expect(wide).toBeLessThan(narrow);
  expect(wide).toBeLessThan(open - 2);
});

test('an angled wall shades what is behind it, not what its bounding box covers', () => {
  const before = (from: string, to: string) => HOUSE.replace('    walls:\n', `    walls:\n      - {from: ${from}, to: ${to}}\n`);
  const winter = (text: string) => southHours(text, '2024-12-21'), open = winter(HOUSE);
  // a slanting wall just south of the window hides the low winter sun
  expect(winter(before('[0, -1.6]', '[8, -0.6]'))).toBeLessThan(open / 2);
  // a long diagonal whose bounding box holds the window but which itself runs some 18 m away
  expect(winter(before('[-20, 2]', '[6, -20]'))).toBeGreaterThan(open / 2);
});
