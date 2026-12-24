// Task #254 (F9): plantings grown at build time from a seed; erase and overrides; the commands.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { HouseDocument } from '../src/core/document.ts';
import { MAX_PLANTS, plantInstances, plantingItems } from '../src/geom/planting.ts';
import { build } from '../src/build.ts';

const box = `house: Box
site:
  ground: false
  plot: [-10, -10, 20, 20]
  features:
    - {type: path, name: Walk, points: [[-8, 9], [18, 9]], width: 1.2}
  outdoor:
    - {type: tree, name: Old oak, at: [12, 13], r: 1.5}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
const area = [[-8, -8], [18, -8], [18, 18], [-8, 18]];
const add = { op: 'planting.add', id: 'beds', species: 'shrub', area, spacing: 1.2, density: 0.9, seed: 3 };
const stage = (cmds: unknown[], text = box) => stageCommands(text, cmds as any);
const houseOf = (text: string) => HouseDocument.parse(text).house();
const grow = (text: string) => { const h = houseOf(text); return plantInstances(h, h.site.plantings![0]); };

describe('generation', () => {
  const text = stage([add]).document.toString();
  test('the same seed grows the same plants; another seed others', () => {
    const a = grow(text).instances, b = grow(text).instances;
    expect(a.length).toBeGreaterThan(50);
    expect(b).toEqual(a);
    const c = grow(stage([add, { op: 'planting.set', id: 'beds', seed: 4 }]).document.toString()).instances;
    expect(c.map((g) => g.at)).not.toEqual(a.map((g) => g.at));
  });
  test('no plant on the house, the path or the hand-placed tree', () => {
    for (const g of grow(text).instances) {
      const [x, y] = g.at;
      const dx = Math.max(0 - x, 0, x - 8), dy = Math.max(0 - y, 0, y - 6);
      expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(g.r + 0.2 - 1e-6);                         // the house plus its margin
      expect(Math.abs(y - 9) < 0.6).toBe(false);                                                   // the path, 1.2 wide
      expect(Math.hypot(x - 12, y - 13) < 1.5).toBe(false);                                        // the oak
    }
  });
  test('a brush stroke plants along its line, within its width', () => {
    const s = stage([{ op: 'planting.add', id: 'row', species: 'boxwood', stroke: [[-8, -6], [18, -6]], width: 1 }]).document.toString();
    const g = grow(s).instances;
    expect(g.length).toBeGreaterThan(10);
    for (const p of g) expect(Math.abs(p.at[1] + 6)).toBeLessThanOrEqual(0.5);
  });
  test('a dense large area is thinned to the cap, with a warning', () => {
    const s = stage([{ ...add, species: 'grass', spacing: 0.1, density: 1 }]);
    const r = grow(s.document.toString());
    expect(r.instances.length).toBeLessThanOrEqual(MAX_PLANTS);
    expect(r.warning).toMatch(/spacing widened/);
    expect(s.changes[0].warning).toMatch(/spacing widened/);
  });
  test('the plants build as garden trees and bushes', async () => {
    const s = stage([{ op: 'planting.add', id: 'mix', mix: [{ species: 'birch', weight: 1 }, { species: 'shrub', weight: 2 }], area: [[-8, 12], [-2, 12], [-2, 18], [-8, 18]] }]).document.toString();
    const items = plantingItems(houseOf(s));
    expect(new Set(items.map((i) => i.type))).toEqual(new Set(['tree', 'bush']));
    const r = await build(houseOf(s), { readFile: async () => new Uint8Array() } as any);
    const uids = new Set<string>();
    const walk = (n: any) => { if (n.extras?.uid) uids.add(n.extras.uid); (n.children ?? []).forEach(walk); };
    r.nodes.forEach(walk);
    expect(items.every((i) => uids.has(i.uid))).toBe(true);
  });
});

describe('commands', () => {
  test('erase removes only the plants within the radius, and it holds on a rebuild', () => {
    const before = grow(stage([add]).document.toString()).instances;
    const s = stage([add, { op: 'planting.erase', id: 'beds', at: [-4, 14], radius: 2 }]);
    const gone = s.changes[1].removed as number[];
    expect(gone.length).toBeGreaterThan(0);
    const near = before.filter((g) => Math.hypot(g.at[0] + 4, g.at[1] - 14) <= 2).map((g) => g.index);
    expect(gone.sort()).toEqual(near.sort());
    const after = grow(s.document.toString()).instances;
    expect(after.length).toBe(before.length - gone.length);
    expect(after).toEqual(before.filter((g) => !gone.includes(g.index)));
    expect(s.document.raw().site.plantings[0].overrides[gone[0]]).toEqual({ removed: true });
  });
  test('an override moves, rescales or changes one plant and persists', () => {
    const g0 = grow(stage([add]).document.toString()).instances[5];
    const s = stage([add, { op: 'planting.override', id: 'beds', index: g0.index, at: [1, -5], scale: 1.5, species: 'conifer' }]);
    const g = grow(HouseDocument.parse(s.document.toString()).toString()).instances.find((x) => x.index === g0.index)!;
    expect(g).toMatchObject({ at: [1, -5], scale: 1.5, species: 'conifer' });
    const back = stage([{ op: 'planting.override', id: 'beds', index: g0.index, reset: true }], s.document.toString());
    expect(back.document.raw().site.plantings[0].overrides).toBeUndefined();
  });
  test('each command is one undo step', () => {
    const h = new History<string>();
    let text = box;
    for (const c of [add, { op: 'planting.erase', id: 'beds', at: [-4, 14], radius: 2 }, { op: 'planting.set', id: 'beds', density: 0.5 }, { op: 'planting.delete', id: 'beds' }]) {
      const next = stage([c], text).document.toString();
      h.push(text, c.op);
      text = next;
    }
    const versions = [text];
    for (let i = 0; i < 4; i++) versions.push(text = h.undo(text)!);
    expect(versions[4]).toBe(box);
    expect(houseOf(versions[1]).site.plantings![0].density).toBe(0.5);
    expect(Object.keys(houseOf(versions[2]).site.plantings![0].overrides).length).toBeGreaterThan(0);
    expect(houseOf(versions[3]).site.plantings![0].overrides).toEqual({});
  });
  test('bad input is refused', () => {
    expect(() => stage([{ op: 'planting.add', species: 'palm', area }])).toThrow(/species is one of/);
    expect(() => stage([{ op: 'planting.add', species: 'shrub' }])).toThrow(/give area/);
    expect(() => stage([{ ...add, density: 2 }])).toThrow(/density/);
    expect(() => stage([add, { op: 'planting.override', id: 'beds', index: 999999 }])).toThrow(/no plant/);
    expect(() => stage([{ op: 'planting.erase', id: 'nope', at: [0, 0] }])).toThrow(/no planting/);
  });
});
