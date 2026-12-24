import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { modelIndex, resolveDraft } from '../src/core/automation-draft.ts';
import { simulate } from '../src/core/automation-sim.ts';
import { sha256Hex } from '../src/core/sha256.ts';
import { createHash } from 'node:crypto';
import { catalogue, choices, emptyDraft, examples, pick, scenario, slug, timeline, type Situation } from '../src/app/automation-try.ts';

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
