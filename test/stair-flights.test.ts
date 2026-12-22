// #134: `flights: [6, 7]` gives each flight of a stair its own steps (stair.add, stair.set, the layout).
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/index.ts';
import { stairLayout } from '../src/geom/stair-layout.ts';

const SHELL = '    walls:\n      - {from: [0, 0], to: [10, 0], outer: true}\n      - {from: [10, 0], to: [10, 10], outer: true}\n';
const TEXT = `house: Test\nfloors:\n  - id: ground\n    z: 0\n    height: 2.45\n${SHELL}  - id: upper\n    z: 2.7\n    height: 2.4\n${SHELL}`;
const stage = (cmds: unknown[], text = TEXT) => stageCommands(text, cmds as any);
const stairs = (r: any) => r.document.raw().floors[0].stairs;
const add = (extra: object = {}) => ({ op: 'stair.add', floor: 'ground', rect: [1, 1, 2, 6], up: 'n', landing: 0.9, ...extra });

describe('stair flights', () => {
  test('6 + 7 gives 13 equal risers with the landing after step 6', () => {
    const r = stage([add({ flights: [6, 7] })]);
    expect(stairs(r)[0].flights).toEqual([6, 7]);
    expect(r.changes[0]).toMatchObject({ steps: 13, rise: 2.7 });
    const h = normalize(r.document.raw());
    const L = stairLayout(h.floors[0].stairs[0], h.floors[0].height);
    expect(L.steps).toBe(13);
    expect(L.parts.map((p) => [p.flight, p.treads.length])).toEqual([[true, 5], [false, 1], [true, 7]]);
    const zs = L.parts.flatMap((p) => p.treads.map((t) => t.z));
    expect(zs).toHaveLength(13);
    zs.forEach((z, i) => expect(z).toBeCloseTo((2.7 * (i + 1)) / 13, 9));
    expect(L.parts[1].treads[0].z).toBeCloseTo((2.7 * 6) / 13, 9);   // the landing is step 6
  });

  test('a list of the wrong length or with a bad entry is refused', () => {
    expect(() => stage([add({ flights: [13] })])).toThrow(/2 step counts/);
    expect(() => stage([add({ flights: [4, 4, 5] })])).toThrow(/2 step counts/);
    expect(() => stage([{ op: 'stair.add', floor: 'ground', rect: [1, 1, 2, 6], flights: [6, 7] }])).toThrow(/1 step count/);
    expect(() => stage([add({ flights: [0, 7] })])).toThrow(/1 or more/);
    expect(() => stage([add({ flights: [2.5, 7] })])).toThrow(/whole step counts/);
    expect(() => stage([add({ flights: [6, 7], steps: 10 })])).toThrow(/flights' total/);
  });

  test('set changes it, and null removes it', () => {
    const base = stage([add({ steps: 15 })]).document.toString();
    const set = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', flights: [6, 7] }], base);
    expect(stairs(set)[0].flights).toEqual([6, 7]);
    expect(stairs(set)[0].steps).toBeUndefined();
    expect(set.changes[0]).toMatchObject({ steps: 13 });
    const unset = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', flights: null, steps: 14 }], set.document.toString());
    expect(stairs(unset)[0].flights).toBeUndefined();
    expect(stairs(unset)[0].steps).toBe(14);
  });

  test('without flights the layout is as before', () => {
    const r = stage([add({ steps: 14 })]);
    const h = normalize(r.document.raw());
    const L = stairLayout(h.floors[0].stairs[0], h.floors[0].height);
    expect(L.parts.map((p) => p.treads.length)).toEqual([7, 1, 6]);
    expect(L.steps).toBe(14);
  });
});
