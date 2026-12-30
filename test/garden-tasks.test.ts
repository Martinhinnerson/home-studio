// The maintenance calendar and the garden journal (#1016): tasks from the shipped plants for a made-up garden, windows over
// the new year, intervals, the age rules, done and skipped, unknown plants, the private sidecar, and the command line.
import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runArchive } from '../src/cli/archive.ts';
import { runGarden } from '../src/cli/garden.ts';
import { runProject } from '../src/cli/project.ts';
import { addToJournal, isDay, parseJournal, type Journal } from '../src/core/garden-journal.ts';
import { byMonth, byWeek, entriesFor, findTask, gardenTasks, periodWindow, weekGroup, type TaskOptions } from '../src/core/garden-tasks.ts';
import type { PlantedThing } from '../src/core/garden-planted.ts';
import { parsePlant, parseThird, type Plant } from '../src/core/garden-plants.ts';
import { loadHouse } from '../src/core/index.ts';
import { unpackArchive } from '../src/io/archive.ts';
import { journalPath } from '../src/io/garden-journal.ts';
import { loadPlants } from '../src/io/garden-plants-load.ts';
import { isPrivateName } from '../src/io/project-deps.ts';
import { openProject } from '../src/io/project.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/garden/house.yaml');
const house = loadHouse(readFileSync(FIXTURE, 'utf8')).house, plants = loadPlants();
const year = (y: number, today: string, o: Partial<TaskOptions> = {}) => gardenTasks(house, { plants, from: `${y}-01-01`, to: `${y}-12-31`, today, overdueDays: 0, ...o });
const task = (ref: string, today: string, journal?: Journal) => findTask(house, ref, { plants, today, ...(journal ? { journal } : {}) });
const done = (...tasks: Journal['tasks']): Journal => ({ tasks, observations: [] });
const thing = (o: Partial<PlantedThing>): PlantedThing => ({ uid: 'x', src: 's', kind: 'bush', name: 'x', bed: null, plant: 'test-plant', cultivar: null, planted: null, count: 1, at: [0, 0], ...o });
/** A plant made for one test. */
const made = (rows: string): Plant => {
  const r = parsePlant(`format: home-studio-plant/1
id: test-plant
names: {scientific: Planta testis, sv: Testväxt, en: Test plant}
type: perennial
size: {height: 1, spread: 1}
evergreen: false
hardiness: {class: A}
sun: [sun]
soil: {types: [any]}
moisture: [medium]
drawn: {as: bed}
sources: [{name: A test}]
${rows}`);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.plant;
};

describe('tasks from the shipped plants', () => {
  test('every care row and pruning time of every shipped plant becomes a task, and every task has a time', () => {
    for (const plant of plants) {
      const { tasks } = year(2025, '2025-06-01', { things: [thing({ plant: plant.id })] });
      const kinds = new Set(tasks.map((t) => t.task));
      expect([plant.id, kinds.has('prune')]).toEqual([plant.id, !!plant.pruning.prefer]);
      for (const c of plant.care) if (c.task !== 'plant' && !(kinds.has('prune') && ['cut-back', 'deadhead'].includes(c.task))) expect([plant.id, c.task, kinds.has(c.task)]).toEqual([plant.id, c.task, true]);
      for (const t of tasks) { expect(isDay(t.from) && isDay(t.to) && t.from <= t.to).toBe(true); expect(t.windows.length).toBeGreaterThan(0); }
      expect(new Set(tasks.map((t) => t.ref)).size).toBe(tasks.length);
    }
  });
  test('pruning has its time, the time to avoid with the reason, how much and how', () => {
    expect(task('lilac-old:prune:2025', '2025-06-20')).toMatchObject({
      state: 'due', from: '2025-06-11', to: '2025-07-10', avoid_now: false, certainty: 'unmarked',
      avoid: [{ from: '2024-08-01', to: '2025-05-20' }, { from: '2025-08-01', to: '2026-05-20' }],
      avoid_reason: expect.stringContaining("last year's wood"), amount: expect.stringContaining('oldest stems'), how: expect.stringContaining('after flowering'),
    });
    expect(task('lilac-old:prune:2025', '2025-08-10')).toMatchObject({ state: 'overdue', avoid_now: true });
  });
  test('a task built on a guessed field says which', () => {
    expect(task('cherry:prune:2025', '2025-06-01')).toMatchObject({ certainty: 'guessed', guessed: ['pruning.amount'] });
    expect(task('cherry:water:2025', '2025-06-01')).toMatchObject({ certainty: 'guessed', guessed: ['care'] });
  });
  test('the same task on the same plant in a bed is one line; a bed list is counted', () => {
    const l = year(2025, '2025-04-20');
    expect(l.tasks.filter((t) => t.plant === 'rosa-floribunda' && t.task === 'prune')).toMatchObject([{ ref: 'rose-bed/rosa-floribunda:prune:2025', count: 3, bed: { name: 'Rose bed' } }]);
    expect(l.tasks.find((t) => t.ref === 'round/hosta:fertilise:2025')).toMatchObject({ count: 5, cultivars: ['Francee', 'Big Daddy'] });
    expect(new Set(l.tasks.map((t) => t.ref)).size).toBe(l.tasks.length);
  });
  test('a second round is a task of its own; two times that are equally good are one', () => {
    const refs = year(2025, '2025-01-01').tasks.map((t) => t.ref);
    expect(refs).toContain('privet:prune:2025.2');
    expect(refs).not.toContain('thuja:prune:2025.2');
    expect(task('thuja:prune:2025', '2025-06-15')).toMatchObject({ state: 'upcoming', from: '2025-08-01', guessed: expect.arrayContaining(['rule A1']) });
    expect(task('thuja:prune:2025', '2025-10-01')!.state).toBe('overdue');
  });
  test('a care row that says what pruning says is not a second task', () => {
    const mint = year(2025, '2025-01-01').tasks.filter((t) => t.plant === 'nepeta-x-faassenii');
    expect(mint.some((t) => t.task === 'cut-back')).toBe(false);
    expect(mint.find((t) => t.ref.endsWith(':prune:2025.2'))!.instruction).toContain('flowers again');
  });
  test('what stands there is not to be planted; what is planned is', () => {
    const plant = (planted: string | null, today: string) => year(2025, today, { things: [thing({ plant: 'paeonia-lactiflora', planted })] }).tasks.some((t) => t.task === 'plant');
    expect([plant(null, '2025-03-01'), plant('2020', '2025-03-01'), plant('2025-09-10', '2025-03-01'), plant('2025-09-10', '2025-09-10')]).toEqual([false, false, true, false]);
  });
  test('unknown plants, plants not said, the zone', () => {
    const l = year(2025, '2025-06-01');
    expect(l.unknown).toEqual([{ plant: 'acer-incognitum', things: [{ uid: 'maple', name: 'maple' }] }]);
    expect(l.tasks.some((t) => t.plant === 'acer-incognitum')).toBe(false);
    expect([l.no_plant, l.reference_zone, l.zone]).toEqual([1, 3, 5]);
    expect(l.cautions[0]).toContain('zone 5');
    expect(gardenTasks({ ...house, site: { ...house.site, climate: { zone: 3 } } } as any, { plants, from: '2025-01-01', to: '2025-01-02', today: '2025-01-01', things: [] }).cautions).toEqual(['All times are for growing zone 3 in an ordinary year.']);
  });
  test('only one bed', () => {
    const l = year(2025, '2025-06-01', { bed: 'round' });
    expect(l.tasks.length).toBeGreaterThan(5);
    expect(l.tasks.every((t) => t.bed?.uid === 'round')).toBe(true);
  });
});

describe('time', () => {
  test('thirds as days, also over the new year and in February', () => {
    expect(periodWindow([parseThird('nov-1')!, parseThird('mar-3')!], 2024)).toEqual({ from: '2024-11-01', to: '2025-03-31' });
    expect(periodWindow([parseThird('feb-3')!, parseThird('feb-3')!], 2024)).toEqual({ from: '2024-02-21', to: '2024-02-29' });
    expect(periodWindow([36, 36], 2025)).toEqual({ from: '2025-12-21', to: '2025-12-31' });
  });
  test('a task that runs over the new year is one task, of the year it begins in', () => {
    const p = [made('pruning: {group: none}\ncare: [{task: winter-protect, when: [nov-3, feb-1]}]')], things = [thing({})];
    const at = (from: string, to: string, today: string, journal?: Journal) => gardenTasks(house, { plants: p, things, from, to, today, ...(journal ? { journal } : {}) }).tasks.map((t) => [t.ref, t.state, t.from, t.to]);
    const one = ['x:winter-protect:2024', 'due', '2024-11-21', '2025-02-10'];
    expect(at('2025-01-05', '2025-02-01', '2025-01-05')).toEqual([one]);
    expect(at('2024-12-20', '2025-01-16', '2024-12-20')).toEqual([one]);
    expect(at('2025-01-05', '2025-02-01', '2025-01-05', done({ task: 'winter-protect', thing: 'x', date: '2025-01-03' }))[0]![1]).toBe('done');
    expect(at('2025-01-01', '2025-12-31', '2025-06-01').map((r) => r[0])).toEqual(['x:winter-protect:2024', 'x:winter-protect:2025']);
  });
  test('what was missed is listed for a while; what cannot be caught up is not', () => {
    const refs = (from: string) => gardenTasks(house, { plants, from, to: from, today: from }).tasks.map((t) => t.ref);
    expect(refs('2025-06-20')).toContain('thuja:fertilise:2025');
    expect(refs('2025-07-20')).not.toContain('thuja:fertilise:2025');
    expect(refs('2025-07-01')).not.toContain('round/paeonia-lactiflora:water:2025');
    expect(task('round/paeonia-lactiflora:water:2025', '2025-07-01')!.state).toBe('passed');
  });
  test('groups by week and by month', () => {
    const today = '2025-06-18', { tasks } = gardenTasks(house, { plants, from: today, to: '2025-07-15', today });
    const g = Object.fromEntries(byWeek(tasks, today).map((x) => [x.group, x.tasks.map((t) => t.ref)]));
    expect(g['overdue']).toContain('round/paeonia-lactiflora:stake:2025');
    expect(g['this-week']).toContain('round/hosta:fertilise:2025.2');             // from Saturday the 21st
    expect(g['next-two-weeks']).toContain('birch:prune:2025');
    expect(g['this-month']).toEqual(['round/nepeta-x-faassenii:prune:2025.2', 'cherry:harvest:2025']);
    expect(weekGroup(task('birch:prune:2025', '2025-01-01')!, '2025-01-01')).toBe('later');
    const months = byMonth(year(2025, today).tasks, 2025);
    expect(months).toHaveLength(12);
    expect(months[7]!.tasks.map((t) => t.ref)).toEqual(['privet:prune:2025.2', 'cherry:prune:2025', 'apple-new:harvest:2025', 'apple-old:harvest:2025']);
  });
});

describe('age and intervals', () => {
  test('every_years counts from planting, then from the last time it was done', () => {
    const state = (y: number, j?: Journal) => { const t = task(`round/hosta:divide:${y}`, `${y}-04-15`, j)!; return [t.state, t.last_done]; };
    expect([state(2025), state(2026)]).toEqual([['not-this-year', null], ['due', null]]);   // planted 2021, every 5 years
    const j = done({ task: 'divide', thing: 'round', plant: 'hosta', date: '2026-04-20' });
    expect([state(2026, j)[0], state(2030, j), state(2031, j)]).toEqual(['done', ['not-this-year', '2026-04-20'], ['due', '2026-04-20']]);
    expect(state(2027, done({ task: 'divide', thing: 'round', plant: 'hosta', date: '2026-04-20', skipped: true }))).toEqual(['due', null]);
    expect(task('round/nepeta-x-faassenii:divide:2025', '2025-04-15')!.guessed).toContain('last time not known');
  });
  test('a young shrub is not thinned; its other care stays', () => {
    expect(task('lilac-young:prune:2027', '2027-06-20')).toMatchObject({ state: 'not-this-year', why_not: expect.stringContaining('A2') });
    expect(task('lilac-young:prune:2028', '2028-06-20')!.state).toBe('due');
    expect(task('lilac-young:deadhead:2025', '2025-06-20')!.state).toBe('due');
  });
  test('a young apple is cut in late winter to spring, an old one at either time', () => {
    expect(task('apple-new:prune:2025', '2025-03-05')!.windows).toEqual([{ from: '2025-03-01', to: '2025-04-20' }]);
    expect(task('apple-old:prune:2025', '2025-03-05')!.windows).toHaveLength(2);
    expect(task('apple-new:prune:2034', '2034-03-05')!.windows).toHaveLength(2);
  });
  test('the first season has its own watering, once, after an autumn planting the year after', () => {
    const water = (planted: string, y: number, plant = 'malus-domestica') => year(y, `${y}-06-15`, { things: [thing({ plant, planted })] }).tasks.filter((t) => ['establish', 'water'].includes(t.task)).map((t) => t.task);
    expect([water('2024-10-05', 2024), water('2024-10-05', 2025), water('2024-10-05', 2026)]).toEqual([[], ['establish'], ['water']]);
    expect(water('2024', 2024)).toEqual(['establish']);
    expect(water('2024', 2024, 'galanthus-nivalis')).toEqual([]);
    expect(task('apple-new:establish:2025', '2025-06-15')).toMatchObject({ certainty: 'unmarked', instruction: expect.stringContaining('40 litres') });
    expect(year(2025, '2025-06-15', { things: [thing({ planted: '2025', plant: 'syringa-vulgaris' })] }).tasks.find((t) => t.task === 'establish')).toMatchObject({ guessed: ['rule D'], instruction: expect.stringContaining('30-50 litres') });
  });
  test('nothing before it was planted', () => {
    expect(year(2020, '2020-06-01', { things: [thing({ plant: 'syringa-vulgaris', planted: '2021' })] }).tasks).toEqual([]);
    const t = year(2025, '2025-05-25', { things: [thing({ plant: 'thuja-occidentalis', planted: '2025-05-12' })] }).tasks;
    expect(t.find((x) => x.task === 'fertilise')!.from).toBe('2025-05-12');
    expect(t.find((x) => x.task === 'prune')!.windows).toEqual([{ from: '2025-08-01', to: '2025-09-10' }]);
  });
});

describe('done and skipped', () => {
  test('an entry closes its year only, and the last one counts', () => {
    const j = done({ task: 'prune', thing: 'cherry', date: '2025-08-10', skipped: true }, { task: 'prune', thing: 'cherry', date: '2025-09-01', note: 'one branch' });
    expect(task('cherry:prune:2025', '2025-10-01', j)).toMatchObject({ state: 'done', entry: { date: '2025-09-01', note: 'one branch' } });
    expect(task('cherry:prune:2025', '2025-10-01', done(j.tasks[0]!))!.state).toBe('skipped');
    expect(task('cherry:prune:2026', '2026-08-10', j)!.state).toBe('due');
  });
  test('without a year or time an entry answers the nearest one', () => {
    const j = done({ task: 'fertilise', thing: 'round', plant: 'hosta', date: '2025-07-15' });
    expect([task('round/hosta:fertilise:2025', '2025-07-20', j)!.state, task('round/hosta:fertilise:2025.2', '2025-07-20', j)!.state]).toEqual(['overdue', 'done']);
    expect(task('cherry:prune:2025', '2025-07-20', done({ task: 'prune', thing: 'cherry', year: 2025, date: '2025-01-02' }))!.state).toBe('done');
  });
  test('a merged line is one entry a thing; one thing can be done alone', () => {
    const line = task('rose-bed/rosa-floribunda:prune:2025', '2025-04-20')!;
    expect(entriesFor(line, '2025-04-20')).toEqual(['rose-1', 'rose-2', 'rose-3'].map((uid) => ({ task: 'prune', thing: uid, date: '2025-04-20', year: 2025 })) as any);
    const j = done(...entriesFor(task('rose-2:prune:2025', '2025-04-20')!, '2025-04-20'));
    const { tasks } = year(2025, '2025-04-21', { journal: j });
    expect(tasks.filter((t) => t.plant === 'rosa-floribunda' && t.task === 'prune').map((t) => [t.ref, t.state, t.count])).toEqual([['rose-bed/rosa-floribunda:prune:2025', 'due', 2], ['rose-2:prune:2025', 'done', 1]]);
    // an entry for the bed is about everything in it
    expect(year(2025, '2025-04-21', { journal: done({ task: 'prune', thing: 'rose-bed', date: '2025-04-20' }) }).tasks.filter((t) => t.plant === 'rosa-floribunda' && t.task === 'prune').map((t) => t.state)).toEqual(['done']);
  });
  test('rows of the same plant from different years in a bed are kept apart', () => {
    const things = ['2015', '2025'].map((planted) => thing({ uid: 'b', kind: 'bed', bed: 'b', plant: 'hosta', planted }));
    const o = { plants, things, today: '2025-06-15' };
    const old = findTask(house, 'b/hosta@2015:divide:2025', o)!, [e] = entriesFor(old, '2025-04-15');
    expect(e).toMatchObject({ thing: 'b', plant: 'hosta', planted: '2015' });
    expect(['2015', '2025'].map((y) => findTask(house, `b/hosta@${y}:divide:2025`, { ...o, journal: done(e!) })!.state)).toEqual(['done', 'not-this-year']);
  });
});

describe('the journal file', () => {
  const TEXT = `# our garden
tasks:
  # the big one
  - {task: prune, thing: lilac-old, date: 2025-06-20}   # with the ladder
observations: []
`;
  test('comments stay, entries are added last, and it reads back', () => {
    const next = addToJournal(TEXT, { tasks: [{ task: 'divide', thing: 'round', plant: 'hosta', date: '2025-04-20', note: 'half: to the "neighbour" # 3' }], observations: [{ thing: 'lilac-old', what: 'bloom_start', date: '2025-05-24' }] });
    for (const c of ['# our garden', '# the big one', '# with the ladder']) expect(next).toContain(c);
    expect(parseJournal(next).journal).toEqual({
      tasks: [{ task: 'prune', thing: 'lilac-old', date: '2025-06-20' }, { task: 'divide', thing: 'round', plant: 'hosta', date: '2025-04-20', note: 'half: to the "neighbour" # 3' }],
      observations: [{ thing: 'lilac-old', what: 'bloom_start', date: '2025-05-24' }],
    });
    expect(addToJournal('', { observations: [{ plant: 'hosta', what: 'leaf_out', date: '2025-05-02' }] })).toContain('format: home-studio-garden/1');
    expect(addToJournal('# only a comment\n', { observations: [{ plant: 'hosta', what: 'leaf_out', date: '2025-05-02' }] })).toContain('# only a comment');
  });
  test('what does not fit is refused with its place', () => {
    const bad = (t: string) => () => parseJournal(t);
    expect(bad('tasks: [{task: prune, thing: a, date: 2025-02-30}]')).toThrow(/tasks\[0\]: date must be a day/);
    expect(bad('tasks: [{task: mow, thing: a, date: 2025-02-03}]')).toThrow(/task is one of/);
    expect(bad('observations: [{what: lost, date: 2025-02-03}]')).toThrow(/thing or plant is required/);
    expect(bad('diary: []')).toThrow(/'diary' is not a key/);
    expect(bad('tasks: {a: 1}')).toThrow(/must be a list/);
    expect(() => addToJournal(TEXT, { tasks: [{ task: 'prune', thing: 'a', date: 'today' }] })).toThrow(/date/);
    expect(parseJournal('').journal).toEqual({ tasks: [], observations: [] });
  });
});

describe('on the command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'garden-tasks-')), file = join(dir, 'house.yaml'), side = join(dir, 'house.garden.yaml');
  cpSync(FIXTURE, file);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const quiet = async (f: () => Promise<unknown>) => {
    const out: string[] = [], err: string[] = [];
    const s = [spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); }), spyOn(console, 'error').mockImplementation((...a) => { err.push(a.join(' ')); })];
    try { return { code: await f(), out: out.join('\n'), err: err.join('\n') }; } finally { s.forEach((x) => x.mockRestore()); }
  };
  const cli = (...args: string[]) => quiet(() => runGarden(args));

  test('garden tasks: four weeks by week, a year by month, one bed, JSON', async () => {
    const r = await cli('tasks', file, '--today', '2025-06-18');
    expect(r.code).toBe(0);
    for (const w of ['2025-06-18 to 2025-07-15', 'zone 5', '\nOverdue\n', '\nThis week\n', '\nNext two weeks\n', '\nThis month\n', 'How much: A few of the oldest', 'Not 1 Aug to 20 May.', 'lilac-old:prune:2025', '[guessed: care]', 'acer-incognitum']) expect(r.out).toContain(w);
    const y = await cli('tasks', file, '--today', '2025-06-18', '--year');
    for (const w of ['Garden tasks 2025', '\nMarch\n', '\nAugust\n', '\nNot this year\n']) expect(y.out).toContain(w);
    expect((await cli('tasks', file, '--today', '2025-06-18', '--year', '2027')).out).toContain('Garden tasks 2027');
    const j = JSON.parse((await cli('tasks', file, '--today', '2025-06-18', '--bed', 'round BED', '--json')).out);
    expect(j).toMatchObject({ version: 1, from: '2025-06-18', to: '2025-07-15', reference_zone: 3, zone: 5 });
    expect(j.tasks.every((t: any) => t.bed.uid === 'round' && t.group)).toBe(true);
    expect(existsSync(side)).toBe(false);
  });
  test('wrong usage', async () => {
    for (const a of [['tasks'], ['tasks', file, '--from', 'may'], ['tasks', file, '--bed', 'nowhere'], ['tasks', file, '--from', '2025-02-01', '--to', '2025-01-01'], ['tasks', file, '--soon'], ['done', file], ['done', file, 'nothing:prune:2025'], ['done', file, 'lilac-old:prune:2025', '--date', '2999-01-01'],
      ['observe', file, 'lilac-old', 'sang'], ['observe', file, 'nobody', 'lost'], ['observe', file, 'round/rosa-floribunda', 'lost']]) expect([a, (await cli(...a)).code]).toEqual([a, 1]);
    expect((await cli('tasks', join(dir, 'none.yaml'))).code).toBe(2);
    expect(existsSync(side)).toBe(false);
  });
  test('done and observe write the sidecar only, and nothing on a dry run', async () => {
    const before = readFileSync(file, 'utf8');
    const dry = await cli('done', file, 'lilac-old:prune:2025', '--date', '2025-06-20', '--dry-run');
    expect(dry).toMatchObject({ code: 0, out: expect.stringContaining('nothing written') });
    expect((await cli('observe', file, 'lilac-old', 'bloom_start', '--dry-run')).code).toBe(0);
    expect(existsSync(side)).toBe(false);

    expect((await cli('done', file, 'lilac-old:prune:2025', '--date', '2025-06-20', '--note', 'three stems')).code).toBe(0);
    expect(statSync(side).mode & 0o777).toBe(0o600);
    writeFileSync(side, readFileSync(side, 'utf8').replace('tasks:', '# mine\ntasks:'));
    expect((await cli('done', file, 'round/hosta:fertilise:2025.2', '--date', '2025-07-01', '--skip')).code).toBe(0);
    for (const a of [['Lilac by the gate', 'bloom_start'], ['round/hosta', 'leaf_out'], ['galanthus-nivalis', 'bloom_end']]) expect((await cli('observe', file, ...a, '--date', '2025-05-24')).code).toBe(0);
    const text = readFileSync(side, 'utf8');
    expect(text).toContain('# mine');
    expect(parseJournal(text).journal).toEqual({
      tasks: [{ task: 'prune', thing: 'lilac-old', date: '2025-06-20', year: 2025, note: 'three stems' }, { task: 'fertilise', thing: 'round', plant: 'hosta', date: '2025-07-01', year: 2025, time: 2, skipped: true }],
      observations: [{ thing: 'lilac-old', what: 'bloom_start', date: '2025-05-24' }, { thing: 'round', plant: 'hosta', what: 'leaf_out', date: '2025-05-24' }, { plant: 'galanthus-nivalis', what: 'bloom_end', date: '2025-05-24' }],
    });
    const again = await cli('done', file, 'lilac-old:prune:2025', '--date', '2025-06-21');
    expect(again).toMatchObject({ code: 0, out: expect.stringContaining('already done') });
    expect(readFileSync(side, 'utf8')).toBe(text);
    expect((await cli('tasks', file, '--today', '2025-07-05')).out).toContain('[done 2025-06-20]');
    expect(readFileSync(file, 'utf8')).toBe(before);

    writeFileSync(side, 'tasks: [{task: prune}]\n');
    expect(await cli('done', file, 'cherry:prune:2025', '--date', '2025-08-10')).toMatchObject({ code: 2, err: expect.stringContaining('thing is required') });
    expect(readFileSync(side, 'utf8')).toBe('tasks: [{task: prune}]\n');
    writeFileSync(side, text);
  });
  test('the sidecar is private: not packed for others, and a move into a project folder takes it along', async () => {
    expect(journalPath(file)).toBe(side);
    for (const p of ['house.garden.yaml', 'b.Garden.yml', 'house.garden.yaml.12.tmp', 'private/garden.yaml']) expect([p, isPrivateName(p)]).toEqual([p, true]);
    expect(isPrivateName('garden.yaml')).toBe(false);
    for (const [who, has] of [['someone-else', false], ['myself', true]] as const) {
      const out = join(dir, `${who}.hstudio`);
      expect((await quiet(() => runArchive('pack', [file, '--out', out, '--for', who]))).code).toBe(0);
      const { files } = await unpackArchive(new Uint8Array(readFileSync(out)));
      expect([who, [...files.keys()].some((f) => f.includes('garden.yaml'))]).toEqual([who, has]);
    }
    // a folder opens its house, not the journal that comes first in the alphabet
    const other = mkdtempSync(join(tmpdir(), 'garden-villa-'));
    for (const n of ['villa.yaml', 'villa.garden.yaml']) writeFileSync(join(other, n), '{}\n');
    expect(openProject(other).housePath).toBe(join(other, 'villa.yaml'));
    rmSync(other, { recursive: true, force: true });

    const to = join(dir, 'Home.hstudio');
    await quiet(async () => runProject(['migrate', file, '--to', to]));
    expect(journalPath(to)).toBe(join(to, 'private', 'garden.yaml'));
    expect(parseJournal(readFileSync(journalPath(to), 'utf8')).journal.tasks).toHaveLength(2);
  }, 60_000);
});
