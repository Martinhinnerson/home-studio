// Whether a generated automation (#286) can ever act: its conditions are tried at every five minutes of the day, for
// days through the year (the house's own when it has a position), with someone and nobody home and in the dark. Only what fails at all of them is
// reported, so a rule that works some part of the year is not. Pure; the conditions are the simulator's own.
import { clock, seconds } from './automation-draft.ts';
import { checkCondition } from './automation-sim.ts';
import type { SunDay } from './sun-day.ts';

/** Hours of sunrise and sunset, from long days to short ones, early and late in the time zone. */
const DAYS: [number, number][] = [2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((rise) => [-1, 0, 1].map((late): [number, number] => [rise * 3600, (24 - rise + late) * 3600 - 1]));
const MIDNIGHT = Date.parse('2026-06-01T00:00:00Z') / 1000;
const flat = (c: any): any[] => (c?.conditions ? c.conditions.flatMap(flat) : [c]);

/** The places (`trigger[i]`, or the last `conditions[i]` when no trigger can) that never lead to anything. */
export function neverActs(rule: { triggers: any[]; conditions: any[] }, year?: SunDay[]): string[] {
  const days = year?.map((d): [number, number] => [d.sunrise, d.sunset]) ?? DAYS;
  const { triggers, conditions } = rule;
  if (!conditions.length || !triggers.length) return [];
  const dark: [string, string][] = conditions.flatMap(flat).filter((c) => c.condition === 'numeric_state' && c.entity_id !== 'zone.home').flatMap((c) => [c.entity_id].flat().map((e: string): [string, string] => [e, '0']));
  const homes = ['1', '0'].map((n) => new Map([['zone.home', n], ...dark]));
  const holds = (at: (rise: number, set: number) => number[]) => days.some(([sunrise, sunset]) => at(sunrise, sunset).filter(Number.isFinite).some((s) => homes.some((states) =>
    conditions.every((c) => checkCondition(c, { t: MIDNIGHT + s, states, sunrise, sunset }).ok))));
  const anyTime = Array.from({ length: 288 }, (_, i) => i * 300);
  let always: boolean | undefined;                       // the same for every trigger without a time of its own
  const can = triggers.map((t) => {
    if (t.trigger === 'time') return holds(() => [clock(t.at)]);
    if (t.trigger === 'sun') return holds((rise, set) => [(t.event === 'sunrise' ? rise : set) + (t.offset ? seconds(t.offset) : 0)]);
    return always ??= holds(() => anyTime);
  });
  if (can.every((x) => !x) && !(always ?? holds(() => anyTime))) return [`conditions[${conditions.length - 1}]`];
  return can.flatMap((x, i) => (x ? [] : [`trigger[${i}]`]));
}
