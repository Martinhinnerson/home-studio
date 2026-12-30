// A kitchen run that turns round a corner (#944): a corner cabinet joins two legs, the worktop over them is one piece with
// holes for sink and hob, and the list says each leg. Made-up rooms only.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { kitchenParts, kitchenPartsText, kitchenRuns } from '../src/core/kitchen-run.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { itemSvg } from '../src/app/plan-items.ts';
import { together, worktopsWith } from '../src/app/worktop-parts.ts';
import { cornerDone, cornerRefusal } from '../src/app/kitchen-corner-text.ts';
import { unitUnder } from '../src/core/kitchen-run.ts';
import { writeGlb } from '../src/export/glb.ts';
import { withoutHa } from '../src/export/without-ha.ts';
import { readGlb } from '../src/io/glb-read.ts';
import { holedTriangles, withWorktops } from '../src/geom/kitchen-counter.ts';
import type { RunTop } from '../src/geom/kitchen-unit.ts';
import type { V2 } from '../src/geom/mesh.ts';

// 3.8 × 2.8 m inside: x 0.1 to 3.9, y 0.1 to 2.9. Seen from the front, a row on the back wall (y = 0) goes from x 3.9 to 0.1
const room = `house: Box
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0], thickness: 0.2}
      - {from: [4, 0], to: [4, 3], thickness: 0.2}
      - {from: [4, 3], to: [0, 3], thickness: 0.2}
      - {from: [0, 3], to: [0, 0], thickness: 0.2}
`;
const add = (unit: string, more: object = {}) => ({ op: 'kitchen.add', run: 'k', unit, ...more });
const first = add('base_drawers', { floor: 'ground', start: [3, 0.1], rot: 0 });
const row = [first, add('base_door', { w: 0.8, sink: true })];
const turn = (side: string, more: object = {}) => ({ op: 'kitchen.corner', run: 'k', side, ...more });
const stage = (cmds: unknown[], text = room) => stageCommands(text, cmds as any);
type Staged = ReturnType<typeof stage>;
const runOf = (r: Staged) => kitchenRuns(r.document.raw())[0]!;
const parts = (r: Staged) => kitchenParts(r.document.raw(), runOf(r));
const furniture = (r: Staged) => r.document.raw().floors[0].furniture as any[];
const byId = (r: Staged, id: string) => furniture(r).find((i) => i.id === id);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
/** A cabinet's box on the floor: x0, y0, x1, y1. */
const box = (it: any) => { const [w, d] = Math.round((it.rot ?? 0) / 90) % 2 ? [it.size[1], it.size[0]] : it.size; return [it.at[0] - w / 2, it.at[1] - d / 2, it.at[0] + w / 2, it.at[1] + d / 2].map(r3); };
const tops = (r: Staged) => withWorktops(r.document.house().floors[0]!.furniture).filter((i) => i.run_top && i.run_top !== 'shared');
const area = (p: readonly V2[]) => p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]!; return a + (q[0] * n[1] - n[0] * q[1]) / 2; }, 0);
const triangles = (t: [V2, V2, V2][]) => t.reduce((a, x) => a + area(x), 0);

describe('an L', () => {
  test('at the right end: the corner cabinet stands in the room\'s corner and the next cabinets go along the next wall', () => {
    const r = stage([...row, turn('right'), add('base_oven', { hob: true }), add('base_drawers', { w: 0.8 })]);
    expect(r.changes[2]).toMatchObject({ side: 'right', in_corner: true, moved: 0.62 });
    expect(box(byId(r, 'k-3'))).toEqual([0.1, 0.1, 0.98, 0.98]);
    expect(box(byId(r, 'k-2'))).toEqual([0.98, 0.1, 1.78, 0.72]);
    expect(box(byId(r, 'k-4'))).toEqual([0.1, 0.98, 0.72, 1.58]);
    expect([byId(r, 'k-3').rot ?? 0, byId(r, 'k-4').rot]).toEqual([0, 270]);
    const run = runOf(r);
    expect(run.floorRow.map((u) => [u.uid, u.leg])).toEqual([['k-1', 0], ['k-2', 0], ['k-3', 0], ['k-4', 1], ['k-5', 1]]);
    expect(parts(r)).toMatchObject({ legs: [2.28, 2.28], length: 4.56, notes: [] });
  });
  test('at the left end: the row keeps its wall, and what is added before the corner goes along the wall on the left', () => {
    const r = stage([...row, turn('left'), add('base_door', { index: 1 })]);
    expect(box(byId(r, 'k-3'))).toEqual([3.02, 0.1, 3.9, 0.98]);
    expect(box(byId(r, 'k-1'))).toEqual([2.42, 0.1, 3.02, 0.72]);
    expect(box(byId(r, 'k-4'))).toEqual([3.28, 0.98, 3.9, 1.58]);
    expect([byId(r, 'k-3').rot, byId(r, 'k-4').rot, byId(r, 'k-1').rot ?? 0]).toEqual([90, 90, 0]);
    expect(runOf(r)).toMatchObject({ rot: 90 });
    expect(parts(r).notes).toEqual([]);
  });
  test('the corner stays where it is when a leg changes, and reading a file back gives the same run', () => {
    const r = stage([...row, turn('right'), add('base_oven'), { op: 'kitchen.set', id: 'k-1', w: 0.8 }, { op: 'kitchen.set', id: 'k-4', w: 0.4 }, { op: 'kitchen.remove', id: 'k-2' }, { op: 'kitchen.layout', run: 'k' }]);
    expect(box(byId(r, 'k-3'))).toEqual([0.1, 0.1, 0.98, 0.98]);
    expect(box(byId(r, 'k-1'))).toEqual([0.98, 0.1, 1.78, 0.72]);
    expect(box(byId(r, 'k-4'))).toEqual([0.1, 0.98, 0.72, 1.38]);
    const again = kitchenRuns(HouseDocument.parse(r.document.toString()).raw())[0]!;
    expect(again.floorRow.map((u) => u.uid)).toEqual(['k-1', 'k-3', 'k-4']);
    expect(parts(r).notes).toEqual([]);
  });
  test('change side: the row keeps its wall, the corner and the cabinets past it go to the other end; and back', () => {
    const l = [...row, add('wall_door'), turn('right'), add('base_oven'), add('base_drawers', { w: 0.4 })];
    const before = stage(l), r = stage([...l, { op: 'kitchen.corner', id: 'k-4', side: 'left' }]);
    expect(runOf(r).floorRow.map((u) => u.uid)).toEqual(['k-7', 'k-6', 'k-4', 'k-1', 'k-2']);
    expect(box(byId(r, 'k-4'))).toEqual([3.02, 0.1, 3.9, 0.98]);
    expect(box(byId(r, 'k-6'))).toEqual([3.28, 0.98, 3.9, 1.58]);
    expect(box(byId(r, 'k-5'))).toEqual([3.25, 0.1, 3.9, 0.75]);          // the wall corner cabinet with it
    expect(byId(r, 'k-1').rot ?? 0).toBe(0);
    expect(parts(r).notes).toEqual([]);
    const back = stage([...l, { op: 'kitchen.corner', id: 'k-4', side: 'left' }, { op: 'kitchen.corner', id: 'k-4', side: 'right' }]);
    expect(furniture(back).filter((x) => x.unit.startsWith('base')).map(box)).toEqual(furniture(before).filter((x) => x.unit.startsWith('base')).map(box));
  });
  test('take the corner away: one straight row again that ends in the room\'s corner, or a refusal when it is too long', () => {
    const r = stage([...row, add('wall_door'), turn('right'), add('base_oven'), { op: 'kitchen.remove', id: 'k-4' }]);
    expect(r.changes.at(-1)).toMatchObject({ deleted: 'k-4', removed: ['k-5'] });
    expect(furniture(r).map((i) => i.id)).toEqual(['k-1', 'k-2', 'k-3', 'k-6']);
    expect(furniture(r).every((i) => !i.rot)).toBe(true);
    expect(box(byId(r, 'k-6'))).toEqual([0.1, 0.1, 0.7, 0.72]);
    expect(parts(r)).toMatchObject({ legs: [2], notes: [] });
    const long = [...row, turn('right'), add('tall_fridge'), add('base_door', { w: 0.8 }), add('base_door', { w: 0.4, index: 1 }), add('base_door', { w: 0.8, index: 1 })];
    expect(() => stage([...long, { op: 'kitchen.remove', id: 'k-3' }])).toThrow(/without its corner the run is 400 cm along its wall, and there is room for 380 cm/);
  });
  test('a blind and a diagonal one, sizes, and what they refuse', () => {
    const r = stage([...row, turn('right', { corner: 'blind' }), add('base_oven')]);
    expect(byId(r, 'k-3')).toMatchObject({ corner: 'blind', size: [1.28, 0.68, 0.91] });
    expect(box(byId(r, 'k-4'))).toEqual([0.1, 0.78, 0.72, 1.38]);
    expect(parts(r)).toMatchObject({ notes: [], tight: [] });
    const l = stage([...row, turn('left', { corner: 'blind' })]);           // along the row's own wall
    expect(byId(l, 'k-3').size).toEqual([0.68, 1.28, 0.91]);
    expect(box(byId(l, 'k-3'))).toEqual([2.62, 0.1, 3.9, 0.78]);
    expect(byId(stage([...row, turn('left', { corner: 'diagonal', w: 0.88 })]), 'k-3').size).toEqual([0.88, 0.88, 0.91]);
    const set = stage([...row, turn('right'), { op: 'kitchen.set', id: 'k-3', corner: 'blind', long: 'right' }]);
    expect(byId(set, 'k-3').size).toEqual([0.68, 1.28, 0.91]);
    expect(byId(stage([...row, turn('right', { corner: 'diagonal' }), { op: 'kitchen.set', id: 'k-3', unit: 'base_door' }]), 'k-3').corner).toBeUndefined();
    expect(() => stage([...row, turn('right', { corner: 'round' })])).toThrow(/corner is square, diagonal, blind/);
    expect(() => stage([...row, turn('right', { corner: 'blind', w: 0.8 })])).toThrow(/at least 0.88 m long/);
    expect(() => stage([...row, turn('right', { w: 0.6 })])).toThrow(/at least 0.7 m along each wall/);
    expect(() => stage([...row, turn('right'), turn('right')])).toThrow(/turns at its right end already/);
    expect(() => stage([...row, add('base_door', { corner: 'blind' })])).toThrow(/corner is for a base_corner/);
    expect(parts(stage([...row, turn('right', { w: 1 })])).notes.join()).toContain('100 cm × 100 cm, not a standard size');
  });
  test('a leg too long for its wall is refused with both lengths; snap: false lets it be', () => {
    const long = [...row, add('base_door', { w: 0.8 }), add('base_door', { w: 0.8 })];
    expect(() => stage([...long, turn('right')])).toThrow(/leg 1 is 388 cm along its wall, and there is room for 380 cm/);
    expect(stage([...long, turn('right', { snap: false })]).changes.at(-1)!.in_corner).toBeUndefined();
    const narrow = room.replaceAll(', 3]', ', 0.9]');                        // 0.7 m deep: no room for the cabinet's other side
    expect(() => stage([...row, turn('right')], narrow)).toThrow(/leg 2 is 88 cm along its wall, and there is room for 70 cm/);
  });
  test('a corner cabinet turned as its row, as a run could have before, is read and lined up with the row on its wall', () => {
    const old = room + `    furniture:
      - {id: c, type: kitchen_unit, unit: base_corner, run: k, at: [3.46, 0.54], size: [0.88, 0.88, 0.91]}
      - {id: a, type: kitchen_unit, unit: base_door, run: k, at: [2.72, 0.41], size: [0.6, 0.62, 0.91]}
`;
    const doc = HouseDocument.parse(old), before = JSON.stringify(doc.raw());
    expect(kitchenParts(doc.raw(), kitchenRuns(doc.raw())[0]!).notes.join()).toContain('out of line');
    expect(JSON.stringify(doc.raw())).toBe(before);
    const r = stage([{ op: 'kitchen.layout', run: 'k' }], old);
    expect([byId(r, 'c').rot, byId(r, 'a').rot ?? 0]).toEqual([90, 0]);
    expect(parts(r).notes).toEqual([]);
  });
});

describe('a U', () => {
  test('two corners, three legs, one worktop; a third is refused', () => {
    const r = stage([...row, turn('right'), turn('left'), add('base_oven', { hob: true }), add('base_door', { index: 1 })]);
    const p = parts(r);
    expect(p.legs).toEqual([1.48, 3.16, 1.48]);
    expect(runOf(r).floorRow.map((u) => u.leg)).toEqual([0, 0, 1, 1, 1, 2]);
    // the first corner stood in its corner; the other wall is further than the cabinets reach, and that is said
    expect(r.changes[3]).toMatchObject({ gap: [{ leg: 2, to_wall: 0.64 }] });
    expect(p.worktop).toHaveLength(1);
    expect(p.worktop[0]!.legs).toEqual([1.48, 3.16, 1.48]);
    expect(p.worktopLength).toBe(r3(1.48 + 3.16 + 1.48 - 2 * 0.62));
    expect(tops(r)).toHaveLength(1);
    expect(() => stage([...row, turn('right'), turn('left'), add('base_door'), turn('right')])).toThrow(/at most twice/);
    const l = stage([...row, turn('right'), turn('left'), { op: 'kitchen.remove', id: 'k-4' }]);
    expect(parts(l)).toMatchObject({ legs: [2.28, 0.88], notes: [] });
  });
});

describe('the worktop', () => {
  const l = [...row, turn('right'), add('base_oven', { hob: true }), add('tall_fridge'), add('base_door')];
  test('one piece round the corner with a hole for sink and hob; a tall cabinet ends it', () => {
    const r = stage(l), all = withWorktops(r.document.house().floors[0]!.furniture);
    expect(all.filter((i) => i.run_top === 'shared').map((i) => i.uid)).toEqual(['k-1', 'k-2', 'k-3', 'k-4']);
    const [slab, ...more] = tops(r), top = slab!.run_top as RunTop;
    expect(more).toEqual([]);                                                // the one past the fridge keeps its own
    expect(top.over).toEqual(['k-1', 'k-2', 'k-3', 'k-4']);
    expect(top.outline).toHaveLength(6);
    expect(area(top.outline)).toBeCloseTo(2.28 * 0.62 + (1.48 - 0.62) * 0.62, 4);
    expect(top.cuts.map((c) => c.kind)).toEqual(['sink', 'hob']);
    const tri = holedTriangles(top.outline, top.cuts.map((c) => c.ring));
    expect(triangles(tri)).toBeCloseTo(area(top.outline) - top.cuts.reduce((a, c) => a + area(c.ring), 0), 6);
    expect(tri.every((t) => area(t) > 0)).toBe(true);
  });
  test('the list: one piece, its length along each wall, and the cut-outs', () => {
    const p = parts(stage(l));
    expect(p.worktop.map((w) => [w.length, w.legs])).toEqual([[r3(2.28 + 1.48 - 0.62), [2.28, 1.48]], [0.6, undefined]]);
    expect(p.cutouts).toEqual([{ id: 'k-2', kind: 'sink', leg: 0, middle: 1, w: 0.5, d: 0.38 }, { id: 'k-4', kind: 'hob', leg: 1, middle: 1.18, w: 0.52, d: 0.476 }]);
    expect(p.counts.filter((c) => c.unit === 'base_corner')).toEqual([{ unit: 'base_corner', w: 0.88, n: 1 }]);
    const text = kitchenPartsText(p);
    expect(text).toContain('it turns once, legs 228 cm + 268 cm along the walls');
    expect(text).toContain('314 cm round the corner, 228 cm × 148 cm along the walls');
    expect(text).toContain('cut-out for the hob: 52 cm × 47.6 cm, its middle 118 cm from the left end of leg 2');
  });
  test('another material or a cabinet moved away gets a piece of its own', () => {
    expect(tops(stage([...l, { op: 'kitchen.set', id: 'k-1', worktop: 'oak' }])).map((t) => (t.run_top as RunTop).over)).toEqual([['k-2', 'k-3', 'k-4']]);
    expect(tops(stage([...l, { op: 'item.set', id: 'k-3', at: [1.5, 2] }])).map((t) => (t.run_top as RunTop).over)).toEqual([['k-1', 'k-2']]);
  });
  test('a sink or hob is kept off the inner corner', () => {
    expect(() => stage([...row, turn('right', { corner: 'blind' }), add('base_door', { sink: true, w: 0.4 }), { op: 'item.set', id: 'k-3', size: [1.28, 0.62, 0.91] }, { op: 'kitchen.layout', run: 'k' }]))
      .toThrow(/sink or hob in 'k-4' would be less than 7.5 cm from the inner corner/);
  });
  test('in 3D it is one mesh, lighter than a piece per cabinet; in plan one outline', async () => {
    const count = async (text: string) => {
      const b = await build(HouseDocument.parse(text).house(), { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });
      const all: any[] = []; const walk = (n: any) => { all.push(n); (n.children ?? []).forEach(walk); }; b.nodes.forEach(walk);
      const top = all.filter((n) => [...(n.mesh?.groups.keys() ?? [])].some((m: any) => m.name === 'Worktop'));
      return { top: top.map((n) => [n.extras.uid, n.extras.over]), triangles: all.reduce((a, n) => a + (n.mesh?.triangles() ?? 0), 0) };
    };
    const text = stage(l.slice(0, 5)).document.toString(), one = await count(text), loose = await count(text.replaceAll(/, run: k|\n\s+run: k/g, ''));
    expect(one.top).toEqual([[undefined, ['k-1', 'k-2', 'k-3', 'k-4']]]);
    expect(loose.top).toHaveLength(4);
    expect(one.triangles).toBeLessThan(loose.triangles);
    const svg = itemSvg(HouseDocument.parse(text).house().floors[0]!);
    expect(svg.match(/data-worktop="k"/g)).toHaveLength(1);
    expect(svg).not.toMatch(/NaN|undefined/);
  });
});

describe('the worktop, where the file has no such thing', () => {
  const l = [...row, turn('right'), add('base_oven', { hob: true }), add('base_drawers', { w: 0.8 })];
  const over = (list: readonly any[]) => withWorktops(list).filter((i) => i.run_top && i.run_top !== 'shared').map((t) => (t.run_top as RunTop).over);
  const all = (nodes: readonly any[]): any[] => nodes.flatMap((n) => [n, ...all(n.children ?? [])]);
  const built = (house: any) => build(house, { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });

  test('a hidden cabinet leaves a gap: what stands on each side of it keeps its own worktop; one shown alone has its own', () => {
    const r = stage(l), house = r.document.house(), shown = (hide: string[]) => ObjectStates.of(hide).shown(house).floors[0]!.furniture;
    expect(over(shown([]))).toEqual([['k-1', 'k-2', 'k-3', 'k-4', 'k-5']]);
    expect(over(shown(['k-3']))).toEqual([['k-1', 'k-2'], ['k-4', 'k-5']]);
    expect(over(shown(['k-2']))).toEqual([['k-3', 'k-4', 'k-5']]);
    const alone = withWorktops(shown(['k-1', 'k-2', 'k-4', 'k-5']));
    expect(alone).toHaveLength(1);
    expect(alone[0]!.run_top).toBeUndefined();
  });
  test('a style of the run changes the one worktop; none takes it away', async () => {
    const styled = (worktop: string) => stage([...l, { op: 'kitchen.style', run: 'k', worktop }]);
    const oak = tops(styled('oak'));
    expect(oak.map((t) => [t.worktop, (t.run_top as RunTop).over.length])).toEqual([['oak', 5]]);
    const plain = all((await built(stage(l).document.house())).nodes).find((n) => n.extras?.over), wood = all((await built(styled('oak').document.house())).nodes).find((n) => n.extras?.over);
    expect([...wood.mesh.groups.keys()].map((m: any) => m.name)).not.toEqual([...plain.mesh.groups.keys()].map((m: any) => m.name));
    expect(tops(styled('none'))).toEqual([]);
  });
  test('in an exported model it is a thing without uid or entity, so a tap goes on to the appliance under it, which has a top', async () => {
    const r = stage([...l, { op: 'item.set', id: 'k-4', entity: 'switch.oven' }]), house = r.document.house(), b = await built(house);
    const back = all((readGlb(writeGlb(b.nodes as any)) as any).nodes ?? (readGlb(writeGlb(b.nodes as any)) as any).roots ?? []);
    const top = back.filter((n) => n.extras?.over);
    expect(top.map((n) => [n.extras.over, n.extras.uid, n.extras.entity_id, n.extras.role])).toEqual([[['k-1', 'k-2', 'k-3', 'k-4', 'k-5'], undefined, undefined, 'furniture']]);
    const oven = all(b.nodes).find((n) => n.extras?.uid === 'k-4');
    expect(oven.extras.entity_id).toBe('switch.oven');
    let up = 0;
    for (const g of oven.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
      const p = [0, 3, 6].map((k) => [g.pos[i + k], g.pos[i + k + 1], g.pos[i + k + 2]] as const), n = (p[1]![0] - p[0]![0]) * (p[2]![1] - p[0]![1]) - (p[1]![1] - p[0]![1]) * (p[2]![0] - p[0]![0]);
      if (n > 1e-9 && p.every((q) => q[2] > 0.8)) up += n / 2;
    }
    expect(up).toBeGreaterThan(0.6 * 0.5);
    expect(JSON.stringify(all((withoutHa(house, b) as any).nodes).filter((n) => n.extras?.over).map((n) => n.extras))).not.toContain('switch.');
  });
  test('a hole as near the inner corner as is allowed is cut whole, on either side of the corner', () => {
    const hole = (x0: number, y0: number, x1: number, y1: number): V2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const L: V2[] = [[0, 0], [3, 0], [3, 0.62], [0.62, 0.62], [0.62, 2.5], [0, 2.5]];
    for (const holes of [[hole(0.695, 0.07, 1.2, 0.55)], [hole(0.07, 0.695, 0.55, 1.2)], [hole(0.695, 0.07, 1.2, 0.55), hole(0.07, 0.695, 0.55, 1.2)], [hole(0.1, 0.1, 0.5, 0.5), hole(0.695, 0.07, 1.2, 0.55), hole(1.3, 0.07, 1.8, 0.55)]]) {
      const t = holedTriangles(L, holes), inside = (p: V2, h: V2[]) => p[0] > h[0]![0] && p[0] < h[2]![0] && p[1] > h[0]![1] && p[1] < h[2]![1];
      expect(triangles(t)).toBeCloseTo(area(L) - holes.reduce((a, h) => a + area(h), 0), 9);
      expect(t.every((x) => triangles([x]) > 0)).toBe(true);
      expect(t.some((x) => holes.some((h) => inside([(x[0][0] + x[1][0] + x[2][0]) / 3, (x[0][1] + x[1][1] + x[2][1]) / 3], h)))).toBe(false);
    }
  });
  test('a click takes the cabinet under it; moved together, the cabinets take it along', () => {
    const raw = stage(l).document.raw(), ids = ['k-1', 'k-2', 'k-3', 'k-4', 'k-5'];
    for (const id of ids) expect(unitUnder(raw, 0, ids, [...(raw.floors[0].furniture.find((i: any) => i.id === id).at as V2), 0.91])).toBe(id);
    const obj = { userData: { over: ['k-1', 'k-2'] } }, find = (pred: (x: any) => boolean) => [obj].filter((o) => pred(o.userData));
    expect([...worktopsWith(find, ['k-2', 'k-1', 'x'])]).toEqual([['k-1', [obj]]]);
    expect(worktopsWith(find, ['k-1', 'x']).size).toBe(0);
    expect([together(['1 0', '1 0']), together(['1 0', undefined]), together(['1 0', '0 1']), together([])]).toEqual(['1 0', undefined, undefined, undefined]);
  });
  test('what a person is told', () => {
    let said = '';
    try { stage([...row, turn('right', { w: 0.6 })]); } catch (e) { said = cornerRefusal((e as Error).message); }
    expect(said).toBe('A corner cabinet is at least 0.70 m along each wall.');
    expect(cornerRefusal('something else')).toBe('something else');
    expect(cornerDone(undefined)).toBeFalsy();
  });
});

describe('wall cabinets', () => {
  const wall = [...row, add('wall_door', { w: 0.8 }), turn('right'), add('base_drawers', { w: 0.8 })];
  test('a wall corner cabinet hangs over the base one and the next go round it; wall: false leaves it out', () => {
    const r = stage([...wall, add('wall_door')]);
    expect(r.changes[3]).toMatchObject({ wall: 'k-5' });
    expect(box(byId(r, 'k-5'))).toEqual([0.1, 0.1, 0.75, 0.75]);
    expect(box(byId(r, 'k-7'))).toEqual([0.1, 0.75, 0.49, 1.35]);
    expect(byId(r, 'k-5').z).toBe(1.48);
    const none = stage([...row, add('wall_door', { w: 0.8 }), turn('right', { wall: false }), add('base_drawers', { w: 0.8 }), add('wall_door', { leg: 2 })]);
    expect(furniture(none).some((i) => i.unit === 'wall_corner')).toBe(false);
    expect(box(byId(none, 'k-6'))).toEqual([0.1, 0.1, 0.49, 0.7]);           // nothing reaches the corner on the other leg
    const full = stage([...row, add('wall_door', { w: 0.8 }), add('wall_door', { w: 0.8 }), turn('right', { wall: false }), add('wall_door', { w: 0.6 }), add('wall_door', { w: 0.6 })]);
    expect(box(byId(full, 'k-7'))).toEqual([0.1, 0.49, 0.49, 1.09]);          // the third reaches the corner, so the next hangs clear of it on the other leg
    expect(() => stage([...row, add('wall_door', { w: 0.8 }), add('wall_door', { w: 0.8 }), add('wall_door', { w: 0.6 }), turn('right')])).toThrow(/too long to leave room for the wall corner cabinet/);
    expect(() => stage([...row, add('wall_corner')])).toThrow(/turn the run first/);
  });
});

test('a run without a corner is written as before, and shown in inches it keeps its places', () => {
  const metric = stage(row).document.toString();
  expect(metric).not.toContain('corner');
  setDisplayUnits('ft');
  try {
    const l = stage([...row, turn('right')]);
    expect(l.document.toString()).toBe((setDisplayUnits('m'), stage([...row, turn('right')]).document.toString()));
  } finally { setDisplayUnits('m'); }
  // lengths typed in inches: 36 in wide each way
  const inches = stage([...row, turn('right', { w: '36in' })]);
  expect(byId(inches, 'k-3').size[0]).toBeCloseTo(0.914, 3);
  expect(parts(inches).notes.join()).toContain('not a standard size');
});
