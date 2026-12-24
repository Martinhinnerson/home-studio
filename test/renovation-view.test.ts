// #436 / #450: the DOM-free part of the renovation view, and the dev server's listing of alternative files.
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listAlternativeFiles } from '../src/app/project-files-api.ts';
import { altHouseText, hasDates, localDay, phasePlan, standingOf, timelinePhases, timelineStops, undecided } from '../src/app/renovation-logic.ts';
import type { Alternative } from '../src/core/alternatives.ts';
import type { TimelineEvent } from '../src/core/timeline.ts';

const house = (x: number) => `house: T
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {id: s, from: [0, 0], to: [8, 0], outer: true}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: w, from: [0, 6], to: [0, 0], outer: true}
      - {id: mid, from: [${x}, 0], to: [${x}, 6]}
`;
const alt = (more: Partial<Alternative> = {}): Alternative => ({ name: 'a', created: '', base: { revision: 'x', text: house(5) }, text: house(3), ...more });

test('standing: nothing is decided without a status; adopted or done is built', () => {
  expect([standingOf({}), standingOf({ status: 'proposed' }), standingOf({ status: 'approved' }), standingOf({ status: 'done' }), standingOf({ adopted: { at: '', revision: '' } })])
    .toEqual(['idea', 'proposed', 'approved', 'built', 'built']);
  expect([undecided('idea'), undecided('proposed'), undecided('approved'), undecided('scheduled')]).toEqual([true, true, false, false]);
});

test('the existing and proposed pair, and a conflict', () => {
  const r = phasePlan(house(5), alt());
  expect('renovation' in r && r.renovation.demolish.walls.length === 1 && r.renovation.added.walls.length === 1).toBe(true);
  expect('conflicts' in phasePlan(house(4), alt())).toBe(true);
  expect('error' in phasePlan(house(5), alt({ text: undefined, ops: [{ op: 'nonsense' }] }))).toBe(true);
  expect(altHouseText(alt({ text: undefined }))).toBe(house(5));
});

test('phases: only alternatives with a status, a broken one named', () => {
  const r = timelinePhases([alt(), alt({ name: 'b', status: 'proposed', planned: 2031 as never }), alt({ name: 'c', status: 'approved', text: undefined, ops: [{ op: 'nonsense' }] })]);
  expect(r.phases.map((p) => [p.name, p.planned])).toEqual([['b', '2031']]);
  expect(r.broken).toEqual(['c']);
});

test('dates in the house file', () => {
  expect(hasDates({ floors: [] })).toBe(false);
  expect(hasDates({ timeline: { built: 1970 } })).toBe(true);
  expect(hasDates({ floors: [{ lamps: [{ installs: [{ entity: 'light.a' }] }] }] })).toBe(true);
});

test('scrubber stops: by the end of each period, undated left out, today marked', () => {
  const events = ['2031', '2031-06', null, '1970', '1970'].map((date) => ({ date }) as TimelineEvent);
  expect(timelineStops(events, '2026-02-03').map((s) => (s.today ? 'today' : s.date))).toEqual(['1970', 'today', '2031-06', '2031']);
  expect(localDay(new Date(2026, 1, 3))).toBe('2026-02-03');
});

test('alternative files of a loose house, as paths below its folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'reno-'));
  try {
    writeFileSync(join(dir, 'house.yaml'), house(5));
    expect(listAlternativeFiles(dir)).toEqual([]);
    mkdirSync(join(dir, 'house.alts'));
    writeFileSync(join(dir, 'house.alts', 'b.yaml'), '');
    writeFileSync(join(dir, 'house.alts', 'notes.txt'), '');
    expect(listAlternativeFiles(dir)).toEqual(['house.alts/b.yaml']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
