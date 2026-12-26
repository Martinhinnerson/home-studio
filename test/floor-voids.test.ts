// Floor openings without a stair (#475): a double-height void and a loft hatch on a fictional
// two-storey house. The void cuts the upper floor's slab (the ground floor's ceiling) and room floor,
// shows in the plan, leaves the room's area and has a balustrade only along its open edges; a hatch
// has none. void.add/set/delete are one undo each; the stairwell check (#226) knows a void is an opening.
import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { stageCommands } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { itemSvg } from '../src/app/plan-items.ts';
import { loadHouse, normalize } from '../src/core/index.ts';
import { blockedStairs, stairwellProblems } from '../src/core/overlay.ts';
import { roomsSchedule } from '../src/core/schedules.ts';
import { outlineRects } from '../src/geom/stairwell.ts';

const box = (z: number) => `
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}`;
const HOUSE = `house: Void test
floors:
  - id: ground
    z: 0
    height: 2.5${box(0)}
    rooms:
      - {key: living, rects: [[0, 0, 8, 6]]}
  - id: upper
    z: 2.7
    height: 2.4${box(2.7)}
    buildup:
      - {name: Oak, material: oak, thickness: 0.02}
      - {name: Slab, material: concrete, thickness: 0.2}
    rooms:
      - {key: gallery, rects: [[0, 0, 8, 6]]}
    voids:
      - {id: big, rect: [0, 0, 3, 4]}
      - {kind: hatch, rect: [6, 4, 7, 5]}
`;
const house = (text = HOUSE) => normalize(parse(text));
const stage = (cmds: unknown[], text = HOUSE) => stageCommands(text, cmds as any);

async function nodesOf(text: string) {
  const { build } = await import('../src/build.ts');
  const { house: h } = loadHouse(text, { dir: '/' });
  const result = await build(h, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const nodes: any[] = [];
  const walk = (n: any) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  return nodes as import('../src/geom/scene.ts').SceneNode[];
}
/** Triangles of a node whose centre is inside the rect, and the node's upward-facing area. */
function tris(n: import('../src/geom/scene.ts').SceneNode, r: number[]) {
  let inside = 0, up = 0;
  for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
    const p = g.pos, cx = (p[i] + p[i + 3] + p[i + 6]) / 3, cy = (p[i + 1] + p[i + 4] + p[i + 7]) / 3;
    if (cx > r[0] + 0.01 && cx < r[2] - 0.01 && cy > r[1] + 0.01 && cy < r[3] - 0.01) inside++;
    const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1];
    const z = (ax * by - ay * bx) / 2;
    if (z > 1e-9 && Math.abs(p[i + 2] - p[i + 5]) < 1e-9 && Math.abs(p[i + 2] - p[i + 8]) < 1e-9) up += z;
  }
  return { inside, up };
}

describe('voids in the format', () => {
  const h = house();
  const up = h.floors[1];
  test('each void is an opening of its own floor; a void is guarded, a hatch not', () => {
    expect(up.voids!.map((v) => [v.kind, v.guard])).toEqual([['void', true], ['hatch', false]]);
    expect(up.wells!.map((w) => [w.src, w.kind, w.from])).toEqual([['upper.voids[0]', 'void', 'upper'], ['upper.voids[1]', 'hatch', 'upper']]);
    expect(h.floors[0].wells).toBeUndefined();
  });
  test('the railing runs only along the open edges, not along the outer walls', () => {
    const rail = up.wells![0].rail;
    // the void's west and south edges are the outer walls' inner faces: the rail is on x = 3 and y = 4
    expect(rail.map((p) => p.map((v) => Math.round(v * 1000) / 1000)).sort()).toEqual([[0, 4, 3, 4], [3, 0, 3, 4]]);
    expect(up.wells![1].rail).toEqual([]);
  });
  test('an axis-aligned outline is rects; a slanted one is refused', () => {
    expect(outlineRects([[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]])!.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0)).toBeCloseTo(12, 6);
    expect(() => house(HOUSE.replace('{id: big, rect: [0, 0, 3, 4]}', '{points: [[0, 0], [3, 0], [0, 4], [0, 2]]}'))).toThrow(/along x or y/);
    expect(() => house(HOUSE.replace('kind: hatch', 'kind: hole'))).toThrow(/void or hatch/);
  });
  test('the room\'s area leaves the openings out', () => {
    const s = roomsSchedule(parse(HOUSE), h);
    expect(s.rows.map((r) => [r[1].v, r[2].v])).toEqual([['Living', 43.89], ['Gallery', 31.92]]);
    // inside the 0.3 m walls (#712) 7.7 x 5.7 = 43.89; upstairs less the void's 2.85 x 3.85 inside them and the hatch's 1
  });
});

describe('the builder', () => {
  test('the upper room floor and its build-up are cut over the void; the ground floor sees up', async () => {
    const nodes = await nodesOf(HOUSE);
    const upper = nodes.filter((n) => n.mesh && (n.loc?.[2] ?? 0) > 2.5);
    const floor = upper.find((n) => n.name.startsWith('Floor '))!;
    expect(tris(floor, [0, 0, 3, 4]).inside).toBe(0);
    expect(tris(floor, [6, 4, 7, 5]).inside).toBe(0);
    expect(tris(floor, [4, 0, 8, 3]).inside).toBeGreaterThan(0);
    // the floor's top: 48 m² less the void (12) and the hatch (1)
    expect(tris(floor, [0, 0, 8, 6]).up).toBeCloseTo(35, 1);
    // the build-up under it (the ground floor's ceiling) is open there too
    const layers = upper.filter((n) => n.extras?.role === 'buildup' || /build-?up|layer/i.test(n.name));
    expect(layers.length).toBeGreaterThan(0);
    for (const l of layers) expect(tris(l, [0, 0, 3, 4]).inside).toBe(0);
    const rails = nodes.filter((n) => n.extras?.void);
    expect(rails.map((n) => n.extras!.src)).toEqual(['upper.voids[0]']);   // the hatch has none
    expect(rails[0].name).toBe('Void railing 1');
  });
});

describe('the plan', () => {
  test('the upper floor draws the void and the hatch with a dashed edge and a cross', () => {
    const svg = itemSvg(house().floors[1]);
    expect(svg).toContain('data-src="upper.voids[0]"');
    expect(svg).toContain('data-src="upper.voids[1]"');
    expect(svg).toContain('stroke-dasharray');
  });
});

describe('the stairwell check (#226)', () => {
  const STAIR = HOUSE.replace('      - {key: living, rects: [[0, 0, 8, 6]]}', '      - {key: living, rects: [[0, 0, 8, 6]]}\n    stairs:\n      - {rect: [4, 1, 5, 5], up: n, steps: 15, well: false}');
  test('a stair under a void is open, not blocked', () => {
    expect(blockedStairs(house(STAIR)).length).toBe(1);   // the treads run into the gallery's floor
    const under = STAIR.replace('{id: big, rect: [0, 0, 3, 4]}', '{id: big, rect: [3.8, 0.8, 5.2, 5.2]}');
    expect(blockedStairs(house(under))).toEqual([]);
  });
  test('a void beside a stairwell: not out of line, and no balustrade between them', () => {
    const side = STAIR.replace('{rect: [4, 1, 5, 5], up: n, steps: 15, well: false}', '{rect: [3, 1, 4, 5], up: n, steps: 15}')
      .replace('{key: gallery, rects: [[0, 0, 8, 6]]}', '{key: gallery, rects: [[4, 0, 8, 6], [0, 4.73, 4, 6], [3, 0, 4, 1], [0, 0, 2.2, 4.73], [2.2, 0, 3, 0.5]]}')
      .replace('{id: big, rect: [0, 0, 3, 4]}', '{id: big, rect: [2.2, 0.5, 3, 4.73]}');
    const h = house(side);
    expect(stairwellProblems(h)).toEqual([]);
    const [well, v] = [h.floors[1].wells!.find((w) => !w.kind)!, h.floors[1].wells!.find((w) => w.kind === 'void')!];
    expect(well.rail.some((p) => p[0] === 3 && p[2] === 3)).toBe(false);   // the edge on the void is open
    expect(v.rail.some((p) => p[0] === 3 && p[2] === 3 && p[1] >= 1 - 1e-6)).toBe(false);
  });
});

describe('void.add, void.set and void.delete', () => {
  const PLAIN = HOUSE.replace(/    voids:\n(      - .*\n)+/, '');
  test('add reports the opening, the rail and the rooms\' areas; one undo takes it away', () => {
    const r = stage([{ op: 'void.add', floor: 'upper', rect: [3, 4, 0, 0], as: 'v' }, { op: 'void.set', void: '@v', name: 'Over the living room' }], PLAIN);
    expect(r.document.raw().floors[1].voids).toEqual([{ rect: [0, 0, 3, 4], name: 'Over the living room' }]);
    expect(r.changes[0]).toMatchObject({ op: 'void.add', id: 'upper.voids[0]', kind: 'void', rail: 7, rooms: [{ room: 'gallery', area: 43.89, open: 10.9725, net: 32.9175 }] });
    const h = new History();
    h.push(PLAIN);
    const after = r.document.toString();
    expect(h.undo(after)).toBe(PLAIN);
  });
  test('a hatch has no rail; guard sets it; delete closes the floor; errors are plain', () => {
    const r = stage([{ op: 'void.add', floor: 'upper', kind: 'hatch', rect: [6, 4, 7, 5] }], PLAIN);
    expect(r.changes[0]).toMatchObject({ kind: 'hatch', rail: 0 });
    const g = stage([{ op: 'void.set', void: 'upper.voids[1]', guard: true }]);
    expect(g.changes[0].rail).toBeCloseTo(4, 3);
    const byId = stage([{ op: 'void.set', void: 'big', kind: 'hatch' }]);
    expect(byId.changes[0].rail).toBe(0);
    const d = stage([{ op: 'void.delete', void: 'big' }, { op: 'void.delete', void: 'upper.voids[0]' }]);
    expect(d.document.raw().floors[1].voids).toBeUndefined();
    expect(house(d.document.toString()).floors[1].wells).toBeUndefined();
    expect(() => stage([{ op: 'void.add', floor: 'upper' }])).toThrow(/rect or points/);
    expect(() => stage([{ op: 'void.set', void: 'nope', guard: true }])).toThrow(/no void/);
    expect(() => stage([{ op: 'void.set', void: 'big', guard: 'yes' }])).toThrow(/true, false/);
  });
});
