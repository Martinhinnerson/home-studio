// Door and window styles from the openings library (#357, #358; docs/design/openings-library.md):
// the parametric boxes, the normalizer's checks, the built leaf and window in test/fixtures/doorlib, the
// opening.set command, and files without `style` building exactly as before.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { doorLeaf, OPENING_STYLES, styleIds, styleProblem, windowBoxes, type DoorStyle, type WindowStyle } from '../src/geom/opening-styles.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { triangles } from './model-helpers.ts';
import { stageCommands } from '../src/app/commands.ts';

const FIX = join(import.meta.dir, 'fixtures/doorlib/house.yaml');
const text = readFileSync(FIX, 'utf8');
const door = (id: string) => OPENING_STYLES[id] as DoorStyle;
const win = (id: string) => OPENING_STYLES[id] as WindowStyle;

async function built(edit?: (raw: any) => void) {
  const raw = HouseDocument.parse(text).raw();
  edit?.(raw);
  const result = await build(normalize(raw), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  const nodes: SceneNode[] = [];
  const walk = (n: SceneNode) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  return { result, nodes };
}
const stripStyles = (raw: any) => { for (const f of raw.floors) for (const w of f.walls) for (const o of w.openings ?? []) delete o.style; };

describe('the parametric boxes', () => {
  test('half-glass: glass only in the upper half, a solid lower half, a handle at the free edge', () => {
    const h = 2.05, boxes = doorLeaf(door('half-glass'), 0.9, h);
    const glass = boxes.filter((b) => b.part === 'glass');
    expect(glass.length).toBe(1);
    expect(glass[0].z0).toBeGreaterThanOrEqual(h / 2);
    expect(glass[0].z1).toBeLessThan(h);
    expect(glass[0].u0).toBeGreaterThan(0.05);
    expect(glass[0].u1).toBeLessThan(0.85);
    expect(boxes.some((b) => b.part === 'panel' && b.z1 <= h / 2 + 0.1)).toBe(true);
    const handle = boxes.filter((b) => b.part === 'handle');
    expect(handle.length).toBe(6);                                       // rose, neck and lever on both faces
    expect(Math.min(...handle.map((b) => b.u0))).toBeGreaterThan(0.6);   // the free edge, away from the hinge at 0
    expect(handle.some((b) => b.v0 > 0) && handle.some((b) => b.v1 < 0)).toBe(true);
  });

  test('flush: one leaf box and no glass; panel: no glass either; full-glass: glass below the middle too', () => {
    const flush = doorLeaf(door('flush'), 0.9, 2.05);
    expect(flush.filter((b) => b.part === 'glass')).toEqual([]);
    expect(flush.filter((b) => b.part === 'leaf')).toEqual([{ u0: 0, u1: 0.9, v0: -0.022, v1: 0.022, z0: 0, z1: 2.05, part: 'leaf' }]);
    expect(doorLeaf(door('panel'), 0.9, 2.05).filter((b) => b.part === 'glass')).toEqual([]);
    const full = doorLeaf(door('full-glass'), 0.9, 2.05).filter((b) => b.part === 'glass');
    expect(full.length).toBe(1);
    expect(full[0].z0).toBeLessThan(0.5);
  });

  test('a leaf too narrow for its stiles falls back to a plain leaf', () => {
    const boxes = doorLeaf(door('half-glass'), 0.3, 2.0);
    expect(boxes.filter((b) => b.part !== 'handle').map((b) => b.part)).toEqual(['leaf']);
  });

  test('windows: two-pane has two lites and a mullion, casement a sash, fixed glass straight in the frame', () => {
    const two = windowBoxes(win('two-pane'), 1, 2.2, 0.9, 2.1);
    const lites = two.filter((b) => b.part === 'glass').sort((p, q) => p.u0 - q.u0);
    expect(lites.length).toBe(2);
    expect(lites[0].u1).toBeLessThan(1.6);
    expect(lites[1].u0).toBeGreaterThan(1.6);
    expect(two.some((b) => b.part === 'frame' && b.u0 < 1.6 && b.u1 > 1.6 && b.z0 > 0.9 && b.z1 < 2.1)).toBe(true);   // the mullion
    const cas = windowBoxes(win('casement'), 1, 2, 0.9, 2.1), fix = windowBoxes(win('fixed'), 1, 2, 0.9, 2.1);
    const pane = (bs: typeof cas) => bs.find((b) => b.part === 'glass')!;
    expect(pane(cas).u1 - pane(cas).u0).toBeLessThan(pane(fix).u1 - pane(fix).u0 - 0.05);
    expect(cas.filter((b) => b.part === 'frame').length).toBe(fix.filter((b) => b.part === 'frame').length + 4);
    // every box inside the opening, apart from the sill board
    for (const b of two.filter((q) => q.v1 < 0.1)) expect(b.u0 >= 1 - 1e-9 && b.u1 <= 2.2 + 1e-9 && b.z0 >= 0.9 - 1e-9 && b.z1 <= 2.1 + 1e-9).toBe(true);
  });

  test('garage doors (#527): sections split by grooves, lites in the top one, ribs on a one-panel door, a grip in the middle', () => {
    const w = 2.5, h = 2.1;
    const sec = doorLeaf(door('sectional'), w, h);
    const grooves = sec.filter((b) => b.part === 'groove' && b.u0 === 0 && b.u1 === w);
    expect(grooves.length).toBeGreaterThanOrEqual(3);                          // three joints and the finer lines
    expect(sec.filter((b) => b.part === 'glass')).toEqual([]);
    const grip = sec.filter((b) => b.part === 'handle');
    expect(grip.length).toBe(4);
    for (const b of grip) { expect((b.u0 + b.u1) / 2).toBeCloseTo(w / 2); expect(b.z1).toBeLessThan(h / 4 + 0.05); }
    // the leaf and grooves cover the whole face once: no box hides inside another (it would not show)
    const area = sec.filter((b) => b.part === 'leaf' || b.part === 'groove').reduce((s, b) => s + (b.u1 - b.u0) * (b.z1 - b.z0), 0);
    expect(area).toBeCloseTo(w * h, 6);
    const lit = doorLeaf(door('sectional-windows'), w, h).filter((b) => b.part === 'glass');
    expect(lit.length).toBe(4);
    for (const b of lit) expect(b.z0).toBeGreaterThan(h * 0.75);
    const uo = doorLeaf(door('up-and-over'), 2.4, h);
    expect(uo.filter((b) => b.part === 'groove' && b.z1 - b.z0 > h - 0.2).length).toBeGreaterThan(10);   // vertical ribs
    expect(uo.find((b) => b.part === 'handle')!.z0).toBeGreaterThan(0.9);
  });

  test('a narrow two-pane window keeps one pane', () => {
    expect(windowBoxes(win('two-pane'), 0, 0.35, 1, 2).filter((b) => b.part === 'glass').length).toBe(1);
  });

  test('styleProblem names the styles a kind takes', () => {
    expect(styleIds('door')).toEqual(['flush', 'half-glass', 'full-glass', 'panel', 'glass-strip', 'transom-door', 'sectional', 'sectional-windows', 'up-and-over', 'double', 'sliding', 'pocket', 'patio', 'bypass', 'side-light', 'folding']);
    expect(styleIds('window')).toEqual(['fixed', 'casement', 'two-pane', 'three-pane', 'glazing-bars', 'transom']);
    expect(styleProblem('half-glass', 'door')).toBeNull();
    expect(styleProblem('two-pane', 'door')).toContain('is a window style');
    expect(styleProblem('nope', 'window')).toContain('fixed, casement, two-pane, three-pane, glazing-bars, transom');
    expect(styleProblem('fixed', 'open')).toContain('open passage');
    expect(styleProblem('fixed', 'window', true)).toContain('shaped');
  });
});

describe('normalizing', () => {
  test('a door keeps its style on the door, a window on the opening', () => {
    const h = normalize(HouseDocument.parse(text).raw());
    expect(h.floors[1].doors.map((d) => [d.name, d.style])).toEqual([['Balcony door', 'half-glass']]);
    expect(h.floors[0].doors.map((d) => d.style).slice(0, 4)).toEqual(['flush', 'half-glass', 'full-glass', 'panel']);
    expect(h.floors[0].walls[0].ops.filter((o) => o.kind === 'window').map((o) => o.style)).toEqual(['fixed', 'casement', 'two-pane']);
  });

  test('a wrong style is refused with its place', () => {
    const raw = HouseDocument.parse(text).raw();
    raw.floors[1].walls[0].openings[1].style = 'casement';
    expect(() => normalize(raw)).toThrow(/floor upper, wall 1, opening 2: "casement" is a window style/);
  });

  test('without style: no style key anywhere in the normalized house', () => {
    // a house that uses no opening styles (the example houses do: glazed doors, fixed lights, garage doors)
    for (const f of ['test/fixtures/terrain/hillside-walkout.yaml', 'test/fixtures/editor/house.yaml']) {
      const h = normalize(HouseDocument.parse(readFileSync(join(import.meta.dir, '..', f), 'utf8')).raw());
      // openings only: a balcony's or a deck's railing has a style of its own
      expect(JSON.stringify(h, (k, v) => (k === 'railing' ? undefined : v))).not.toContain('"style":"');
    }
  });
});

describe('the built house', async () => {
  const { nodes } = await built();
  const node = (name: string) => nodes.find((n) => n.name === name)!;
  const glassZ = (n: SceneNode) => {
    const all = triangles(n), z0 = Math.min(...all.flatMap((t) => t.p.map((p) => p[2])));
    const k = Number(n.extras?.stretch ?? 1);                            // the outside view's stretch of a leaf pressed under the cut
    const zs = all.filter((t) => t.material === 'glass').flatMap((t) => t.p.map((p) => (p[2] - z0) * k));
    return zs.length ? [Math.min(...zs), Math.max(...zs)] : null;
  };

  test('#358: the balcony door is a half-glass door, its glass in the house glass in the upper half', () => {
    const z = glassZ(node('Door Balcony door'));
    expect(z).not.toBeNull();
    expect(z![0]).toBeGreaterThan(1.0);
    expect(z![1]).toBeLessThan(2.1);
  });

  test('the flush and panel doors have no glass, the full-glass door glass low down', () => {
    expect(glassZ(node('Door Flush'))).toBeNull();
    expect(glassZ(node('Door Panel'))).toBeNull();
    expect(glassZ(node('Door Full glass'))![0]).toBeLessThan(0.5);
  });

  test('styled windows put their lites in the window glass part', () => {
    const g = nodes.filter((n) => n.name === 'Window glass').flatMap((n) => triangles(n));
    // the two-pane window at 7.7..8.7 on the ground floor: glass either side of its middle, none on the mullion
    const at = (x: number) => g.some((t) => t.material === 'glass' && Math.min(...t.p.map((p) => p[0])) <= x && Math.max(...t.p.map((p) => p[0])) >= x && t.p.every((p) => p[2] < 2.5));
    expect(at(7.95)).toBe(true);
    expect(at(8.45)).toBe(true);
    expect(at(8.2)).toBe(false);
  });

  test('only the styled parts change: without styles every door is the plain leaf again', async () => {
    const plain = await built(stripStyles);
    const names = new Set(plain.nodes.map((n) => n.name));
    expect(nodes.map((n) => n.name).filter((n) => !names.has(n))).toEqual([]);
    const sig = (n: SceneNode) => JSON.stringify(triangles(n).map((t) => t.material).sort());
    const flushPlain = plain.nodes.find((n) => n.name === 'Door Flush')!;
    expect(sig(flushPlain)).not.toBe(sig(node('Door Flush')));            // the flush style adds a handle
    for (const n of nodes) if (!/^Door |^Window (frames|glass)/.test(n.name)) {
      const p = plain.nodes.find((q) => q.name === n.name && q.extras?.src === n.extras?.src);
      if (p) expect(sig(p)).toBe(sig(n));
    }
  });

  test('style: null builds byte-identically to no style', async () => {
    const a = writeHouseGlb((await built(stripStyles)).result);
    const b = writeHouseGlb((await built((raw) => { stripStyles(raw); for (const f of raw.floors) for (const w of f.walls) for (const o of w.openings ?? []) o.style = null; })).result);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});

describe('opening.set style', () => {
  const stage = (cmds: unknown[], src = text) => stageCommands(src, cmds as any);
  test('sets, refuses a style of the wrong kind, and null removes it', () => {
    const r = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', style: 'panel' }]);
    expect(r.document.toString()).toContain('{type: door, offset: 0.4, width: 0.9, style: panel, door: {name: Flush');   // in place
    expect(() => stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', style: 'two-pane' }])).toThrow(/"two-pane" is a window style/);
    const r3 = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[4]', style: null }]);
    expect(r3.document.raw().floors[0].walls[0].openings[4].style).toBeUndefined();
    // a kind change takes its new style in the same command
    const r4 = stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[4]', kind: 'door', style: 'half-glass' }]);
    expect(r4.document.raw().floors[0].walls[0].openings[4]).toMatchObject({ type: 'door', style: 'half-glass' });
    expect(() => stage([{ op: 'opening.set', opening: 'ground.walls[0].openings[4]', kind: 'door' }])).toThrow(/"fixed" is a window style/);
  });
});
