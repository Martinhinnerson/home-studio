// #725: the small texts of building designs: plot sides, names and "(base changed)" on the command line, wall lengths in Swedish.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptAlt, createAlt, listAlts, loadAlt, nameFor, runAlt } from '../src/cli/alt.ts';
import { compareBuilding } from '../src/cli/alt-building.ts';
import { words } from '../src/app/lang/sv.ts';
import { plotSide } from '../src/geom/plot-side.ts';

const FIXTURE = readFileSync(join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml'), 'utf8')
  .replace('  plot: [-30, -20, 30, 24]\n', '  plot: [-30, -20, 30, 24]\n  parcel: {outline: [[-30, -20], [30, -20], [30, 24], [-30, 24]], setbacks: {default: 4}}\n');
const inHouse = async (f: (house: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), 'design-words-')), house = join(dir, 'house.yaml');
  writeFileSync(house, FIXTURE);
  try { await f(house); } finally { rmSync(dir, { recursive: true, force: true }); }
};
const bench = (floor: string, at: [number, number]) => [{ op: 'item.add', floor, type: 'box', id: 'bench', name: 'Bench', at, size: [1.2, 0.4, 0.45] }];

test('plot sides count from 1 and are named by compass where only one side faces that way', () => {
  const box: [number, number][] = [[0, 0], [9, 0], [9, 5], [0, 5]];
  expect([0, 1, 2, 3].map((i) => plotSide(box, i))).toEqual(['1 (south)', '2 (east)', '3 (north)', '4 (west)']);
  expect([0, 1, 2, 3].map((i) => plotSide([...box].reverse(), i))).toEqual(['1 (north)', '2 (east)', '3 (south)', '4 (west)']);
  expect(plotSide(box, 0, 90)).toBe('1 (west)');                    // +y is east
  const L: [number, number][] = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]];
  expect(L.map((_, i) => plotSide(L, i))).toEqual(['1 (south)', '2', '3', '4', '5', '6 (west)']);
});

test('alt compare names the plot sides', () => inHouse(async (house) => {
  await createAlt(house, 'box', { building: 'Cottage 2', box: [5, 4] });
  const { text } = await compareBuilding(house, 'Cottage 2', ['box']);
  for (const side of ['1 (south)', '2 (east)', '3 (north)', '4 (west)']) expect(text).toContain(`to plot side ${side} m`);
  expect(text).not.toContain('plot side 0');
}));

test('a free name makes the file name, as in the editor', () => inHouse(async (house) => {
  const out: string[] = [], log = console.log;
  console.log = (s: string) => void out.push(s);
  try {
    expect(await runAlt(['create', house, 'Big one', '--building', 'Cottage 1', '--box', '6x4'])).toBe(0);
    expect(await runAlt(['create', house, 'Big one', '--building', 'Cottage 1', '--box', '7x4'])).toBe(0);
    expect(await runAlt(['create', house, 'Större kök'])).toBe(0);
    expect(await runAlt(['create', house, 'plain_1'])).toBe(0);
    expect(out[0]).toStartWith('created design cottage-1-big-one of Cottage 1 “Big one”');
    out.length = 0;
    expect(await runAlt(['list', house])).toBe(0);
  } finally { console.log = log; }
  expect((await listAlts(house)).alternatives.map((a) => [a.name, a.title])).toEqual([['cottage-1-big-one', 'Big one'], ['cottage-1-big-one-2', 'Big one'], ['plain_1', undefined], ['storre-kok', 'Större kök']]);
  expect(out.join('\n')).toContain('“Större kök”');
  expect((await loadAlt(house, 'cottage-1-big-one')).title).toBe('Big one');
  expect(nameFor(house, '../../x').name).toBe('x');
  expect(nameFor(house, '  ').name).toBe('  ');                     // still refused by create
}));

test('"(base changed)" only when the design\'s own building changed', () => inHouse(async (house) => {
  await createAlt(house, 'one', { building: 'Cottage 1', ops: bench('c1', [2, 2]) });
  await createAlt(house, 'one-b', { building: 'Cottage 1', box: [6, 4] });
  await createAlt(house, 'two', { building: 'Cottage 2', ops: bench('c2', [-12, 4]) });
  await createAlt(house, 'whole', {});
  const stale = async () => (await listAlts(house)).alternatives.filter((a) => a.stale).map((a) => a.name);
  expect(await stale()).toEqual([]);
  await adoptAlt(house, 'one');
  expect((await stale()).filter((n) => !n.includes('-before-'))).toEqual(['one', 'one-b', 'whole']);
  writeFileSync(house, readFileSync(house, 'utf8').replace('Cottage 2 roof, floor: c2, type: shed', 'Cottage 2 roof, floor: c2, type: flat'));
  expect(await stale()).toContain('two');
}));

test('the sum of all walls is not one wall\'s length in Swedish', () => {
  expect(words['Wall length|sum' as keyof typeof words]).toBe('Vägglängd');
  expect(words['Wall length' as keyof typeof words]).toBe('Väggens längd');
});
