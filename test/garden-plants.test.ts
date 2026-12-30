// The plant library (#1013): the record's checks, the thirds of the year, and every plant that is shipped.
import { describe, expect, test } from 'bun:test';
import {
  checkPlant, findPlant, formatThird, hasInterest, inPeriod, interestAt, interestPeriods, libraryProblems, parsePlant, parseThird, periodThirds,
  plantCertainty, plantInterest, plantLibrary, thirdMonth, thirdOfDate, PLANT_FORMAT, PLANT_TYPES, THIRDS, type Plant,
} from '../src/core/garden-plants.ts';
import { SPECIES } from '../src/core/plantings.ts';
import { loadPlants, readPlants } from '../src/io/garden-plants-load.ts';

const base = (): Record<string, any> => ({
  format: PLANT_FORMAT, id: 'test-plant', names: { scientific: 'Testus plantus', sv: 'Testväxt', en: 'Test plant' }, type: 'shrub',
  size: { height: [1, 2], spread: [1, 1.5] }, evergreen: false, hardiness: { zone: 4 }, sun: ['sun'], soil: { types: ['any'] }, moisture: ['medium'],
  bloom: { periods: ['may-3', 'jun-2'], colours: ['purple'] },
  pruning: { group: 'after-bloom', prefer: ['jun-2', 'jul-1'], avoid: ['aug-1', 'may-2'], avoid_reason: 'Flowers on old wood.' },
  care: [{ task: 'fertilise', when: ['apr-3', 'may-2'] }],
  drawn: { as: 'bush', species: 'shrub' },
  sources: [{ name: 'A book' }],
});
const ok = (raw: unknown): Plant => { const r = checkPlant(raw); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.plant; };
const errors = (raw: unknown): string[] => { const r = checkPlant(raw); return r.ok ? [] : r.errors.map((e) => `${e.path}: ${e.message}`); };

describe('thirds of the year', () => {
  test('a third is written month-part and counted 1 to 36', () => {
    expect(parseThird('jan-1')).toBe(1);
    expect(parseThird('may-3')).toBe(15);
    expect(parseThird('dec-3')).toBe(THIRDS);
    expect(parseThird(15)).toBe(15);
    for (const bad of ['may-4', 'maj-1', 'may', 0, 37, 1.5, null, 'May 3']) expect(parseThird(bad)).toBeUndefined();
    for (let t = 1; t <= THIRDS; t++) expect(parseThird(formatThird(t))).toBe(t);
    expect(thirdMonth(15)).toBe(5);
    expect([thirdOfDate(5, 1), thirdOfDate(5, 10), thirdOfDate(5, 11), thirdOfDate(5, 20), thirdOfDate(5, 21), thirdOfDate(5, 31)]).toEqual([13, 13, 14, 14, 15, 15]);
  });
  test('a period includes both ends and may run over the new year', () => {
    expect(inPeriod(14, [14, 16])).toBe(true);
    expect(inPeriod(16, [14, 16])).toBe(true);
    expect(inPeriod(17, [14, 16])).toBe(false);
    expect(inPeriod(2, [31, 9])).toBe(true);
    expect(inPeriod(20, [31, 9])).toBe(false);
    expect(periodThirds([35, 2])).toEqual([35, 36, 1, 2]);
    expect(periodThirds([5, 5])).toEqual([5]);
  });
});

describe('a plant record', () => {
  test('the least record is read, with periods as numbers', () => {
    const p = ok(base());
    expect(p.bloom!.periods).toEqual([[15, 17]]);
    expect(p.pruning.avoid).toEqual([[22, 14]]);
    expect(p.care[0].when).toEqual([[12, 14]]);
    expect(p.guessed).toBeUndefined();
  });
  test('one period, several periods and a single third are all periods', () => {
    const b = base();
    b.bloom.periods = [['jun-1', 'jul-2'], ['aug-2', 'sep-3']];
    b.care[0].when = 'apr-3';
    const p = ok(b);
    expect(p.bloom!.periods).toEqual([[16, 20], [23, 27]]);
    expect(p.care[0].when).toEqual([[12, 12]]);
  });
  test('what is wrong is said with its path', () => {
    const cases: [(b: Record<string, any>) => void, string][] = [
      [(b) => { b.format = 'x'; }, 'format'],
      [(b) => { b.id = 'Syringa Vulgaris'; }, 'id'],
      [(b) => { delete b.names.sv; }, 'names.sv'],
      [(b) => { b.type = 'bushy'; }, 'type'],
      [(b) => { b.size.height = [3, 1]; }, 'size.height'],
      [(b) => { b.hardiness = { zone: 9 }; }, 'hardiness.zone'],
      [(b) => { b.hardiness = { zone: 3.5 }; }, 'hardiness.zone'],
      [(b) => { b.hardiness = {}; }, 'hardiness'],
      [(b) => { b.sun = ['sunny']; }, 'sun[0]'],
      [(b) => { b.bloom.periods = ['may-3', 'jun-4']; }, 'bloom.periods'],
      [(b) => { b.bloom.periods = ['may-3', 'jun-1', 'jun-2']; }, 'bloom.periods'],
      [(b) => { b.bloom.colours = ['lilac']; }, 'bloom.colours[0]'],
      [(b) => { delete b.pruning.avoid_reason; }, 'pruning.avoid_reason'],
      [(b) => { b.pruning.avoid = ['jun-3', 'jul-2']; }, 'pruning.avoid'],
      [(b) => { delete b.pruning.prefer; }, 'pruning.prefer'],
      [(b) => { b.pruning.group = 'topiary'; }, 'pruning.group'],
      [(b) => { b.care[0].task = 'sing'; }, 'care[0].task'],
      [(b) => { b.drawn = { as: 'tree', species: 'shrub' }; }, 'drawn.species'],
      [(b) => { b.drawn = { as: 'bush' }; }, 'drawn.species'],
      [(b) => { b.sources = []; }, 'sources'],
      [(b) => { b.sources = [{ name: 'x', url: 'not a link' }]; }, 'sources[0].url'],
      [(b) => { b.colour = 'red'; }, 'colour'],
      [(b) => { b.guessed = ['berries']; }, 'guessed'],
      [(b) => { b.guessed = ['bloom']; b.confirmed = ['bloom.periods']; }, 'confirmed'],
      [(b) => { b.cultivation = { harvest: ['sep-1', 'okt-1'] }; }, 'cultivation.harvest'],
    ];
    for (const [change, path] of cases) {
      const b = base(); change(b);
      const got = errors(b);
      expect(got.some((e) => e.startsWith(`${path}:`)), `${path} in ${JSON.stringify(got)}`).toBe(true);
    }
  });
  test('a perennial has a class or a note in place of a zone; a woody plant without a zone is a warning', () => {
    const b = base(); b.type = 'perennial'; b.hardiness = { class: 'B' }; b.drawn = { as: 'bed' };
    const r = checkPlant(b);
    expect(r.ok && r.warnings).toEqual([]);
    const w = base(); w.hardiness = { note: 'unknown' };
    const rw = checkPlant(w);
    expect(rw.ok && rw.warnings.map((x) => x.path)).toEqual(['hardiness.zone']);
  });
  test('a vegetable fits the same record (#1017)', () => {
    const p = ok({
      format: PLANT_FORMAT, id: 'daucus-carota', names: { scientific: 'Daucus carota', sv: 'Morot', en: 'Carrot' }, type: 'vegetable',
      size: { height: [0.3, 0.4], spread: 0.05 }, evergreen: false, hardiness: { note: 'Grown as an annual.' }, sun: 'sun', soil: { types: ['sandy'] }, moisture: 'medium',
      pruning: { group: 'none' }, care: [{ task: 'thin', when: ['jun-1', 'jun-3'] }],
      cultivation: { sow_outdoors: [['may-1', 'jun-2']], harvest: ['aug-1', 'oct-2'], spacing: 0.04, row_spacing: 0.3, depth: 0.01, days_to_harvest: 90, rotation: 'root' },
      drawn: { as: 'bed' }, sources: [{ name: 'A seed packet' }],
    });
    expect(p.cultivation).toEqual({ sow_outdoors: [[13, 17]], harvest: [[22, 29]], spacing: 0.04, row_spacing: 0.3, depth: 0.01, days_to_harvest: 90, rotation: 'root' });
    expect(p.size.spread).toEqual([0.05, 0.05]);
    expect(p.sun).toEqual(['sun']);
  });
  test('what a crop stands and how it is sown is checked (#1017)', () => {
    const crop = (cultivation: object) => errors({ ...base(), cultivation });
    expect(crop({ yearly: true, frost: 'light', soil_temp: 5, sow_every_weeks: 3, sow_outdoors: ['may-1', 'jun-2'], rotation: 'legume' })).toEqual([]);
    expect(crop({ rotation: 'brassica' })[0]).toMatch(/^cultivation\.rotation: must be one of legume, hungry, root, potato/);
    expect(crop({ frost: 'some' })[0]).toMatch(/^cultivation\.frost/);
    expect(crop({ yearly: 'yes' })[0]).toMatch(/^cultivation\.yearly/);
    expect(crop({ soil_temp: 45 })[0]).toMatch(/^cultivation\.soil_temp/);
    expect(crop({ sow_every_weeks: 3 })).toEqual(['cultivation.sow_every_weeks: is for a crop with sow_outdoors']);
  });
  test('YAML text is read, and text that is not YAML is an error and not a throw', () => {
    const r = parsePlant('format: home-studio-plant/1\nid: [');
    expect(r.ok).toBe(false);
    expect(parsePlant('just text').ok).toBe(false);
  });
  test('certainty: a mark on a field covers what is inside it', () => {
    const b = base(); b.guessed = ['bloom', 'size.height']; b.confirmed = ['hardiness.zone'];
    const p = ok(b);
    expect(plantCertainty(p, 'bloom.periods')).toBe('guessed');
    expect(plantCertainty(p, 'size.height')).toBe('guessed');
    expect(plantCertainty(p, 'size.spread')).toBe('unmarked');
    expect(plantCertainty(p, 'hardiness.zone')).toBe('confirmed');
    expect(plantCertainty({ guessed: 'all' }, 'anything')).toBe('guessed');
  });
});

describe('interest over the year', () => {
  const b = base();
  b.foliage = { periods: ['may-1', 'may-2'], autumn: { periods: ['oct-1', 'oct-2'], colours: ['red'] } };
  b.berries = { periods: ['sep-1', 'nov-1'], colours: ['red'] };
  b.winter = { periods: ['nov-2', 'feb-3'], what: 'Red stems.' };
  const p = ok(b);
  test('36 thirds, each saying what is on', () => {
    const year = plantInterest(p);
    expect(year.length).toBe(THIRDS);
    expect(year[parseThird('jun-1')! - 1]).toEqual({ bloom: true, foliage: false, berries: false, winter: false });
    expect(year[parseThird('oct-1')! - 1]).toEqual({ bloom: false, foliage: true, berries: true, winter: false });
    expect(interestAt(p, parseThird('jan-1')!)).toEqual({ bloom: false, foliage: false, berries: false, winter: true });
    expect(hasInterest(interestAt(p, parseThird('mar-2')!))).toBe(false);
    expect(year.filter((i) => i.bloom).length).toBe(3);
    expect(interestPeriods(p, 'foliage')).toEqual([[13, 14], [28, 29]]);
  });
});

describe('a library of files', () => {
  const text = (id: string) => JSON.stringify({ ...base(), id });
  test('plants are sorted by id and found by id', () => {
    const lib = plantLibrary([{ file: 'b-plant.yaml', text: text('b-plant') }, { file: 'a-plant.yaml', text: text('a-plant') }]);
    expect(lib.plants.map((p) => p.id)).toEqual(['a-plant', 'b-plant']);
    expect(libraryProblems(lib)).toBe('');
    expect(findPlant(lib.plants, 'b-plant')?.id).toBe('b-plant');
    expect(findPlant(lib.plants, 'c-plant')).toBeUndefined();
    expect(findPlant(lib.plants, undefined)).toBeUndefined();
  });
  test('a file is named after its id, an id comes once, and a broken file does not hide the others', () => {
    const lib = plantLibrary([
      { file: 'a-plant.yaml', text: text('a-plant') }, { file: 'wrong-name.yaml', text: text('other') },
      { file: 'sub/a-plant.yaml', text: text('a-plant') }, { file: 'broken.yaml', text: 'id: [' },
    ]);
    expect(lib.plants.map((p) => p.id)).toEqual(['a-plant']);
    const said = libraryProblems(lib);
    expect(said).toContain("wrong-name.yaml:\n  id: id 'other' does not match the file name");
    expect(said).toContain("id 'a-plant' is also in a-plant.yaml");
    expect(said).toContain('broken.yaml:');
  });
  test('a missing folder is an empty library', () => {
    expect(readPlants('/nonexistent/plants')).toEqual({ plants: [], files: [] });
  });
});

describe('the shipped plants (library/plants)', () => {
  const lib = readPlants();
  const plants = lib.plants;
  test('every file is valid, without warnings', () => {
    expect(libraryProblems(lib)).toBe('');
    expect(lib.files.flatMap((f) => f.warnings.map((w) => `${f.file} ${w.path}: ${w.message}`))).toEqual([]);
    expect(loadPlants().length).toBe(lib.files.length);
    expect(plants.length).toBeGreaterThanOrEqual(20);
  });
  test('ids are unique and each file carries its plant id', () => {
    expect(new Set(plants.map((p) => p.id)).size).toBe(plants.length);
    expect(lib.files.map((f) => f.file)).toEqual(plants.map((p) => `${p.id}.yaml`));
    expect(new Set(plants.map((p) => p.names.scientific)).size).toBe(plants.length);
  });
  test('every period is inside the year', () => {
    const walk = (v: unknown, at: string): void => {
      if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number') && /periods|prefer|avoid|when|sow_|plant_out|harvest/.test(at)) {
        for (const t of v as number[]) expect(Number.isInteger(t) && t >= 1 && t <= THIRDS, `${at} = ${JSON.stringify(v)}`).toBe(true);
      } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`));
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`);
    };
    for (const p of plants) walk(p, p.id);
  });
  test('every plant names where its facts come from, with links', () => {
    for (const p of plants) {
      expect(p.sources.length, p.id).toBeGreaterThanOrEqual(2);
      expect(p.sources.some((s) => s.url), p.id).toBe(true);
      expect(p.confirmed, `${p.id}: only the owner confirms`).toBeUndefined();
    }
  });
  test('every plant has names in three languages, a size and something to offer in some part of the year, to look at or to eat', () => {
    for (const p of plants) {
      expect(p.names.scientific && p.names.sv && p.names.en, p.id).toBeTruthy();
      expect(p.size.height[1], p.id).toBeGreaterThan(0);
      expect(plantInterest(p).some(hasInterest) || !!p.cultivation?.harvest, p.id).toBe(true);
    }
  });
  test('woody plants have a zone, and what is drawn maps to a shape that exists', () => {
    for (const p of plants) {
      if (['tree', 'shrub', 'climber', 'hedge', 'fruit', 'berry'].includes(p.type)) expect(p.hardiness.zone, p.id).toBeGreaterThanOrEqual(1);
      if (p.drawn.species) expect(SPECIES[p.drawn.species], p.id).toBeDefined();
      if (p.drawn.as === 'tree' || p.drawn.as === 'bush') expect(SPECIES[p.drawn.species!].type).toBe(p.drawn.as);
    }
  });
  test('the sample covers the kinds of plant and the whole year', () => {
    const types = new Set(plants.map((p) => p.type));
    for (const t of ['tree', 'shrub', 'perennial', 'bulb', 'climber', 'grass', 'hedge', 'fruit']) expect(types.has(t as any), t).toBe(true);
    for (const t of types) expect(PLANT_TYPES).toContain(t);
    const year = Array.from({ length: THIRDS }, (_, i) => plants.filter((p) => hasInterest(interestAt(p, i + 1))).length);
    expect(Math.min(...year), JSON.stringify(year)).toBeGreaterThan(0);
  });
  test('known facts stay as they were checked', () => {
    const lilac = findPlant(plants, 'syringa-vulgaris')!;
    expect(lilac.bloom!.periods).toEqual([[15, 17]]);
    expect(lilac.pruning.group).toBe('renewal');
    const birch = findPlant(plants, 'betula-pendula')!;
    expect(birch.pruning.group).toBe('bleeder');
    expect(inPeriod(parseThird('mar-2')!, birch.pruning.avoid![0])).toBe(true);
    expect(birch.drawn).toEqual({ as: 'tree', species: 'birch' });
    expect(findPlant(plants, 'malus-domestica')!.cultivation!.harvest).toEqual([[23, 30]]);
    expect(findPlant(plants, 'galanthus-nivalis')!.hardiness.zone).toBeUndefined();
  });
});
