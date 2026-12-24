// #473: combining the open house with a file that changed on disk: both sides' changes, conflicts named and settled one
// way or the other, comments kept, broken files refused; and the editor's undo step.
import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { changesOnDisk, combine, readable } from '../src/app/disk-merge.ts';

const BASE = `house: Test   # the name
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [4, 0]}
      - {id: w2, from: [4, 0], to: [4, 3]}   # east
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [1, 1], size: [2, 0.9, 0.8]}
      - {id: lamp_table, type: box, name: Table, at: [3, 2], size: [0.5, 0.5, 0.5]}
`;
const thing = (text: string, id: string) => parse(text).floors[0].furniture.find((f: any) => f.id === id);
const mine = BASE.replace('at: [1, 1]', 'at: [1.5, 1]');

describe('combine', () => {
  test('different things: both changes, and the comments of the file', () => {
    const disk = BASE.replace('at: [3, 2]', 'at: [3, 2.5]').replace('# the name', '# renamed by hand');
    const r = combine(BASE, mine, disk);
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect(thing(r.text, 'sofa').at).toEqual([1.5, 1]);
    expect(thing(r.text, 'lamp_table').at).toEqual([3, 2.5]);
    expect(r.text).toContain('# renamed by hand');
    expect(r.text).toContain('# east');
  });
  test('the same change in both is no conflict; only comments changed is no change', () => {
    expect(combine(BASE, mine, mine)).toMatchObject({ kind: 'ok' });
    expect(changesOnDisk(BASE, BASE.replace('# east', '# west'))).toEqual([]);
    const r = combine(BASE, mine, BASE.replace('# east', '# west'));
    expect(r.kind === 'ok' && r.text).toContain('# west');
  });
  test('the same thing in both: named, and either side can win without losing the rest', () => {
    const disk = BASE.replace('at: [1, 1]', 'at: [2, 1]').replace('at: [3, 2]', 'at: [3, 2.5]'), own = mine.replace('name: Main', 'name: Lower');
    const r = combine(BASE, own, disk);
    expect(r.kind).toBe('conflict');
    if (r.kind !== 'conflict') return;
    expect(r.keys).toEqual(['main/furniture/sofa']);
    expect([thing(r.mineWins, 'sofa').at, thing(r.diskWins, 'sofa').at]).toEqual([[1.5, 1], [2, 1]]);
    for (const text of [r.mineWins, r.diskWins]) {
      expect(thing(text, 'lamp_table').at).toEqual([3, 2.5]);
      expect(parse(text).floors[0].name).toBe('Lower');
    }
  });
  test('removed on one side, changed on the other', () => {
    const disk = BASE.split('\n').filter((l) => !l.includes('id: sofa')).join('\n');
    const r = combine(BASE, mine, disk);
    expect(r.kind).toBe('conflict');
    if (r.kind !== 'conflict') return;
    expect(thing(r.mineWins, 'sofa').at).toEqual([1.5, 1]);
    expect(thing(r.diskWins, 'sofa')).toBeUndefined();
  });
  test('half-written or broken files are not taken', () => {
    expect(readable(BASE)).toBe(true);
    for (const bad of ['', 'house: Test\n', BASE.slice(0, BASE.indexOf(', 3]}')), BASE.replace('[4, 0]}', '[oops')]) expect(readable(bad)).toBe(false);
    expect(combine(BASE, mine, 'floors: [').kind).toBe('failed');
  });
});
