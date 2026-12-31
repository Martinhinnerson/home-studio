// The garden's year (#1014): rows, summaries and gaps from a house and the plant library, the two commands, and the
// plant index the editor reads.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { calendarJson } from '../src/cli/garden-calendar.ts';
import { runGarden } from '../src/cli/garden.ts';
import { HouseDocument } from '../src/core/document.ts';
import { BLOOM_SEASON, bedMatch, calendarGaps, calendarPeaks, calendarText, countStrip, emptyRuns, gapsText, gardenCalendar, rowStrip, thirdName, type GardenCalendar } from '../src/core/garden-calendar.ts';
import { parsePlant, parseThird, THIRDS, type Plant } from '../src/core/garden-plants.ts';
import { normalize } from '../src/core/normalize.ts';
import { loadPlants } from '../src/io/garden-plants-load.ts';
import { PLANTS_INDEX, plantsIndexText } from '../tools/library/plants-index.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/garden/year.yaml');
const PLANTS = loadPlants();
const house = (text = readFileSync(FIXTURE, 'utf8')) => normalize(HouseDocument.parse(text).raw());
const TODAY = '2026-12-30';
const fixture = (opts = {}) => gardenCalendar(house(), PLANTS, { today: TODAY, ...opts });
const th = (s: string) => parseThird(s)!;
const bed = (cal: GardenCalendar, id: string | null) => cal.beds.find((b) => b.bed === id)!;
const row = (cal: GardenCalendar, id: string | null, plant: string) => bed(cal, id).rows.find((r) => r.plant === plant)!;

/** A plant with only what a test needs. */
function plant(id: string, more: string): Plant {
  const r = parsePlant(`format: home-studio-plant/1\nid: ${id}\nnames: {scientific: ${id}, sv: ${id}, en: ${id}}\ntype: perennial\nsize: {height: 0.5, spread: 0.5}\nevergreen: false\n`
    + `hardiness: {class: A}\nsun: [sun]\nsoil: {types: [any]}\nmoisture: [medium]\npruning: {group: none}\ndrawn: {as: bed}\nsources: [{name: made up}]\n${more}\n`);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.plant;
}
const garden = (plants: string) => house(`house: G\nsite:\n  plot: [-20, -20, 30, 30]\n  features:\n    - {id: b, type: bed, name: Border, points: [[0, 0], [4, 0], [4, 4], [0, 4]], plants: [${plants}]}\nfloors: [{id: g, z: 0, walls: []}]\n`);

describe('rows', () => {
  const cal = fixture();
  test('beds with a named plant in the file order, then what stands in no bed; an empty bed is left out', () => {
    expect(cal.beds.map((b) => [b.bed, b.name])).toEqual([['front', 'Front border'], ['sunny', 'Sunny bed'], ['spring', 'Spring bed'], [null, 'elsewhere in the garden']]);
    expect(bed(cal, 'front').rows.map((r) => r.plant)).toEqual(['galanthus-nivalis', 'narcissus-pseudonarcissus', 'paeonia-lactiflora', 'geranium-incognitum']);
    expect([cal.planted, cal.unnamed]).toEqual([21, 1]);
  });
  test('a planting whose middle lies in a bed is a row of that bed', () => {
    const r = row(cal, 'sunny', 'calamagrostis-karl-foerster');
    expect(r.things.map((x) => [x.kind, x.uid])).toEqual([['planting', 'grasses']]);
    expect(r.count).toBeGreaterThan(1);
  });
  test('several things of one plant are one row: counts add up, every cultivar is named', () => {
    const r = row(cal, null, 'malus-domestica');
    expect(r).toMatchObject({ count: 2, cultivars: ['Aroma', 'Discovery'], known: true, planned: false, names: { sv: 'Äpple' } });
    expect(r.things.map((x) => x.uid)).toEqual(['apple-1', 'apple-2']);
    expect(row(cal, null, 'thuja-occidentalis').count).toBeNull();      // a hedge does not say how many
  });
  test('bloom with its colours, leaves, autumn colour, berries and winter interest, each in its thirds', () => {
    const peony = row(cal, 'front', 'paeonia-lactiflora').lanes;
    expect(peony.bloom).toMatchObject({ periods: [[th('jun-2'), th('jul-1')]], colours: ['pink', 'white', 'red'] });
    expect(peony.bloom!.at.flatMap((on, i) => (on ? [i + 1] : []))).toEqual([17, 18, 19]);
    expect(peony.foliage!.colours).toEqual(['red']);
    expect(Object.keys(peony)).toEqual(['bloom', 'foliage']);
    const birch = row(cal, null, 'betula-pendula').lanes;
    expect(birch.autumn).toMatchObject({ periods: [[th('sep-3'), th('oct-2')]], colours: ['yellow'] });
    expect(birch.winter!.what).toContain('bark');
    expect(row(cal, null, 'malus-domestica').lanes.berries!.colours).toEqual(['red', 'yellow', 'green']);
    expect(rowStrip(row(cal, null, 'malus-domestica'))).toBe('.............***......oooooooo......');
  });
  test('a period over the new year is on both sides of it', () => {
    const at = row(cal, null, 'betula-pendula').lanes.winter!.at;      // nov-1 to apr-3
    expect([at[0], at[11], at[12], at[29], at[30], at[35]]).toEqual([true, true, false, false, true, true]);
    expect(at.length).toBe(THIRDS);
  });
  test('a plant the library does not know keeps its row and is listed', () => {
    expect(row(cal, 'front', 'geranium-incognitum')).toMatchObject({ known: false, names: null, type: null, lanes: {}, count: 5 });
    expect(cal.unknown).toEqual(['geranium-incognitum']);
    expect(bed(cal, 'front').summary.plants).toBe(3);
  });
  test('planned and not yet planted things count and are flagged', () => {
    const cherry = row(cal, null, 'prunus-avium'), sedum = row(cal, 'sunny', 'hylotelephium-herbstfreude');
    expect([cherry.planned, cherry.things[0]!.planned, cherry.things[0]!.future]).toEqual([true, true, false]);
    expect([sedum.planned, sedum.things[0]!.planned, sedum.things[0]!.future]).toEqual([true, false, true]);
    expect(bed(cal, 'sunny').summary.bloom[th('sep-1') - 1]).toBe(2);      // the sedum and the catmint
    expect(row(gardenCalendar(house(), PLANTS), 'sunny', 'hylotelephium-herbstfreude').planned).toBe(false);      // without a date for today nothing is "later"
    expect(row(cal, 'front', 'narcissus-pseudonarcissus').planned).toBe(false);      // 2022-10
  });
  test('the record marks what is guessed', () => {
    expect(row(cal, 'front', 'galanthus-nivalis').lanes.bloom!.guessed).toBe(PLANTS.find((p) => p.id === 'galanthus-nivalis')!.guessed !== undefined);
  });
});

describe('summaries', () => {
  const cal = fixture();
  test('how many plants are in bloom, and offer anything, in each third', () => {
    const s = bed(cal, 'front').summary;
    expect(countStrip(s.bloom)).toBe('......11111111..111.................');
    expect(countStrip(s.interest)).toBe('......11111222..111.................');
    expect(countStrip([0, 3, 12])).toBe('.3+');
  });
  test('the garden counts a plant once, also when it grows in two beds', () => {
    expect(cal.garden.plants).toBe(15);
    const twice = gardenCalendar(house(readFileSync(FIXTURE, 'utf8').replace('- {plant: nepeta-x-faassenii, count: 5}', '- {plant: nepeta-x-faassenii, count: 5}\n        - {plant: galanthus-nivalis}')), PLANTS);
    expect(twice.garden.plants).toBe(15);
    expect(twice.garden.bloom[th('mar-2') - 1]).toBe(1);
  });
});

describe('gaps', () => {
  test('runs of empty thirds inside the season, the short ones left out', () => {
    const counts = Array.from({ length: THIRDS }, () => 1);
    for (const t of [10, 15, 16, 20, 21, 22, 27, 28, 29]) counts[t - 1] = 0;
    expect(emptyRuns(counts, BLOOM_SEASON)).toEqual([[15, 16], [20, 22]]);      // one third in April and one at the season's end are no gaps
    expect(emptyRuns(counts, BLOOM_SEASON, 1)).toEqual([[10, 10], [15, 16], [20, 22], [27, 27]]);
    expect(emptyRuns(counts.map(() => 0), BLOOM_SEASON)).toEqual([BLOOM_SEASON]);
  });
  test('no bloom, with leaves to look at: a bloom gap, in a plain sentence', () => {
    const cal = gardenCalendar(garden('{plant: a}, {plant: b}'), [plant('a', 'bloom: {periods: [apr-1, jun-2], colours: [white]}\nfoliage: {periods: [apr-1, oct-3]}\nwinter: {periods: [nov-1, mar-3], what: stems}'), plant('b', 'bloom: {periods: [aug-3, sep-3], colours: [blue]}')]);
    expect(calendarGaps(cal).filter((g) => g.bed === 'b')).toEqual([{ bed: 'b', name: 'Border', kind: 'bloom', from: th('jun-3'), to: th('aug-2'), thirds: 6, text: 'Border: nothing in bloom from late June to mid August' }]);
    expect(cal.gaps.map((g) => g.text)).toEqual(['The whole garden: nothing in bloom from late June to mid August']);
  });
  test('nothing at all is said once; winter is its own question', () => {
    const cal = gardenCalendar(garden('{plant: a}'), [plant('a', 'bloom: {periods: [may-1, jun-1], colours: [white]}\nfoliage: {periods: [jun-2, jul-3]}')]);
    expect(bed(cal, 'b').gaps.map((g) => [g.kind, g.text])).toEqual([
      ['bloom', 'Border: nothing in bloom from mid June to late September'],      // leaves until late July: not inside the empty stretch
      ['interest', 'Border: nothing in bloom and nothing else to look at from early April to late April'],
      ['interest', 'Border: nothing in bloom and nothing else to look at from early August to late October'],
      ['winter', 'Border: nothing to look at in winter, from November to February'],
    ]);
  });
  test('a flower over the new year fills the winter', () => {
    const cal = gardenCalendar(garden('{plant: a}'), [plant('a', 'bloom: {periods: [[dec-2, jan-2], [apr-1, oct-3]], colours: [white]}')]);
    expect(calendarGaps(cal)).toEqual([]);
    expect(gapsText(cal)).toContain('no gaps');
  });
  test('winter is November to February: bloom in March is bloom, and does not answer for the winter', () => {
    const kinds = (bloom: string) => { const c = gardenCalendar(garden('{plant: a}'), [plant('a', `bloom: {periods: [${bloom}], colours: [white]}`)]); return [bed(c, 'b').gaps.map((g) => g.kind), bed(c, 'b').summary.bloom.length, bed(c, 'b').summary.bloom[th('mar-2') - 1]]; };
    expect(kinds('[mar-1, mar-3], [apr-1, oct-3]')).toEqual([['winter'], THIRDS, 1]);
    expect(kinds('[feb-3, mar-3], [apr-1, oct-3]')).toEqual([[], THIRDS, 1]);
    expect(kinds('[jan-1, feb-3], [apr-1, oct-3]')).toEqual([[], THIRDS, 0]);      // nothing in March: a gap to neither question
  });
  test('bars from March to October: the summary names the season that was checked, not the span of the bars (#1045)', () => {
    const cal = gardenCalendar(garden('{plant: a}'), [plant('a', 'bloom: {periods: [[mar-1, oct-3]], colours: [white]}\nwinter: {periods: [nov-1, feb-3], what: stems}')]);
    const drawn = cal.garden.bloom.flatMap((n, i) => (n ? [i + 1] : []));
    expect([drawn[0], drawn.at(-1)]).toEqual([th('mar-1'), th('oct-3')]);      // wider than what is checked
    const month = (t: number) => new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2001, Math.floor((t - 1) / 3), 1)));
    expect(gapsText(cal)).toContain(`no gaps where they are looked for: in flowering from ${month(BLOOM_SEASON[0])} to ${month(BLOOM_SEASON[1])},`);
  });

  test('a bed of unknown plants has no gaps: nothing is known', () => {
    const cal = gardenCalendar(garden('{plant: nobody-knows}'), PLANTS);
    expect([calendarGaps(cal), cal.unknown, cal.garden.plants]).toEqual([[], ['nobody-knows'], 0]);
    expect(gapsText(cal)).toContain('no plant of this garden is in the plant library');
  });
  test('the fixture: the beds have gaps, what stands in no bed has none of its own, the whole garden has none', () => {
    const cal = fixture();
    expect(calendarGaps(cal).map((g) => g.text)).toEqual([
      'Front border: nothing in bloom and nothing else to look at from late May to early June',
      'Front border: nothing in bloom and nothing else to look at from mid July to late October',
      'Front border: nothing to look at in winter, from November to February',
      'Sunny bed: nothing in bloom from early April to late May',
      'Sunny bed: nothing in bloom and nothing else to look at from early April to late April',
      'Spring bed: nothing in bloom from late June to late September',
      'Spring bed: nothing in bloom and nothing else to look at from late June to early August',
    ]);
    expect([bed(cal, null).gaps, cal.gaps]).toEqual([[], []]);
  });
  test('the names of thirds', () => expect([thirdName(1), thirdName(17), thirdName(36)]).toEqual(['early January', 'mid June', 'late December']));
});

describe('peaks', () => {
  /** A bed whose plants flower in the given periods. */
  const peaks = (...periods: string[]) => {
    const ids = periods.map((_, i) => `p${i}`), cal = gardenCalendar(garden(ids.map((p) => `{plant: ${p}}`).join(', ')), periods.map((p, i) => plant(`p${i}`, p ? `bloom: {periods: [${p}], colours: [white]}` : 'foliage: {periods: [apr-1, oct-3]}')));
    return bed(cal, 'b').peaks;
  };
  test('most in bloom at once and a bloom gap elsewhere: who, when, the gap and what would help', () => {
    const [p, ...more] = peaks('may-3, jun-2', 'may-3, jun-2', 'jun-1, jun-2', 'may-3, jun-3', 'apr-1, apr-3');
    expect(more).toEqual([]);
    expect(p).toEqual({ bed: 'b', name: 'Border', kind: 'together', from: th('may-3'), to: th('jun-2'), thirds: 3, plants: ['p0', 'p1', 'p2', 'p3'], of: 5, gap: { from: th('jul-1'), to: th('sep-3') },
      text: 'Border: 4 of its 5 flowering plants bloom at the same time between late May and mid June, and nothing flowers from early July to late September. Something for late summer would spread it out.' });
  });
  test('the longest gap is the one that is named', () => {
    expect(peaks('jun-1, aug-3', 'jun-1, jun-2', 'jun-1, jun-1')[0]!.text).toBe('Border: all 3 of its flowering plants bloom at the same time in early June, and nothing flowers from early April to late May. Something for spring would spread it out.');
  });
  test('bloom spread over the season is no peak', () => {
    expect(peaks('apr-1, may-1', 'may-1, jun-1', 'jun-1, jul-2', 'jul-1, aug-2', 'aug-1, sep-3')).toEqual([]);
    expect(peaks('apr-1, may-1', 'jun-1, jun-3', 'aug-1, sep-3')).toEqual([]);      // gaps, but never together
    expect(peaks('apr-1, sep-3', 'jun-1, jul-1', 'jun-1, aug-2', 'jul-1, sep-1')).toEqual([]);      // together, but no gap and no short span
  });
  test('together for more than three months is steady flowering', () => {
    const run = (to: string) => peaks(...Array.from({ length: 3 }, () => `jun-1, ${to}`)).map((p) => p.thirds);
    expect([run('aug-3'), run('sep-1')]).toEqual([[9], []]);
  });
  test('fewer than three flowering plants, or never three at once: none', () => {
    expect(peaks('jun-1, jun-2', 'jun-1, jun-2')).toEqual([]);
    expect(peaks('jun-1, jun-2', 'jun-1, jun-2', '', '')).toEqual([]);      // leaves only do not count
    expect(peaks('jun-1, jun-2', 'jun-1, jun-2', 'aug-1, aug-2')).toEqual([]);
  });
  test('nearly all in a short span is a peak too, though one plant flowers all season', () => {
    const p = peaks('apr-1, sep-3', 'may-1, may-2', 'may-2, jun-1', 'jun-1, jun-2', 'jun-1, jun-2')[0]!;
    expect(p).toMatchObject({ kind: 'span', plants: ['p1', 'p2', 'p3', 'p4'], of: 5, gap: null });
    expect(p.text).toBe('Border: 4 of its 5 flowering plants do all their flowering from early May to mid June. Something that flowers earlier or later would spread it out.');
    // one after the other in the span, and nothing after it
    expect(peaks('may-1, may-1', 'may-2, may-2', 'may-3, may-3')[0]).toMatchObject({ kind: 'span', from: th('may-1'), to: th('may-3'), gap: { from: th('jun-1'), to: th('sep-3') } });
  });
  test('the whole garden has its own, counted over all beds; a peak without a gap is said beside "no gaps"', () => {
    const cal = gardenCalendar(garden('{plant: a}, {plant: b}, {plant: c}, {plant: d}, {plant: e}'), [plant('a', 'bloom: {periods: [apr-1, oct-3], colours: [white]}\nwinter: {periods: [nov-1, feb-3], what: stems}'), ...['b', 'c', 'd', 'e'].map((id) => plant(id, 'bloom: {periods: [jun-1, jun-2], colours: [white]}'))]);
    expect(cal.peaks.map((p) => [p.bed, p.name, p.plants.length, p.of])).toEqual([[null, 'The whole garden', 4, 5]]);
    expect(gapsText(cal).split('\n').slice(0, 3).map((l) => l.slice(0, 20))).toEqual(['Border: 4 of its 5 f', 'The whole garden: 4 ', 'no gaps where they a']);
  });
  test('the fixture: two beds peak, the front border and what stands in no bed do not, nor the whole garden', () => {
    expect(calendarPeaks(fixture()).map((p) => [p.bed, p.kind, p.plants.length, p.of])).toEqual([['spring', 'together', 4, 5]]);      // Sunny bed's four meet in August, but it flowers from June to September: no peak
  });
});

describe('the reference zone', () => {
  test('said always; and that the plot is in another zone, or has none', () => {
    expect(fixture().reference).toMatchObject({ zone: 3, site_zone: 4, differs: true });
    expect(fixture().reference.note).toContain('zone 4: spring comes later and autumn earlier');
    const at = (zone: string) => gardenCalendar(house(readFileSync(FIXTURE, 'utf8').replace('climate: {zone: 4, zone_source: made up}', zone)), PLANTS).reference;
    expect(at('climate: {zone: 3}')).toEqual({ zone: 3, site_zone: 3, differs: false, note: 'Periods are for growing zone 3 (the reference zone of the plant library).' });
    expect(at('climate: {zone: 1}').note).toContain('spring comes earlier');
    expect(at('climate: {soil: clay}')).toMatchObject({ site_zone: null, differs: false });
    expect(at('climate: {soil: clay}').note).toContain('no zone set');
  });
  test('the dates are the library\'s whatever the zone', () => {
    const at = (zone: number) => rowStrip(row(gardenCalendar(house(readFileSync(FIXTURE, 'utf8').replace('zone: 4', `zone: ${zone}`)), PLANTS), null, 'syringa-vulgaris'));
    expect(at(7)).toBe(at(1));
  });
});

describe('one bed', () => {
  test('by uid or by name in any case', () => {
    const cal = fixture();
    expect([bedMatch(cal, 'sunny')?.bed, bedMatch(cal, 'front BORDER')?.bed, bedMatch(cal, 'nope')]).toEqual(['sunny', 'front', null]);
    const one = fixture({ bed: 'Sunny bed' });
    expect(one.beds.map((b) => b.bed)).toEqual(['sunny']);
    expect([one.garden.plants, one.gaps, one.unknown]).toEqual([4, [], []]);
    expect(fixture({ bed: 'nope' }).beds).toEqual([]);
  });
});

describe('as text', () => {
  test('one line per plant with 36 characters, the counts, the gaps, the unknown and the zone', () => {
    const lines = calendarText(fixture()).split('\n');
    const at = (start: string) => lines.find((l) => l.trim().startsWith(start))!;
    expect(lines[0]!.trim()).toBe('J  F  M  A  M  J  J  A  S  O  N  D');
    expect(lines[1]).toBe('Front border (front):');
    expect(at('Garden peony (paeonia-lactiflora) "Sarah Bernhardt"')).toMatch(/ \.{11}fff\.\.\*\*\*\.{17}  x3/);
    expect(at('geranium-incognitum')).toMatch(/\?{36}  x5, unknown plant: not in the library$/);
    expect(at('Sedum')).toContain('not planted yet');
    expect(lines).toContain('elsewhere in the garden:');
    expect(lines).toContain('The whole garden (15 known plants):');
    expect(lines).toContain('  gap: Sunny bed: nothing in bloom from early April to late May');
    expect(lines.find((l) => l.startsWith('  peak: Spring bed: 4 of its 5 flowering plants'))).toBeDefined();
    expect(lines.at(-1)).toContain('Periods are for growing zone 3');
    expect(lines.at(-2)).toBe('* in bloom, o berries, a autumn colour, f leaves, w winter interest, . nothing');
    // the strips stand under each other
    const col = lines[0]!.indexOf('J');
    for (const l of lines.filter((x) => /^  \S/.test(x) && !/^  (gap|peak):/.test(x))) expect([l, l.slice(col, col + THIRDS).length, /^[.*oafw?0-9+]+$/.test(l.slice(col, col + THIRDS))]).toEqual([l, THIRDS, true]);
  });
  test('nothing named, and nothing planted', () => {
    const none = gardenCalendar(house('house: G\nsite:\n  plot: [-9, -9, 9, 9]\n  outdoor: [{id: t, type: tree, at: [5, 5]}]\nfloors: [{id: g, z: 0, walls: []}]\n'), PLANTS);
    expect(calendarText(none)).toContain('no planted thing says which plant it is (1 planted)');
    expect(calendarText(none)).toContain('growing zone 3');
    const bare = gardenCalendar(house('house: G\nfloors: [{id: g, z: 0, walls: []}]\n'), PLANTS);
    expect(calendarText(bare)).toContain('nothing is planted in this garden');
    expect(gapsText(bare)).toContain('nothing is planted in this garden');
  });
});

describe('the commands', () => {
  const run = async (...argv: string[]) => {
    const out: string[] = [], err: string[] = [], log = console.log, error = console.error;
    console.log = (s: string) => out.push(s); console.error = (s: string) => err.push(s);
    try { return { code: await runGarden(argv), out: out.join('\n'), err: err.join('\n') }; } finally { console.log = log; console.error = error; }
  };
  test('garden calendar: the chart, one bed, JSON', async () => {
    const all = await run('calendar', FIXTURE);
    expect(all.code).toBe(0);
    expect(all.out).toContain('Front border (front):');
    expect(all.out).toContain('The whole garden (15 known plants):');
    const one = await run('calendar', FIXTURE, '--bed', 'sunny');
    expect(one.out).not.toContain('Front border');
    const json = JSON.parse((await run('calendar', FIXTURE, '--bed=Front border', '--json')).out);
    expect(json).toMatchObject({ version: 1, reference: { zone: 3, site_zone: 4, differs: true }, unknown: ['geranium-incognitum'], planted: 21, unnamed: 1 });
    expect(json.beds).toHaveLength(1);
    expect(json.beds[0].rows[2]).toMatchObject({ plant: 'paeonia-lactiflora', known: true, count: 3, cultivars: ['Sarah Bernhardt'], planned: false,
      strip: '...........fff..***.................', bloom: { periods: [['jun-2', 'jul-1']], colours: ['pink', 'white', 'red'] },
      things: [{ uid: 'front', src: 'site.features[0].plants[2]', kind: 'bed', planted: '2021-09-12' }] });
    expect(json.beds[0].rows[3]).toMatchObject({ plant: 'geranium-incognitum', known: false, strip: null });
    expect(json.beds[0].gaps[0]).toMatchObject({ bed: 'front', kind: 'interest', from: 'may-3', to: 'jun-1', thirds: 2 });
    expect(json.beds[0].summary.bloom).toHaveLength(36);
    expect(calendarJson(fixture()).garden.plants).toBe(15);
  });
  test('garden gaps: a sentence each, and JSON', async () => {
    const text = await run('gaps', FIXTURE);
    expect(text.out.split('\n')).toEqual([
      'Front border: nothing in bloom and nothing else to look at from late May to early June',
      'Front border: nothing in bloom and nothing else to look at from mid July to late October',
      'Front border: nothing to look at in winter, from November to February',
      'Sunny bed: nothing in bloom from early April to late May',
      'Sunny bed: nothing in bloom and nothing else to look at from early April to late April',
      'Spring bed: nothing in bloom from late June to late September',
      'Spring bed: nothing in bloom and nothing else to look at from late June to early August',
      'Spring bed: 4 of its 5 flowering plants bloom at the same time between mid May and early June, and nothing flowers from late June to late September. Something for late summer would spread it out.',
      'not counted, as the plant library does not know them: geranium-incognitum',
      'Periods are for growing zone 3 (the reference zone of the plant library). This plot is in zone 4: spring comes later and autumn earlier than shown; the dates are not shifted yet.',
    ]);
    const json = JSON.parse((await run('gaps', FIXTURE, '--json')).out);
    expect(json).toMatchObject({ version: 1, reference: { zone: 3 }, unknown: ['geranium-incognitum'] });
    expect(json.gaps.map((g: any) => [g.bed, g.kind, g.from, g.to])).toEqual([['front', 'interest', 'may-3', 'jun-1'], ['front', 'interest', 'jul-2', 'oct-3'], ['front', 'winter', 'nov-1', 'feb-3'], ['sunny', 'bloom', 'apr-1', 'may-3'], ['sunny', 'interest', 'apr-1', 'apr-3'], ['spring', 'bloom', 'jun-3', 'sep-3'], ['spring', 'interest', 'jun-3', 'aug-1']]);
    expect(json.peaks.map((p: any) => p.bed)).toEqual(['spring']);
    expect(json.peaks[0]).toEqual({ bed: 'spring', name: 'Spring bed', kind: 'together', from: 'may-2', to: 'jun-1', thirds: 3, of: 5, gap: { from: 'jun-3', to: 'sep-3' },
      plants: ['spiraea-x-cinerea-grefsheim', 'malus-domestica', 'syringa-vulgaris', 'rhododendron-catawbiense-grandiflorum'], text: calendarPeaks(fixture())[0]!.text });
    const whole = JSON.parse((await run('calendar', FIXTURE, '--json')).out);
    expect([whole.beds.map((b: any) => b.peaks.length), whole.peaks]).toEqual([[0, 0, 1, 0], []]);
  });
  test('wrong usage, a missing file, no such bed, help', async () => {
    expect((await run('calendar')).code).toBe(1);
    expect((await run('calendar', FIXTURE, '--nope')).err).toContain('unknown option --nope');
    expect((await run('gaps', FIXTURE, '--bed', 'front')).code).toBe(1);
    expect((await run('calendar', FIXTURE, '--bed')).code).toBe(1);
    expect((await run('calendar', join(import.meta.dir, 'no-such-house.yaml'))).code).toBe(2);
    const none = await run('calendar', FIXTURE, '--bed', 'nope');
    expect([none.code, none.err]).toEqual([4, "no bed with a named plant is called 'nope'; there are: Front border (front), Sunny bed (sunny), Spring bed (spring)"]);
    const help = await run('calendar', '--help');
    expect([help.code, help.out.includes('PERIODS ARE FOR GROWING ZONE 3'), (await run('--help')).out.includes('garden calendar --help')]).toEqual([0, true, true]);
    expect((await run('list', FIXTURE)).code).toBe(0);      // the list is as it was
  });
});

describe('the plant index for the editor', () => {
  test('library/plants/index.json is what the YAML files give (bun run library:plants)', () => {
    expect(readFileSync(PLANTS_INDEX, 'utf8')).toBe(plantsIndexText(PLANTS));
  });
  test('every plant is there whole, one a line, and reads back as the same record', () => {
    const text = readFileSync(PLANTS_INDEX, 'utf8'), index = JSON.parse(text);
    expect([index.format, index.reference_zone, index.plants.length]).toEqual(['home-studio-plants/1', 3, PLANTS.length]);
    expect(index.plants).toEqual(JSON.parse(JSON.stringify(PLANTS)));
    expect(text.split('\n').length).toBe(PLANTS.length + 3);
    // the chart made from the index is the one made from the files
    expect(gardenCalendar(house(), index.plants, { today: TODAY })).toEqual(fixture());
  });
});
