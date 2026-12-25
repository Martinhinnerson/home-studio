// #606 · list items without id/key (roofs, site features ...) are matched by a unique name, not by position, so
// deleting one does not shift the rest into a false conflict.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { adoptAlt, createAlt } from '../src/cli/alt.ts';
import { mergeAlt } from '../src/core/alternatives.ts';
import { stageCommands } from '../src/app/commands.ts';

const BASE = `house: Two sheds
site: {grade: -0.5}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
`;
const add = (name: string, rect: number[]) => ({ op: 'building.add', building: name, rect, height: 2.6 });
const roof = (name: string, floor: string) => ({ op: 'roof.add', floor, name: `${name} roof`, ridge: 'y', pitch: 15, overhang: 0.3 });
const withBuildings = () => stageCommands(BASE, [add('Shed', [-8, -6, -2, 0]), roof('Shed', 'shed'), add('Garage', [10, -6, 16, 0]), roof('Garage', 'garage'), add('Store', [10, 8, 16, 14]), roof('Store', 'store')] as any).document.toString();
const swap = (old: string, neu: string, rect: number[]) => [
  { op: 'building.delete', building: old },
  add(neu, rect), roof(neu, neu.toLowerCase()),
];
async function setup(order: [string, string]) {
  const dir = mkdtempSync(join(tmpdir(), 'alts606-')), house = join(dir, 'house.yaml');
  writeFileSync(house, withBuildings());
  await createAlt(house, 'a', { ops: swap('Shed', 'Cabin', [-8, -6, -2, 0]) });
  await createAlt(house, 'b', { ops: swap('Garage', 'Barn', [10, -6, 16, 0]) });
  return { house, order };
}
const roofNames = (house: string) => (parse(readFileSync(house, 'utf8')).site.roofs as any[]).map((r) => r.name).sort();

describe('alternatives: list items matched by identity, not position (#606)', () => {
  for (const order of [['a', 'b'], ['b', 'a']] as [string, string][]) {
    test(`both building swaps adopt one after the other (${order.join(' then ')})`, async () => {
      const { house } = await setup(order);
      const first = await adoptAlt(house, order[0]);
      expect(first.written).toBe(true);
      const second = await adoptAlt(house, order[1]);
      expect(second.conflicts.map((c) => c.key)).toEqual([]);
      expect(second.mode).not.toBe("conflict");
      expect(second.written).toBe(true);
      expect(roofNames(house)).toEqual(['Barn roof', 'Cabin roof', 'Store roof']);
    });
  }
  test('two different changes to the same roof still conflict', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'alts606-')), house = join(dir, 'house.yaml');
    writeFileSync(house, withBuildings());
    await createAlt(house, 'steep', { ops: [{ op: 'roof.set', roof: 'Garage roof', pitch: 30 }] });
    const cur = readFileSync(house, 'utf8').replace(/(name: Garage roof[^\n]*\n(?:\s+[^\n]*\n)*?)/, '$1');
    const flat = stageCommands(cur, [{ op: 'roof.set', roof: 'Garage roof', pitch: 5 }] as any).document.toString();
    writeFileSync(house, flat);
    const r = await adoptAlt(house, 'steep');
    expect(r.mode).toBe('conflict');
    expect(r.written).toBe(false);
  });
  test('without names, lists still merge by position (old alternative files)', () => {
    const b = 'house: T\nfloors:\n  - id: m\n    z: 0\n    walls: []\n    furniture:\n      - {type: box, at: [1, 1]}\n      - {type: box, at: [2, 2]}\n';
    const a = b.replace('[1, 1]', '[1, 3]');
    const cur = b.replace('[2, 2]', '[2, 5]');
    const r = mergeAlt(b, a, cur);
    expect(r.mode).toBe('rebased');
    expect(r.text).toContain('[1, 3]'); expect(r.text).toContain('[2, 5]');
  });
});
