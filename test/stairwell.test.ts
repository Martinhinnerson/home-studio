// Stairs cut at the floor's view height (#133) and stairwell openings (#132): a stair that climbs to a
// floor leaves it open over its treads, with a balustrade round the opening; stairwell.set switches
// the opening and the balustrade and sets the balustrade's height and material.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { itemSvg } from '../src/app/plan-items.ts';
import { loadHouse, normalize } from '../src/core/index.ts';
import { minusWells } from '../src/geom/stairwell.ts';
import { bounds } from './model-helpers.ts';

const HOUSE = `# a test house
house: Test
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, rects: [[0, 0, 8, 6]]}
    stairs:
      - {rect: [1, 1, 2, 5], up: n, steps: 15}
  - id: upper
    z: 2.7
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: landing, rects: [[0, 0, 8, 6]]}
`;
const stage = (cmds: unknown[], text = HOUSE) => stageCommands(text, cmds as any);
const house = (text = HOUSE) => normalize(require('yaml').parse(text));

describe('stairwell opening', () => {
  const h = house();
  const well = h.floors[1].wells![0];
  test('the floor above is open over the treads, not where the stair arrives', () => {
    expect(h.floors[0].wells).toBeUndefined();
    expect(well.src).toBe('ground.stairs[0]');
    expect(well.rects.length).toBe(1);
    expect(well.rects[0].map((v) => Math.round(v * 1000) / 1000)).toEqual([1, 1, 2, 4.733]);
  });
  test('a balustrade stands round the opening but not where the stair arrives', () => {
    const horiz = well.rail.filter((p) => p[1] === p[3]).map((p) => p[1]);
    expect(horiz).toEqual([1]);                              // the foot's edge; the arriving edge has none
    expect(well.rail.filter((p) => p[0] === p[2]).map((p) => p[0]).sort()).toEqual([1, 2]);
    expect(well.height).toBe(0.9);
  });
  test('well: false keeps the floor closed; a stair that reaches no floor opens nothing', () => {
    const closed = house(HOUSE.replace('up: n, steps: 15', 'up: n, steps: 15, well: false'));
    expect(closed.floors[1].wells).toBeUndefined();
    const short = house(HOUSE.replace('up: n, steps: 15', 'up: n, steps: 10, rise: 1.5'));
    expect(short.floors[1].wells).toBeUndefined();
  });
  test('minusWells cuts a rect', () => {
    const left = minusWells([0, 0, 8, 6], [{ rects: [[1, 1, 2, 4]] }]);
    const area = left.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0);
    expect(area).toBeCloseTo(48 - 3, 6);
  });
});

describe('the builder', async () => {
  test('the room floor above has the well cut out, and the balustrade stands on it', async () => {
    const u = await buildModelText(HOUSE);
    const floor = u.nodes.find((n) => n.name === 'Floor Landing' || n.name.startsWith('Floor ') && n.loc![2] > 2)!;
    const bb = bounds(floor);
    expect(bb.min[0]).toBeCloseTo(0, 3);
    // nothing of the floor over the well's middle: no triangle's centre inside it
    const mesh = floor.mesh!;
    let inside = 0;
    for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
      const cx = (g.pos[i] + g.pos[i + 3] + g.pos[i + 6]) / 3, cy = (g.pos[i + 1] + g.pos[i + 4] + g.pos[i + 7]) / 3;
      if (cx > 1.01 && cx < 1.99 && cy > 1.01 && cy < 4.7) inside++;
    }
    expect(inside).toBe(0);
    const rail = u.nodes.find((n) => n.name === 'Stairwell railing 1')!;
    expect(rail.extras).toMatchObject({ role: 'stairs', src: 'ground.stairs[0]', well: 1 });
    expect(bounds(rail).max[2] - bounds(rail).min[2]).toBeCloseTo(0.9, 2);
    expect(rail.loc![2]).toBeCloseTo(2.7, 3);
  });
  test('the stair is cut at the floor view height: the part above is its own object with extras upper', async () => {
    const u = await buildModelText(HOUSE, true);
    const low = u.all('Stairs 1').find((n) => n.name === 'Stairs 1')!;
    const up = u.nodes.find((n) => n.name === 'Stairs 1 upper')!;
    expect(up.extras).toMatchObject({ upper: 1, role: 'stairs', src: 'ground.stairs[0]' });
    expect(low.extras?.upper).toBeUndefined();
    expect(bounds(low).max[2]).toBeCloseTo(1.25, 3);
    expect(bounds(up).min[2]).toBeLessThan(1.25);
    expect(bounds(up).min[2]).toBeGreaterThan(1.2);
    expect(bounds(up).max[2]).toBeCloseTo(2.7, 2);
  });
  test('a stair under the cut stays one object', async () => {
    const u = await buildModelText(HOUSE.replace('height: 2.5', 'height: 2.5\n    cut: 9'), true);
    expect(u.nodes.some((n) => n.name === 'Stairs 1 upper')).toBe(false);
  });
});

async function buildModelText(text: string, _split = false) {
  const { build } = await import('../src/build.ts');
  const { house } = loadHouse(text, { dir: '/' });
  const result = await build(house, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const nodes: any[] = [];
  const walk = (n: any) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  return { nodes: nodes as import('../src/geom/scene.ts').SceneNode[], all: (p: string) => nodes.filter((n) => n.name.startsWith(p)) as import('../src/geom/scene.ts').SceneNode[], house };
}

describe('the plan', () => {
  test('the upper floor draws the opening and the balustrade', () => {
    const svg = itemSvg(house().floors[1]);
    expect(svg).toContain('data-well="1"');
    expect(svg).toContain('data-src="ground.stairs[0]"');
    expect(svg).toMatch(/stroke-width="\.035"/);
    expect(itemSvg(house().floors[0])).not.toContain('data-well');
  });
});

describe('stairwell.set', () => {
  test('rail off, then a height and a material', () => {
    const off = stage([{ op: 'stairwell.set', stair: 'ground.stairs[0]', rail: false }]);
    expect(off.document.raw().floors[0].stairs[0].well_rail).toBe(false);
    expect(off.changes[0]).toMatchObject({ op: 'stairwell.set', id: 'ground.stairs[0]', opens: 'upper', rail: { length: 0 } });
    const set = stage([{ op: 'stairwell.set', stair: 'ground.stairs[0]', height: '1 m', material: '#2b2f33' }]);
    expect(set.document.raw().floors[0].stairs[0]).toMatchObject({ well_rail_height: 1, well_rail_material: '#2b2f33' });
    expect(set.changes[0].rail).toMatchObject({ height: 1, material: '#2b2f33' });
    expect((set.changes[0] as any).rail.length).toBeGreaterThan(4);
  });
  test('open false closes the floor; the defaults are not written', () => {
    const r = stage([{ op: 'stairwell.set', stair: 'ground.stairs[0]', open: false }]);
    expect(r.document.raw().floors[0].stairs[0].well).toBe(false);
    expect(r.changes[0]).toMatchObject({ opens: null, note: 'the opening is off' });
    const back = stageCommands(r.document.toString(), [{ op: 'stairwell.set', stair: 'ground.stairs[0]', open: true, height: 0.9 }] as any);
    expect(back.document.raw().floors[0].stairs[0].well).toBeUndefined();
    expect(back.document.raw().floors[0].stairs[0].well_rail_height).toBeUndefined();
  });
  test('an alias from stair.add names the stair; errors are plain', () => {
    const r = stage([
      { op: 'stair.add', floor: 'ground', rect: [4, 1, 5, 4.5], steps: 15, as: 'back' },
      { op: 'stairwell.set', stair: '@back', rail: false },
    ]);
    expect(r.document.raw().floors[0].stairs[1].well_rail).toBe(false);
    expect(() => stage([{ op: 'stairwell.set', stair: 'ground.stairs[0]' }])).toThrow(/give open, rail, height, material or shape/);
    expect(() => stage([{ op: 'stairwell.set', stair: 'ground.stairs[0]', height: 5 }])).toThrow(/height/);
    expect(() => stage([{ op: 'stairwell.set', stair: 'ground.stairs[3]', rail: true }])).toThrow(/no stair/);
    expect(() => stage([{ op: 'stairwell.set', stair: 'ground.stairs[0]', rail: 'yes' }])).toThrow(/true or false/);
  });
  test('the format refuses a bad key', () => {
    expect(() => house(HOUSE.replace('steps: 15', 'steps: 15, well: 3'))).toThrow(/well must be true or false/);
    expect(() => house(HOUSE.replace('steps: 15', 'steps: 15, well_rail_height: 4'))).toThrow(/well_rail_height/);
  });
});
