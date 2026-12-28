// Taking an alternative onto the house (#388), core/adopt.ts: whole copies, change sets, confirmed measurements, names;
// and the editor's side of it (app/alternatives-logic.ts): what is shown, compared and said.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { altNameFor, copyAlt, duplicateAlt, editedAlt, freeName, newAlt, originalAlt, planAdoption, renamedAlt } from '../src/core/adopt.ts';
import { parseAlt, stringifyAlt, type Alternative } from '../src/core/alternatives.ts';
import { altTitle, allWords, changesInWords, compareWith, givenBy } from '../src/app/alternatives-logic.ts';
import { adoptAlt, compareCli, loadAlt, runAlt, saveAlt } from '../src/cli/alt.ts';

const HOUSE = `# mine
house: T
floors:
  - id: main
    name: Ground
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], floor: oak}
      - {key: hall, name: Hall, rects: [[0, 4, 2, 6]]}
    furniture:
      - {id: table, type: box, name: Table, at: [3, 2], size: [1, 0.6, 0.8]} # keep
`;
const no = () => false;
const moved = HOUSE.replace('at: [3, 2]', 'at: [4, 2]');
const wide: Alternative = { name: 'wide', created: '2026-01-02T03:04:05Z', base: { revision: 'r', text: HOUSE },
  ops: [{ op: 'wall.move', wall: 'w-e', by: [2, 0] }, { op: 'room.reshape', room: 'studio', rects: [[0, 0, 8, 4]] }] };

describe('a whole copy of the house', () => {
  const a = copyAlt('Större kök', HOUSE, no, new Date('2026-01-02T03:04:05Z'));
  test('survives its file and gives that house back whatever was edited since', () => {
    expect([a.name, a.title, altTitle(a)]).toEqual(['storre-kok', 'Större kök', 'Större kök']);
    const back = parseAlt(stringifyAlt(a)), p = planAdoption(back, back.base.text, moved);
    expect(p.outcome).toBe('ready');
    expect(p.text).toBe(HOUSE);                            // comments and all
    expect(p.changes).toEqual([{ key: 'main/furniture/table', op: 'change' }]);
    expect(planAdoption(back, back.base.text, HOUSE).outcome).toBe('same');
    expect(givenBy(back, moved)).toEqual({ text: HOUSE, asMade: false, conflicts: [] });
  });
  test('the command line compares and adopts it the same way', async () => {
    const house = join(mkdtempSync(join(tmpdir(), 'alts-')), 'house.yaml');
    writeFileSync(house, HOUSE.replace('[0, 0, 6, 4]', '[0, 0, 5, 4]'));
    await saveAlt(house, a);
    expect((await compareCli(house, ['storre-kok'])).comparison.rooms[0]!.areas).toEqual([19.167, 22.814]);   // inside the 0.12 m walls (#712): 4.94 and 5.88 x 3.88
    const r = await adoptAlt(house, 'storre-kok');
    expect(r.written).toBe(true);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
    expect((await loadAlt(house, r.original!)).text).toContain('[0, 0, 5, 4]');
  });
});

test('names are safe file names and never taken twice', () => {
  expect(altNameFor('  Kök & hall / v.2 ')).toBe('kok-hall-v-2');
  expect(altNameFor('../../x')).toBe('x');
  expect(altNameFor('台所')).toBe('alternative');
  const taken = new Set(['a', 'a-2']);
  expect(freeName('a', (n) => taken.has(n))).toBe('a-3');
  const o = originalAlt(HOUSE, moved, (n) => n === 'original-2026-05-06', new Date('2026-05-06T10:00:00Z'));
  expect([o.name, o.text, o.base.text]).toEqual(['original-2026-05-06-2', HOUSE, moved]);
  expect(altTitle(o)).toBe('House before 2026-05-06 (2)');
});

test('a change set keeps later edits; the same thing changed in both is named and nothing comes out', () => {
  const g = givenBy(wide, moved);
  expect([g.asMade, parse(g.text).floors[0].furniture[0].at, parse(g.text).floors[0].rooms[0].rects]).toEqual([false, [4, 2], [[0, 0, 8, 4]]]);
  const clash = HOUSE.replace('[0, 0, 6, 4]', '[0, 0, 5, 4]'), p = planAdoption(wide, g.text, clash), made = givenBy(wide, clash);
  expect([p.outcome, p.text]).toEqual(['conflict', undefined]);
  expect(made.asMade).toBe(true);
  expect(allWords(changesInWords(clash, made.text, made.conflicts))).toEqual(['Changed: 1 room (Studio) · Ground']);
});

test('a confirmed measurement is refused until it is unlocked, and then loses its mark', () => {
  const sure = HOUSE.replace('to: [6, 0]}', 'to: [6, 0], confirmed: [length]}'), a = copyAlt('x', HOUSE.replace('to: [6, 0]}', 'to: [8, 0], confirmed: [length]}'), no);
  const p = planAdoption(a, a.base.text, sure);
  expect([p.outcome, p.text, p.certainty!.violations.map((v) => `${v.id}:${v.quantity}`)]).toEqual(['refused', undefined, ['w-s:length']]);
  const q = planAdoption(a, a.base.text, sure, { unlock: ['w-s:length'] });
  expect(q.outcome).toBe('ready');
  expect(parse(q.text!).floors[0].walls[0].confirmed).toBeUndefined();
});

test('the comparison: areas, walls, costs where there are any, and each thing with its place', () => {
  const given = givenBy(wide, moved).text, c = compareWith(wide, moved, given), row = (l: string) => c.rows.find((r) => r.label === l);
  // inside the walls (#712): Studio 5.88 then 7.88 x 3.88 (22.81, 30.57), the Hall below the north wall 2 x 1.94 (3.88)
  expect(row('Floor area')).toEqual({ label: 'Floor area', now: '26.7 m²', then: '34.5 m²', diff: '+7.8 m²' });
  expect(c.rooms.map((r) => [r.label, r.diff])).toEqual([['Studio', '+7.8 m²']]);
  expect(c.sameRooms).toBe(1);
  expect(c.rows.some((r) => r.label.startsWith('Cost'))).toBe(false);
  expect(c.things.length).toBeGreaterThan(1);
  expect(c.things.every((x) => (x.change.after ?? x.change.before)!.level === 'main')).toBe(true);
  expect(c.things.some((x) => x.change.after?.src === 'main.rooms[0]')).toBe(true);
  // the alternative's own rates, and the house's prices
  const rated = compareWith({ ...wide, costs: { floor_m2: 100, currency: 'SEK' } }, moved, given).rows.find((r) => r.label.includes('own rates'))!;
  expect([rated.now, rated.then, rated.diff]).toEqual(['2,669 SEK', '3,445 SEK', '+776 SEK']);
  const prices = 'prices: {currency: SEK, materials: {oak: {per: m2, price: 10}}}\n';
  const priced = compareWith(wide, moved + prices, givenBy(wide, moved + prices).text).rows.find((r) => r.label.includes('house file'));
  expect(priced?.now).toBe('228 SEK');                    // 22.81 m² of oak at 10
  expect(priced?.diff).toBe('+78 SEK');
  // a setting has no place
  expect(compareWith(wide, HOUSE, HOUSE.replace('house: T', 'house: U')).other).toEqual(['Changed: The name of the house']);
});

test('a new floor comes where the alternative has it, not last', () => {
  const floor = (id: string, z: number) => `  - id: ${id}\n    z: ${z}\n    walls: [{id: ${id}-w, from: [0, 0], to: [6, 0]}]\n    rooms: []\n`;
  const text = HOUSE.replace('floors:\n', `floors:\n${floor('cellar', -2.7)}`) + floor('upper', 2.7) + floor('attic', 5.4);
  const a: Alternative = { name: 'floors', created: '2026-01-02T03:04:05Z', base: { revision: 'r', text: HOUSE }, text };
  expect(parse(planAdoption(a, text, moved).text!).floors.map((f: any) => f.id)).toEqual(['cellar', 'main', 'upper', 'attic']);
});

describe('alternatives a person makes and edits (#842)', () => {
  const dark = HOUSE.replace('floor: oak', 'floor: walnut');
  test('a new one is a change set of the house; edited, choosing it takes only the edit onto the house as it is then', () => {
    const a = newAlt('Mörk stil', HOUSE, no, new Date('2026-01-02T03:04:05Z'));
    expect([a.name, a.title, a.copy, a.text]).toEqual(['mork-stil', 'Mörk stil', undefined, undefined]);
    expect(planAdoption(a, HOUSE, moved).outcome).toBe('same');           // nothing changed in it yet
    const e = parseAlt(stringifyAlt(editedAlt({ ...a, adopted: { at: 'x', revision: 'r' } }, dark)));
    expect([e.base.text, e.text, e.adopted]).toEqual([HOUSE, dark, undefined]);
    const p = planAdoption(e, e.text!, moved);                               // the table was moved in the house since
    expect(p.outcome).toBe('ready');
    expect(p.text).toContain('floor: walnut');
    expect(p.text).toContain('at: [4, 2]');
    expect(editedAlt(e, HOUSE).text).toBeUndefined();                      // edited back to its base: no change left
  });
  test('an edited change set loses its ops to the text; a whole copy stays one', () => {
    expect(editedAlt(wide, dark)).toMatchObject({ text: dark, base: wide.base });
    expect(editedAlt(wide, dark).ops).toBeUndefined();
    const c = editedAlt(copyAlt('x', HOUSE, no), dark);
    expect([c.copy, planAdoption(c, c.text!, moved).text]).toEqual([true, dark]);
  });
  test('rename changes the title only; duplicate copies base and changes under a free name, not chosen', () => {
    expect(renamedAlt(wide, 'Bred')).toMatchObject({ name: 'wide', title: 'Bred' });
    expect(renamedAlt({ ...wide, title: 'x' }, 'wide').title).toBeUndefined();
    expect(() => renamedAlt(wide, '  ')).toThrow();
    const d = duplicateAlt({ ...wide, adopted: { at: 'x', revision: 'r' } }, 'Bred kopia', (n) => n === 'bred-kopia', new Date('2026-02-02T00:00:00Z'));
    expect([d.name, d.title, d.adopted, d.created, d.ops, d.base]).toEqual(['bred-kopia-2', 'Bred kopia', undefined, '2026-02-02T00:00:00.000Z', wide.ops, wide.base]);
  });
  test('the command line renames and duplicates', async () => {
    const house = join(mkdtempSync(join(tmpdir(), 'alts-')), 'house.yaml');
    writeFileSync(house, HOUSE);
    await saveAlt(house, editedAlt(newAlt('dark', HOUSE, no), dark));
    expect(await runAlt(['rename', house, 'dark', 'Mörk', 'stil'])).toBe(0);
    expect((await loadAlt(house, 'dark')).title).toBe('Mörk stil');
    expect(await runAlt(['duplicate', house, 'dark', 'Mörk 2'])).toBe(0);
    expect(await loadAlt(house, 'mork-2')).toMatchObject({ title: 'Mörk 2', text: dark, base: { text: HOUSE } });
    expect(await runAlt(['rename', house, 'dark'])).toBe(2);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
  });
});
