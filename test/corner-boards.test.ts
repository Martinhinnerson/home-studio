// Corner boards on the facade (#885), on made-up houses: where they stand, how high, what they give way to, how they are
// inherited and written, and that they reach the drawings, the counts and IFC.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { cornerCommands, cornerScopes, passedOver } from '../src/app/panel-corners.ts';
import { quantitiesList } from '../src/app/quantities-list.ts';
import { build } from '../src/build.ts';
import { isBoards } from '../src/core/corner-boards.ts';
import { HouseDocument } from '../src/core/document.ts';
import { houseToBatch } from '../src/core/house-batch.ts';
import { loadHouse } from '../src/core/index.ts';
import { quantities } from '../src/core/quantities.ts';
import { makeHouse } from '../src/core/templates.ts';
import { facadeSvg } from '../src/export/facade.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { INNER, type CornerBoard } from '../src/geom/corner-boards.ts';
import { floorOptions } from '../src/geom/floor.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/corner-boards/house.yaml'), 'utf8');
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); return { house: l.house, raw: l.document.raw() as any }; };
const run = (text: string, ...cmds: Record<string, unknown>[]) => { const doc = HouseDocument.parse(text); applyCommands(doc, cmds as unknown as EditCommand[]); return doc.toString(); };
const boards = (text: string, floor = 'g'): CornerBoard[] => { const { house } = load(text); return floorOptions(house, house.floors.findIndex((f) => f.id === floor)).corners ?? []; };
const near = (list: CornerBoard[], x: number, y: number, r = 0.4) => list.filter((b) => b.base.some((p) => Math.hypot(p[0] - x, p[1] - y) < r));

/** A box of walls, 6 by 4 m, with what is given. */
const box = (o: { top?: string; floor?: string; walls?: string[]; facade?: string; more?: string } = {}) => `house: T
${o.top ?? 'corner_boards: true'}
site: {grade: -0.3, plot: [-20, -20, 20, 20]}
floors:
  - id: g
    z: 0
    height: 2.5
    facade: ${o.facade ?? 'boards'}
${o.floor ? `    ${o.floor}\n` : ''}    walls:
${(o.walls ?? []).concat(['{from: [0, 0], to: [6, 0], outer: true}', '{from: [6, 0], to: [6, 4], outer: true}', '{from: [6, 4], to: [0, 4], outer: true}', '{from: [0, 4], to: [0, 0], outer: true}'].slice(o.walls?.length ?? 0)).map((w) => `      - ${w}`).join('\n')}
    rooms: [{key: r, rects: [[0.15, 0.15, 5.85, 3.85]]}]
${o.more ?? ''}`;

describe('where they stand', () => {
  test('two boards on each outer corner, meeting at the edge, from the plinth to the facade\'s top', () => {
    const all = boards(box());
    expect(all).toHaveLength(8);
    for (const b of all) expect([b.kind, b.width, b.z0, b.material]).toEqual(['outer', 0.12, 0, 'white']);
    for (const b of all) for (const z of b.top) expect(z).toBeCloseTo(2.5, 6);
    // both have the corner's outer edge, 4 cm of facade and the board outside the wall
    const at = near(all, 6.212, -0.212, 0.01);
    expect(new Set(at.map((b) => b.src))).toEqual(new Set(['g.walls[0]', 'g.walls[1]']));
  });
  test('an inner corner has one narrow batten, an angled corner boards of the same width', () => {
    const all = boards(TEXT);
    const inner = all.filter((b) => b.kind === 'inner');
    expect(inner).toHaveLength(1);
    expect(inner[0]!.width).toBe(INNER);
    expect(near(inner, 10.19, 3.81, 0.05)).toHaveLength(1);
    for (const [x, y] of [[3, 8.2], [-0.2, 5.1]] as const) {
      const pair = near(all, x, y, 0.15);
      expect(new Set(pair.map((b) => b.src)).size).toBe(2);
      for (const b of pair) {
        const far = Math.max(...b.base.flatMap((p) => b.base.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
        expect(far).toBeGreaterThan(0.119); expect(far).toBeLessThan(0.13);
      }
    }
  });
  test('floors stand in one line, and the top one goes on up to the slope', () => {
    const low = near(boards(TEXT, 'g'), 10.2, -0.2, 0.05), up = near(boards(TEXT, 'u'), 10.2, -0.2, 0.05).filter((b) => !b.gable);
    expect(low.map((b) => b.base)).toEqual(up.map((b) => b.base));
    for (const b of low) expect(Math.max(...b.top)).toBeCloseTo(2.8, 6);
    const gable = boards(TEXT, 'u').filter((b) => b.gable);
    expect(new Set(gable.map((b) => b.src))).toEqual(new Set(['u.walls[1]', 'u.walls[3]']));
    for (const b of gable) expect(new Set(b.top.map((z) => z.toFixed(3))).size).toBeGreaterThan(1);
  });
  test('a porch roof over a corner breaks them, and they go on over it', () => {
    const west = near(boards(TEXT), -0.2, -0.2, 0.05).filter((b) => b.src === 'g.walls[0]').sort((a, b) => a.z0 - b.z0);
    expect(west).toHaveLength(2);
    expect(Math.max(...west[0]!.top)).toBeLessThan(west[1]!.z0);
  });
  test('none where a wing stands against the corner; over a lower one they go on', () => {
    const more = `  - id: wing
    building: Wing
    z: -0.3
    height: 1.5
    walls: [{from: [6.4, -1], to: [9, -1], outer: true}, {from: [9, -1], to: [9, 2], outer: true}, {from: [9, 2], to: [6.4, 2], outer: true}, {from: [6.4, 2], to: [6.4, -1], outer: true}]
    rooms: [{key: w, rects: [[6.5, -0.9, 8.9, 1.9]]}]
`;
    const all = near(boards(box({ more })), 6.2, -0.2, 0.05);
    expect(all.length).toBeGreaterThan(0);
    for (const b of all) expect(b.z0).toBeCloseTo(1.2, 6);
    expect(near(boards(box({ more })), 6.2, 4.2, 0.05).every((b) => b.z0 === 0)).toBe(true);
  });
  test('beside a window nearer than the board is wide, the board is narrower', () => {
    const w = (offset: number) => box({ top: 'corner_boards: {width: 0.3}', walls: [`{from: [0, 0], to: [6, 0], outer: true, openings: [{type: window, offset: ${offset}, width: 1, sill: 0.9, head: 2}]}`] });
    const of = (t: string) => near(boards(t), -0.2, -0.2, 0.05).filter((b) => b.src === 'g.walls[0]').map((b) => [b.z0, +b.width.toFixed(3), b.stock]);
    expect(of(w(1))).toEqual([[0, 0.3, 0.3]]);
    expect(of(w(0.05))).toEqual([[0, 0.3, 0.3], [0.9, 0.262, 0.3], [2, 0.3, 0.3]]);
  });
  test('none on a curved wall, nor where walls hardly turn', () => {
    const bent = box({ walls: ['{from: [0, 0], to: [6, 0], outer: true, bulge: -0.8}'] });
    expect(boards(bent).some((b) => b.src === 'g.walls[0]')).toBe(false);
    expect(boards(box({ walls: ['{from: [0, 0], to: [3, -0.3], outer: true}'] }).replace('    rooms', '      - {from: [3, -0.3], to: [6, 0], outer: true}\n    rooms')).filter((b) => Math.abs(b.base[0]![0] - 3) < 0.5)).toEqual([]);
  });
  test('they follow when a wall moves', () => {
    const moved = run(TEXT, { op: 'wall.move', wall: 'g.walls[3]', by: [1, 0] });
    expect(near(boards(moved), 15.2, 3.8, 0.05)).toHaveLength(2);
    expect(near(boards(moved), 14.2, 3.8, 0.05)).toHaveLength(0);
  });
});

describe('who has them', () => {
  test('the house\'s only on boards; a floor\'s or a wall\'s own on any facade; false takes them away', () => {
    expect(boards(box({ top: '' }))).toEqual([]);
    expect(boards(box({ facade: 'brick' }))).toEqual([]);
    expect(boards(box({ facade: 'brick', floor: 'corner_boards: {width: 0.2}' }))).toHaveLength(8);
    expect(boards(box({ floor: 'corner_boards: false' }))).toEqual([]);
    const one = boards(box({ facade: 'brick', walls: ['{from: [0, 0], to: [6, 0], outer: true, corner_boards: {material: black}}'] }));
    expect(one.map((b) => [b.src, b.material])).toEqual([['g.walls[0]', 'black'], ['g.walls[0]', 'black']]);
    // a wall of brick in a house of boards: only its neighbours have theirs
    expect(new Set(boards(box({ floor: 'corner_boards: true', walls: ['{from: [0, 0], to: [6, 0], outer: true, facade: brick}'] })).map((b) => b.src))).toEqual(new Set(['g.walls[1]', 'g.walls[2]', 'g.walls[3]']));
  });
  test('what counts as boards', () => {
    const own = { red: { like: 'boards' }, deep: { like: 'red' }, tile: { kind: 'tile', like: 'boards' }, a: { like: 'b' }, b: { like: 'a' } } as never;
    expect(['boards', 'panel_white', 'red', 'deep'].map((m) => isBoards(m, own))).toEqual([true, true, true, true]);
    expect(['brick', 'render', '#aabbcc', 'tile', 'a'].map((m) => isBoards(m, own))).toEqual([false, false, false, false, false]);
  });
  test('what is written wrong is refused with the place', () => {
    for (const bad of ['{width: 0.9}', '{colour: red}', 'white', '{material: 3}']) expect(() => boards(box({ top: `corner_boards: ${bad}` }))).toThrow(/corner_boards/);
  });
});

describe('editing', () => {
  test('commands on house, floor and wall; a new floor looks like the one under it', () => {
    let t = run(box({ top: '' }), { op: 'house.set', corner_boards: { width: '15 cm' } });
    expect(load(t).raw.corner_boards).toEqual({ width: 0.15 });
    t = run(t, { op: 'floor.set', floor: 'g', corner_boards: { material: 'black' } }, { op: 'wall.set', wall: 'g.walls[0]', corner_boards: false }, { op: 'floor.insert', above: 'g', id: 'u' });
    expect(load(t).raw.floors.map((f: any) => f.corner_boards)).toEqual([{ material: 'black' }, { material: 'black' }]);
    expect(load(t).raw.floors[0].walls[0].corner_boards).toBe(false);
    t = run(t, { op: 'house.set', corner_boards: null }, { op: 'floor.set', floor: 'g', corner_boards: null }, { op: 'wall.set', wall: 'g.walls[0]', corner_boards: null });
    expect([load(t).raw.corner_boards, load(t).raw.floors[0].corner_boards, load(t).raw.floors[0].walls[0].corner_boards]).toEqual([undefined, undefined, undefined]);
    expect(() => run(t, { op: 'floor.set', floor: 'g', corner_boards: { width: 2 } })).toThrow(/width/);
    expect(() => run(t, { op: 'house.set', corner_boards: { material: '#12' } })).toThrow(/rrggbb/);
  });
  test('Properties: this floor, the building or everything', () => {
    const { raw } = load(TEXT), fi = 0;
    expect(cornerScopes(raw, fi)).toEqual({ now: 'house', offers: ['floor', 'building', 'house'] });
    expect(cornerScopes(raw, 2).offers).toEqual(['building', 'house']);
    const floor = run(TEXT, ...cornerCommands(raw, fi, 'floor', false));
    expect(load(floor).raw.floors.slice(0, 3).map((f: any) => f.corner_boards)).toEqual([false, undefined, undefined]);
    expect(cornerScopes(load(floor).raw, fi).now).toBe('floor');
    const building = run(TEXT, ...cornerCommands(raw, fi, 'building', { width: 0.15 }));
    expect(load(building).raw.floors.slice(0, 3).map((f: any) => f.corner_boards)).toEqual([{ width: 0.15 }, { width: 0.15 }, undefined]);
    expect(cornerScopes(load(building).raw, fi).now).toBe('building');
    const all = load(run(building, ...cornerCommands(load(building).raw, fi, 'house', false))).raw;
    expect([all.corner_boards, ...all.floors.slice(0, 3).map((f: any) => f.corner_boards)]).toEqual([undefined, undefined, undefined, undefined]);
    const brick = load(box({ facade: 'brick' }));
    expect(passedOver(brick.raw, brick.house)).toEqual(['G']);
  });
  test('one house written as commands to another', () => {
    const from = box({ top: '' }), to = run(from, { op: 'house.set', corner_boards: true }, { op: 'floor.set', floor: 'g', corner_boards: { width: 0.2 } });
    const b = houseToBatch(from, to);
    expect(load(b.batches.reduce((t, ops) => run(t, ...ops), from)).raw).toEqual(load(to).raw);
  });
  test('a shed made a house keeps its white corners', () => {
    const t = run(box({ top: '' }).replace('plot: [-20, -20, 20, 20]}', 'plot: [-20, -20, 20, 20], outdoor: [{id: hut, type: shed, at: [-8, 0], size: [3, 2.4, 2.1]}]}'), { op: 'building.from-shed', item: 'hut' });
    const floor = load(t).house.floors.find((f) => f.building)!;
    expect(new Set(boards(t, floor.id).map((b) => `${b.material} ${b.width}`))).toEqual(new Set(['white 0.1']));
  });
});

describe('where they show', () => {
  const { house, raw } = load(TEXT);
  test('in the model, cut with the walls, and closed', async () => {
    const r = await build(house, { readFile: async () => new Uint8Array() });
    const names: string[] = [];
    const walk = (n: any) => { if (n.extras?.part === 'corner_boards') names.push(`${n.name}|${n.extras.role}`); for (const c of n.children ?? []) walk(c); };
    r.nodes.forEach(walk);
    expect(names.filter((n) => n.includes('|walls'))).toHaveLength(3);
    expect(names.filter((n) => n.includes('|wall_upper'))).toHaveLength(3);
    const ifc = writeIfc(house, r, { name: 'test', now: new Date(0) });
    expect(ifc.split('\n').filter((l) => /=IFCCOVERING\(.*Corner boards.*\.CLADDING\./.test(l))).toHaveLength(6);
  });
  test('on the facade drawing, without making the house wider', () => {
    const plain = load(TEXT.replace(/^corner_boards:.*\n/m, '')).house;
    const a = facadeSvg(house, 'south', { date: '2026-01-01' }), b = facadeSvg(plain, 'south', { date: '2026-01-01' });
    expect(a.length).toBeCloseTo(b.length, 6);
    // the east corner's board: its inner edge 12 cm in from the corner, both floors
    const x = a.length - (14.19 - 10.092);   // the wing's end wall is at 14.19
    const edge = (d: typeof a, z: number) => d.lines.some((l) => Math.abs(l.a[0] - x) < 0.004 && Math.abs(l.b[0] - x) < 0.004 && Math.min(l.a[1], l.b[1]) < z && Math.max(l.a[1], l.b[1]) > z);
    expect([edge(a, 1.5), edge(a, 4), edge(b, 1.5), edge(b, 4)]).toEqual([true, true, false, false]);
  });
  test('counted by the metre, with a price of their own', () => {
    const q = quantities({ ...raw, prices: { currency: 'SEK', corner_boards: { price: 20, unit: 'm', waste: 10 } } }, house);
    const s = q.shopping.filter((l) => l.kind === 'corner');
    expect(s.map((l) => [l.ref, l.unit])).toEqual([['white 120 mm', 'm'], ['white 45 mm', 'm']]);
    expect(s[1]!.need).toBeCloseTo(2.8 * 1.1, 3);
    expect(s[1]!.cost).toBeCloseTo(2.8 * 1.1 * 20, 1);
    const labels = quantitiesList(raw, house, 'shopping').sections[0]!.rows.map((r) => r.label).filter((l) => l.startsWith('Corner boards'));
    expect(labels).toHaveLength(2);
    expect(labels[0]).toMatch(/120 mm$/);
  });
  test('the two templates of boards have them', () => {
    for (const id of ['small-cottage', 'one-and-a-half']) expect(boards(makeHouse(id), 'ground').length).toBeGreaterThanOrEqual(8);
    expect(boards(makeHouse('villa'), 'ground')).toEqual([]);
  });
});
