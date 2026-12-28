// One chimney through the floors (#859): one entry in the file, a part on every floor, the stack over the roof; the
// fireplace openings, the commands, the drawings, and the roof's own chimney and solid blocks as they were.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { blockSection, wallSvg } from '../src/app/plan-walls.ts';
import { chimneyPieces } from '../src/app/panel-chimney.ts';
import { planPicks, planScene } from '../src/app/plan-pick.ts';
import { roofPick, roofPlanSvg } from '../src/app/plan-roof.ts';
import { floorObjects } from '../src/app/selection-set.ts';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { builtOnly } from '../src/core/house-parts.ts';
import { normalize } from '../src/core/normalize.ts';
import { chimneyStacks } from '../src/geom/chimney.ts';
import { signedArea } from '../src/geom/mesh.ts';
import { bridged } from '../src/export/chimney-drawings.ts';
import { elevationSvg } from '../src/export/elevation.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { sectionSvg } from '../src/export/section.ts';

const walls = (x1 = 8) => `    walls:
      - {from: [0, 0], to: [${x1}, 0], outer: true, thickness: 0.3}
      - {from: [${x1}, 0], to: [${x1}, 6], outer: true, thickness: 0.3}
      - {from: [${x1}, 6], to: [0, 6], outer: true, thickness: 0.3}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.3}
`;
const base = `house: Made up
site: {ground: false}
floors:
  - id: basement
    z: -2.6
    height: 2.3
${walls()}  - id: main
    z: 0
    height: 2.5
${walls()}  - id: upper
    z: 2.8
    height: 2.4
${walls()}  - id: roof
    name: Roof
    kind: roof
    roofs:
      - {name: Roof, floor: upper, type: gable, ridge: x, pitch: 45, overhang: 0.4}
`;
const stage = (cmds: unknown[], text = base) => stageCommands(text, cmds as any);
const house = (text: string) => normalize(HouseDocument.parse(text).raw());
const STACK = { op: 'chimney.add', floor: 'basement', at: [4, 2], size: [0.9, 0.6], material: 'brick', name: 'Stack', as: 'stack' };
const HEARTH = { op: 'chimney.opening.add', chimney: '@stack', floor: 'main', side: 's', at: [0.15, 0.3], size: [0.6, 0.6], depth: 0.35 };
const textOf = (cmds: unknown[], text = base) => stage(cmds, text).document.toString();
const full = () => textOf([STACK, HEARTH]);
const raw = (text: string) => HouseDocument.parse(text).raw();
const nodes = async (text: string) => {
  const r = await build(house(text), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  const all: any[] = [];
  const walk = (n: any, up: any) => { all.push({ ...n, root: up }); for (const c of n.children ?? []) walk(c, n.extras?.exterior !== undefined ? 'exterior' : n.extras?.floor ?? up); };
  r.nodes.forEach((n) => walk(n, null));
  return all;
};
const heights = (n: any) => { const zs = [...n.mesh.groups.values()].flatMap((g: any) => g.pos.filter((_: number, i: number) => i % 3 === 2)); return [Math.min(...zs) + n.loc[2], Math.max(...zs) + n.loc[2]]; };

describe('one entry through the house', () => {
  test('one entry in the file is a part on every floor and goes out through the roof', () => {
    const h = house(full());
    expect(HouseDocument.parse(full()).raw().floors.map((f: any) => f.chimneys?.length ?? 0)).toEqual([1, 0, 0, 0]);
    expect(h.floors.map((f) => f.blocks!.map((b) => [b.src, b.height, b.chimney]))).toEqual([
      [['basement.chimneys[0]', 2.6, true]], [['basement.chimneys[0]', 2.8, true]], [['basement.chimneys[0]', 2.4, true]]]);
    const [s] = chimneyStacks(h);
    // the ridge: the wall line at the eaves, half the house's 6.3 m (over the walls' outsides) at 45 degrees, and the covering
    expect(s!.capped).toBe(true);
    expect(s!.outside).toBe(false);
    expect(s!.z1).toBeGreaterThan(2.8 + 2.4 + 3 + 0.3);
    expect(s!.roof).toBeGreaterThan(5.2);
  });
  test('a recess on one floor is a cut there alone, and the plan shows it wherever the cut is', () => {
    const h = house(full());
    expect(h.floors.map((f) => f.blocks![0]!.cuts?.length ?? 0)).toEqual([0, 1, 0]);
    expect(blockSection(h.floors[1]!.blocks![0]!, h.floors[1]!)[0]!.length).toBe(8);
    expect(blockSection(h.floors[0]!.blocks![0]!, h.floors[0]!)[0]!.length).toBe(4);
    for (const f of h.floors) expect(wallSvg(f)).toContain('data-src="basement.chimneys[0]"');
  });
  test('the 3D model has a part on every floor and one over the roof, all the same thing', async () => {
    const own = (await nodes(full())).filter((n) => n.extras?.src === 'basement.chimneys[0]');
    expect(own.filter((n) => n.extras.role === 'walls').length).toBe(3);
    const top = own.filter((n) => n.extras.role === 'roof');
    expect(top.length).toBe(1);
    expect(top[0].name).toBe('Chimney Stack');
    const [s] = chimneyStacks(house(full()));
    expect(heights(top[0])[1]).toBeCloseTo(s!.z1 + 0.08, 6);
    expect(heights(top[0])[0]).toBeLessThan(s!.roof!);
  });
  test('it ends where it is told, and by itself where the building ends', () => {
    const to = house(textOf([{ ...STACK, to: 'main' }])), [s] = chimneyStacks(to);
    expect(to.floors.map((f) => f.blocks?.length ?? 0)).toEqual([1, 1, 0]);
    expect([s!.z1, s!.capped]).toEqual([2.5, false]);
    // a low wing beside the upper floor: the basement and the main floor reach further than the upper one
    const wing = base.replaceAll('[8, ', '[14, ').replace(walls(14).replaceAll('8', '14'), walls(14));
    const parts = wing.split('  - id: upper');
    const low = parts[0] + '  - id: upper' + parts[1]!.replaceAll('[14, ', '[8, ');
    expect(house(textOf([{ ...STACK, at: [12, 2] }], low)).floors.map((f) => f.blocks?.length ?? 0)).toEqual([1, 1, 0]);
  });
  test('above the roof: the given height over the roof there', () => {
    const [low] = chimneyStacks(house(textOf([{ ...STACK, at: [4, 0.6], above: 1 }])));
    const [own] = chimneyStacks(house(textOf([{ ...STACK, at: [4, 0.6] }])));
    expect(low!.z1).toBeLessThan(own!.z1);                       // by itself it reaches over the ridge
    const [flat] = chimneyStacks(house(textOf([STACK], base.replace(/  - id: roof[\s\S]*$/, ''))));
    expect(flat!.z1).toBeCloseTo(2.8 + 2.4 + 0.7, 6);            // no roof: over the ceiling
  });
  test('outside a wall it stands on the ground and is whole from outside, its openings too', async () => {
    const text = textOf([{ op: 'chimney.add', floor: 'main', at: [4, -0.45], size: [1, 0.6], as: 'out' }, { op: 'chimney.opening.add', chimney: '@out', floor: 'main', side: 's' }],
      base.replace(/  - id: basement[\s\S]*?  - id: main/, '  - id: main'));
    const [s] = chimneyStacks(house(text));
    expect(s!.outside).toBe(true);
    expect(s!.z0).toBeLessThan(0);
    const top = (await nodes(text)).filter((n) => n.extras?.src === 'main.chimneys[0]' && n.extras.role === 'roof');
    expect(heights(top[0])[0]).toBeCloseTo(s!.z0, 6);
  });
});

describe('drawings', () => {
  const cut = (from: number[], to: number[]) => ({ id: 'a', name: 'A', from, to, look: 'left', depth: 5 }) as any;
  test('a section through it cuts it in one piece from the basement to the cap, with the hearth taken out', () => {
    const d = sectionSvg(house(full()), cut([4, -1], [4, 7]), { date: '' });
    const own = d.pieces.filter((p) => p.kind === 'chimney'), [s] = chimneyStacks(house(full()));
    expect(own.length).toBe(2);                                   // the stack and its cap
    expect([own[0]!.z0, own[0]!.z1]).toEqual([-2.6, Math.round(s!.z1 * 1000) / 1000]);
    expect(own[0]!.s1 - own[0]!.s0).toBeCloseTo(0.6, 6);
    expect(d.seen.filter((x) => x.kind === 'chimney')).toEqual([{ kind: 'chimney', id: 'basement.chimneys[0]', cut: true }]);
    expect(d.svg).toContain('data-cut="chimney"');
  });
  test('a section past it shows it, and the sheet has room for it', () => {
    const d = sectionSvg(house(full()), cut([-1, 0.9], [9, 0.9]), { date: '' });
    expect(d.pieces.some((p) => p.kind === 'chimney')).toBe(false);
    expect(d.seen).toContainEqual({ kind: 'chimney', id: 'basement.chimneys[0]', cut: false });
    expect(d.toSheet(4, chimneyStacks(house(full()))[0]!.z1)[1]).toBeGreaterThan(0);
  });
  test('a cut along the hearth leaves a hole in one outline', () => {
    const d = sectionSvg(house(full()), cut([-1, 1.8], [9, 1.8]), { date: '' });
    expect(d.pieces.filter((p) => p.kind === 'chimney').length).toBe(2);
  });
  test('one against a wall is in that wall\'s elevation, with its fireplace', () => {
    const text = textOf([{ ...STACK, at: [4, 0.45] }, { ...HEARTH, side: 'n' }]);
    const d = elevationSvg(house(text), raw(text), 'main.walls[0]', { face: 'inner', date: '' });
    expect(d.items.map((i) => i.name)).toEqual(['Stack', 'Fireplace opening']);
    expect(d.items[0]!.x1 - d.items[0]!.x0).toBeCloseTo(0.9, 6);
  });
});

test('the IFC file has it as a chimney', async () => {
  const h = house(full()), r = await build(h, { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  expect(writeIfc(h, r, { name: 'test', now: new Date(0) })).toContain('IFCCHIMNEY');
});

describe('commands', () => {
  test('set, push, openings and delete; comments in the file stay', () => {
    const noted = full().replace('house: Made up', '# our house\nhouse: Made up').replace('    chimneys:', '    # the old stack\n    chimneys:');
    const ch = 'basement.chimneys[0]';
    const text = textOf([{ op: 'chimney.push', chimney: ch, side: 'w', by: 0.2 }, { op: 'chimney.set', chimney: ch, above: 1.2 },
      { op: 'chimney.opening.set', chimney: ch, opening: 0, depth: 0.3 }], noted);
    expect(raw(text).floors[0].chimneys[0]).toMatchObject({ at: [3.9, 2], size: [1.1, 0.6], above: 1.2, openings: [{ floor: 'main', side: 's', at: [0.35, 0.3], size: [0.6, 0.6], depth: 0.3 }] });
    expect(text).toContain('# our house');
    expect(text).toContain('# the old stack');
    expect(raw(textOf([{ op: 'chimney.delete', chimney: ch }], text)).floors[0].chimneys).toBeUndefined();
    expect(raw(textOf([{ op: 'chimney.opening.delete', chimney: ch, opening: 0 }], text)).floors[0].chimneys[0].openings).toBeUndefined();
  });
  test('starting on another floor moves the entry; an opening it would lose is refused', () => {
    const r = stage([{ op: 'chimney.set', chimney: 'basement.chimneys[0]', floor: 'main' }], full());
    expect(r.changes[0]).toMatchObject({ id: 'main.chimneys[0]', was: 'basement.chimneys[0]' });
    expect(house(r.document.toString()).floors.map((f) => f.blocks?.length ?? 0)).toEqual([0, 1, 1]);
    expect(() => stage([{ op: 'chimney.set', chimney: 'basement.chimneys[0]', to: 'basement' }], full())).toThrow(/would no longer go through/);
  });
  test('refusals say what is wrong', () => {
    expect(() => stage([STACK, { ...HEARTH, depth: 0.7 }])).toThrow(/deeper than the block/);
    expect(() => stage([STACK, { ...HEARTH, size: [2, 0.5] }])).toThrow(/outside the face/);
    expect(() => stage([STACK, HEARTH, HEARTH])).toThrow(/overlaps another cut/);
    expect(() => stage([{ ...STACK, floor: 'attic' }])).toThrow();
    expect(() => stage([{ op: 'chimney.add', floor: 'main', at: [4, 2], to: 'basement' }])).toThrow(/below the floor/);
  });
  test('the whole chimney moves as one selected thing', () => {
    const text = textOf([{ op: 'group.move', refs: ['basement.chimneys[0]'], by: [1, 0.5] }], full());
    expect(raw(text).floors[0].chimneys[0].at).toEqual([5, 2.5]);
  });
  test('deleting the floor it starts on or goes to keeps the chimney', () => {
    const start = house(textOf([{ op: 'floor.delete', floor: 'basement', force: true }], full()));
    expect(start.floors.map((f) => f.blocks?.map((b) => b.src))).toEqual([['main.chimneys[0]'], ['main.chimneys[0]']]);
    expect(start.floors[0]!.blocks![0]!.cuts!.length).toBe(1);
    const end = raw(textOf([{ op: 'chimney.set', chimney: 'basement.chimneys[0]', to: 'upper' }, { op: 'floor.delete', floor: 'upper', force: true }], full()));
    expect(end.floors[0].chimneys[0].to).toBeUndefined();
  });
});

describe('what was there before', () => {
  const old = `${base}        chimney: {at: [4, 2]}\n`.replace("overhang: 0.4}\n        chimney: {at: [4, 2]}", 'overhang: 0.4, chimney: {at: [4, 2], size: [0.9, 0.6], material: brick}}')
    .replace('  - id: upper', '    blocks:\n      - {rect: [3.55, 1.7, 4.45, 2.3], material: brick, cuts: [{side: 0, at: [0.15, 0.3], size: [0.6, 0.6], depth: 0.35}]}\n  - id: upper');
  test('the roof\'s chimney and a block are read and built as they were', async () => {
    const h = house(old);
    expect(h.site.roofs[0]!.chimney).toMatchObject({ at: [4, 2] });
    expect(h.floors.map((f) => f.chimneys)).toEqual([undefined, undefined, undefined]);
    expect(h.floors[1]!.blocks).toEqual([{ ...h.floors[1]!.blocks![0]!, src: 'main.blocks[0]' }]);
    expect(h.floors[1]!.blocks![0]!.chimney).toBeUndefined();
    expect((await nodes(old)).filter((n) => n.name === 'Chimney').length).toBe(1);
  });
  test('they become one chimney only when asked, in the same place', () => {
    const r = stage([{ op: 'chimney.from', roof: 'Roof', blocks: ['main.blocks[0]'] }], old), h = house(r.document.toString());
    expect(r.changes[0]).toMatchObject({ id: 'main.chimneys[0]', floors: ['main', 'upper'], roof: true });
    expect(h.site.roofs[0]!.chimney).toBeNull();
    expect(h.floors[1]!.blocks!.length).toBe(1);
    expect(h.floors[1]!.chimneys![0]).toMatchObject({ at: [4, 2], size: [0.9, 0.6], material: 'brick', openings: [{ floor: 'main', side: 's', at: [0.15, 0.3], size: [0.6, 0.6], depth: 0.35 }] });
    expect(() => stage([{ op: 'chimney.from', roof: 'Roof', blocks: ['main.blocks[0]'], at: [1, 1] }], old)).toThrow(/does not stand over/);
  });
});

describe('in the editor', () => {
  test('the plan takes it on every floor it passes, before the room under it', () => {
    const text = full().replace('  - id: upper', '    rooms: [{key: hall, rects: [[0.15, 0.15, 7.85, 5.85]]}]\n  - id: upper'), h = house(text);
    for (const fi of [0, 1, 2]) expect(planPicks(planScene(raw(text), h.floors[fi]!, fi), [4, 2], { tol: 0.05 })[0]).toMatchObject({ src: 'basement.chimneys[0]' });
    expect(planPicks(planScene(raw(text), h.floors[1]!, 1), [4, 2], { tol: 0.05, hidden: ['walls'] })[0]).toMatchObject({ layer: 'rooms' });
    expect(floorObjects(raw(text), h.floors[2]!, 2).filter((o) => o.ref === 'basement.chimneys[0]').length).toBe(1);
  });
  test('the roof plan draws it and takes it', () => {
    const h = house(full());
    expect(roofPlanSvg(h, h.floors[2]!)).toContain('data-src="basement.chimneys[0]"');
    expect(roofPick(h, [4, 2])).toBe('basement.chimneys[0]');
    expect(roofPick(h, [1, 2])).not.toBe('basement.chimneys[0]');
  });
  test('one chimney of a roof\'s chimney and the block under it, from either of them; not of a closet beside it', () => {
    const h = house(textOf([{ op: 'roof.set', roof: 'Roof', chimney: { at: [4, 2] } }, { op: 'block.add', floor: 'main', rect: [3.7, 1.7, 4.3, 2.3] }, { op: 'block.add', floor: 'main', rect: [4.2, 1.7, 7, 2.3] }]));
    const both = { op: 'chimney.from', roof: h.site.roofs[0]!.src, blocks: ['main.blocks[0]'] } as const;
    expect(chimneyPieces(h, { roof: 0 })).toEqual(both as any);
    expect(chimneyPieces(h, { block: 'main.blocks[0]' })).toEqual(both as any);
    expect(chimneyPieces(house(base), { roof: 0 })).toBeNull();
  });
  test('a planned part leaves all of it out', () => {
    const text = `${full()}house_parts:\n  - {id: later, name: Later, members: ['basement.chimneys[0]'], built: false}\n`;
    const h = builtOnly(house(text));
    expect(h.floors.flatMap((f) => [...(f.blocks ?? []), ...(f.chimneys ?? [])])).toEqual([]);
  });
});

test('a detached building takes its chimney along when it is moved and copied', () => {
  const text = `${full()}`.replace('  - id: roof\n', `  - id: shed
    building: Shed
    z: 0
    height: 2.4
    walls:
      - {from: [20, 0], to: [24, 0], outer: true}
      - {from: [24, 0], to: [24, 3], outer: true}
      - {from: [24, 3], to: [20, 3], outer: true}
      - {from: [20, 3], to: [20, 0], outer: true}
    chimneys:
      - {at: [21, 1], size: [0.8, 0.5], to: shed, openings: [{floor: shed, side: s, at: [0.1, 0.2], size: [0.5, 0.5], depth: 0.2}]}
  - id: roof
`);
  const moved = raw(textOf([{ op: 'building.move', building: 'Shed', by: [2, 1] }], text));
  expect(moved.floors[3].chimneys[0].at).toEqual([23, 2]);
  const turned = raw(textOf([{ op: 'building.turn', building: 'Shed', deg: 90 }], text)).floors[3];
  expect([turned.chimneys[0].size, turned.chimneys[0].openings[0].side]).toEqual([[0.5, 0.8], 'e']);
  const copy = raw(textOf([{ op: 'building.copy', building: 'Shed', name: 'Shed 2', by: [10, 0] }], text)), made = copy.floors.find((f: any) => f.building === 'Shed 2');
  expect([made.chimneys[0].to, made.chimneys[0].openings[0].floor]).toEqual([made.id, made.id]);
});

test('a hole is joined to its outline without changing the area', () => {
  const ring: [number, number][] = [[0, 0], [4, 0], [4, 4], [0, 4]], hole: [number, number][] = [[1, 1], [1, 2], [3, 2], [3, 1]];
  const [one, ...rest] = bridged([ring, hole]);
  expect(rest).toEqual([]);
  expect(signedArea(one!)).toBeCloseTo(14, 9);
});
