// The kitchen garden (#1017): the crop records, the year of each vegetable bed, succession, rotation, frost, what can be sown on a
// day, the same times as tasks, and the command line.
import { describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGarden } from '../src/cli/garden.ts';
import { gardenCalendar } from '../src/core/garden-calendar.ts';
import { cropSteps } from '../src/core/garden-crops.ts';
import type { Journal } from '../src/core/garden-journal.ts';
import { isCrop, kitchenPlan, sowAgain, sowNow } from '../src/core/garden-kitchen.ts';
import { parseThird, ROTATION_GROUPS } from '../src/core/garden-plants.ts';
import { entriesFor, findTask, gardenTasks } from '../src/core/garden-tasks.ts';
import { loadHouse } from '../src/core/index.ts';
import { loadPlants } from '../src/io/garden-plants-load.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/garden/kitchen.yaml'), text = readFileSync(FIXTURE, 'utf8');
const house = loadHouse(text).house, plants = loadPlants();
/** The fixture with another list in its north bed. */
const north = (rows: string) => loadHouse(text.replace(/( {8}- \{plant: pisum-sativum[\s\S]*?planted: 2027\}\n)/, rows.split('\n').map((r) => `        - ${r}\n`).join(''))).house;
const bed = (id: string, year = 2027, h = house) => kitchenPlan(h, plants, year).beds.find((b) => b.bed === id)!;
const crop = (id: string, plant: string, year = 2027, h = house) => bed(id, year, h).crops.find((c) => c.plant === plant)!;

describe('the crop records', () => {
  const crops = plants.filter((p) => p.cultivation?.frost);
  test('all 31 are there, with times, frost tolerance and distance, and say what is guessed', () => {
    expect(crops.length).toBe(31);
    for (const p of crops) {
      const c = p.cultivation!, tasks = cropSteps(p).map((s) => s.task);
      expect([p.id, isCrop(p), tasks.includes('harvest'), tasks.some((t) => t !== 'harvest')]).toEqual([p.id, true, true, true]);
      expect(c.spacing, p.id).toBeGreaterThan(0);
      expect(p.guessed?.length, p.id).toBeGreaterThan(0);
      if (c.sow_indoors) expect(c.plant_out, p.id).toBeDefined();
      if (c.sow_outdoors) expect([p.id, typeof c.soil_temp]).toEqual([p.id, 'number']);
      if (c.yearly) expect([p.id, typeof c.days_to_harvest]).toEqual([p.id, 'number']);
    }
    for (const g of ROTATION_GROUPS) expect(crops.some((p) => p.cultivation!.rotation === g), g).toBe(true);
  });
  test('no tender crop but the potato goes out before late May', () => {
    for (const p of crops) if (p.cultivation!.frost === 'tender' && p.id !== 'solanum-tuberosum')
      for (const w of [...(p.cultivation!.sow_outdoors ?? []), ...(p.cultivation!.plant_out ?? [])]) expect(w[0], p.id).toBeGreaterThanOrEqual(parseThird('may-3')!);
  });
  test('only garlic is harvested the year after', () => {
    expect(crops.filter((p) => cropSteps(p).some((s) => s.later)).map((p) => p.id)).toEqual(['allium-sativum']);
  });
});

describe('the year of a bed', () => {
  test('only beds with a crop, in the file\'s order; what the library lacks is said', () => {
    const p = kitchenPlan(house, plants, 2027);
    expect(p.beds.map((b) => b.bed)).toEqual(['north', 'south', 'herbs', 'berries']);
    expect(p.beds[2]!.unknown).toEqual(['mystery-herb']);
    expect([p.zone, p.reference_zone]).toEqual([4, 3]);
    expect(p.cautions[0]).toContain('zone 4');
    expect(kitchenPlan({ ...house, site: { ...house.site, climate: { zone: 3 } } } as any, plants, 2027).cautions[0]).not.toContain('This garden');
  });
  test('a yearly crop is in its own year only; days come from the record\'s thirds', () => {
    expect([2024, 2025, 2026, 2027, 2028].map((y) => bed('north', y).crops.map((c) => c.plant))).toEqual([['pisum-sativum'], ['brassica-oleracea-capitata'], ['daucus-carota'], ['solanum-tuberosum'], []]);
    expect(crop('north', 'brassica-oleracea-capitata', 2025).steps.map((s) => [s.task, s.windows])).toEqual([
      ['sow-indoors', [{ from: '2025-03-21', to: '2025-04-30' }]], ['plant-out', [{ from: '2025-05-11', to: '2025-06-10' }]], ['harvest', [{ from: '2025-08-01', to: '2025-10-31' }]]]);
  });
  test('without a year it is sown there every year', () => {
    for (const y of [2025, 2030]) expect(crop('herbs', 'anethum-graveolens', y).steps[0]!.windows[0]!.from).toBe(`${y}-04-21`);
  });
  test('garlic: planted one autumn, harvested the next summer', () => {
    const steps = (y: number) => crop('south', 'allium-sativum', y)?.steps.map((s) => [s.task, s.windows[0]!.from]);
    expect([steps(2026), steps(2027), steps(2028)]).toEqual([[['plant-out', '2026-10-01'], ['harvest', '2027-07-11']], [['harvest', '2027-07-11']], undefined] as any);
  });
  test('what stands for years: planted in its year, picked in the years after; a bush standing in the bed counts', () => {
    const tasks = (y: number) => bed('berries', y).crops.map((c) => [c.plant, c.steps.map((s) => s.task)]);
    expect(tasks(2027)).toEqual([['ribes-nigrum', ['harvest']], ['rheum-rhabarbarum', ['harvest']], ['fragaria-x-ananassa', ['plant-out']]]);
    expect(tasks(2028)[2]).toEqual(['fragaria-x-ananassa', ['harvest']]);
    expect(crop('berries', 'fragaria-x-ananassa').steps[0]!.windows).toHaveLength(2);
    expect(bed('berries').rotation).toEqual({ history: [], groups: [], warnings: [], next: null, undated: [] });
  });
  test('sown a little at a time: again until the window ends', () => {
    expect(crop('herbs', 'anethum-graveolens').steps[0]!.again).toEqual(['2027-05-12', '2027-06-02', '2027-06-23', '2027-07-14']);
    expect(crop('north', 'daucus-carota', 2026).steps[0]!.again).toEqual([]);
    expect(sowAgain({ from: '2027-05-01', to: '2027-05-15' }, 2)).toEqual(['2027-05-15']);
  });
  test('frost: a caution for what is tender, another for what goes in before the last frost', () => {
    const h = north('{plant: cucurbita-pepo, planted: 2027}');
    const steps = crop('north', 'cucurbita-pepo', 2027, h).steps;
    expect(steps.map((s) => [s.task, !!s.frost, s.instead])).toEqual([['sow-indoors', false, 'sow-outdoors'], ['sow-outdoors', true, 'sow-indoors'], ['plant-out', true, 'sow-outdoors'], ['harvest', false, null]]);
    expect(steps[1]!.frost).toContain('differs by weeks');
    expect(crop('north', 'solanum-tuberosum').steps[0]!.frost).toContain('cover');
    expect(crop('south', 'brassica-oleracea-italica').steps.every((s) => !s.frost)).toBe(true);
  });
  test('a bed of vegetables only has no gaps in flowering', () => {
    const cal = gardenCalendar(house, plants, { bed: 'north' });
    expect([cal.beds[0]!.rows.length, cal.beds[0]!.gaps, cal.beds[0]!.peaks]).toEqual([4, [], []]);
  });
});

describe('rotation', () => {
  test('four beds in the round: no warning, and the round goes on', () => {
    const r = bed('north').rotation;
    expect(r.history).toEqual([{ year: 2026, plants: ['Carrot'], groups: ['root'] }, { year: 2025, plants: ['White cabbage'], groups: ['hungry'] }, { year: 2024, plants: ['Pea'], groups: ['legume'] }]);
    expect(r.warnings).toEqual([]);
    expect(r.next).toMatchObject({ year: 2028, group: 'legume', fits: true });
    expect([2025, 2026].map((y) => bed('north', y).rotation.next!.group)).toEqual(['root', 'potato']);      // a later year's rows say nothing yet
    expect(bed('north', 2028).rotation.next).toMatchObject({ year: 2028, group: 'legume' });
  });
  test('the same group within four years is warned about, with its garlic', () => {
    const [w, ...more] = bed('south').rotation.warnings;
    expect(more).toEqual([]);
    expect(w).toMatchObject({ group: 'hungry', plants: ['Broccoli', 'Garlic'], earlier: [{ year: 2025, plants: ['Kale'] }], from_year: 2029, guessed: false });
    expect(w!.text).toContain('2025 (Kale)');
    expect(bed('south', 2026).rotation.warnings).toMatchObject([{ plants: ['Garlic'], from_year: 2029 }]);      // said when it is planted
  });
  test('in the fourth year after it is fine again', () => {
    const at = (y: number) => bed('north', 2028, north(`{plant: vicia-faba, planted: ${y}}\n{plant: pisum-sativum, planted: 2028}`)).rotation.warnings.length;
    expect([at(2024), at(2025), at(2027), at(2028)]).toEqual([0, 1, 1, 0]);
  });
  test('a warning that rests on a guessed group says so', () => {
    expect(bed('north', 2027, north('{plant: spinacia-oleracea, planted: 2026}\n{plant: raphanus-sativus, planted: 2027}')).rotation.warnings).toMatchObject([{ guessed: true }]);
  });
  test('when every group was there lately, the one longest away', () => {
    const h = north('{plant: pisum-sativum, planted: 2025}\n{plant: solanum-tuberosum, planted: 2025}\n{plant: allium-porrum, planted: 2026}\n{plant: daucus-carota, planted: 2027}');
    expect(bed('north', 2027, h).rotation.next).toMatchObject({ year: 2028, group: 'potato', fits: false });
  });
  test('without years nothing is said', () => {
    expect(bed('herbs').rotation).toMatchObject({ history: [], next: null, undated: ['Dill', 'Parsley'] });
  });
});

describe('what can be sown now', () => {
  const ids = (date: string, task: string) => sowNow(plants, date).now.filter((r) => r.task === task).map((r) => r.plant);
  test('by day, for the whole library', () => {
    expect(ids('2027-03-25', 'sow-indoors')).toEqual(expect.arrayContaining(['solanum-lycopersicum', 'allium-porrum']));
    expect(ids('2027-03-25', 'sow-outdoors')).toEqual([]);
    expect(ids('2027-05-05', 'sow-outdoors')).toEqual(expect.arrayContaining(['daucus-carota', 'pisum-sativum']));
    expect(ids('2027-05-05', 'plant-out')).not.toContain('solanum-lycopersicum');
    expect(ids('2027-06-05', 'plant-out')).toContain('solanum-lycopersicum');
    expect(ids('2027-10-15', 'plant-out')).toContain('allium-sativum');
  });
  test('in winter: nothing, and what comes first in the new year', () => {
    const l = sowNow(plants, '2026-12-30');
    expect(l.now).toEqual([]);
    expect(l.next.map((r) => [r.plant, r.from])).toEqual([['capsicum-annuum-longum', '2027-02-11'], ['allium-porrum', '2027-02-11']]);
  });
});

describe('the same times as tasks', () => {
  const list = (y: number, today: string, o: { house?: typeof house; journal?: Journal; bed?: string } = {}) => gardenTasks(o.house ?? house, { plants, from: `${y}-01-01`, to: `${y}-12-31`, today, overdueDays: 0, ...(o.journal ? { journal: o.journal } : {}), ...(o.bed ? { bed: o.bed } : {}) }).tasks;
  const refs = (y: number, today: string, b: string) => list(y, today, { bed: b }).map((t) => t.ref);
  const done = (ref: string, date: string, h = house): Journal => ({ tasks: entriesFor(findTask(h, ref, { plants, today: date })!, date), observations: [] });
  test('each crop in its year, garlic\'s harvest in the next', () => {
    expect(refs(2025, '2025-05-01', 'north')).toEqual(['sow-indoors', 'plant-out', 'harvest'].map((t) => `north/brassica-oleracea-capitata:${t}:2025`));
    expect(refs(2028, '2028-05-01', 'north')).toEqual([]);
    expect(refs(2026, '2026-05-01', 'south').filter((r) => r.includes('sativum'))).toEqual(['south/allium-sativum:plant-out:2026']);
    expect(refs(2027, '2027-05-01', 'south').filter((r) => r.includes('sativum'))).toEqual(['south/allium-sativum:harvest:2027']);
  });
  test('states, and noting it done', () => {
    const ref = 'north/solanum-tuberosum:plant-out:2027', at = (today: string, journal?: Journal) => findTask(house, ref, { plants, today, ...(journal ? { journal } : {}) })!.state;
    expect([at('2027-03-01'), at('2027-05-01'), at('2027-06-05'), at('2027-06-05', done(ref, '2027-05-10'))]).toEqual(['upcoming', 'due', 'overdue', 'done']);
    expect(findTask(house, 'north/solanum-tuberosum:harvest:2027', { plants, today: '2027-11-01' })!.state).toBe('passed');
    expect(findTask(house, ref, { plants, today: '2027-05-01' })).toMatchObject({ instruction: expect.stringContaining('9 cm deep'), notes: [{ guessed: true, source: 'B2' }] });
  });
  test('two ways to begin: one done closes the other', () => {
    const at = (journal?: Journal) => Object.fromEntries(list(2027, '2027-06-15', { bed: 'herbs', ...(journal ? { journal } : {}) }).filter((t) => t.plant === 'petroselinum-crispum').map((t) => [t.task, t.state]));
    expect(at()).toEqual({ 'sow-indoors': 'passed', 'sow-outdoors': 'passed', 'plant-out': 'passed', harvest: 'upcoming' });
    expect(at(done('herbs/petroselinum-crispum:sow-outdoors:2027', '2027-05-02'))).toEqual({ 'sow-indoors': 'not-this-year', 'sow-outdoors': 'done', 'plant-out': 'not-this-year', harvest: 'upcoming' });
    expect(at(done('herbs/petroselinum-crispum:sow-indoors:2027', '2027-04-02'))).toEqual({ 'sow-indoors': 'done', 'sow-outdoors': 'not-this-year', 'plant-out': 'passed', harvest: 'upcoming' });
  });
  test('sown in rounds is one task that says so', () => {
    expect(findTask(house, 'herbs/anethum-graveolens:sow-outdoors:2027', { plants, today: '2027-05-01' })!.notes.map((n) => n.text)).toEqual([expect.stringContaining('every 3 weeks')]);
  });
  test('from the day it is in the ground only the harvest is left', () => {
    const h = north('{plant: pisum-sativum, planted: 2027-05-04}'), at = (today: string) => list(2027, today, { house: h, bed: 'north' }).map((t) => t.task);
    expect([at('2027-04-25'), at('2027-05-10')]).toEqual([['sow-outdoors', 'harvest'], ['harvest']]);
  });
  test('the same crop in several years keeps its refs; two sowings in one year are told apart', () => {
    const h = north('{plant: lactuca-sativa, planted: 2026}\n{plant: lactuca-sativa, planted: 2027}');
    expect(list(2027, '2027-05-01', { house: h, bed: 'north' }).map((t) => t.ref)).toContain('north/lactuca-sativa:sow-outdoors:2027');
    const two = list(2027, '2027-04-01', { house: north('{plant: lactuca-sativa, planted: 2027-04-20}\n{plant: lactuca-sativa, planted: 2027-06-10}'), bed: 'north' }).map((t) => t.ref);
    expect(new Set(two).size).toBe(two.length);
    expect(two).toContain('north/lactuca-sativa@2027-06-10:sow-outdoors:2027');
  });
  test('what stands for years: no harvest in its first year, and planting only while it waits', () => {
    expect(refs(2027, '2027-05-01', 'berries').filter((r) => r.includes('fragaria') && /harvest|plant-out/.test(r))).toEqual([]);
    expect(refs(2027, '2026-12-01', 'berries')).toContain('berries/fragaria-x-ananassa:plant-out:2027');
    expect(refs(2028, '2028-05-01', 'berries')).toContain('berries/fragaria-x-ananassa:harvest:2028');
    expect(refs(2027, '2027-05-01', 'berries')).toContain('currant:harvest:2027');
    expect(findTask(house, 'berries/fragaria-x-ananassa:establish:2027', { plants, today: '2027-05-01' })!.instruction).toContain('a square metre');
  });
});

describe('the command line', () => {
  const run = async (...argv: string[]) => {
    const out: string[] = [], err: string[] = [];
    const log = spyOn(console, 'log').mockImplementation((s) => void out.push(String(s))), bad = spyOn(console, 'error').mockImplementation((s) => void err.push(String(s)));
    try { return { code: await runGarden(argv), out: out.join('\n'), err: err.join('\n') }; } finally { log.mockRestore(); bad.mockRestore(); }
  };
  test('kitchen: the plan as text and JSON, all beds or one', async () => {
    const all = await run('kitchen', FIXTURE, '--year', '2027');
    expect(all.code).toBe(0);
    for (const s of ['Kitchen garden 2027', 'zone 4', 'North bed (north)', 'Plant out: 21 Apr to 31 May', 'Careful: Broccoli and Garlic', 'Peas and beans fit here in 2028', 'again 12 May, 2 Jun', '(guessed)', 'mystery-herb', 'planted 2026-10-12']) expect(all.out).toContain(s);
    const one = JSON.parse((await run('kitchen', FIXTURE, '--year', '2027', '--bed', 'south BED', '--json')).out);
    expect([one.version, one.year, one.beds.map((b: any) => b.bed)]).toEqual([1, 2027, ['south']]);
    expect(one.beds[0].rotation.warnings[0].from_year).toBe(2029);
  });
  test('sow: a day, no house', async () => {
    const r = await run('sow', '--date', '2027-05-05');
    expect([r.code, r.out.includes('Sow outdoors\n  Broad bean (Bondböna)  until 20 May'), r.out.includes('Next, from 11 May')]).toEqual([0, true, true]);
    expect(JSON.parse((await run('sow', '--date', '2027-05-05', '--json')).out)).toMatchObject({ version: 1, date: '2027-05-05' });
    expect((await run('sow')).code).toBe(0);
  });
  test('wrong usage', async () => {
    const code = async (...a: string[]) => (await run(...a)).code;
    expect([await code('kitchen'), await code('kitchen', FIXTURE, '--year', '27'), await code('kitchen', FIXTURE, '--date', '2027-01-01'), await code('kitchen', '/nonexistent.yaml'), await code('kitchen', FIXTURE, '--bed', 'Peony bed'),
      await code('sow', FIXTURE), await code('sow', '--date', '2027-02-30'), await code('sow', '--date')]).toEqual([1, 1, 1, 2, 4, 1, 1, 1]);
    expect((await run('kitchen', '--help')).out).toContain('garden sow');
    expect((await run('--help')).out).toContain('garden kitchen');
  });
  test('tasks lists them', async () => {
    const r = await run('tasks', FIXTURE, '--year', '2027', '--today', '2027-05-05');
    expect(r.out).toContain('north/solanum-tuberosum:plant-out:2027');
  });
});
