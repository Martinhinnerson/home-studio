// #331: the pure index and ranking of the Ctrl/⌘+K box's house results.
import { describe, expect, test } from 'bun:test';
import { cpuNow } from './cpu-time.ts';
import { HouseDocument } from '../src/core/document.ts';
import { buildIndex, grouped, search, type Index } from '../src/app/house-search.ts';

const walls = `    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}`;
const YAML = `house: Search
materials:
  red_brick: {color: "#aa4433", like: brick, name: Old red brick}
  unused: {color: "#000000", name: Unused stuff}
site:
  ground: false
  features:
    - {type: lawn, name: Front lawn, points: [[-6, 0], [-1, 0], [-1, 5]]}
  outdoor:
    - {id: shed, type: shed, name: Tool shed, at: [-4, 8]}
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
${walls}
    rooms:
      - {key: kitchen, name: Kök, rects: [[0, 0, 5, 6]], temperature: sensor.cellar_air}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]], floor: red_brick}
    furniture:
      - {id: sofa, type: sofa, name: Blue sofa, at: [2, 2], rot: 0}
    lamps:
      - {id: lamp_a, kind: ceiling, at: [1.5, 2], entity: light.pantry_shelf}
      - {id: lamp_b, kind: ceiling, at: [6.5, 3]}
      - {id: lamp_c, kind: ceiling, at: [6.5, 4]}
  - id: upper
    name: Upper floor
    z: 2.8
    height: 2.5
${walls}
    rooms:
      - {key: kitchen, name: Kök, rects: [[0, 0, 8, 6]]}
    lamps:
      - {id: lamp_d, kind: ceiling, at: [2, 2]}
`;
const doc = HouseDocument.parse(YAML);
const index = (names?: Map<string, string>): Index => buildIndex(doc.house(), doc.raw(), undefined, names);
const ids = (q: string, i = index()) => search(i, q).map((f) => f.entry.id);
const titles = (q: string, i = index()) => search(i, q).map((f) => `${f.entry.title} | ${f.entry.place}`);

describe('matching', () => {
  test('every word must fit the name, kind, room or floor, in English and Swedish', () => {
    expect(ids('blue sofa')).toEqual(['sofa']);
    expect(ids('soffa')).toEqual(['sofa']);              // the catalogue's Swedish name
    expect(ids('sofa upper')).toEqual([]);
    expect(ids('lampa hall').sort()).toEqual(['lamp_b', 'lamp_c']);
    expect(ids('lamps in the hall').sort()).toEqual(['lamp_b', 'lamp_c']);
    expect(ids('dörr ground')).toContain(ids('door ground floor')[0]!);
    expect(ids('gräsmatta').length).toBe(1);
    expect(ids('tool shed')).toEqual(['shed']);
  });
  test('accents and case do not matter; letters left out are forgiven as for commands', () => {
    expect(ids('KOK')).toContain('ground/kitchen');
    expect(ids('blu sfa')).toEqual(['sofa']);
    expect(ids('xyzzy')).toEqual([]);
  });
  test('identical names are told apart by floor, then room, then number', () => {
    const lamps = titles('lamp');
    expect(lamps).toContain('Lamp | Kök · Ground floor');
    expect(lamps).toContain('Lamp | Kök · Upper floor');
    expect(lamps).toContain('Lamp (1) | Hall · Ground floor');
    expect(lamps).toContain('Lamp (2) | Hall · Ground floor');
    expect(new Set(lamps).size).toBe(lamps.length);
  });
  test('named: every word is in its own name', () => {
    expect(search(index(), 'blue sofa')[0]!.named).toBe(true);
    expect(search(index(), 'sofa ground')[0]!.named).toBe(false);
  });
  test('materials in use only', () => {
    expect(ids('red brick')).toEqual(['material:red_brick']);
    expect(ids('unused')).toEqual([]);
  });
  test('entity ids and names are found in the Home Assistant group only', () => {
    const hits = search(index(), 'pantry');
    expect(hits.map((h) => [h.entry.group, h.entry.entity, h.entry.ref])).toEqual([['ha', 'light.pantry_shelf', 'lamp_a']]);
    expect(search(index(), 'sensor.cellar_air')[0]!.entry.ref).toBe('ground.rooms[0]');
    expect(ids('shelf glow', index(new Map([['light.pantry_shelf', 'Shelf glow']])))).toEqual(['ha:light.pantry_shelf@lamp_a']);
    for (const e of index().entries) if (e.group !== 'ha') expect(`${e.title} ${e.place}`).not.toMatch(/light\.|sensor\./);
  });
  test('groups come best first', () => {
    expect(grouped(search(index(), 'hall'))[0]!.key).toBe('rooms');
    expect(grouped(search(index(), 'blue'))[0]!.key).toBe('things');
  });
});

/** A made-up house of about 2000 things on four floors. */
function large(): string {
  const floors = [0, 1, 2, 3].map((f) => `  - id: f${f}
    name: Floor ${f}
    z: ${f * 3}
    walls:
      - {from: [0, 0], to: [50, 0], outer: true}
    rooms:
${Array.from({ length: 25 }, (_, r) => `      - {key: r${r}, name: Room ${r}, rects: [[${(r % 5) * 10}, ${Math.floor(r / 5) * 10}, ${(r % 5) * 10 + 10}, ${Math.floor(r / 5) * 10 + 10}]]}`).join('\n')}
    furniture:
${Array.from({ length: 250 }, (_, i) => `      - {id: c${f}_${i}, type: chair, name: Chair ${i}, at: [${(i % 50) + 0.5}, ${(i % 47) + 0.5}]}`).join('\n')}
    lamps:
${Array.from({ length: 250 }, (_, i) => `      - {id: l${f}_${i}, kind: ceiling, at: [${(i % 50) + 0.5}, ${(i % 43) + 0.5}], entity: light.made_up_${f}_${i}}`).join('\n')}`);
  return `house: Large\nsite: {ground: false}\nfloors:\n${floors.join('\n')}\n`;
}
test('a keystroke in a house of 2000 things stays under 16 ms', () => {
  const big = HouseDocument.parse(large()), house = big.house(), raw = big.raw();
  let t0 = performance.now();
  const i = buildIndex(house, raw);
  const built = performance.now() - t0;
  const queries = ['l', 'la', 'lamp', 'lamp room 1', 'chair 12', 'chr', 'floor 2 lamp', 'light.made', 'xyzzy'];
  for (const q of queries) search(i, q);
  // the slowest of them, each at its best, in processor time (test/cpu-time.ts): the clock also counts the time other
  // programs have the machine, and failed landings that way. A search that is really slow is slow every time.
  const best = (q: string): number => {
    let low = Infinity;
    for (let n = 0; n < 5 || (n < 60 && low >= 16); n++) {
      t0 = cpuNow();
      search(i, q);
      low = Math.min(low, cpuNow() - t0);
    }
    return low;
  };
  const each = Math.max(...queries.map(best));
  console.log(`2000 things: ${i.entries.length} entries, index ${built.toFixed(0)} ms, search ${each.toFixed(2)} ms for the slowest keystroke`);
  expect(i.entries.length).toBeGreaterThan(2000);
  expect(each).toBeLessThan(16);
});
