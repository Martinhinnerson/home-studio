// What the editor's Quantities panel (#795) shows, and the CSV it shares with the command line.
import { afterEach, describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { countedItems, quantities } from '../src/core/quantities.ts';
import { quantitiesCsv } from '../src/core/quantities-text.ts';
import { listCsv, listText, quantitiesList, roomChoices } from '../src/app/quantities-list.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';

const HOUSE = `house: =HYPERLINK("x")
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 4]}
      - {from: [8, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [4, 0], to: [4, 4]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 4, 4]], floor: wood_floor}
      - {key: study, name: "@SUM(A1)", rects: [[4, 0, 8, 4]]}
    furniture:
      - {id: a, type: sofa, at: [1, 1]}
      - {id: b, type: chair, at: [2, 2]}
      - {id: c, type: chair, at: [6, 2]}
      - {id: d, type: chair, at: [20, 2]}
`;
const PRICES = `prices:
  currency: SEK
  materials:
    wood_floor: {name: -Oak, price: 300, waste: 10, pack: 2}
`;
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); return { raw: l.document.raw(), house: l.house }; };
afterEach(() => setDisplayUnits('m'));

describe('the list', () => {
  test('without prices: quantities only, said in one sentence', () => {
    const { raw, house } = load(HOUSE), list = quantitiesList(raw, house, 'rooms');
    expect(list.notes).toEqual(['This house has no prices, so only quantities are shown.']);
    expect(list.total.cost).toBe('');
    expect(list.sections.flatMap((s) => s.rows.map((r) => r.cost)).filter(Boolean)).toEqual([]);
    expect(list.sections.map((s) => s.title)).toContain('Living');
    expect(list.sections[0]!.rows[0]).toMatchObject({ label: 'Floor: Wood floor', details: [] });
  });

  test('with prices: the core numbers, the cost and the currency', () => {
    const { raw, house } = load(HOUSE + PRICES), q = quantities(raw, house), list = quantitiesList(raw, house, 'shopping');
    const oak = q.shopping.find((s) => s.ref === 'wood_floor')!;
    const row = list.sections[0]!.rows.find((r) => r.label === 'Floor: -Oak')!;
    expect(row.value).toBe(`${oak.buy} m²`);
    expect(row.details[0]).toContain(`${oak.packs} × 2 m²`);
    expect(row.cost).toBe(`${oak.cost!.toFixed(2)} SEK`);
    expect(list.total.cost).toBe(`${q.shoppingCost!.toFixed(2)} SEK`);
    expect(list.notes).toContain('What has no price is not in the total.');
  });

  test('one room, and the display units', () => {
    const { raw, house } = load(HOUSE);
    expect(roomChoices(house).map((c) => c.id)).toEqual(['main/living', 'main/study']);
    const one = quantitiesList(raw, house, 'rooms', 'main/study');
    expect(one.sections.map((s) => s.title)).toEqual(['@SUM(A1)']);
    expect(one.total.summary[0]).toBe(`Floor ${quantities(raw, house, { rooms: ['main/study'] }).totals.floorArea.toFixed(2)} m²`);
    setDisplayUnits('ft');
    expect(quantitiesList(raw, house, 'rooms', 'main/study').total.summary[0]).toContain('ft²');
    expect(quantitiesList(raw, house, 'shopping').sections[0]!.rows.find((r) => r.label === 'Floor: Wood floor')!.value).toContain('ft²');
  });

  test('a row selects what it counts', () => {
    const { house } = load(HOUSE);
    expect(countedItems(house, 'chair').map((x) => x.item.uid)).toEqual(['b', 'c', 'd']);
    expect(countedItems(house, 'chair', 'main', 'study').map((x) => x.item.uid)).toEqual(['c']);
    expect(countedItems(house, 'chair', 'main', '').map((x) => x.item.uid)).toEqual(['d']);
  });

  test('CSV: the command line’s rows; a name never runs as a formula in the editor’s file', () => {
    const { raw, house } = load(HOUSE + PRICES), q = quantities(raw, house);
    const plain = quantitiesCsv([{ source: 'base', q }], false), safe = listCsv(raw, house, 'rooms', '', 'base');
    expect(plain).toContain('@SUM(A1)');
    expect(safe).toContain(",'@SUM(A1),");
    expect(safe).toContain(",'-Oak,");
    expect(safe.replaceAll("'", '')).toBe(plain);
    expect(listCsv(raw, house, 'shopping', '', '=1+1')).toContain("\n'=1+1,floor,");
  });

  test('as text, what is shown', () => {
    const { raw, house } = load(HOUSE);
    const text = listText(quantitiesList(raw, house, 'rooms'), 'Quantities');
    expect(text.split('\n')[0]).toBe('Quantities');
    expect(text).toContain('Living: Floor 1');
    expect(text).toContain('Total: Floor');
  });
});
