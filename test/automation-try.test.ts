import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { modelIndex, resolveDraft } from '../src/core/automation-draft.ts';
import { simulate } from '../src/core/automation-sim.ts';
import { sha256Hex } from '../src/core/sha256.ts';
import { createHash } from 'node:crypto';
import { catalogue, choices, compare, emptyDraft, examples, keepNames, pick, problemText, scenario, sentence, slug, startFrom, timeline, unlinked, whyNot, type Situation } from '../src/app/automation-try.ts';

const raw = parse(readFileSync(join(import.meta.dir, 'fixtures/automation-try/house.yaml'), 'utf8'));
const house = normalize(raw);
const ix = modelIndex(house, raw), cat = catalogue(ix);
const words = (id: string) => cat.get(id) ?? id;
const when: Situation = { date: '2026-01-10', minutes: 20 * 60, sunrise: '08:40', sunset: '15:40', home: true, lux: 5, trigger: 0 };

test('places are named in words, never ids, and two lamps of one name are told apart', () => {
  for (const [, label] of cat) expect(label).not.toMatch(/\.walls|:motion:|\//);
  const lamps = choices(ix, cat, 'target').map((e) => e.label);
  expect(lamps).toContain('Ceiling lamp (Hall)');
  expect(lamps).toContain('Ceiling lamp (Kitchen)');
  expect(lamps).not.toContain('Spare lamp (Hall)');      // no entity: nothing to switch
});

test('a name that fits several is asked about; a room name is taken', () => {
  expect(pick(ix, cat, 'motion', 'hall')).toEqual({ id: 'ground/hall' });
  const asked = pick(ix, cat, 'target', 'Ceiling lamp');
  expect('ask' in asked && asked.ask.length).toBe(2);
  expect('none' in pick(ix, cat, 'target', 'Sauna')).toBe(true);
  expect(slug('Rörelse i hallen!')).toBe('rorelse-i-hallen');
});

function run(draft: ReturnType<typeof emptyDraft>, s: Situation = when) {
  const r = resolveDraft(house, raw, draft, ix);
  expect(r.problems.filter((p) => p.severity === 'error')).toEqual([]);
  const input = scenario(r.automation, s);
  return timeline(simulate(r.automation, input, { names: r.names }), input, r, draft, (e) => e, words);
}

test('the ready-made motion start turns the hall lamp on and off again after five minutes', () => {
  const start = examples(ix, cat)[0]!.draft;
  const calls = run(start).filter((l) => l.kind === 'call');
  expect(calls.map((l) => [l.at.slice(11, 16), l.switches[0]!.entity, l.switches[0]!.on])).toEqual([
    ['20:00', 'light.made_up_hall', true], ['20:05', 'light.made_up_hall', false]]);
});

test('a condition that does not hold is said in words; a sun start uses its own time', () => {
  const dark = { ...emptyDraft(), name: 'a', trigger: [{ motion: 'ground/hall' }], conditions: [{ dark: 'ground/hall', below: 30 }], actions: [{ turn_on: 'ground/hall' }] };
  const blocked = run(dark, { ...when, lux: 100 }).find((l) => l.kind === 'blocked')!;
  expect(blocked.text).toContain('Hall is darker than 30 lx');
  const sun = { ...emptyDraft(), name: 'b', trigger: [{ sun: 'sunset' }], conditions: [{ someone_home: true }], actions: [{ turn_on: 'ground/kitchen' }] };
  expect(run(sun).find((l) => l.kind === 'call')!.at.slice(11, 16)).toBe('15:40');
});

test('the review hash is what node:crypto gave', () => {
  for (const s of ['', 'a', 'å'.repeat(200)]) expect(sha256Hex(s)).toBe(createHash('sha256').update(s).digest('hex'));
});

// ---- #286: the sentence, the reasons, what can never happen, and the comparison with the rule

const hallMotion = () => ({ ...emptyDraft(), name: 'hall', title: 'Hall', trigger: [{ motion: 'ground/hall' }] as any[], conditions: [{ between: ['sunset', '23:00'] }, { dark: 'ground/hall', below: 30 }] as any[], actions: [{ turn_on: 'ground/hall', brightness: 60, for: '5m' }] as any[] });

test('one sentence says what the draft does, with a gap where nothing is chosen', () => {
  expect(sentence(hallMotion(), ix, words)).toBe('When there is motion in Hall, and only if it is between sunset and 23:00 and Hall is darker than 30 lx: turn on the lamps in Hall at 60%, and off again after 5 minutes. If it happens again while waiting, the wait starts over.');
  expect(sentence(emptyDraft(), ix, words)).toBe('When there is motion in …: turn on ….');
  const door = choices(ix, cat, 'contact').find((e) => e.label === 'Front door')!.id;
  expect(sentence({ ...emptyDraft(), trigger: [{ opened: door, for: '90s' }, { sun: 'sunset', offset: '-30m' }, { time: '07:00' }], actions: [{ toggle: 'hall_lamp' }] }, ix, words))
    .toBe('When Front door has been open for 1 minute 30 seconds, it is 30 minutes before sunset or the clock says 07:00: switch Ceiling lamp (Hall) the other way.');
});

test('what cannot be chosen says why', () => {
  expect(pick(ix, cat, 'target', 'Spare lamp')).toEqual({ no: 'Spare lamp is not linked to Home Assistant. Link it under Properties first.' });
  expect(pick(ix, cat, 'target', 'Light sensor')).toEqual({ no: 'Light sensor cannot be turned on or off by a draft. Lights, switches, fans and media players can.' });
  expect(pick(ix, cat, 'motion', 'Kitchen')).toEqual({ no: 'Kitchen has no motion sensor linked to Home Assistant.' });
  expect(whyNot(ix, cat, 'motion', 'hall_lamp')).toBe('Ceiling lamp (Hall) does not sense motion.');
  expect(whyNot(ix, cat, 'target', 'hall_lamp')).toBeNull();
  expect(unlinked(ix, cat, 'target').map((e) => e.label)).toEqual(['Spare lamp']);
});

test('a draft starts from a thing or room; an unlinked one gives the reason', () => {
  expect(startFrom(ix, cat, 'hall_lamp')).toMatchObject({ draft: { trigger: [{ motion: 'ground/hall' }], actions: [{ turn_on: 'hall_lamp' }] } });
  expect(startFrom(ix, cat, 'kitchen_a')).toMatchObject({ draft: { trigger: [{ motion: '' }], actions: [{ turn_on: 'kitchen_a' }] } });
  expect(startFrom(ix, cat, 'ground/hall')).toMatchObject({ draft: { trigger: [{ motion: 'ground/hall' }], actions: [{ turn_on: 'ground/hall', for: '5m' }] } });
  expect(startFrom(ix, cat, 'spare')).toEqual({ why: 'Spare lamp is not linked to Home Assistant. Link it under Properties first.' });
});

test('a target removed from the house is named in the row it belongs to', () => {
  const d = { ...hallMotion(), actions: [{ turn_on: 'kitchen_a' }] };
  keepNames(d, ix, cat);
  const less = structuredClone(raw);
  less.floors[0].lamps.splice(0, 1);
  const now = normalize(less), ix2 = modelIndex(now, less), r = resolveDraft(now, less, d, ix2);
  keepNames(d, ix2, catalogue(ix2));                     // the name survives a redraw
  expect(r.ok).toBe(false);
  expect(r.problems).toEqual([expect.objectContaining({ code: 'removed', at: 'actions[0]', ref: 'kitchen_a' })]);
  expect(problemText(r.problems[0]!, d.names!.kitchen_a!)).toBe('Ceiling lamp is no longer in the house.');
});

test('a rule that can never act is said where it stands; one that works part of the year is not', () => {
  const never = (d: any) => resolveDraft(house, raw, { ...hallMotion(), ...d }, ix).problems.filter((p) => p.code === 'never').map((p) => p.at);
  expect(never({})).toEqual([]);
  expect(never({ conditions: [{ someone_home: true }, { nobody_home: true }] })).toEqual(['conditions[1]']);
  expect(never({ conditions: [{ between: ['08:00', '09:00'] }, { between: ['20:00', '21:00'] }] })).toEqual(['conditions[1]']);
  expect(never({ trigger: [{ time: '12:00' }, { motion: 'ground/hall' }], conditions: [{ between: ['sunset', 'sunrise'] }] })).toEqual(['trigger[0]']);
  expect(never({ trigger: [{ time: '07:00' }], conditions: [{ between: ['sunset', 'sunrise'] }] })).toEqual([]);      // winter
  expect(never({ trigger: [{ sun: 'sunset' }], conditions: [{ between: ['sunset', 'sunrise'] }] })).toEqual([]);
});

test('the try-out is compared with the generated rule, action by action', () => {
  const d = hallMotion(), r = resolveDraft(house, raw, d, ix);
  const go = (lux: number) => { const input = scenario(r.automation, { ...when, lux }); return timeline(simulate(r.automation, input, { names: r.names }), input, r, d, (e) => e, words); };
  expect(compare(r, go(5), (e) => e)).toEqual([
    { rule: 'Turn on light.made_up_hall at 60%', at: '20:00', same: true }, { rule: 'Wait 5 minutes', at: '20:00', same: true }, { rule: 'Turn off light.made_up_hall', at: '20:05', same: true }]);
  expect(compare(r, go(500), (e) => e).every((x) => x.at === null && !x.same)).toBe(true);
  const other = go(5).map((l) => ({ ...l, switches: l.switches.map((s) => ({ ...s, entity: 'light.other' })) }));
  expect(compare(r, other, (e) => e).map((x) => x.same)).toEqual([false, true, false]);
});
