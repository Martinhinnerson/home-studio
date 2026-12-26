// A study's assumptions (#756) come from the core in English: each must fit a text the editor can translate, and the
// text with its numbers put back must be the core's own sentence.
import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AUDIO_ASSUMPTIONS } from '../src/core/audio.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { loadHouse } from '../src/core/index.ts';
import { heatLoss } from '../src/core/heatloss.ts';
import { radioCoverage } from '../src/core/radio.ts';
import { houseRunoff } from '../src/geom/runoff-barriers.ts';
import { fitting, said } from '../src/app/study-words.ts';
import { t } from '../src/app/i18n.ts';

const house = (path: string) => loadHouse(readFileSync(join(import.meta.dir, 'fixtures', path), 'utf8'), { lenient: true }).house;
const fits = (list: string[]) => {
  expect(list.length).toBeGreaterThan(0);
  for (const s of list) { const f = fitting(s); expect([s, !!f]).toEqual([s, true]); expect(t(f!.text, f!.vars)).toBe(s); }
};
afterEach(() => setDisplayUnits('m'));

test('rain runoff and sound, in metres and in feet', () => {
  for (const units of ['m', 'ft-in'] as const) {
    setDisplayUnits(units);
    const r = houseRunoff(house('terrain/runoff.yaml'), 1);
    fits([...r.assumptions, ...r.doors.filter((d) => d.atRisk).map((d) => d.reason)]);
    fits(AUDIO_ASSUMPTIONS);
  }
});

test('heat loss and radio reach, in metres and in feet', () => {
  const cold = readFileSync(join(import.meta.dir, 'fixtures/heatloss/house.yaml'), 'utf8');
  // also a layer of an unknown material and a construction that is not there
  const odd = loadHouse(cold.replace('u: 0.5}', 'construction: straw_bale}').replace('name: Insulation, thickness: 0.17, material: mineral_wool', 'name: Mystery, thickness: 0.17, material: zzz'), { lenient: true }).house;
  for (const units of ['m', 'ft-in'] as const) {
    setDisplayUnits(units);
    const list = [...heatLoss(house('heatloss/house.yaml')).assumed, ...heatLoss(odd).assumed];
    expect(list.some((s) => s.includes('zzz'))).toBe(true);
    expect(list.some((s) => s.includes('straw_bale'))).toBe(true);
    fits(list);
    fits(radioCoverage(house('radio/house.yaml')).assumptions);
    fits(radioCoverage(house('heatloss/house.yaml')).assumptions);
  }
});

test('a sentence is shown with a capital, a length in the units chosen, and an unknown one as it is', () => {
  expect(said('in a basin where water pools')).toBe('In a basin where water pools');
  setDisplayUnits('ft-in');
  expect(said(AUDIO_ASSUMPTIONS[4]!)).toMatch(/taller than 3'/);
  expect(said(AUDIO_ASSUMPTIONS[2]!)).toContain('343 m/s');
  expect(said('something new')).toBe('Something new');
});
