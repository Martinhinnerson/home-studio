// Window wells (#890): the space dug out in front of a basement window or door. test/fixtures/window-well/house.yaml is
// made up: two windows whose wells meet, one with a grating, a door in a well, a window without one, on level ground.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { WORDS } from '../src/app/command-list.ts';
import { wallSvg } from '../src/app/plan-walls.ts';
import { build } from '../src/build.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { builtOnly } from '../src/core/house-parts.ts';
import { openingSrc } from '../src/core/ops/window-well.ts';
import { checkRules } from '../src/core/rule-check.ts';
import type { House } from '../src/core/spec.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { facadeSvg } from '../src/export/facade.ts';
import type { SectionCut } from '../src/core/sections.ts';
import { sectionSvg } from '../src/export/section.ts';
import { analyseFoundation } from '../src/geom/foundation.ts';
import { Materials } from '../src/geom/materials.ts';
import { areaOf, type P } from '../src/geom/site-shape.ts';
import { terrainHoles } from '../src/geom/terrain-mesh.ts';
import { buildWells, buriedOpenings, dugWells, edgeHeights, holeFloor } from '../src/geom/window-wells.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/window-well/house.yaml'), 'utf8');
const SLOPE = TEXT.replace('  grade: 0\n', '  grade: 0\n  terrain: {corners: [-0.9, 0.6, 0.6, -0.9], step: 0.5}\n');
const load = (text = TEXT): House => loadHouse(text, { lenient: true }).house;
const NONE = TEXT.replace(/, window_well: (true|\{[^}]*\})/g, '');
const house = load(), slope = load(SLOPE), none = load(NONE);
const CUT: SectionCut = { id: 'a', name: 'A', from: [7.5, -3], to: [7.5, 10], look: 'left', depth: 20, src: 'sections[0]' };
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 3);
const box = (rings: P[][]) => { const p = rings.flat(); return [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))]; };
const at = (h: House, src: string) => dugWells(h).find((g) => g.wells.some((w) => w.spec.src === src))!;
const W = 'basement.walls[0].openings';
const edit = (text: string, ...ops: object[]) => { const d = HouseDocument.parse(text); applyCommands(d, ops as EditCommand[]); return d.toString(); };

test('a well lies against the wall, as deep and wide as it says, with its floor under the sill', () => {
  const g = at(house, `${W}[2]`), [x0, y0, x1, y1] = box(g.holes[0]!.rings);
  near(x0!, 6.8); near(x1!, 8.2); near(y1!, -0.15); near(y0!, -1.15);     // the window 7..8, 0.2 on each side, 1.0 out
  near(holeFloor(g.holes[0]!), -2 + 0.9 - 0.15);
  near(edgeHeights(g).top, 0.1);
  const [a0, b0, a1] = box(g.outer); near(a0!, 6.65); near(a1!, 8.35); near(b0!, -1.3);
  const door = at(house, 'basement.walls[1].openings[0]'), d = box(door.holes[0]!.rings);
  near(d[0]!, 10.15); near(d[2]!, 11.55); near(holeFloor(door.holes[0]!), -2);
});

test('two that meet are one hole with one edge and the lowest floor; two that touch keep a wall between them', () => {
  const g = at(house, `${W}[0]`);
  expect(g.wells).toHaveLength(2); expect(g.holes).toHaveLength(1);
  near(holeFloor(g.holes[0]!), -2 + 1.2 - 0.3);
  expect(dugWells(house)).toHaveLength(3);
  // the wells' clear spaces 0.1 apart: less ground than an edge is thick, so one hole without a strip left standing
  const close = load(TEXT.replace('offset: 2.5, width: 1.0', 'offset: 2.5, width: 1.0').replace('window_well: true}', 'window_well: {sides: 0.1}}').replace('{below: 0.3}', '{below: 0.3, sides: 0.3}'));
  expect(at(close, `${W}[0]`).holes).toHaveLength(1); expect(at(close, `${W}[0]`).holes[0]!.rings).toHaveLength(3);
  const apart = load(TEXT.replace('window_well: true}', 'window_well: {sides: 0.1}}').replace('{below: 0.3}', '{below: 0.3, sides: 0.2}'));
  expect(at(apart, `${W}[0]`).holes).toHaveLength(2);
});

test('the model: solid parts that do not overlap, above and under the ground', () => {
  const nodes = buildWells(house, new Materials({}, true));
  expect(nodes.map((n) => n.extras?.src)).toEqual([`${W}[0]`, `${W}[2]`, 'basement.walls[1].openings[0]']);
  expect(nodes.every((n) => n.extras?.role === 'ground_item' && n.name === 'Window well')).toBe(true);
  expect(buildWells(none, new Materials({}, true))).toEqual([]);
});

test('the ground is cut there, on level and on sloping ground, and only there', () => {
  const sum = (h: House) => terrainHoles(h, new Set()).reduce((n, q) => n + Math.abs(areaOf([q as P[]])), 0);
  expect(terrainHoles(house, new Set()).length - terrainHoles(none, new Set()).length).toBe(4);
  expect(sum(house)).toBeGreaterThan(sum(none) + 4);
  // on a slope the edge is level, over the highest ground beside it
  const g = at(slope, `${W}[2]`), e = edgeHeights(g), ground = g.wells[0]!.ground;
  expect(ground.high).toBeGreaterThan(ground.low + 0.05); near(e.top, ground.high + 0.1);
});

test('in the model a window with a well is seen from outside: no earth, ground or foundation wall in front of it', async () => {
  for (const text of [TEXT, `${SLOPE}foundation: {type: walkout, level: -2}\n`]) {
    const { nodes } = await build(load(text), { readFile: () => { throw Error('no files'); }, lenient: true, modelOnly: true }), hits: string[] = [];
    const walk = (n: SceneNode, z: number) => {                 // what crosses the outdoor side of the window's middle, x 1.2..1.8 and z -0.7..-0.3
      const dz = z + (n.loc?.[2] ?? 0);
      for (const g of n.mesh?.groups.values() ?? []) for (let i = 0; i < g.pos.length; i += 9) {
        const at = (k: number) => [0, 3, 6].map((v) => g.pos[i + v + k]! + (k === 2 ? dz : 0)), [xs, ys, zs] = [at(0), at(1), at(2)];
        if (ys.every((y) => y > -0.6 && y < -0.14) && Math.min(...xs) < 1.8 && Math.max(...xs) > 1.2 && Math.min(...zs) < -0.3 && Math.max(...zs) > -0.7) hits.push(n.name ?? '');
      }
      for (const c of n.children ?? []) walk(c, dz);
    };
    for (const n of nodes) walk(n, 0);
    expect(hits.filter((n) => /Earth|Ground|Foundation|Window well/.test(n))).toEqual([]);
  }
});

test('nothing is dug where the ground does not reach, and the design rule says so', () => {
  const low = load(TEXT.replace('grade: 0', 'grade: -1.5'));
  expect(dugWells(low).flatMap((g) => g.wells.map((w) => w.spec.src))).toEqual(['basement.walls[1].openings[0]']);
  expect(checkRules(low).list.filter((v) => v.rule === 'window-well').map((v) => v.ref)).toContain(`${W}[0]`);
});

test('the design rule: too deep without a grating, and where something else stands', () => {
  const wells = (text: string) => checkRules(load(text)).list.filter((v) => v.rule === 'window-well');
  expect(wells(TEXT).map((v) => v.ref)).toEqual(['basement.walls[1].openings[0]']);       // 2 m deep; the one of 1.25 m has a grating
  expect(wells(TEXT.replace('{depth: 1.4}', '{depth: 1.4, grating: true}'))).toEqual([]);
  const deck = TEXT.replace('floors:\n', '  features: [{id: deck, type: deck, points: [[6, -3], [9, -3], [9, -0.15], [6, -0.15]], height: 0.3}]\nfloors:\n');
  const hit = wells(deck).find((v) => v.key.includes(':blocked:'))!;
  expect(hit.ref).toBe(`${W}[2]`); expect(hit.text).toContain('where Deck stands');
});

test('the foundation check is content with a well and names what has none', () => {
  const r = analyseFoundation(house)!;
  expect(r.windows!.map((w) => w.well)).toEqual([true, true, true, false]);
  expect(r.warnings.filter((w) => w.includes('window well'))).toHaveLength(1);
  expect(r.doors[0]).toMatchObject({ kind: 'level', well: true });
  expect(r.quantities.wells!.count).toBe(4); expect(r.quantities.wells!.volume).toBeGreaterThan(2);
  const without = analyseFoundation(none)!;
  expect(without.doors[0]!.kind).toBe('buried'); expect(without.quantities.wells).toBeUndefined();
  near(r.quantities.concrete - r.quantities.wells!.volume, without.quantities.concrete);
});

test('the plan of its floor, the floor above and the site; the facade; the DXF', () => {
  const [cellar, ground] = house.floors;
  expect(wallSvg(cellar!).match(/plan-window-well/g)).toHaveLength(3);
  expect(wallSvg(ground!).match(/plan-window-well/g)).toHaveLength(3);
  expect(wallSvg(none.floors[1]!)).not.toContain('plan-window-well');
  expect(drawingDxf(house, { floor: 'basement' }).dxf).toContain('WINDOW-WELLS');
  expect(drawingDxf(none, { floor: 'basement' }).dxf).not.toContain('WINDOW-WELLS');
  expect(drawingDxf(house, { site: true }).dxf).toContain('WINDOW-WELLS');
  // the edges are the only thing of a well that shows above the ground
  const d = facadeSvg(house, 'south'), old = facadeSvg(none, 'south');
  expect(d.lines.some((l) => Math.abs(l.a[1] - 0.1) < 1e-3 && Math.abs(l.b[1] - 0.1) < 1e-3)).toBe(true);
  expect(old.lines.some((l) => Math.abs(l.a[1] - 0.1) < 1e-3 && Math.abs(l.b[1] - 0.1) < 1e-3)).toBe(false);
});

test('the section: the ground stops at the edge, the floor lies under the sill, a grating at the top', () => {
  const s = sectionSvg(house, CUT);
  const edge = s.pieces.filter((p) => p.kind === 'well');
  expect(edge).toHaveLength(1);
  near(edge[0]!.s0, 3 - 1.3); near(edge[0]!.s1, 3 - 1.15); near(edge[0]!.z1, 0.1);
  expect(s.ground.some(([p]) => p > 3 - 1.29 && p < 3 - 0.16)).toBe(false);
  expect(s.svg).toContain('data-window-well'); expect(s.svg).toContain('data-well-grating');
  expect(sectionSvg(none, CUT).svg).not.toContain('data-window-well');
});

test('it goes with its window, is set and taken away by opening.set, and off with a passage', () => {
  const moved = load(edit(TEXT, { op: 'opening.move', opening: `${W}[2]`, by: 0.5 }));
  near(box(at(moved, `${W}[2]`).holes[0]!.rings)[0]!, 7.3);
  const set = (v: unknown, text = TEXT, i = 2) => (HouseDocument.parse(edit(text, { op: 'opening.set', opening: `${W}[${i}]`, window_well: v })).raw() as any).floors[0].walls[0].openings[i].window_well;
  expect(set({ depth: 1.5 })).toEqual({ depth: 1.5, grating: true });
  expect(set({ grating: null })).toEqual({ depth: 1 });
  expect(set({ depth: null, grating: null })).toBe(true);
  expect(set(null)).toBeUndefined(); expect(set(true)).toBe(true);
  expect(set({ sides: 0.5 }, TEXT, 0)).toEqual({ sides: 0.5 });
  expect(() => set({ depth: 40 })).toThrow('depth is from'); expect(() => set({ deep: 1 })).toThrow("'deep' is not one of its keys");
  expect(edit(TEXT, { op: 'opening.set', opening: `${W}[0]`, kind: 'open' })).not.toContain('head: 1.9, window_well: true');
  const added = edit(NONE, { op: 'opening.add', wall: 'basement.walls[3]', kind: 'window', centre: 3.5, width: 1, sill: 1.2, head: 1.9, window_well: true });
  expect(dugWells(load(added))).toHaveLength(1);
  expect(edit(TEXT, { op: 'opening.set', opening: `${W}[2]`, window_well: { depth: 1.2 } })).toContain('# its well meets the one before it');
});

test('an opening is found in the file whichever way the wall runs', () => {
  const wall = house.floors[0]!.walls[2]!, raw = HouseDocument.parse(TEXT).raw();
  expect(openingSrc(raw, wall, wall.ops[0]!)).toBe('basement.walls[2].openings[0]');
  const buried = buriedOpenings(none, { doors: true });
  expect(buried.map((b) => openingSrc(raw, b.wall, b.op))).toEqual([`${W}[0]`, `${W}[1]`, `${W}[2]`, 'basement.walls[1].openings[0]', 'basement.walls[2].openings[0]']);
  const back = load(TEXT.replace('from: [0, 0]\n        to: [10, 0]', 'from: [10, 0]\n        to: [0, 0]')), w = back.floors[0]!.walls[0]!;
  expect(w.ops.map((o) => openingSrc(raw, w, o))).toEqual([`${W}[2]`, `${W}[1]`, `${W}[0]`]);
});

test('a planned wall takes its wells with it, a turned building has them where it stands', () => {
  const planned = builtOnly(load(TEXT + 'house_parts: [{id: new, name: New, members: ["basement.walls[1]"], built: false}]\n'));
  expect(planned.floors.find((f) => f.id === 'ground')!.wells_below!.map((w) => w.spec.src)).toEqual([`${W}[0]`, `${W}[1]`, `${W}[2]`]);
  const shed = load(`house: S\nsite: {grade: 0, plot: [-20, -20, 20, 20]}\nbuildings: [{name: Shed, at: [5, 5], rot: 90}]\nfloors:
  - {id: a, z: 0, height: 2.4, walls: [{from: [-9, -9], to: [-6, -9], outer: true}]}
  - {id: s, building: Shed, z: -1, height: 2.4, walls: [{from: [0, 0], to: [4, 0], outer: true, thickness: 0.2, openings: [{type: window, offset: 1.5, width: 1, sill: 0.5, head: 1.2, window_well: {depth: 1, sides: 0}}]}, {from: [4, 0], to: [4, 3], outer: true, thickness: 0.2}, {from: [4, 3], to: [0, 3], outer: true, thickness: 0.2}, {from: [0, 3], to: [0, 0], outer: true, thickness: 0.2}], rooms: [{key: r, rects: [[0.1, 0.1, 3.9, 2.9]]}]}\n`);
  const b = box(dugWells(shed)[0]!.holes[0]!.rings);           // south of the shed's own wall is east of it when turned 90 degrees
  near(b[0]!, 5.1); near(b[2]!, 6.1); near(b[1]!, 6.5); near(b[3]!, 7.5);
});

test('Search finds it by its names', () => {
  for (const word of ['light well', 'window well', 'ljusbrunn', 'källarfönster']) expect(WORDS['window-well']!.split('|')).toContain(word);
});
