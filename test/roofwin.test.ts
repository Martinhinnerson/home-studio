// Task #123: roof windows (roofwin.add/set/delete), balconies (balcony.add/set/delete) and ordinary
// windows on a basement wall below grade.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { itemSvg } from '../src/app/plan-items.ts';
import { loadHouse } from '../src/core/index.ts';
import { bounds, triangles } from './model-helpers.ts';

const HOUSE = `house: Box
site: {grade: -0.8, roofs: [{name: Tak, floor: upper, type: gable, ridge: x, pitch: 38, overhang: 0.4}]}
floors:
  - id: basement
    z: -2.6
    height: 2.3
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
  - id: upper
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
`;
const stage = (cmds: unknown[], text = HOUSE) => stageCommands(text, cmds as any);
const raw = (r: { document: { raw(): any } }) => r.document.raw();
const fails = (cmds: unknown[], re: RegExp, text = HOUSE) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};
async function buildText(text: string) {
  const { build } = await import('../src/build.ts');
  const { house } = loadHouse(text, { dir: '/' });
  const result = await build(house, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const nodes: any[] = [];
  const walk = (n: any) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  return { nodes: nodes as import('../src/geom/scene.ts').SceneNode[], house };
}

describe('roofwin', () => {
  test('add writes the window in the roof, with defaults centred on the slope', () => {
    const r = stage([{ op: 'roofwin.add', roof: 'Tak', side: 'n', at: 5, up: 1.5, as: 'w' }]);
    expect(raw(r).site.roofs[0].windows).toEqual([{ side: 'n', at: 5, up: 1.5, width: 0.78, height: 1.18 }]);
    expect(r.changes[0]).toMatchObject({ op: 'roofwin.add', id: 'site.roofs[0].windows[0]' });
    const d = stage([{ op: 'roofwin.add', roof: 'Tak' }]);
    expect(raw(d).site.roofs[0].windows[0]).toMatchObject({ side: 's', at: 4, width: 0.78 });
  });
  test('set, alias and delete', () => {
    const r = stage([
      { op: 'roofwin.add', roof: 'Tak', side: 'n', at: 3, as: 'a' },
      { op: 'roofwin.add', roof: 'Tak', side: 'n', at: 5, as: 'b' },
      { op: 'roofwin.set', window: '@a', at: 3.5, width: '90 cm' },
      { op: 'roofwin.delete', window: 'Tak.windows[0]' },
      { op: 'roofwin.set', window: '@b', height: 1.4 },
    ]);
    const ws = raw(r).site.roofs[0].windows;
    expect(ws).toHaveLength(1);
    expect(ws[0]).toMatchObject({ at: 5, height: 1.4 });
  });
  test('refused: past the ridge, outside the walls, flat roof, wrong side', () => {
    fails([{ op: 'roofwin.add', roof: 'Tak', side: 'n', at: 5, up: 3, height: 1.5 }], /past the ridge/);
    fails([{ op: 'roofwin.add', roof: 'Tak', side: 'n', at: 0.1 }], /does not fit inside the roof's walls/);
    fails([{ op: 'roofwin.add', roof: 'Tak', side: 'e', at: 3 }], /ridge runs along x/);
    fails([{ op: 'roofwin.set', window: 'Tak.windows[0]', at: 3 }], /no roof window/);
    fails([{ op: 'roof.add', floor: 'basement', type: 'flat', name: 'F' }, { op: 'roofwin.add', roof: 'F' }], /flat roof/);
  });
  test('the builder cuts the slope and draws frame and glass', async () => {
    const plain = await buildText(HOUSE);
    const r = stage([{ op: 'roofwin.add', roof: 'Tak', side: 's', at: 4, up: 1.5, width: 1, height: 1.2, }]);
    const b = await buildText(r.document.toString());
    const win = b.nodes.find((n) => n.name === 'Roof window 1')!;
    expect(win.extras?.role).toBe('window');
    expect(win.extras?.src).toBe('site.roofs[0].windows[0]');
    const wb = bounds(win);
    expect(wb.max[0] - wb.min[0]).toBeCloseTo(1.14, 1);   // with the flashing, 7 cm each side (#202)
    // it lies on the south slope: its low edge is `up` along the slope above the wall line
    const roofNode = (nodes: typeof b.nodes) => nodes.find((n) => n.name === 'Roof' || n.name === 'Tak')!;
    expect(roofNode(b.nodes).mesh!.triangles()).toBeGreaterThan(roofNode(plain.nodes).mesh!.triangles());
    // no roof triangle covers the window's middle (the hole is cut)
    const cx = 4, cy = -0.125 + 1.5 * Math.cos((38 * Math.PI) / 180) + 0.5 * 1.2 * Math.cos((38 * Math.PI) / 180);
    expect(coversXY(roofNode(b.nodes), cx, cy)).toBe(false);
    expect(coversXY(roofNode(plain.nodes), cx, cy)).toBe(true);
  });
  test('a hip, a shed and a gable on a ridge along y take windows', async () => {
    for (const roof of ['{type: hip, ridge: x}', '{type: shed, low: s}']) {
      const text = HOUSE.replace(/roofs: \[.*\]\}/, `roofs: [{name: Tak, floor: upper, pitch: 30, ${roof.slice(1)}]}`);
      const r = stage([{ op: 'roofwin.add', roof: 'Tak', side: 's', at: 4, up: 1, width: 0.8, height: 1 }], text);
      const b = await buildText(r.document.toString());
      expect(b.nodes.some((n) => n.extras?.src === 'site.roofs[0].windows[0]')).toBe(true);
    }
  });
});

function coversXY(node: import('../src/geom/scene.ts').SceneNode, x: number, y: number): boolean {
  for (const { p: [a, b, c] } of triangles(node)) {
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-9) continue;
    const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d;
    const l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d;
    if (l1 >= 0 && l2 >= 0 && 1 - l1 - l2 >= 0) return true;
  }
  return false;
}

describe('balcony', () => {
  test('add on an outer wall: rect, against, defaults', () => {
    const r = stage([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', offset: 2, width: 3, depth: 1.5, as: 'bal' }]);
    // the east wall (x 8): the balcony lies east of its outer face, its wall side is w
    const b = raw(r).floors[1].balconies[0];
    expect(b.against).toBe('w');
    expect(b.rect).toEqual([8.125, 1.875, 9.625, 4.875]);   // offset counts from the wall's low end (its outer corner, y -0.125)
  });
  test('set, delete, refusals', () => {
    const r = stage([
      { op: 'balcony.add', floor: 'upper', rect: [8.125, 1, 9, 3], against: 'w', as: 'b' },
      { op: 'balcony.set', balcony: '@b', railing: false },
    ]);
    expect(raw(r).floors[1].balconies[0]).toMatchObject({ railing: false });
    const d = stage([{ op: 'balcony.delete', balcony: 'upper.balconies[0]' }], r.document.toString());
    expect(raw(d).floors[1].balconies).toBeUndefined();
    fails([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', offset: 7, width: 3 }], /runs past the wall/);
    fails([{ op: 'balcony.add', floor: 'upper', rect: [8.125, 1, 9, 3] }], /against/);
    fails([{ op: 'balcony.add', floor: 'upper', wall: 'basement.walls[1]' }], /not upper/);
    fails([{ op: 'balcony.add', floor: 'upper', rect: [1, 1, 2, 2], against: 'x' }], /against/);
  });
  test('the builder makes a slab and a railing; the plan draws it', async () => {
    const r = stage([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', offset: 2, width: 3, depth: 1.5, thickness: 0.12, name: 'Balkong' }]);
    const b = await buildText(r.document.toString());
    const slab = b.nodes.find((n) => n.name === 'Balkong')!, rail = b.nodes.find((n) => n.name === 'Balkong railing')!;
    expect(bounds(slab).min[0]).toBeCloseTo(8.125, 2);
    expect(bounds(slab).max[0]).toBeCloseTo(9.625, 2);
    expect(bounds(slab).max[2]).toBeCloseTo(-0.02, 2);
    expect(bounds(rail).max[2]).toBeCloseTo(0.98, 2);
    // three free sides: the railing does not run along the wall
    expect(bounds(rail).min[0]).toBeGreaterThan(8.1);
    const svg = itemSvg(b.house.floors[1]);
    expect(svg).toContain('data-src="upper.balconies[0]"');
    const none = await buildText(stage([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', railing: false }]).document.toString());
    expect(none.nodes.some((n) => n.name.endsWith('railing') && n.extras?.src === 'upper.balconies[0]')).toBe(false);
  });
});

describe('balcony railing styles (#201)', () => {
  const add = (railing: unknown) => stage([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', offset: 2, width: 3, depth: 1.5, name: 'B', railing }]);
  for (const style of ['picket', 'board', 'panel', 'glass', 'bars']) {
    test(`style ${style} builds a railing of its height`, async () => {
      const b = await buildText(add({ style, height: 1.1 }).document.toString());
      const rail = b.nodes.find((n) => n.name === 'B railing')!;
      expect(bounds(rail).max[2]).toBeCloseTo(-0.02 + 1.1 + 0.05, 2);   // the posts stand 5 cm over the top
      expect(triangles(rail).length).toBeGreaterThan(0);
    });
  }
  test('bars default to steel; true keeps the glass look; one undo step; refusals', async () => {
    const r = add({ style: 'bars' });
    expect(raw(r).floors[1].balconies[0].railing).toEqual({ style: 'bars' });
    const legacy = await buildText(add(true).document.toString());
    expect(legacy.nodes.find((n) => n.name === 'B railing')).toBeDefined();
    const set = stage([{ op: 'balcony.set', balcony: 'upper.balconies[0]', railing: { style: 'bars', height: 1.05, material: 'steel' } }], add(true).document.toString());
    expect(raw(set).floors[1].balconies[0].railing).toEqual({ style: 'bars', height: 1.05, material: 'steel' });
    fails([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', railing: { style: 'rope' } }], /railing.style/);
    fails([{ op: 'balcony.add', floor: 'upper', wall: 'upper.walls[1]', railing: { style: 'bars', gaps: [] } }], /gaps/);
  });
});

describe('basement windows are ordinary openings', () => {
  test('a window high on a basement wall under the grade builds', async () => {
    const r = stage([{ op: 'opening.add', wall: 'basement.walls[3]', kind: 'window', width: 0.9, centre: 2, sill: 1.95, head: 2.25 }]);
    expect(raw(r).floors[0].walls[3].openings[0]).toBeDefined();
    const b = await buildText(r.document.toString());
    const plain = await buildText(HOUSE);
    const glass = (nodes: typeof b.nodes) => nodes.filter((n) => n.name.startsWith('Window glass') && bounds(n).min[2] < -0.5 && bounds(n).max[2] > -2.6);
    // the glass sits 1.95 m above the basement floor (-2.6), so at -0.65, under nothing but 0.8 m of earth
    const g = glass(b.nodes).filter((n) => Math.abs(bounds(n).min[2] - -0.65) < 0.05);
    expect(g.length).toBeGreaterThan(0);
    expect(glass(plain.nodes).filter((n) => Math.abs(bounds(n).min[2] - -0.65) < 0.05)).toHaveLength(0);
    fails([{ op: 'opening.add', wall: 'basement.walls[3]', kind: 'window', width: 0.9, centre: 2, sill: 1.95, head: 2.4 }], /above the ceiling/);
  });
});
