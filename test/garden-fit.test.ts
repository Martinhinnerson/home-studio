// Does each plant fit its place (#1015): every kind of finding, what is not judged, and the command.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fitSun, fitText, gardenFit, type FitFinding } from '../src/core/garden-fit.ts';
import type { Plant } from '../src/core/garden-plants.ts';
import { loadHouse } from '../src/core/index.ts';
import { loadPlants } from '../src/io/garden-plants-load.ts';

const PLANTS = loadPlants(), PLACE = { latitude: 59.5, longitude: 15, north: 0 };
const FILE = join(import.meta.dir, 'fixtures/garden/fit.yaml'), TEXT = readFileSync(FILE, 'utf8');
const read = (text: string) => loadHouse(text).house;
const HOUSE = read(TEXT), FIT = gardenFit(HOUSE, PLANTS, { sun: fitSun(HOUSE, PLANTS, PLACE, { year: 2026 }) });
const all = (fit = FIT) => fit.groups.flatMap((g) => g.findings);
const of = (uid: string, kind?: string, fit = FIT) => all(fit).filter((f) => f.uid === uid && (!kind || f.kind === kind));

/** A garden without a house: things, features and the climate. */
const garden = (outdoor: string, o: { features?: string; climate?: string; site?: string } = {}) => `house: G
site:
  plot: [-30, -30, 30, 30]
${o.climate ? `  climate: ${o.climate}\n` : ''}${o.site ? `  ${o.site}\n` : ''}  outdoor: [${outdoor}]
  features: [${o.features ?? ''}]
floors:
  - {id: ground, z: 0, height: 2.6, walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 6], outer: true}, {from: [8, 6], to: [0, 6], outer: true}, {from: [0, 6], to: [0, 0], outer: true}], rooms: [{key: r, rects: [[0, 0, 8, 6]]}]}
`;
const fit = (text: string, plants: readonly Plant[] = PLANTS) => gardenFit(read(text), plants);
const kinds = (fs: FitFinding[]) => fs.map((f) => `${f.level} ${f.kind}`);

test('hardiness: too cold is a problem; at its own limit and easily hardy are nothing', () => {
  expect(of('cherry')).toMatchObject([{ level: 'problem', kind: 'hardiness', plant: 'prunus-avium', bed: null, src: 'site.outdoor[0]', used: { zone: 3, site_zone: 4, exposure: 'windy' }, certainty: 'unmarked' }]);
  expect(of('cherry')[0]!.text).toBe('Cherry (Sweet cherry): too cold here: it is given for growing zones 1 to 3, and the plot is in zone 4.');
  expect(of('cherry')[0]!.record_note).toContain('Stella');
  expect(of('apple', 'hardiness')).toEqual([]);      // zone 4 on a plot in zone 4
  expect(of('birch', 'hardiness')).toEqual([]);
  // a zone nobody found in a source says so when the plot is colder
  const f = all(fit(garden('{id: f, name: Bush, type: bush, at: [-1.2, 3], plant: forsythia-x-intermedia}', { climate: '{zone: 5}' }))).find((x) => x.kind === 'hardiness')!;
  expect(f).toMatchObject({ level: 'problem', certainty: 'guessed' });
  expect(f.text).toMatch(/The hardiness in its plant record is a guess\.$/);
});

test('hardiness: a named variety is told to be checked by its own zone', () => {
  const said = (more: string) => all(fit(garden(`{id: a, type: tree, at: [20, 20], plant: malus-domestica${more}}`, { climate: '{zone: 5}' })))[0]!.text;
  expect(said(', cultivar: Aroma')).toBe("a (Apple 'Aroma'): too cold here: it is given for growing zones 1 to 4, and the plot is in zone 5. Varieties differ: check its own zone.");
  expect(said('')).not.toContain('Varieties');
});

test('hardiness: no zone on the plot is one note for the garden, and none when nothing has a zone', () => {
  const none = fit(garden('{id: a, type: tree, at: [20, 20], plant: prunus-avium}, {id: b, type: tree, at: [-20, 20], plant: malus-domestica}'));
  expect(none.zone).toBeNull();
  expect(none.garden).toHaveLength(1);
  expect(none.garden[0]).toMatchObject({ level: 'note', uid: null, kind: 'hardiness' });
  expect(none.garden[0]!.text).toContain('https://zonkartan.se/');
  expect(all(none)).toEqual([]);
  expect(fit(garden('', { features: '{type: bed, name: B, points: [[10, 10], [20, 10], [20, 20], [10, 20]], plants: [{plant: hosta, count: 3}]}' })).garden).toEqual([]);
});

test("hardiness: a perennial's letter is judged only where its record ties it to a zone", () => {
  const bed = (plant: string, zone: number) => all(fit(garden('', { climate: `{zone: ${zone}}`, features: `{id: b, type: bed, points: [[10, 10], [20, 10], [20, 20], [10, 20]], plants: [{plant: ${plant}, count: 3}]}` })));
  expect(kinds(bed('lavandula-angustifolia', 3))).toEqual(['caution hardiness']);
  expect(bed('lavandula-angustifolia', 2)).toEqual([]);
  for (const p of ['hosta', 'nepeta-x-faassenii', 'galanthus-nivalis', 'paeonia-lactiflora']) expect(bed(p, 8)).toEqual([]);
});

test('sun: too little for a sun lover, the low sun north of a house too, and too much for a shade plant', () => {
  const rose = of('rose-north', 'sun')[0]!, lavender = of('north', 'sun')[0]!, hosta = of('south', 'sun');
  expect(rose).toMatchObject({ level: 'caution', used: { needs: ['sun'], class: 'part_shade', midday: 0 } });
  expect(rose.text).toContain('none of it in the middle of the day');
  expect(lavender).toMatchObject({ plant: 'lavandula-angustifolia', used: { class: 'part_shade' } });
  expect(of('north', 'sun')).toHaveLength(1);             // the hosta there is content
  expect(hosta).toMatchObject([{ level: 'caution', plant: 'hosta', used: { class: 'full_sun' } }]);
  expect(hosta[0]!.text).toContain('too much sun: it wants part shade or shade');
  expect(of('cherry', 'sun')).toEqual([]);
  const dark = gardenFit(HOUSE, PLANTS, { sun: null });
  expect(dark.sun).toBe(false);
  expect(all(dark).some((f) => f.kind === 'sun')).toBe(false);
});

test('soil and moisture: the bed, else the plot; loam suits all; what is not said is not judged', () => {
  expect(of('north', 'soil').map((f) => [f.plant, f.level])).toEqual([['lavandula-angustifolia', 'caution'], ['hosta', 'note']]);
  expect(of('north', 'moisture').map((f) => f.plant)).toEqual(['lavandula-angustifolia']);
  expect(of('south', 'soil')).toMatchObject([{ plant: 'hosta', used: { soil: 'sand', needs: ['humus-rich', 'loam'] } }]);
  expect(of('south', 'moisture')[0]!.text).toContain('too dry');
  expect(of('rose-north', 'soil')).toEqual([]);           // clay is a rose's own
  expect(of('apple', 'soil')).toEqual([]);
  const lone = (soil: string) => kinds(all(fit(garden('{id: h, type: bush, at: [20, 20], plant: hydrangea-paniculata}', { climate: `{zone: 1, soil: ${soil}}` }))));
  expect(lone('sand')).toEqual(['caution soil']);
  expect(lone('unknown')).toEqual([]);
  // an ordinary bed for a plant of dry ground, said and not said
  const dry = (more: string) => kinds(all(fit(garden('', { features: `{id: b, type: bed, points: [[10, 10], [20, 10], [20, 20], [10, 20]], ${more}plants: [{plant: lavandula-angustifolia, count: 3}]}` }))));
  expect(dry('moisture: normal, ')).toEqual(['note moisture']);
  expect(dry('')).toEqual([]);
});

test('room: a building, the edge of the plot, a fence, and a hedge that is clipped', () => {
  expect(of('birch')).toMatchObject([{ level: 'caution', kind: 'space', used: { half_spread: 4 } }]);
  expect(of('lilac', 'space')).toMatchObject([{ level: 'caution', used: { distance: 0.7, near: 'edge' } }]);
  expect(of('thuja')).toMatchObject([{ level: 'caution', used: { distance: 0.1, near: 'edge' } }]);
  const by = (thing: string, features = '') => all(fit(garden(thing, { features }))).filter((f) => f.kind === 'space');
  const fence = '{id: fence, name: Fence, type: fence, points: [[-20, -10], [20, -10]]}';
  expect(by('{id: l, type: bush, at: [-10, -9], plant: syringa-vulgaris}', fence)).toMatchObject([{ level: 'caution', used: { near: 'fence' } }]);
  expect(by('{id: l, type: bush, at: [-10, -8.2], plant: syringa-vulgaris}', fence)).toMatchObject([{ level: 'note' }]);
  expect(by('{id: l, type: bush, at: [-10, -7], plant: syringa-vulgaris}', fence)).toEqual([]);
  // a hedge may end against the house and cross a fence; what is low does not mind a wall
  expect(by('', '{id: h, type: hedge, points: [[8.1, 3], [20, 3]], width: 0.8, height: 1.5, plant: thuja-occidentalis}')).toEqual([]);
  expect(by('{id: r, type: bush, at: [3, -0.3], plant: lavandula-angustifolia}')).toEqual([]);
});

test('room: two woody plants, a bush under a tree, a group of one kind', () => {
  expect(of('spirea-2', 'space')).toMatchObject([{ level: 'caution', used: { distance: 0.9, near: 'rhodo' } }]);
  expect(of('rhodo', 'space')).toEqual([]);               // said once, about the smaller
  expect(of('spirea-1', 'space').map((f) => f.level)).toEqual(['note', 'note']);
  const near = (x: number, plant: string, type = 'bush') => kinds(all(fit(garden(`{id: a, type: tree, at: [20, 20], plant: betula-pendula}, {id: b, type: ${type}, at: [${20 - x}, 20], plant: ${plant}}`))).filter((f) => f.kind === 'space'));
  expect(near(1.6, 'spiraea-x-cinerea-grefsheim')).toEqual([]);
  expect(near(0.3, 'spiraea-x-cinerea-grefsheim')).toEqual(['caution space']);
  expect(near(3, 'betula-pendula', 'tree')).toEqual(['caution space']);
});

test('room: a list in a bed against the bed, bulbs left out', () => {
  expect(of('south', 'space')).toMatchObject([{ level: 'note', plant: null, used: { count: 12, area: 3, plants: ['hosta'] } }]);
  const bed = (n: number | null) => kinds(all(fit(garden('', { features: `{id: b, name: Bed, type: bed, points: [[10, 10], [13, 10], [13, 11], [10, 11]], plants: [{plant: hosta${n ? `, count: ${n}` : ''}}, {plant: galanthus-nivalis, count: 900}]}` }))));
  expect([bed(30), bed(4), bed(null)]).toEqual([['caution space'], [], []]);
});

test('unknown plants and things without one are counted, not judged; one bed alone', () => {
  expect(FIT.unknown).toEqual([{ plant: 'acer-incognitum', count: 1 }, { plant: 'no-such-plant', count: 1 }]);
  expect(FIT.no_plant).toBe(1);
  expect(FIT.judged).toBe(13);
  expect(FIT.counts.problem + FIT.counts.caution + FIT.counts.note).toBe(all().length);
  const one = gardenFit(HOUSE, PLANTS, { bed: 'north bed' });
  expect(one.groups.map((g) => g.bed)).toEqual(['north']);
  expect(one.no_plant).toBe(0);
  const text = fitText(FIT);
  expect(text.indexOf('problem')).toBeLessThan(text.indexOf('caution'));
  expect(text).toContain('not judged, not in the plant library: acer-incognitum, no-such-plant');
});

test('home-studio garden fit: text, --json, --bed, a house with no position, and the exit codes', () => {
  const run = (...args: string[]) => { const r = Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'garden', 'fit', ...args]); return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() }; };
  const text = run(FILE);
  expect(text.code).toBe(0);
  expect(text.out).toMatch(/North bed \(north\)\n  caution  Rose at the back/);
  expect(text.out).toMatch(/13 plants judged: 1 problem, \d+ cautions, \d+ notes\n$/);
  const j = JSON.parse(run(FILE, '--json', '--bed', 'south').out);
  expect(j).toMatchObject({ version: 1, zone: 4, sun: true, garden: [], groups: [{ bed: 'south', name: 'South bed', plants: 2 }], unknown: [{ plant: 'no-such-plant', count: 1 }] });
  expect(Object.keys(j.groups[0].findings[0])).toEqual(expect.arrayContaining(['level', 'kind', 'uid', 'src', 'bed', 'plant', 'who', 'what', 'text', 'used', 'certainty']));
  const bare = run(join(import.meta.dir, 'fixtures/garden/house.yaml'));
  expect(bare.code).toBe(0);
  expect(bare.out.match(/sun not judged/g)).toHaveLength(1);
  expect(bare.out).toContain('site.geo');
  expect(run(FILE, '--bed', 'nowhere')).toMatchObject({ code: 4 });
  expect(run(FILE, '--odd').code).toBe(1);
  expect(run('/no/such/house.yaml').code).toBe(2);
});
