// What a drawing sheet calls things (#719): facades by compass side, inner walls by their room, openings by the code
// on the plan, materials and styles by name; and which elevations a set holds.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { drawingSet, type DrawingSetOptions } from '../src/export/drawing-set.ts';
import { elevationChoices, elevationSvg, pickElevations } from '../src/export/elevation.ts';
import { drawingSvg, houseCodes, measurementList } from '../src/export/drawing.ts';
import { sheetLanguage } from '../src/app/sheet-names.ts';
import { sectionSvg } from '../src/export/section.ts';
import { runDrawings } from '../src/cli/drawings.ts';

const HOUSE = (extra = '', wall = '') => `house: Names
${extra}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: s1, outer: true, thickness: 0.2, from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2, sill: 0.9, head: 2.1, style: casement}]}
      - {id: e1, outer: true, thickness: 0.2, from: [8, 0], to: [8, 5]}
      - {id: n1, outer: true, thickness: 0.2, from: [8, 5], to: [0, 5], openings: [{type: door, offset: 1, width: 0.9}]}
      - {id: w1, outer: true, thickness: 0.2, from: [0, 5], to: [0, 0]}
      - {id: m1, thickness: 0.1, from: [4, 0], to: [4, 5]${wall}}
    rooms:
      - {key: kitchen, name: "Kök <b>", rects: [[0.1, 0.1, 3.95, 4.9]], floor: floor_tiles}
      - {key: hall, name: Hall, rects: [[4.05, 0.1, 7.9, 4.9]], floor: wood_floor}
    furniture:
      - {type: round_table, at: [2, 4.4], size: [1, 1, 0.8]}
`;
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); expect(l.problems).toEqual([]); return { house: l.house, raw: l.document.raw() as any }; };
const NORTH = 'site: {geo: {lat: 59, lon: 18, north_deg: 90}}';
const texts = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
const plain = load(HOUSE()), turned = load(HOUSE(NORTH));

test('facades by the compass when north is known, else by the side of the plan', () => {
  const names = (h: typeof plain, language: 'en' | 'sv') => elevationChoices(h.house, h.raw, { language }).filter((c) => c.facade).map((c) => c.name);
  expect(names(plain, 'en')).toEqual(['Facade, bottom side', 'Facade, right side', 'Facade, top side', 'Facade, left side']);
  expect(names(plain, 'sv')).toEqual(['Fasad, nedre sidan', 'Fasad, högra sidan', 'Fasad, övre sidan', 'Fasad, vänstra sidan']);
  // the plan's up is east here
  expect(names(turned, 'en')).toEqual(['West facade', 'South facade', 'East facade', 'North facade']);
  expect(names(turned, 'sv')).toEqual(['Fasad mot väster', 'Fasad mot söder', 'Fasad mot öster', 'Fasad mot norr']);
});

test('an inner face by its room and wall, escaped, with the wall id only in the data', () => {
  const inner = elevationSvg(plain.house, plain.raw, 'n1', { face: 'inner', date: '' });
  expect(inner.name).toBe('Kök <b> / Hall, top wall');
  expect(inner.svg).toContain('Kök &lt;b&gt;');
  expect(inner.svg).not.toContain('<b>');
  expect(texts(inner.svg).join('|')).not.toMatch(/\bn1\b|walls\[/);
  expect(elevationSvg(turned.house, turned.raw, 'm1', { face: 'left', date: '', language: 'sv' }).name).toBe('Kök <b>, södra väggen');
});

test('a section says which way it looks, without coordinates', () => {
  const cut = { id: 'a', name: 'A–A', from: [-1, 2] as [number, number], to: [9, 2] as [number, number], look: 'left' as const };
  expect(texts(sectionSvg(plain.house, cut as never, { date: '' }).svg).join('|')).toContain('looking towards the top of the plan');
  expect(texts(sectionSvg(turned.house, cut as never, { date: '' }).svg).join('|')).toContain('looking east');
  expect(texts(sectionSvg(turned.house, cut as never, { date: '', language: 'sv' }).svg).join('|')).toContain('sedd mot öster');
});

const set = (o: DrawingSetOptions, h = plain) => drawingSet(h.house, { raw: h.raw, date: '2026-01-01', ...o });

test('which elevations a set holds: the facades with the sections, or what is asked for', () => {
  const walls = (o: DrawingSetOptions) => set(o).pages.filter((p) => p.kind === 'elevation' || p.kind === 'facade').map((p) => p.name);
  const four = ['Facade, top side', 'Facade, right side', 'Facade, bottom side', 'Facade, left side'];
  expect(walls({})).toEqual([]);
  expect(walls({ sections: true })).toEqual(four);
  expect(walls({ facades: true })).toEqual(four);
  expect(walls({ facades: true, elevations: 'inside' })).toEqual([...four, 'Kök <b> / Hall, top wall']);
  expect(walls({ elevations: 'inside' })).toEqual(['Kök <b> / Hall, top wall']);
  expect(walls({ elevations: 'all' })).toHaveLength(5);
  expect(walls({ sections: true, elevations: 'none' })).toEqual([]);
  expect(walls({ elevations: ['m1:right', 'ground.walls[0]'] })).toEqual(['Hall, left wall', 'Hall / Kök <b>, bottom wall']);
  expect(() => pickElevations(plain.house, plain.raw, ['m1:outer'])).toThrow(/left and right/);
  expect(() => pickElevations(plain.house, plain.raw, ['nope'])).toThrow(/No wall/);
});

test('the opening schedule uses the codes drawn on the plan, and names for materials, types and styles', () => {
  for (const [language, window, door] of [['en', 'G-W1', 'G-D1'], ['sv', 'G-F1', 'G-D1']] as const) {
    const o = { ...sheetLanguage({ language }, 'en') };
    const s = set({ ...o, schedules: true }), plan = texts(s.svgs[0]!), last = s.svgs.slice(s.pages.findIndex((p) => p.kind === 'schedules')).flatMap(texts);
    for (const code of [window, door]) { expect(plan).toContain(code); expect(last).toContain(code); }
    expect([...houseCodes(plain.house, o).values()].sort()).toEqual([door, window].sort());
    expect(measurementList(plain.house, undefined, o).map((r) => r.code)).toEqual(expect.arrayContaining([window, door]));
    expect(last.join('|')).not.toMatch(/walls\[|floor_tiles|wood_floor|round_table|casement/);
    expect(last).toEqual(expect.arrayContaining(language === 'en' ? ['Floor tiles', 'Round table', 'Casement window', 'Check measurements on site'] : ['Klinker', 'Trägolv', 'Runt bord', 'Kontrollera måtten på plats']));
  }
  // without the schedules the plans are as they were
  expect(texts(set({}).svgs[0]!)).not.toContain('G-W1');
  expect(texts(drawingSvg(plain.house, { floor: 'ground', date: '' }).svg)).not.toContain('G-W1');
});

test('the command refuses a wall that is not there', async () => {
  const said: string[] = [], was = console.error;
  console.error = (m: string) => { said.push(m); };
  try { expect(await runDrawings([join(import.meta.dir, 'fixtures/editor/house.yaml'), '--pdf', '/nonexistent/x.pdf', '--elevations', 'nope'])).toBe(1); } finally { console.error = was; }
  expect(said.join()).toContain("No wall is 'nope'");
});
