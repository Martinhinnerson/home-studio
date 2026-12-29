// stair.add, stair.set and stair.delete (#120): every kind the format has, the rise to the floor above,
// the warnings, aliases, null to remove a key, and the builder drawing each with its railing.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/index.ts';
import { stairChecks, stairLayout } from '../src/geom/stair-layout.ts';
import { build } from '../src/build.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { bounds, materials } from './model-helpers.ts';

const SHELL = '    walls:\n      - {from: [0, 0], to: [10, 0], outer: true}\n      - {from: [10, 0], to: [10, 10], outer: true}\n';
const floors = (groundExtra = '') => `# a test house
house: Test
floors:
  - id: basement   # below ground
    z: -2.6
    height: 2.3
${SHELL}  - id: ground
    z: 0
    height: 2.45
${SHELL}${groundExtra}  - id: upper
    z: 2.7
    height: 2.4
${SHELL}`;
const TEXT = floors();
const stage = (cmds: unknown[], text = TEXT) => stageCommands(text, cmds as any);
const stairs = (r: any, fi = 1) => r.document.raw().floors[fi].stairs;
const fails = (cmds: unknown[], re: RegExp, text = TEXT) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
  return err;
};

describe('stair.add', () => {
  test('a straight stair climbs to the next floor up: rise from the floors, not the height', () => {
    const r = stage([{ op: 'stair.add', floor: 'ground', rect: [1, 1, 2, 5.05], up: 'n', steps: 15 }]);
    expect(stairs(r)).toEqual([{ rect: [1, 1, 2, 5.05], rise: 2.7, steps: 15 }]);
    expect(r.changes[0]).toMatchObject({ op: 'stair.add', id: 'ground.stairs[0]', rise: 2.7, steps: 15, riser: 0.18, going: [0.27], to: 'upper' });
    expect(r.changes[0].warnings).toBeUndefined();
    // the basement's floor above is 2.6 m up, more than its height + 0.2
    const b = stage([{ op: 'stair.add', floor: 'basement', rect: [0, 0, 1, 4], up: 'e' }]);
    expect(stairs(b, 0)[0]).toMatchObject({ up: 'e', rise: 2.6 });
    expect(r.document.toString()).toContain('# below ground');
  });

  test('lengths as text, to a named floor, and from a half level', () => {
    const r = stage([{ op: 'stair.add', floor: 'basement', rect: ['0 cm', 0, '100 cm', 4], to: 'upper', steps: 28 }]);
    expect(stairs(r, 0)[0].rise).toBe(5.3);
    const h = stage([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 2.5], z: '1.35 m', steps: 8 }]);
    expect(stairs(h)[0]).toEqual({ rect: [0, 0, 1, 2.5], z: 1.35, rise: 1.35, steps: 8 });
  });

  test('L and U stairs; a turn defaults to right; keys the shape does not take are refused by the format', () => {
    const r = stage([
      { op: 'stair.add', floor: 'ground', rect: [0.5, 0.5, 2.9, 3.7], shape: 'l', width: 1, railing: 'both' },
      { op: 'stair.add', floor: 'ground', rect: [4, 0.5, 6.2, 3.5], shape: 'u', turn: 'left', width: 1, landing: 1, under: 0.2, material: 'walnut' },
      { op: 'stair.add', floor: 'ground', rect: [7.5, 0.5, 8.5, 5.5], landing: 1, railing: 'right', railing_material: 'walnut' },
    ]);
    expect(stairs(r)).toEqual([
      { rect: [0.5, 0.5, 2.9, 3.7], shape: 'l', turn: 'right', width: 1, rise: 2.7, railing: 'both' },
      { rect: [4, 0.5, 6.2, 3.5], shape: 'u', turn: 'left', width: 1, landing: 1, rise: 2.7, material: 'walnut', under: 0.2 },
      { rect: [7.5, 0.5, 8.5, 5.5], landing: 1, rise: 2.7, railing: 'right', railing_material: 'walnut' },
    ]);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 1.2], shape: 'u', width: 0.8 }], /do not fit|no room/);
  });

  test('warnings: steep, shallow, short treads, uneven flights, a top that misses the floor above', () => {
    const steep = stage([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 2], steps: 10 }]).changes[0] as any;
    expect(steep.warnings.join('\n')).toMatch(/steep: each step rises 27 cm/);
    expect(steep.warnings.join('\n')).toMatch(/treads are 20 cm deep/);
    const shallow = stage([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 9], steps: 30 }]).changes[0] as any;
    expect(shallow.warnings.join('\n')).toMatch(/shallow/);
    const short = stage([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], rise: 1.36, steps: 8 }]).changes[0] as any;
    expect(short.warnings.join('\n')).toMatch(/its top is 134 cm below floor upper/);
    // an L whose flights get treads of different depths
    const uneven = stage([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 3, 3.2], shape: 'l', width: 1, steps: 15 }]).changes[0] as any;
    expect(uneven.warnings.join('\n')).toMatch(/uneven/);
    const top = stage([{ op: 'stair.add', floor: 'upper', rect: [0, 0, 1, 4.6] }]).changes[0] as any;
    expect(top.warnings.join('\n')).toMatch(/no floor above upper/);
  });

  test('refusals: no rect, a bad side, steps, rise and to together, a floor not above', () => {
    fails([{ op: 'stair.add', floor: 'ground', up: 'n' }], /rect/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [2, 0, 1, 4] }], /x1 > x0/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], up: 'x' }], /up is n, s, e or w/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], steps: 1.5 }], /whole number/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], rise: 2, to: 'upper' }], /rise or to/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], to: 'basement' }], /not above/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], z: 3 }], /at or above floor upper/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], under: -1 }], /under is solid or a depth/);
    fails([{ op: 'stair.add', floor: 'ground', rect: [0, 0, 1, 4], banister: true }], /unknown field/);
  });
});

describe('stair.set and stair.delete', () => {
  const ONE = floors(`    stairs:
      - {rect: [1, 1, 2, 5], rise: 2.7, steps: 15}   # the hall stair
`);
  test('change keys, null removes one, a shape change tidies the keys, an alias carries over', () => {
    const r = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', shape: 'u', width: 0.45, railing: 'left', as: 's' },
                     { op: 'stair.set', stair: '@s', railing: null, material: 'oak' }], ONE);
    expect(stairs(r)[0]).toEqual({ rect: [1, 1, 2, 5], rise: 2.7, steps: 15, shape: 'u', width: 0.45, turn: 'right', material: 'oak' });
    expect(r.document.toString()).toContain('# the hall stair');
    expect(r.changes[0]).toMatchObject({ op: 'stair.set', id: 'ground.stairs[0]', fields: ['shape', 'width', 'railing'] });
    const back = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', shape: 'u', width: 0.45 }, { op: 'stair.set', stair: 'ground.stairs[0]', shape: 'straight' }], ONE);
    expect(stairs(back)[0]).toEqual({ rect: [1, 1, 2, 5], rise: 2.7, steps: 15 });
  });

  test('moving the start keeps a stair on the floor above; `to` recomputes the rise', () => {
    const r = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', z: 0.5 }], ONE);
    expect(stairs(r)[0]).toMatchObject({ z: 0.5, rise: 2.2 });
    const t = stage([{ op: 'stair.set', stair: 'ground.stairs[0]', rise: 1 }, { op: 'stair.set', stair: 'ground.stairs[0]', to: 'upper' }], ONE);
    expect(stairs(t)[0].rise).toBe(2.7);
  });

  test('delete removes it (and the list when it was the last); bad refs are refused', () => {
    const r = stage([{ op: 'stair.delete', stair: 'ground.stairs[0]' }], ONE);
    expect(r.document.raw().floors[1].stairs).toBeUndefined();
    expect(r.changes[0]).toEqual({ op: 'stair.delete', id: 'ground.stairs[0]', removed: true });
    fails([{ op: 'stair.delete', stair: 'ground.stairs[3]' }], /no stair ground.stairs\[3\]/, ONE);
    fails([{ op: 'stair.set', stair: 'ground.stairs' }], /expected a stair like/, ONE);
    fails([{ op: 'stair.set', stair: 'ground.stairs[0]' }], /give a field to set/, ONE);
    const two = stage([{ op: 'stair.add', floor: 'ground', rect: [3, 1, 4, 5], as: 'b' }, { op: 'stair.delete', stair: 'ground.stairs[0]' }, { op: 'stair.set', stair: '@b', material: 'walnut' }], ONE);
    expect(stairs(two)).toEqual([{ rect: [3, 1, 4, 5], rise: 2.7, material: 'walnut' }]);
  });
});

describe('the layout and the builder', () => {
  const KINDS = [
    { rect: [0, 0, 1, 4.5], up: 'n' },
    { rect: [0, 0, 4.5, 1], up: 'w', railing: 'both' },
    { rect: [0, 0, 1, 5.5], up: 's', landing: 1, railing: 'left' },
    { rect: [0, 0, 1, 2.5], z: 1.35, rise: 1.35, steps: 8, railing: 'right' },
    { rect: [0, 0, 2.4, 3.2], up: 'e', shape: 'l', turn: 'left', width: 1, railing: 'both' },
    { rect: [0, 0, 2.2, 3], up: 'n', shape: 'u', turn: 'right', width: 1, landing: 1, railing: 'both', under: 0.2 },
    { rect: [3.74, 6.52, 5.89, 8.65], up: 'w', shape: 'u', turn: 'left', width: 1.06, landing: 0.93, rise: 2.7, steps: 16, under: 'solid', railing: 'right' },
    { rect: [6, 1, 7, 2.2], up: 's', z: -0.8, rise: 0.78, steps: 4, under: 'solid' },      // front steps from the garden up to the floor
    { rect: [8, 1, 9, 2.2], up: 's', z: -0.8, rise: 0.78, steps: 4, under: 0.8 },
  ];
  test('every kind: treads rise evenly to the top, inside the rect', () => {
    for (const k of KINDS) {
      const L = stairLayout(k as any, 2.5);
      const ts = L.parts.flatMap((p) => p.treads);
      expect(ts.length).toBe(L.steps);
      expect(ts.at(-1)!.z).toBeCloseTo(L.base + L.rise, 6);
      ts.forEach((t, i) => { if (i) expect(t.z - ts[i - 1].z).toBeCloseTo(L.riser, 6); });
      for (const t of ts) { expect(t.rect[0]).toBeGreaterThanOrEqual(k.rect[0] - 1e-9); expect(t.rect[3]).toBeLessThanOrEqual(k.rect[3] + 1e-9); }
      expect(stairChecks(k as any, 2.5).filter((w) => /no tread/.test(w))).toEqual([]);
    }
  });

  test('the builder draws each, its railing, and what is under it', async () => {
    const raw = { house: 'T', floors: [{ id: 'g', z: 0, height: 2.5, walls: [{ from: [0, 0], to: [10, 0], outer: true }], stairs: KINDS }] };
    const result = await build(normalize(raw), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
    const nodes: SceneNode[] = [];
    const walk = (n: SceneNode) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
    result.nodes.forEach(walk);
    const get = (name: string) => nodes.find((n) => n.name === name);
    KINDS.forEach((k, i) => {
      expect(get(`Stairs ${i + 1}`)).toBeDefined();
      expect(!!get(`Stairs ${i + 1} railing`)).toBe(!!k.railing);
    });
    // a solid stair reaches the floor; a closed one hangs under its treads; both white below
    expect(materials(get('Stairs 7')!)).toContain('white');
    expect(bounds(get('Stairs 7')!).min[2]).toBeCloseTo(0, 6);
    expect(materials(get('Stairs 6')!)).toContain('white');
    expect(materials(get('Stairs 1')!)).not.toContain('white');
    // steps that start below the floor are filled down to their foot, not cut off at the floor
    for (const n of ['Stairs 8', 'Stairs 9']) {
      expect(materials(get(n)!)).toContain('white');
      expect(bounds(get(n)!).min[2]).toBeCloseTo(-0.8, 6);
    }
  });
});

describe('the Stair tool\'s frames', async () => {
  const { frameKeys, frameOf, newFrame, spiralFrame, StairTool } = await import('../src/app/tool-stair.ts');
  test('a new stair from its foot and the end of its first flight, each kind', () => {
    expect(frameKeys(newFrame('straight', [2, 1], [2.3, 5], 1, 'right')!)).toEqual({ rect: [1.5, 1, 2.5, 5], up: 'n' });
    expect(frameKeys(newFrame('landing', [2, 1], [2, 6], 1, 'right')!)).toEqual({ rect: [1.5, 1, 2.5, 6], up: 'n', landing: 1 });
    // the owner's hall stair: up west on the north side, turning left (south) back east
    expect(frameKeys(newFrame('u', [5.89, 8.12], [3.74, 8.2], 1.06, 'left')!)).toEqual({ rect: [3.74, 6.53, 5.89, 8.65], up: 'w', shape: 'u', turn: 'left', width: 1.06, landing: 1.06 });
    expect(frameKeys(newFrame('l', [0, 0], [3, 0], 1, 'right')!)).toEqual({ rect: [0, -2, 3, 0.5], up: 'e', shape: 'l', turn: 'right', width: 1 });
    expect(newFrame('straight', [0, 0], [0.3, 0.2], 1, 'right')).toBeNull();
  });
  test('a spiral is drawn out from its pole: one starts where the pointer is, and walks round the way it turns', () => {
    expect(frameKeys(spiralFrame([5, 5], [5, 4], 'left')!)).toEqual({ rect: [4, 4, 6, 6], up: 'e', shape: 'spiral', turn: 'left' });
    expect(frameKeys(spiralFrame([5, 5], [5, 4], 'right', 270)!)).toEqual({ rect: [4, 4, 6, 6], up: 'w', shape: 'spiral', turn: 'right', degrees: 270 });
    expect(spiralFrame([5, 5], [5.3, 5], 'left')).toBeNull();
    const f = spiralFrame([5, 5], [5, 4], 'left', 270)!, tool = Object.create(StairTool.prototype), h = tool.handles(f);
    expect(h).toEqual({ run: [5.707, 5.707], width: null, turn: [4, 5] });
    expect(frameKeys(tool.dragged('run', f, [7, 5])).rect).toEqual([3, 3, 7, 7]);
    expect(tool.dragged('turn', f, [5, 6.2]).degrees).toBe(180);
    expect(tool.dragged('turn', { ...f, degrees: 330 }, [6, 4]).degrees).toBe(405);        // wound on past once round
  });
  test('wedge steps in the frame', () => {
    const f = newFrame('uw', [0, 0], [0, 3], 0.9, 'right')!;
    expect(frameKeys(f)).toEqual({ rect: [-0.45, 0, 1.35, 3], up: 'n', shape: 'u', turn: 'right', width: 0.9, winders: 6 });
    expect(frameKeys(frameOf({ ...(frameKeys(f) as any), winders: 8, src: '' }))).toEqual({ ...frameKeys(f), winders: 8 });
  });
  test('frameOf inverts frameKeys', () => {
    for (const st of [
      { rect: [1.5, 1, 2.5, 5], up: 'n' },
      { rect: [3.74, 6.52, 5.89, 8.65], up: 'w', shape: 'u', turn: 'left', width: 1.06, landing: 0.93 },
      { rect: [0, -2.5, 3, 0.5], up: 'e', shape: 'l', turn: 'right', width: 1 },
      { rect: [0, 0, 2.2, 3], up: 's', shape: 'u', turn: 'right', width: 1, landing: 1 },
    ]) expect(frameKeys(frameOf(st as any))).toEqual(st);
  });
  test('handles: run lengthens, width narrows, turn widens and flips over the first flight', () => {
    const tool = Object.create(StairTool.prototype);
    const f = frameOf({ rect: [3.74, 6.52, 5.89, 8.65], up: 'w', shape: 'u', turn: 'left', width: 1.06, landing: 0.93 } as any);
    const h = tool.handles(f);
    expect(h.run).toEqual([3.74, 8.12]);
    expect(frameKeys(tool.dragged('run', f, [3.5, 8.1])).rect).toEqual([3.5, 6.52, 5.89, 8.65]);
    expect(frameKeys(tool.dragged('width', f, [5, 7.75])).width).toBe(0.9);
    const flipped = frameKeys(tool.dragged('turn', f, [5, 9.5]));
    expect(flipped).toMatchObject({ turn: 'right', rect: [3.74, 7.59, 5.89, 9.71] });   // a U is at least two flights across
  });
});
