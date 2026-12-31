// The price now and ahead (#963): bands, the cheapest hours and "now", over midnight, with quarters of an hour and on the
// day of 23 hours; the shapes of the two answers; and which days are asked for when.
import { describe, expect, test } from 'bun:test';
import { dayIn, joinPrices, priceReads, priceStrip, pricesFrom, type PricePoint } from '../src/core/price-strip.ts';
import { planRead } from '../src/core/response-services.ts';
import { pricePicture } from '../src/core/energy-shown.ts';
import { hoursText, priceHtml } from '../src/viewer/energy-flow.ts';

const TZ = 'Europe/Stockholm', H = 3_600_000;
/** cheap at night and at noon, dear at 8 and 18 */
const DAY = [30, 28, 25, 24, 26, 35, 60, 95, 110, 90, 70, 55, 45, 44, 50, 65, 90, 120, 130, 115, 85, 60, 45, 36];
/** Nord Pool's answer for a day: `per` prices an hour, per MWh. */
const nordpool = (midnight: string, prices: number[], per = 1, zone = 'SE3') => ({ [zone]: prices.flatMap((p, i) => Array.from({ length: per }, (_, k) => {
  const start = Date.parse(midnight) + i * H + (k * H) / per;
  return { start: new Date(start).toISOString(), end: new Date(start + H / per).toISOString(), price: p * 10 + (per > 1 ? k - 1.5 : 0) };
})) });
const points = (answers: any[], now = 0, value: number | null = null, unit = 'SEK/kWh') => joinPrices(answers.map((a) => pricesFrom('nordpool.get_prices_for_date', a, unit)), now, value);
const TODAY = nordpool('2026-12-29T00:00:00+01:00', DAY), TOMORROW = nordpool('2026-12-30T00:00:00+01:00', DAY.map((p) => p - 10));

describe('the hours ahead', () => {
  test('a home in another time zone than the market\'s has the hours ahead all day, also just after the market\'s midnight', () => {
    const answer = (day: string) => nordpool(`${day}T00:00:00+01:00`, DAY);
    for (const timeZone of ['Europe/Stockholm', 'Europe/Helsinki', 'Europe/London', 'Atlantic/Azores', 'UTC']) for (let q = 0; q < 48; q++) {
      const now = Date.parse('2026-12-31T00:05:00+01:00') + (q * H) / 2, days = priceReads('sensor.p', now, timeZone).filter((r) => r.service.startsWith('nordpool')).map((r) => answer(r.day));
      const s = priceStrip(points(days, now), now, { timeZone });
      expect(s ? s.cells.length > 0 : `none in ${timeZone} at ${new Date(now).toISOString()}`).toBe(true);
    }
    // 23:20 in London is 00:20 at the market: 0.30, low in the market's new day
    const now = Date.parse('2026-12-29T23:20:00Z'), s = priceStrip(points([TOMORROW]), now, { timeZone: 'Europe/London' })!;
    expect([s.level, s.cells.length]).toEqual(['cheap', 24]);
  });
  for (const per of [1, 4]) test(`${per === 1 ? '24 hours' : '96 quarters'}: bands of today, now, and the cheapest three hours over midnight`, () => {
    const p = points([nordpool('2026-12-29T00:00:00+01:00', DAY, per), nordpool('2026-12-30T00:00:00+01:00', DAY.map((x) => x - 10), per)]);
    expect(p).toHaveLength(48 * per);
    const now = Date.parse('2026-12-29T18:20:00+01:00'), s = priceStrip(p, now, { timeZone: TZ })!;
    expect(s.level).toBe('dear');
    expect(s.cells).toHaveLength(24);
    expect(s.cells[0]).toEqual({ start: Date.parse('2026-12-29T18:00:00+01:00'), price: 1.3, band: 3 });
    expect(s.cells.at(-1)!.start).toBe(Date.parse('2026-12-30T17:00:00+01:00'));
    expect(s.cells.map((c) => c.band).slice(0, 8)).toEqual([3, 3, 2, 2, 1, 1, 0, 0]);
    expect(hoursText(s.cheapest!.start, s.cheapest!.end, TZ)).toBe('02–05');
    expect(s.cheapest!.price).toBeCloseTo((25 + 24 + 26 - 30) / 300, 3);
    // before today's own night: the same three hours, today
    expect(hoursText(priceStrip(p, Date.parse('2026-12-29T00:10:00+01:00'), { timeZone: TZ })!.cheapest!.start, 0, TZ)).toStartWith('02');
  });
  test('without tomorrow: as far as it is known, and no three hours when fewer are left', () => {
    const s = priceStrip(points([TODAY]), Date.parse('2026-12-29T20:59:59+01:00'), { timeZone: TZ })!;
    expect(s.cells.map((c) => c.price)).toEqual([0.85, 0.6, 0.45, 0.36]);
    expect(hoursText(s.cheapest!.start, s.cheapest!.end, TZ)).toBe('21–00');
    expect(priceStrip(points([TODAY]), Date.parse('2026-12-29T22:00:00+01:00'), { timeZone: TZ })).not.toHaveProperty('cheapest');
  });
  test('the day of 23 hours, and of 25', () => {
    const short = nordpool('2026-03-29T00:00:00+01:00', DAY.slice(0, 23)), s = priceStrip(points([short]), Date.parse('2026-03-29T00:30:00+01:00'), { timeZone: TZ })!;
    expect(s.cells).toHaveLength(23);
    // 02:00 does not exist: two hours after midnight it is 03
    expect(hoursText(s.cheapest!.start, s.cheapest!.end, TZ)).toBe('03–06');
    expect(s.cheapest!.price).toBeCloseTo(0.25, 6);
    const long = nordpool('2026-10-25T00:00:00+02:00', [...DAY, 40]), l = priceStrip(points([long]), Date.parse('2026-10-25T00:00:00+02:00'), { timeZone: TZ, hours: 30 })!;
    expect(l.cells).toHaveLength(25);
  });
  test('a hole is not guessed over; a flat or missing day gives nothing', () => {
    const holes = structuredClone(TODAY); holes.SE3!.splice(3, 1);
    const s = priceStrip(points([holes]), Date.parse('2026-12-29T01:00:00+01:00'), { timeZone: TZ })!;
    expect(s.cells[2]).toMatchObject({ price: null, band: null });
    expect(hoursText(s.cheapest!.start, s.cheapest!.end, TZ)).toBe('04–07');
    const now = Date.parse('2026-12-29T10:00:00+01:00');
    expect(priceStrip(points([nordpool('2026-12-29T00:00:00+01:00', DAY.map(() => 50))]), now, { timeZone: TZ })).toBeNull();
    expect(priceStrip(points([TOMORROW]), now, { timeZone: TZ })).toBeNull();
    expect(priceStrip([], now)).toBeNull();
  });
  test('prices below 0', () => {
    const s = priceStrip(points([nordpool('2026-12-29T00:00:00+01:00', DAY.map((p) => p - 60))]), Date.parse('2026-12-29T03:00:00+01:00'), { timeZone: TZ })!;
    expect([s.level, s.cells[0]!.band]).toEqual(['cheap', 0]);
    expect(s.cells[0]!.price).toBeCloseTo(-0.36);
  });
});

describe('the answers', () => {
  test('Nord Pool per MWh into the sensor\'s unit; Tibber as it is; anything else nothing', () => {
    expect(pricesFrom('nordpool.get_prices_for_date', TODAY, 'EUR/MWh').SE3![0]!.price).toBe(300);
    expect(pricesFrom('nordpool.get_prices_for_date', TODAY, 'EUR/kWh').SE3![0]!.price).toBe(0.3);
    const tibber = { prices: { Home: [{ start_time: '2026-12-29T00:00:00+01:00', price: 1.2 }, { start_time: '2026-12-29T00:15:00+01:00', price: 1.4 }] } };
    expect(pricesFrom('tibber.get_prices', tibber, 'SEK/kWh').Home!.map((p) => [(p.end - p.start) / 60_000, p.price])).toEqual([[15, 1.2], [15, 1.4]]);
    for (const [service, a, unit] of [['nordpool.get_prices_for_date', TODAY, null], ['nordpool.get_prices_for_date', TODAY, 'SEK'], ['tibber.get_prices', TODAY, 'SEK/kWh'], ['tibber.get_prices', null, 'SEK/kWh'], ['other.get', TODAY, 'SEK/kWh'],
      ['nordpool.get_prices_for_date', { SE3: 'x', SE4: [null, 3, { start: 'x', price: 1 }, { start: '2026-12-29', price: '1' }] }, 'SEK/kWh']] as const) expect(pricesFrom(service, a, unit)).toEqual({});
  });
  test('with several areas the one that is the sensor\'s, by its price now; when that does not say which, none', () => {
    const now = Date.parse('2026-12-29T08:30:00+01:00'), two = { ...TODAY, ...nordpool('2026-12-29T00:00:00+01:00', DAY.map((p) => p + 20), 1, 'SE4') };
    expect(points([two], now, 1.3)[0]!.price).toBe(0.5);
    expect(points([two], now, 1.1)[0]!.price).toBe(0.3);
    expect(points([two], now, null)).toEqual([]);
    expect(points([two], now, 9)).toEqual([]);
  });
  test('a missing answer leaves only the price now; a fixed price or none has no strip', () => {
    const now = Date.parse('2026-12-29T10:00:00+01:00'), only = pricePicture({ value: 0.7, unit: 'SEK/kWh' }, [], now, TZ)!;
    expect(only).toEqual({ now: 0.7, unit: 'SEK/kWh', timeZone: TZ });
    expect(priceHtml(only)).toContain('SEK/kWh');
    expect(priceHtml(only)).not.toContain('price-strip');
    expect(pricePicture(null, [] as PricePoint[], now)).toBeUndefined();
    const all: PricePoint[] = points([TODAY, TOMORROW]), html = priceHtml(pricePicture({ value: 0.7, unit: 'SEK/kWh' }, all, now, TZ)!);
    expect(html.match(/class="hour/g)).toHaveLength(24);
    expect(html).toContain('Cheapest 02–05');
    expect(html.match(/ best"/g)!.length).toBe(4);                             // three hours and the line under them
    expect(priceHtml({ now: null, unit: 'SEK/kWh' })).toContain('<b>?</b>');
    expect(priceHtml({ now: 1, unit: '<img>', cells: [], timeZone: TZ })).not.toContain('<img>');
  });
});

describe('what is asked for', () => {
  const days = (iso: string, tz = TZ) => priceReads('sensor.price', Date.parse(iso), tz).map((r) => `${r.service.split('.')[0]} ${r.day}`);
  test('today; tomorrow only once its prices are out', () => {
    expect(days('2026-12-29T13:14:00+01:00')).toEqual(['nordpool 2026-12-29', 'tibber 2026-12-29']);
    expect(days('2026-12-29T13:15:00+01:00')).toEqual(['nordpool 2026-12-29', 'nordpool 2026-12-30', 'tibber 2026-12-29', 'tibber 2026-12-30']);
    expect(days('2026-12-31T23:30:00+01:00')).toContain('nordpool 2027-01-01');
  });
  test('further east the market\'s day is still yesterday just after midnight', () => {
    expect(days('2026-12-30T00:30:00+02:00', 'Europe/Helsinki')).toEqual(['nordpool 2026-12-29', 'nordpool 2026-12-30', 'tibber 2026-12-30', 'tibber 2026-12-31']);
    expect(dayIn(Date.parse('2026-12-29T22:30:00Z'), 'Europe/Helsinki')).toBe('2026-12-30');
  });
  test('each is one the server allows, for the house that names the sensor, by its own integration only', () => {
    const house = { energy: { grid: { price: 'sensor.price' } } };
    for (const r of priceReads('sensor.price', Date.parse('2026-12-29T14:00:00+01:00'), TZ)) {
      const platform = r.service.split('.')[0]!, entry = { platform, config_entry_id: 'abcdef0123456789' };
      expect(planRead(house, r, entry)).not.toHaveProperty('refused');
      expect(planRead(house, r, { ...entry, platform: 'template' })).toHaveProperty('refused');
      expect(planRead({}, r, entry)).toHaveProperty('refused');
    }
  });
});
