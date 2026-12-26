// #587: quantities per room with unit prices, and the shopping list. A fictional two-room cottage.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { quantities } from '../src/core/quantities.ts';
import { quantitiesCsv, quantitiesText, runQuantities } from '../src/cli/quantities.ts';
import { createAlt } from '../src/cli/alt.ts';
import { validate } from '../src/core/validate.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';

// 8 x 4 m, 2.5 m high; a partition at x=4 with a door (0.9 m wide); outer walls 0.3 m thick, the partition 0.1 m
const HOUSE = `house: Cottage
prices:
  currency: EUR
  coverage: 10
  materials:
    oak: {price: 40, unit: m2, waste: 10, pack: 2.2}
    white: {price: 30, unit: l, pack: 5, name: Wall paint}
  skirting: {price: 3, unit: m, pack: 2.4, waste: 5}
  ceiling: {price: 25, unit: l, coverage: 12, coats: 1}
  items:
    sofa: {price: 500}
materials:
  white: {color: "#f4f4f0"}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], thickness: 0.3, outer: true, material: white}
      - {from: [8, 0], to: [8, 4], thickness: 0.3, outer: true, material: white}
      - {from: [8, 4], to: [0, 4], thickness: 0.3, outer: true, material: white}
      - {from: [0, 4], to: [0, 0], thickness: 0.3, outer: true, material: white}
      - {from: [4, 0], to: [4, 4], thickness: 0.1, material: white, openings: [{type: door, offset: 1, width: 0.9}]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 4]], floor: oak}
      - {key: living, name: Living, rects: [[4, 0, 8, 4]], floor: tiles}
    furniture:
      - {id: s1, type: sofa, at: [6, 2]}
      - {id: s2, type: sofa, at: [5, 1]}
`;
const load = (t: string) => { const l = loadHouse(t, { lenient: true }); return quantities(l.document.raw(), l.house); };

describe('quantities', () => {
  test('rooms: areas, paint litres, skirting broken at the door, items', () => {
    const q = load(HOUSE), k = q.rooms.find((r) => r.key === 'kitchen')!, l = q.rooms.find((r) => r.key === 'living')!;
    // inside the walls (#712): 3.8 m between the 0.3 m outer wall and the 0.1 m partition, 3.7 m between the outer walls
    expect(k.floorArea).toBe(14.06); expect(k.ceilingArea).toBe(14.06);
    const oak = k.lines.find((x) => x.kind === 'floor')!;
    expect(oak.qty).toBeCloseTo(15.466, 2); expect(oak.cost).toBeCloseTo(618.64, 1);
    const paint = k.lines.find((x) => x.kind === 'wall' && x.ref === 'white')!;
    expect(paint.unit).toBe('l'); expect(paint.qty).toBeCloseTo(paint.measure * 2 / 10, 2);
    // the door takes 0.9 m out of the skirting of the kitchen's partition side
    expect(k.skirtingLength).toBeCloseTo(2 * (3.8 + 3.7) - 0.9, 1);
    const skirt = k.lines.find((x) => x.kind === 'skirting')!;
    expect(skirt.qty).toBeCloseTo(k.skirtingLength * 1.05, 1);
    expect(k.lines.find((x) => x.kind === 'ceiling')!.qty).toBeCloseTo(14.06 / 12, 2);
    expect(l.lines.find((x) => x.kind === 'item' && x.ref === 'sofa')).toMatchObject({ measure: 2, cost: 1000 });
    expect(l.lines.find((x) => x.kind === 'floor')).toMatchObject({ ref: 'tiles', cost: null });   // no price: quantity only
  });
  test('wall area is net of the door', () => {
    const noDoor = load(HOUSE.replace(', openings: [{type: door, offset: 1, width: 0.9}]', ''));
    const withDoor = load(HOUSE);
    const w = (q: ReturnType<typeof load>) => q.rooms.find((r) => r.key === 'kitchen')!.wallArea;
    expect(w(noDoor) - w(withDoor)).toBeCloseTo(0.9 * 2.05, 1);
  });
  test('shopping list: summed over rooms, waste added, rounded up to packs', () => {
    const q = load(HOUSE);
    const oak = q.shopping.find((s) => s.ref === 'oak')!;
    expect(oak.need).toBeCloseTo(15.466, 2); expect(oak.packs).toBe(8); expect(oak.buy).toBeCloseTo(17.6, 1); expect(oak.cost).toBeCloseTo(704, 0);
    const paint = q.shopping.find((s) => s.ref === 'white')!;
    expect(paint.name).toBe('Wall paint'); expect(paint.rooms).toEqual(['Kitchen', 'Living']);
    expect(paint.buy! % 5).toBe(0); expect(paint.buy!).toBeGreaterThanOrEqual(paint.need!);
    const sk = q.shopping.find((s) => s.kind === 'skirting')!;
    expect(sk.buy! % 2.4).toBeCloseTo(0, 5);
    expect(q.shopping.find((s) => s.ref === 'sofa')).toMatchObject({ need: 2, buy: 2, cost: 1000 });
    expect(q.shoppingCost).toBeGreaterThan(q.totals.cost! - 1);
  });
  test('--room filter and paint without coverage', () => {
    const l = loadHouse(HOUSE.replace('  coverage: 10\n', ''), { lenient: true });
    const q = quantities(l.document.raw(), l.house, { rooms: ['living'] });
    expect(q.rooms.map((r) => r.key)).toEqual(['living']);
    expect(q.totals.floorArea).toBe(14.06);
    expect(q.rooms[0].lines.find((x) => x.ref === 'white')).toMatchObject({ qty: null, cost: null });
    expect(quantities(l.document.raw(), l.house, { rooms: ['nope'] }).notes[0]).toContain("no room 'nope'");
  });
  test('a house without prices still has quantities', () => {
    const q = load(HOUSE.replace(/prices:[\s\S]*?materials:\n  white/, 'materials:\n  white'));
    expect(q.totals.cost).toBeNull(); expect(q.totals.floorArea).toBe(28.12); expect(q.shoppingCost).toBeNull();
  });
  test('prices validate against the schema', () => {
    expect(validate(loadHouse(HOUSE, { lenient: true }).document.raw())).toEqual([]);
    expect(validate(loadHouse(HOUSE.replace('unit: m2', 'unit: yards'), { lenient: true }).document.raw()).length).toBeGreaterThan(0);
  });
});

describe('quantities CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qty-')), file = join(dir, 'house.yaml');
  writeFileSync(file, HOUSE);
  const run = async (args: string[]) => {
    const lines: string[] = [], log = console.log;
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
    try { const code = await runQuantities([file, ...args]); return { code, out: lines.join('\n') }; } finally { console.log = log; }
  };
  test('text, json, csv, shopping, units', async () => {
    const t = await run([]);
    expect(t.code).toBe(0); expect(t.out).toContain('Kitchen [g/kitchen]'); expect(t.out).toContain('14.06 m²');
    const j = JSON.parse((await run(['--json', '--room', 'kitchen'])).out);
    expect(j.rooms).toHaveLength(1); expect(j.currency).toBe('EUR');
    const c = (await run(['--csv'])).out.split('\n');
    expect(c[0]).toStartWith('source,floor,room,kind'); expect(c.length).toBeGreaterThan(8);
    const s = (await run(['--shopping'])).out;
    expect(s).toContain('floor oak'); expect(s).toContain('8 × 2.2');
    expect((await run(['--shopping', '--csv'])).out.split('\n')[0]).toStartWith('source,kind,ref');
    setDisplayUnits('ft');
    try { expect((await run([])).out).toContain('ft²'); } finally { setDisplayUnits('m'); }
    expect((await run(['--bogus'])).code).toBe(1);
  });
  test('an alternative: its own prices and rooms', async () => {
    await createAlt(file, 'pricey', { text: HOUSE.replace('price: 40', 'price: 80') });
    const j = JSON.parse((await run(['--alternative', 'pricey', '--json', '--room', 'kitchen'])).out);
    expect(j.source).toBe('pricey');
    expect(j.rooms[0].lines.find((l: any) => l.ref === 'oak').cost).toBeCloseTo(1237.28, 0);
    const both = JSON.parse((await run(['--alternative', 'base,pricey', '--json'])).out);
    expect(both.map((x: any) => x.source)).toEqual(['base', 'pricey']);
    expect((await run(['--alternative', 'missing'])).code).toBe(2);
  });
});
