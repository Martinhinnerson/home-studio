// #652: a period with a sun end ("between sunset and 17:00") is read by the house's real sunrise and sunset, and the
// generated Home Assistant rule means what the try-out does on every day of the year.
import { expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { automationYaml, betweenCondition, modelIndex, resolveDraft, type Draft } from '../src/core/automation-draft.ts';
import { checkCondition, simulate } from '../src/core/automation-sim.ts';
import { sunDay, sunHhmm, sunSite, yearSun, type SunSite } from '../src/core/sun-day.ts';
import { sunTimes, zonedTime, zoneOffset } from '../src/core/solar.ts';
import { runScenario } from '../src/core/scenario.ts';
import { runJob } from '../src/cli/mcp/job.ts';
import { emptyDraft, scenario, sentence, timeline } from '../src/app/automation-try.ts';

const fixture = parse(readFileSync(join(import.meta.dir, 'fixtures/automation-try/house.yaml'), 'utf8'));
/** The made-up house, placed somewhere (or nowhere). */
function houseAt(latitude?: number, longitude?: number) {
  const raw = structuredClone(fixture);
  raw.site ??= {};
  delete raw.site.geo; delete raw.site.latitude; delete raw.site.longitude;
  if (latitude !== undefined) Object.assign(raw.site, { latitude, longitude });
  const house = normalize(raw);
  return { raw, house, ix: modelIndex(house, raw) };
}
const PLACES = {
  stockholm: [59.33, 18.07, 'Europe/Stockholm'],
  sydney: [-33.87, 151.21, 'Australia/Sydney'],
  newYork: [40.71, -74.0, 'America/New_York'],
  singapore: [1.35, 103.82, 'Asia/Singapore'],
  tromso: [69.65, 18.96, 'Europe/Oslo'],
} as const;

const draft = (conditions: any[], trigger: any = { motion: 'ground/hall' }): Draft =>
  ({ ...emptyDraft(), name: 'a', trigger: [trigger], conditions, actions: [{ turn_on: 'ground/hall' }] });
function resolve(place: keyof typeof PLACES | null, d: Draft) {
  const [lat, lon, tz] = place ? PLACES[place] : [undefined, undefined, undefined];
  const at = houseAt(lat, lon);
  return { ...at, r: resolveDraft(at.house, at.raw, d, at.ix, tz) };
}
const codes = (r: { problems: { code: string }[] }) => r.problems.map((p) => p.code).filter((c) => c.startsWith('sun-') || c === 'never');

test('sunset to 17:00 is the afternoon before 17:00, not nearly all day, and says when it is empty', () => {
  for (const place of ['stockholm', null] as const) {
    const { r } = resolve(place, draft([{ between: ['sunset', '17:00'] }]));
    expect(r.automation.conditions[0]).toEqual({ condition: 'and', conditions: [{ condition: 'sun', after: 'sunset' }, { condition: 'time', before: '17:00:00' }] });
    expect(codes(r)).toEqual(['sun-season']);
    expect(r.ok).toBe(true);
    expect(r.explain).toContain('it is after sunset and before 17:00 on the same day');
  }
  const { r, ix } = resolve('stockholm', draft([{ between: ['sunset', '17:00'] }]));
  expect(r.explain).toContain('At the house sunset comes after 17:00 for part of the year, and then the period is empty');
  expect(sentence(draft([{ between: ['sunset', '17:00'] }]), ix, (x) => x, r.periods)).toContain('it is after sunset and before 17:00 on the same day');
  expect(resolve(null, draft([{ between: ['sunset', '17:00'] }])).r.explain).toContain('the house has no latitude and longitude');
});

test('where the sun always sets after 17:00, sunset to 17:00 runs into the next day', () => {
  const { r } = resolve('singapore', draft([{ between: ['sunset', '17:00'] }]));
  expect(r.automation.conditions[0].condition).toBe('or');
  expect(codes(r)).toEqual([]);
  expect(r.explain).toContain('between sunset and 17:00 the next day');
});

test('the usual periods keep their rules and raise nothing', () => {
  for (const place of ['stockholm', 'newYork', 'sydney', null] as const) {
    for (const [a, b, kind] of [['sunset', '23:00', 'and'], ['sunset', '02:00', 'or'], ['22:00', 'sunrise', 'or'], ['01:00', 'sunrise', 'and'], ['sunset', 'sunrise', 'or'], ['sunrise', 'sunset', 'sun']] as const) {
      const { r } = resolve(place, draft([{ between: [a, b] }]));
      expect([place, a, b, r.automation.conditions[0].condition]).toEqual([place, a, b, kind]);
      expect(codes(r)).toEqual([]);
    }
  }
});

test('a clock end late enough never to meet the sun is read past midnight', () => {
  // the sun never sets after 23:30 in New York: "23:30 to sunset" can only be the night and the next day
  expect(resolve('newYork', draft([{ between: ['23:30', 'sunset'] }])).r.automation.conditions[0].condition).toBe('or');
});

test('rules without a sun end do not depend on where the house is', () => {
  const d = draft([{ between: ['22:00', '06:00'] }, { dark: 'ground/hall', below: 30 }, { someone_home: true }]);
  const yaml = automationYaml(resolve(null, d).r);
  for (const place of Object.keys(PLACES) as (keyof typeof PLACES)[]) expect(automationYaml(resolve(place, d).r)).toBe(yaml);
  expect(yaml).toContain('- condition: time\n      after: "22:00:00"\n      before: "06:00:00"');
});

// --- every day of the year ----------------------------------------------------------------------------

const suns = new Map<string, ReturnType<typeof sunTimes>>();
/** The day's sun, reckoned minute by minute once and then remembered: the year asks for each day thousands of times. */
function sunOf(date: string, place: SunSite) {
  const key = `${date} ${place.latitude} ${place.longitude} ${place.tz}`;
  let sun = suns.get(key);
  if (!sun) suns.set(key, sun = sunTimes(new Date(zonedTime(date, 0, place.tz)), place.latitude, place.longitude));
  return sun;
}
/** The condition as Home Assistant evaluates it, from the YAML text alone: sun events are instants of the local date,
 *  compared with now (helpers/condition.py); time conditions read the local clock. */
function asHomeAssistant(c: any, now: number, place: SunSite): boolean {
  if (c.condition === 'and') return c.conditions.every((x: any) => asHomeAssistant(x, now, place));
  if (c.condition === 'or') return c.conditions.some((x: any) => asHomeAssistant(x, now, place));
  const local = new Date(now + zoneOffset(now, place.tz) * 60000).toISOString();
  if (c.condition === 'time') {
    const clock = local.slice(11, 19);
    return c.after && c.before && c.after > c.before ? clock >= c.after || clock < c.before : (!c.after || clock >= c.after) && (!c.before || clock < c.before);
  }
  const events = sunOf(local.slice(0, 10), place);
  for (const side of ['after', 'before'] as const) {
    if (!c[side]) continue;
    const at = events[c[side] as 'sunrise' | 'sunset'];
    if (!at) return false;
    const m = /^(-?)(\d\d):(\d\d):(\d\d)$/.exec(c[`${side}_offset`] ?? '00:00:00')!;
    const wanted = at.getTime() + (m[1] ? -1 : 1) * (+m[2] * 3600 + +m[3] * 60 + +m[4]) * 1000;
    if (side === 'after' ? now < wanted : now > wanted) return false;
  }
  return true;
}
const dates = (step: number) => Array.from({ length: Math.ceil(365 / step) }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i * step)).toISOString().slice(0, 10))
  .concat('2026-03-08', '2026-03-29', '2026-04-05', '2026-10-04', '2026-10-25', '2026-11-01', '2026-06-21', '2026-12-21');   // the clocks change, the solstices

test('the YAML and the try-out agree all year, in every zone, past daylight saving and the polar day and night', () => {
  const periods = [['sunset', '17:00'], ['sunset', '23:00'], ['06:00', 'sunrise'], ['22:00', 'sunrise'], ['sunset', 'sunrise'], ['sunrise', 'sunset'], ['sunrise', '08:00'], ['17:00', 'sunset']];
  const wrong: string[] = [];
  let checked = 0;
  for (const name of Object.keys(PLACES) as (keyof typeof PLACES)[]) {
    const [lat, lon, tz] = PLACES[name], place = sunSite({ latitude: lat, longitude: lon }, tz)!;
    const rules = periods.map(([a, b]) => parse(automationYaml(resolve(name, draft([{ between: [a, b] }])).r), { version: '1.1' })[0].conditions[0]);
    for (const date of dates(9)) {
      const day = sunDay(place, date);
      for (let minute = 7; minute < 1440; minute += 43) {
        const now = zonedTime(date, minute, place.tz), t = Date.parse(`${date}T00:00:00Z`) / 1000 + minute * 60;
        // a clock the zone skips has no instant, and the minute of the event itself is the rounding's
        if (zoneOffset(now, place.tz) !== zoneOffset(now - 3600000, place.tz) || [day.sunrise, day.sunset].some((e) => Math.abs(e - minute * 60) <= 60)) continue;
        rules.forEach((c, i) => {
          checked++;
          if (checkCondition(c, { t, states: new Map(), ...day }).ok !== asHomeAssistant(c, now, place)) wrong.push(`${name} ${date} ${minute} ${periods[i]}`);
        });
      }
    }
  }
  expect(wrong.slice(0, 10)).toEqual([]);
  expect(checked).toBeGreaterThan(50_000);
});

test('sunset to 17:00 in Stockholm: holds on a winter afternoon only, never in summer', () => {
  const { r } = resolve('stockholm', draft([{ between: ['sunset', '17:00'] }]));
  const place = sunSite({ latitude: 59.33, longitude: 18.07 }, 'Europe/Stockholm')!;
  const holds = (date: string, hhmm: string) => checkCondition(r.automation.conditions[0], { t: Date.parse(`${date}T${hhmm}:00Z`) / 1000, states: new Map(), ...sunDay(place, date) }).ok;
  expect(holds('2026-12-21', '16:00')).toBe(true);
  for (const at of ['02:00', '12:00', '18:00', '23:00']) expect(holds('2026-12-21', at)).toBe(false);
  for (const at of ['02:00', '12:00', '16:00', '23:00']) expect(holds('2026-06-21', at)).toBe(false);
});

test('daylight saving moves the sunset on the clock, not the meaning', () => {
  const place = sunSite({ latitude: 59.33, longitude: 18.07 }, 'Europe/Stockholm')!;
  const before = sunDay(place, '2026-10-24').sunset, after = sunDay(place, '2026-10-25').sunset;
  expect((before - after) / 60).toBeGreaterThan(55);
  expect(sunHhmm(before).slice(0, 2)).toBe('17');
  expect(sunHhmm(after).slice(0, 2)).toBe('16');
});

test('a sun trigger with an offset fires at the date\'s own sunset, past midnight too', () => {
  const { r } = resolve('stockholm', draft([], { sun: 'sunset', offset: '-30m' }));
  const place = sunSite({ latitude: 59.33, longitude: 18.07 }, 'Europe/Stockholm')!;
  const sunFor = (date: string) => sunDay(place, date);
  const calls = (auto: any, start: string, until: string) => simulate(auto, { start, until }, { sunFor }).steps.filter((s) => s.kind === 'call').map((s) => s.at);
  for (const date of ['2026-12-21', '2026-06-21']) {
    const day = sunFor(date);
    expect(calls(r.automation, `${date}T00:00`, `${date}T23:59`)).toEqual([`${date}T${sunHhmm(day.sunset - 1800)}:00`]);
  }
  // two days, each with its own sunset
  expect(calls(r.automation, '2026-03-28T00:00', '2026-03-29T23:59').map((x) => x.slice(11, 16)))
    .toEqual([sunHhmm(sunFor('2026-03-28').sunset - 1800), sunHhmm(sunFor('2026-03-29').sunset - 1800)]);
  // sunset + 6 h lands on the next day
  const late = resolve('stockholm', draft([], { sun: 'sunset', offset: '6h' })).r.automation;
  expect(calls(late, '2026-06-22T00:00', '2026-06-22T12:00')).toEqual([`2026-06-22T${sunHhmm(sunFor('2026-06-21').sunset + 6 * 3600 - 86400)}:00`]);
});

test('where the sun does not set, a sun trigger does not fire and nothing after sunset holds', () => {
  const { r, ix } = resolve('tromso', draft([{ between: ['sunset', 'sunrise'] }], { sun: 'sunset' }));
  expect(codes(r).filter((c) => c === 'sun-missing').length).toBeGreaterThan(1);
  const day = sunDay(sunSite({ latitude: 69.65, longitude: 18.96 }, 'Europe/Oslo')!, '2026-06-21');
  expect(Number.isNaN(day.sunset)).toBe(true);
  expect(simulate(r.automation, { start: '2026-06-21T00:00', sun: { sunrise: 'none', sunset: 'none' } }).calls).toBe(0);
  const input = scenario(r.automation, { date: '2026-06-21', minutes: 1200, sunrise: 'none', sunset: 'none', home: true, lux: 5, trigger: 0 });
  expect(timeline(simulate(r.automation, input), input, r, draft([{ between: ['sunset', 'sunrise'] }], { sun: 'sunset' }), (e) => e, (x) => ix.things.get(x)?.name ?? x)).toEqual([]);
  expect(checkCondition({ condition: 'sun', after: 'sunset' }, { t: 0, states: new Map(), ...day }).why).toBe('there is no sunset that day');
});

test('a sun start that never gets past a condition is still reported where some days have no sunset', () => {
  const { r } = resolve('tromso', draft([{ between: ['10:00', '10:05'] }, { between: ['11:00', '11:05'] }], { sun: 'sunset' }));
  expect(codes(r)).toContain('never');
});

test('"after sunset, before sunrise" in one sun condition means either, as in Home Assistant', () => {
  const at = (h: number) => checkCondition({ condition: 'sun', after: 'sunset', before: 'sunrise' }, { t: h * 3600, states: new Map(), sunrise: 6 * 3600, sunset: 18 * 3600 }).ok;
  expect([at(3), at(12), at(20)]).toEqual([true, false, true]);
});

test('the scenario evaluator uses the date\'s sun', () => {
  const rule = { id: 'r', title: 'r', source: 'draft' as const, config: { triggers: [{ trigger: 'sun', event: 'sunset' }], actions: [{ action: 'light.turn_on', target: { entity_id: 'light.a' } }] } };
  const place = sunSite({ latitude: 59.33, longitude: 18.07 }, 'Europe/Stockholm')!;
  const report = runScenario({ name: 's', title: 's', start: '00:00', until: '23:59', states: {}, timeline: [], expect: [], source: 'file' }, [rule], { date: '2026-06-21', sunFor: (d) => sunDay(place, d) });
  expect(report.steps.find((s) => s.kind === 'call')!.at.slice(11, 16)).toBe(sunHhmm(sunDay(place, '2026-06-21').sunset));
});

test('the year of sun is kept per place', () => {
  const place = sunSite({ latitude: 59.33, longitude: 18.07 }, 'Europe/Stockholm')!;
  expect(yearSun(place)).toBe(yearSun({ ...place }));
  expect(betweenCondition('sunset', '17:00', yearSun(place))!.condition).toBe('and');
});

test('MCP: the scenarios run read-only, by name only', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-scenario-')));
  try {
    copyFileSync(join(import.meta.dir, 'fixtures/automation-try/house.yaml'), join(dir, 'house.yaml'));
    const call = (args: Record<string, unknown>) => runJob({ tool: 'automation', args, root: dir, write: false } as any);
    const run = await call({ action: 'scenario', name: 'arrival', date: '2026-06-21' }) as any;
    expect(run.isError).toBeFalsy();
    expect(JSON.parse(run.content[0].text)).toMatchObject({ simulated: true, reports: [{ name: 'arrival', date: '2026-06-21' }] });
    expect((await call({ action: 'scenario', name: '../house.yaml' }) as any).isError).toBe(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
