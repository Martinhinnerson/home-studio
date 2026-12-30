// #1022: the observed-flowering table of library/plants-observed, its reader and the check of the plant library's
// bloom periods against it. The reader and the check run on a tiny table made here; nothing asks the network.
import { describe, expect, test } from 'bun:test';
import {
  bandIndex, bloomCheckText, checkBloom, checkObservedTable, dateOfDay, dayPercentiles, formatDay, observedKey, observedRow, observedWindow,
  thirdOfDay, thirdsApart, OBSERVED_FORMAT, type ObservedTable,
} from '../src/core/garden-observed.ts';
import { parseThird, type Plant } from '../src/core/garden-plants.ts';
import { loadObserved } from '../src/io/garden-observed-load.ts';
import { loadPlants } from '../src/io/garden-plants-load.ts';
import { runCheckPlants } from '../src/cli/garden-observed.ts';
import { parseSpeciesList, tableText } from '../tools/garden-observed.ts';

const src = (id: string) => ({ id, name: id, url: 'https://example.org/' + id, licence: 'CC0 1.0', licence_url: 'http://creativecommons.org/publicdomain/zero/1.0/legalcode', citation: 'Someone (2026). ' + id, accessed: '2026-12-30', used_for: 'the test' });
const tiny = (): ObservedTable => ({
  format: OBSERVED_FORMAT, made: '2026-12-30', tool: 'test 1', sources: [src('records')],
  bands: [[55, 57], [57, 58.5], [58.5, 60.5], [60.5, 63]], min_records: 20, notes: ['Days of reports.'],
  species: {
    'syringa-vulgaris': { name: 'Syringa vulgaris', sv: 'syren', gbif: 1, rank: 'species', flowering: [[200, 128, 139, 152], [150, 131, 143, 155], [320, 133, 146, 158], [40, 145, 158, 170]] },
    'galanthus-nivalis': { name: 'Galanthus nivalis', gbif: 2, rank: 'species', flowering: [[90, 20, 55, 85], null, [60, 60, 82, 101], null] },
    'spiraea-x-cinerea': { name: 'Spiraea × cinerea', gbif: 3, rank: 'species', flowering: [null, null, [25, 125, 134, 142], null] },
    'paeonia-lactiflora': { name: 'Paeonia lactiflora', gbif: 4, rank: 'species', flowering: [[30, 150, 165, 180], null, null, null] },
    'hosta': { name: 'Hosta', gbif: 5, rank: 'genus', flowering: [null, null, [22, 190, 210, 235], null] },
    'helleborus-niger': { name: 'Helleborus niger', gbif: 6, rank: 'species', flowering: [[40, 340, 15, 80], null, null, null] },
    'malus-domestica': { name: 'Malus domestica', gbif: 7, rank: 'species', flowering: [null, null, [194, 130, 141, 149], null], fruiting: [null, null, [30, 230, 262, 290], null] },
  },
  not_covered: ['hydrangea-paniculata'],
});
const P = (a: string, b: string): [number, number] => [parseThird(a)!, parseThird(b)!];
const plant = (id: string, scientific: string, periods: [number, number][] | null, extra: Partial<Plant> = {}): Plant =>
  ({ id, names: { scientific, sv: id, en: id }, ...(periods ? { bloom: { periods, colours: ['white'] } } : {}), ...extra }) as unknown as Plant;

describe('days and thirds', () => {
  test('a day of the year is a date, and a third of a month', () => {
    expect(dateOfDay(1)).toEqual({ month: 1, day: 1 });
    expect(dateOfDay(146)).toEqual({ month: 5, day: 26 });
    expect(dateOfDay(365)).toEqual({ month: 12, day: 31 });
    expect(dateOfDay(366)).toEqual({ month: 12, day: 31 });
    expect(formatDay(146)).toBe('26 May');
    expect(thirdOfDay(146)).toBe(parseThird('may-3')!);
    expect(thirdOfDay(130)).toBe(parseThird('may-1')!);
    expect(thirdOfDay(131)).toBe(parseThird('may-2')!);
  });
  test('thirds apart go the short way round the year', () => {
    expect(thirdsApart(13, 15)).toBe(2);
    expect(thirdsApart(15, 13)).toBe(-2);
    expect(thirdsApart(35, 2)).toBe(3);
    expect(thirdsApart(2, 35)).toBe(-3);
  });
  test('keys are written the way plant ids are', () => {
    expect(observedKey('Syringa vulgaris')).toBe('syringa-vulgaris');
    expect(observedKey('Forsythia × intermedia')).toBe('forsythia-x-intermedia');
    expect(observedKey('Vaccinium vitis-idaea')).toBe('vaccinium-vitis-idaea');
    expect(observedKey('Hosta')).toBe('hosta');
  });
});

describe('percentiles of days', () => {
  const days = (list: [number, number][]) => { const a = new Array<number>(367).fill(0); for (const [d, n] of list) a[d] = n; return a; };
  test('the 10th, 50th and 90th percentile of the records', () => {
    expect(dayPercentiles(days(Array.from({ length: 20 }, (_, i) => [101 + i, 1] as [number, number])))).toEqual({ n: 20, p10: 102, p50: 110, p90: 118 });
    expect(dayPercentiles(days([[140, 10], [146, 80], [160, 10]]))).toEqual({ n: 100, p10: 140, p50: 146, p90: 146 });
    expect(dayPercentiles(days([]))).toBeUndefined();
  });
  test('a season over the new year is counted from the quiet part of the year', () => {
    const r = dayPercentiles(days([[350, 10], [360, 20], [5, 30], [20, 30], [40, 10]]))!;
    expect(r).toEqual({ n: 100, p10: 350, p50: 5, p90: 20 });
  });
  test('one stray record in winter does not move a summer season', () => {
    const r = dayPercentiles(days([[3, 1], [150, 30], [160, 40], [170, 29]]))!;
    expect([r.p10, r.p50, r.p90]).toEqual([150, 160, 170]);
  });
});

describe('the reader', () => {
  const t = tiny();
  test('the band of a latitude; outside the bands the nearest', () => {
    expect(bandIndex(t, 59.5)).toBe(2);
    expect(bandIndex(t, 57)).toBe(1);
    expect(bandIndex(t, 54)).toBe(0);
    expect(bandIndex(t, 70)).toBe(3);
  });
  test('a window: percentiles as days and as thirds, with the number of records', () => {
    const w = observedWindow(t, t.species['syringa-vulgaris']!, 59.5)!;
    expect(w).toMatchObject({ stage: 'flowering', band: [58.5, 60.5], from_band: [58.5, 60.5], fallback: false, records: 320, p10: 133, p50: 146, p90: 158 });
    expect(w.period).toEqual(P('may-2', 'jun-1'));
    expect(w.peak).toBe(parseThird('may-3')!);
  });
  test('too few records in the band: the nearest band answers and says so', () => {
    const w = observedWindow(t, t.species['galanthus-nivalis']!, 58)!;
    expect(w).toMatchObject({ band: [57, 58.5], from_band: [55, 57], fallback: true, records: 90 });
    expect(observedWindow(t, t.species['paeonia-lactiflora']!, 59.5)).toMatchObject({ fallback: true, from_band: [55, 57] });
    expect(observedWindow(t, t.species['galanthus-nivalis']!, 62)).toMatchObject({ fallback: true, from_band: [58.5, 60.5] });
  });
  test('fruiting only where the table has it', () => {
    expect(observedWindow(t, t.species['malus-domestica']!, 59.5, 'fruiting')).toMatchObject({ stage: 'fruiting', records: 30, period: P('aug-2', 'oct-2') });
    expect(observedWindow(t, t.species['syringa-vulgaris']!, 59.5, 'fruiting')).toBeUndefined();
  });
  test('a season over the new year keeps its order', () => {
    expect(observedWindow(t, t.species['helleborus-niger']!, 56)!.period).toEqual(P('dec-1', 'mar-3'));
  });
  test('a plant record finds its row: species, hybrid, cultivar as its species, genus', () => {
    expect(observedRow(t, plant('syringa-vulgaris', 'Syringa vulgaris', null))).toMatchObject({ key: 'syringa-vulgaris', match: 'species' });
    expect(observedRow(t, plant('spiraea-x-cinerea-grefsheim', "Spiraea × cinerea 'Grefsheim'", null))).toMatchObject({ key: 'spiraea-x-cinerea', match: 'cultivar' });
    expect(observedRow(t, plant('hosta', 'Hosta', null))).toMatchObject({ key: 'hosta', match: 'genus' });
    expect(observedRow(t, plant('paeonia-sarah', "Paeonia lactiflora 'Sarah Bernhardt'", null))).toMatchObject({ key: 'paeonia-lactiflora', match: 'cultivar' });
  });
  test('a group with no species, or a cultivar of a genus, finds nothing', () => {
    expect(observedRow(t, plant('rosa-floribunda', 'Rosa (Floribunda-gruppen)', null))).toBeUndefined();
    expect(observedRow(t, plant('hosta-halcyon', "Hosta 'Halcyon'", null))).toBeUndefined();
    expect(observedRow(t, plant('hydrangea-paniculata', 'Hydrangea paniculata', null))).toBeUndefined();
  });
});

describe('the check of bloom periods', () => {
  const t = tiny();
  const rows = checkBloom([
    plant('syringa-vulgaris', 'Syringa vulgaris', [P('may-3', 'jun-2')]),
    plant('galanthus-nivalis', 'Galanthus nivalis', [P('feb-1', 'mar-1')], { guessed: ['bloom.periods'] } as Partial<Plant>),
    plant('spiraea-x-cinerea-grefsheim', "Spiraea × cinerea 'Grefsheim'", [P('may-1', 'may-3')]),
    plant('paeonia-lactiflora', 'Paeonia lactiflora', [P('jun-2', 'jul-1')]),
    plant('nepeta', 'Hosta', [P('jun-1', 'jul-2'), P('aug-2', 'sep-3')]),
    plant('hydrangea-paniculata', 'Hydrangea paniculata', [P('jul-3', 'sep-3')]),
    plant('thuja-occidentalis', 'Thuja occidentalis', null),
  ], t);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  test('within one third at both ends: agrees', () => {
    expect(by['syringa-vulgaris']).toMatchObject({ verdict: 'agrees', start: -1, end: -1, match: 'species', certainty: 'unmarked' });
    expect(by['spiraea-x-cinerea-grefsheim']).toMatchObject({ verdict: 'agrees', start: 0, end: 0, match: 'cultivar', key: 'spiraea-x-cinerea' });
  });
  test('more than one third at an end: differs, with both values and the records', () => {
    const r = by['galanthus-nivalis']!;
    expect(r).toMatchObject({ verdict: 'differs', start: 3, end: 4, certainty: 'guessed', span: P('feb-1', 'mar-1') });
    expect(r.observed).toMatchObject({ records: 60, period: P('mar-1', 'apr-2') });
  });
  test('records only from another band conclude nothing', () => {
    expect(by['paeonia-lactiflora']).toMatchObject({ verdict: 'other-band' });
    expect(by['paeonia-lactiflora']!.observed!.fallback).toBe(true);
  });
  test('two flushes are compared as one span', () => {
    expect(by['nepeta']).toMatchObject({ verdict: 'differs', span: P('jun-1', 'sep-3'), match: 'genus', start: 3, end: -3 });
  });
  test('what the table lacks and what has no bloom are said, not guessed', () => {
    expect(by['hydrangea-paniculata']).toMatchObject({ verdict: 'not-covered' });
    expect(by['hydrangea-paniculata']!.observed).toBeUndefined();
    expect(by['thuja-occidentalis']).toEqual({ id: 'thuja-occidentalis', name: 'Thuja occidentalis', verdict: 'no-bloom' });
  });
  test('a wider tolerance, and another latitude', () => {
    expect(checkBloom([plant('galanthus-nivalis', 'Galanthus nivalis', [P('feb-1', 'mar-1')])], t, { tolerance: 4 })[0]!.verdict).toBe('agrees');
    expect(checkBloom([plant('syringa-vulgaris', 'Syringa vulgaris', [P('may-3', 'jun-2')])], t, { latitude: 61 })[0]).toMatchObject({ verdict: 'agrees', start: 0, end: 0, observed: { band: [60.5, 63], records: 40 } });
  });
  test('the report names both values and the number of records', () => {
    const text = bloomCheckText(rows, t);
    expect(text).toContain('58.5-60.5°N');
    expect(text).toContain('Differs (2):');
    expect(text).toMatch(/galanthus-nivalis: record feb-1\.\.mar-1 \(guessed\), seen mar-1\.\.apr-2 \(1 Mar to 11 Apr, median 23 Mar, 60 records\); start \+3, end \+4/);
    expect(text).toMatch(/spiraea-x-cinerea-grefsheim: .*\[as its species spiraea-x-cinerea\]/);
    expect(text).toMatch(/paeonia-lactiflora: .*from band 55-57/);
    expect(text).toContain('Not covered by the observations (1):');
    expect(text).toContain('not of opening');
  });
});

describe('the check of a table', () => {
  test('the tiny table is sound', () => { expect(checkObservedTable(tiny())).toEqual([]); });
  const bad = (change: (t: any) => void) => { const t: any = tiny(); change(t); return checkObservedTable(t).map((i) => `${i.path}: ${i.message}`).join('\n'); };
  test('the head: format, date, sources with a licence and a citation', () => {
    expect(bad((t) => { t.format = 'x'; })).toMatch(/format/);
    expect(bad((t) => { t.made = 'yesterday'; })).toMatch(/made/);
    expect(bad((t) => { t.sources = []; })).toMatch(/sources/);
    expect(bad((t) => { delete t.sources[0].licence; })).toMatch(/sources\[0\]\.licence/);
    expect(bad((t) => { t.sources[0].citation = ''; })).toMatch(/sources\[0\]\.citation/);
  });
  test('bands in order and joined', () => {
    expect(bad((t) => { t.bands[1] = [58.5, 57]; })).toMatch(/bands\[1\]/);
    expect(bad((t) => { t.bands[2] = [59, 60.5]; })).toMatch(/bands\[2\]: must start where/);
  });
  test('cells: one a band, enough records, percentiles in order', () => {
    expect(bad((t) => { t.species['syringa-vulgaris'].flowering.pop(); })).toMatch(/one cell for each band/);
    expect(bad((t) => { t.species['syringa-vulgaris'].flowering[0] = [19, 128, 139, 152]; })).toMatch(/fewer records than the minimum of 20/);
    expect(bad((t) => { t.species['syringa-vulgaris'].flowering[0] = [200, 128, 160, 152]; })).toMatch(/not in order/);
    expect(bad((t) => { t.species['syringa-vulgaris'].flowering[0] = [200, 128, 139, 400]; })).toMatch(/days 1 to 365/);
    expect(bad((t) => { t.species['paeonia-lactiflora'].flowering[0] = null; })).toMatch(/belongs in not_covered/);
    expect(bad((t) => { t.not_covered.push('hosta'); })).toMatch(/also listed as not covered/);
    expect(bad((t) => { t.species['Syringa'] = t.species['hosta']; })).toMatch(/lower case with hyphens/);
    expect(bad((t) => { t.species['syringa-vulgaris'].name = 'Syringa josikaea'; })).toMatch(/does not give this key/);
  });
});

describe('the import tool, without the network', () => {
  test('a species file: names, comments and the test mark', () => {
    expect(parseSpeciesList('# head\nSyringa vulgaris | test\n\nNepeta × faassenii  # catmint\n')).toEqual([{ name: 'Syringa vulgaris', test: true }, { name: 'Nepeta × faassenii', test: false }]);
  });
  test('the table is written one species a line and reads back the same', () => {
    const t = tiny(), text = tableText(t);
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(t)));
    expect(text.split('\n').filter((l) => /^    "[a-z0-9-]+": \{/.test(l)).length).toBe(Object.keys(t.species).length);
  });
});

describe('the shipped table', () => {
  const table = loadObserved(), plants = loadPlants();
  test('it is sound: every cell valid, bands in order, percentiles in order, counts at or above the minimum', () => {
    expect(checkObservedTable(JSON.parse(JSON.stringify(table)))).toEqual([]);
    expect(table.min_records).toBeGreaterThanOrEqual(20);
    expect(table.bands[0]![0]).toBe(55);
    expect(table.bands.some(([a, b]) => a === 58.5 && b === 60.5)).toBe(true);
  });
  test('the head names each source with an open licence, a citation and the day it was fetched', () => {
    expect(table.sources.map((s) => s.id)).toEqual(['artportalen', 'dyntaxa', 'backbone']);
    for (const s of table.sources) {
      expect(['CC0 1.0', 'CC BY 4.0']).toContain(s.licence);
      expect(s.licence_url).toMatch(/^http:\/\/creativecommons\.org\//);
      expect(s.url).toMatch(/^https:\/\/doi\.org\/10\./);
      expect(s.citation).toContain(s.accessed);
      expect(s.accessed).toBe(table.made);
    }
    expect(table.sources[0]).toMatchObject({ licence: 'CC0 1.0', url: 'https://doi.org/10.15468/kllkyl' });
    expect(table.tool).toMatch(/garden-observed/);
    expect(table.notes.join(' ')).toMatch(/not the day it opened/);
  });
  test('it is small enough to ship and has a few hundred species', () => {
    expect(tableText(table).length).toBeLessThan(300_000);
    expect(Object.keys(table.species).length).toBeGreaterThan(250);
  });
  test('lilac in the band of Mälardalen: late May, from hundreds of records', () => {
    const w = observedWindow(table, table.species['syringa-vulgaris']!, 59.5)!;
    expect(w.fallback).toBe(false);
    expect(w.records).toBeGreaterThan(200);
    expect(w.p50).toBeGreaterThan(138);
    expect(w.p50).toBeLessThan(154);
    expect(table.species['syringa-vulgaris']!.sv).toBe('syren');
  });
  test('every library plant has an observed window or is said to be not covered', () => {
    const rows = checkBloom(plants, table);
    expect(rows.length).toBe(plants.length);
    for (const p of plants) {
      const row = observedRow(table, p), r = rows.find((x) => x.id === p.id)!;
      // a row may hold fruiting only, or no band near enough: then the check says other-band or not-covered
      if (!row && p.bloom) expect(r.verdict).toBe('not-covered');
      expect(['agrees', 'differs', 'other-band', 'not-covered', 'no-bloom']).toContain(r.verdict);
    }
    expect(rows.filter((r) => r.observed).length).toBeGreaterThanOrEqual(10);
  });
});

describe('garden check-plants', () => {
  const run = (argv: string[]) => {
    const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
    console.log = (...a: unknown[]) => { out.push(a.join(' ')); }; console.error = (...a: unknown[]) => { err.push(a.join(' ')); };
    try { return { code: runCheckPlants(argv), out: out.join('\n'), err: err.join('\n') }; } finally { console.log = log; console.error = error; }
  };
  test('the report: every library plant once, differences with both values', () => {
    const r = run([]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('58.5-60.5°N');
    for (const p of loadPlants()) expect(r.out).toContain(`  ${p.id}`);
  });
  test('--json: the same rows, with the sources', () => {
    const r = run(['--json']), data = JSON.parse(r.out);
    expect(r.code).toBe(0);
    expect(data).toMatchObject({ version: 1, latitude: 59.5, band: [58.5, 60.5], tolerance: 1 });
    expect(data.plants.length).toBe(loadPlants().length);
    expect(data.sources[0]).toMatchObject({ id: 'artportalen', licence: 'CC0 1.0' });
    expect(data.plants.find((p: any) => p.id === 'syringa-vulgaris')).toMatchObject({ match: 'species', observed: { fallback: false } });
  });
  test('wrong usage is 1, help is 0', () => {
    expect(run(['--nope']).code).toBe(1);
    expect(run(['--tolerance', 'x']).code).toBe(1);
    expect(run(['--help'])).toMatchObject({ code: 0 });
    expect(run(['--help']).out).toContain('garden check-plants');
  });
});
