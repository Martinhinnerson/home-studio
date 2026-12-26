// A name or a note is read back as it was written, whatever signs it has and however its entry is written (#728). A
// comma in a one-line {...} entry used to end the value: "Fåtölj, ek och tyg" became "Fåtölj" and a key "ek och tyg".
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';

const base = `house: T
floors:
  - id: g
    name: G
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [4, 0]}   # kept
    rooms:
      - {key: a, name: A, rects: [[0, 0, 4, 4]]}
    furniture:
      - {id: s, type: sofa, at: [2, 2], name: Sofa}
      - id: t
        type: table
        at: [1, 1]
        name: Table
`;
const NAMES = ['Fåtölj, ek och tyg', 'a,b', 'true, false', 'a [b]', 'a]b', 'x}', '{y', "o'n, 'x'", 'a: b', 'x:', ':x', 'a #b', '# c', "it's", 'say "hi"', 'yes', '12', '1e3', '0x1F', '2026-12-26', 'null', '~', '',
  ' lead', 'tail ', '- d', '-', '? k', '*s', '&a', '!t', '%p', '@q', '`r', '|', '>', '=', '<<', 'tab\tx', 'å\\ö', '...', '---', '--- x', 'line\nbreak', 'two\n\nlines\n', 'win\r\ndows', 'sep\u2028arator', 'x'.repeat(200) + ', y'];
const PLACES: (string | number)[][] = [['house'], ['floors', 0, 'furniture', 0, 'name'], ['floors', 0, 'furniture', 1, 'name'], ['floors', 0, 'rooms', 0, 'name'], ['floors', 0, 'walls', 0, 'note'], ['floors', 0, 'furniture', 1, 'note']];
const at = (raw: any, path: (string | number)[]) => path.reduce((v, k) => v?.[k], raw);

test('every name comes back as written, and nothing else changes', () => {
  for (const path of PLACES) for (const name of NAMES) {
    const d = HouseDocument.parse(base), want = d.raw();
    d.set(path, name);
    at(want, path.slice(0, -1))[path.at(-1)!] = name;
    expect(HouseDocument.parse(d.toString()).raw()).toEqual(want);
    expect(d.toString()).toContain('# kept');
  }
});

test('also inside a new entry and in one that is changed again', () => {
  for (const name of NAMES) {
    const d = HouseDocument.parse(base), entry = { id: 'n', type: 'box', at: [1, 2], name, tags: [name, 'b'] };
    d.insert(['floors', 0, 'furniture'], 1, entry);
    expect((HouseDocument.parse(d.toString()).raw() as any).floors[0].furniture[1]).toEqual(entry);
    d.set(['floors', 0, 'furniture', 1, 'name'], 'Plain');
    expect((HouseDocument.parse(d.toString()).raw() as any).floors[0].furniture[1]).toEqual({ ...entry, name: 'Plain' });
  }
});
