import { describe, expect, test } from 'bun:test';
import { diffHouse, matchEntries, type Altered } from '../src/app/history-diff.ts';
import { cpuNow } from './cpu-time.ts';

const house = () => ({
  house: 'Diff',
  site: { outdoor: [{ type: 'tree', at: [9, 9], name: 'Oak' }], roof: { type: 'gable', pitch: 30 } },
  floors: [
    {
      id: 'ground',
      walls: [
        { from: [0, 0], to: [8, 0], openings: [{ type: 'window', offset: 1, width: 1 }, { type: 'door', offset: 4 }] },
        { from: [8, 0], to: [8, 6] },
        { from: [8, 6], to: [0, 6] },
      ],
      rooms: [{ key: 'hall', name: 'Hall', rects: [[0, 0, 8, 6]] }],
      furniture: [{ type: 'chair', at: [1, 1] }, { type: 'chair', at: [2, 2] }, { type: 'sofa', name: 'Sofa', at: [3, 3] }] as any[],
    },
    { id: 'upper', walls: [{ from: [0, 0], to: [8, 0] }] },
  ],
});
type House = ReturnType<typeof house>;
const changed = (edit: (h: House) => void): [string, string][] => {
  const a = house(), b = house();
  edit(b);
  return diffHouse(a, b).map((c: Altered) => [c.kind, (c.after ?? c.before)!.src]);
};

describe('what a step of history changed', () => {
  test('nothing', () => expect(changed(() => {})).toEqual([]));
  test('a moved piece of furniture, by its place in the file', () => {
    const a = house(), b = house();
    b.floors[0]!.furniture![2]!.at = [4, 3];
    const [c, ...rest] = diffHouse(a, b);
    expect(rest).toEqual([]);
    expect(c!.kind).toBe('altered');
    expect(c!.after!.src).toBe('ground.furniture[2]');
  });
  test('a removed entry does not make the later ones look changed', () => {
    expect(changed((h) => { h.floors[0]!.furniture!.shift(); })).toEqual([['removed', 'ground.furniture[0]']]);
    expect(changed((h) => { h.floors[0]!.walls!.splice(1, 1); })).toEqual([['removed', 'ground.walls[1]']]);
  });
  test('an inserted entry likewise', () => {
    const a = house(), b = house();
    b.floors[0]!.furniture!.unshift({ type: 'chair', at: [5, 5] });
    const out = diffHouse(a, b);
    expect(out.map((c) => [c.kind, c.after!.src])).toEqual([['added', 'ground.furniture[0]']]);
  });
  test('removed and changed in one step', () => {
    expect(changed((h) => { h.floors[0]!.furniture!.shift(); h.floors[0]!.furniture![1]!.at = [6, 6]; })).toEqual([['altered', 'ground.furniture[1]'], ['removed', 'ground.furniture[0]']]);
  });
  test('walls moved without ids are altered, not gone and added', () => {
    expect(changed((h) => {
      const w = h.floors[0]!.walls!;
      w[1] = { from: [9, 0], to: [9, 6] } as any;
      w[0]!.to = [9, 0];
      w[2]!.from = [9, 6];
    }).sort((a, b) => a[1].localeCompare(b[1]))).toEqual([['altered', 'ground.walls[0]'], ['altered', 'ground.walls[1]'], ['altered', 'ground.walls[2]']]);
  });
  test('an opening is its own thing: its wall is not marked for it', () => {
    expect(changed((h) => { (h.floors[0]!.walls![0] as any).openings[1].offset = 5; })).toEqual([['altered', 'ground.walls[0].openings[1]']]);
    expect(changed((h) => { (h.floors[0]!.walls![0] as any).openings.shift(); })).toEqual([['removed', 'ground.walls[0].openings[0]']]);
  });
  test('rooms go by their key, the garden and the roof by their own levels', () => {
    const a = house(), b = house();
    b.floors[0]!.rooms![0]!.name = 'Lobby';
    b.site.outdoor[0]!.at = [10, 9];
    b.site.roof.pitch = 35;
    expect(diffHouse(a, b).map((c) => [c.kind, c.after!.level, c.after!.src])).toEqual([['altered', 'ground', 'ground.rooms[0]'], ['altered', 'site', 'site.outdoor[0]'], ['altered', 'roof', 'site.roof']]);
  });
  test('a floor gone: everything on it', () => {
    expect(changed((h) => { h.floors.pop(); })).toEqual([['removed', 'upper.walls[0]']]);
  });
  test('two different things are not one that changed, unless the counts say so', () => {
    expect(matchEntries([{ a: 1 }], [{ b: 2 }, { c: 3 }])).toEqual([[0, -1], [-1, 0], [-1, 1]]);
    expect(matchEntries([{ a: 1 }], [{ a: 2 }])).toEqual([[0, 0]]);
    expect(matchEntries([{ type: 'bed' }], [{ type: 'desk' }])).toEqual([[0, -1], [-1, 0]]);
  });
  test('a big house is compared quickly', () => {
    const big = () => ({ floors: [{ id: 'ground', furniture: Array.from({ length: 3000 }, (_, i) => ({ type: 'chair', at: [i % 50, i / 50 | 0] })), walls: Array.from({ length: 1000 }, (_, i) => ({ from: [i, 0], to: [i + 1, 0] })) }] });
    const a = big(), b = big();
    b.floors[0]!.furniture.splice(10, 1);
    b.floors[0]!.walls[500]!.to = [501, 1];
    const t = cpuNow(), out = diffHouse(a, b);                // processor time: a loaded machine does not count
    console.log(`4000 entries: ${(cpuNow() - t).toFixed(1)} ms`);
    expect(out.map((c) => c.kind)).toEqual(['removed', 'altered']);
    expect(cpuNow() - t).toBeLessThan(2000);
  });
});

// an edit through the operations gives a thing an id; it is still that thing, not one gone and one come (#388)
test('a room or a wall that got an id is the same one', () => {
  expect(matchEntries([{ key: 'hall', rects: [[0, 0, 1, 1]] }, { key: 'bath', rects: [[1, 0, 2, 1]] }], [{ key: 'hall', id: 'room-1', rects: [[0, 0, 3, 1]] }, { key: 'bath', rects: [[1, 0, 2, 1]] }])).toEqual([[0, 0]]);
  expect(matchEntries([{ from: [0, 0], to: [4, 0] }], [{ from: [0, 0], to: [4, 0], id: 'w-1' }])).toEqual([[0, 0]]);
  // named apart, or with little in common: two things
  expect(matchEntries([{ key: 'a', id: 'r1' }], [{ key: 'a', id: 'r2' }])).toEqual([[0, -1], [-1, 0]]);
  expect(matchEntries([{ type: 'sofa', at: [0, 0], size: [2, 1] }], [{ type: 'sofa', at: [5, 5], size: [1, 1], id: 'x' }])).toEqual([[0, -1], [-1, 0]]);
});
