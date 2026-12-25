// Editing walls when some are curved (#543): joints, cuts, lengths and offsets run along the arc.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/app/document.ts';
import { floorWalls } from '../src/app/edits.ts';
import { solidWalls } from '../src/app/wall-clash.ts';
import { endToCentre, faceSide, project, wallAt, wallFrame, wallLength, wallShape } from '../src/app/snap.ts';
import { alongWallFromRay } from '../src/app/tool-logic.ts';
import { arcMeets, arcOf } from '../src/geom/arc.ts';
import { analyzeWalls } from '../src/geom/wall-graph.ts';

const HOUSE = `house: Bay   # kept
floors:
  - id: f
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0], bulge: -1, thickness: 0.2, openings: [{type: window, offset: 1, width: 1}]}   # the bay
      - {from: [4, 0], to: [4, 4]}
      - {from: [3, 4], to: [3, 1]}
`;
const run = (...cmds: any[]) => { const d = HouseDocument.parse(HOUSE); const changes = applyCommands(d, cmds); return { d, changes, walls: d.raw().floors[0].walls as any[] }; };
const refused = (...cmds: any[]): string => { try { run(...cmds); return ''; } catch (e) { return (e as Error).message; } };
const near = (a: number, b: number, by = 0.003) => expect(Math.abs(a - b)).toBeLessThan(by);
const L = arcOf([0, 0], [4, 0], -1).length;

describe('curved walls in the commands', () => {
  test('wall.add takes bulge or through, for one wall', () => {
    expect(run({ op: 'wall.add', floor: 'f', from: [10, 0], to: [14, 0], through: [12, 2] }).walls[3].bulge).toBe(2);
    expect(run({ op: 'wall.add', floor: 'f', from: [10, 0], to: [14, 0], bulge: '50 cm' }).walls[3].bulge).toBe(0.5);
    expect(refused({ op: 'wall.add', floor: 'f', points: [[10, 0], [14, 0], [14, 3]], bulge: 1 })).toContain('one wall');
  });
  test('a straight wall across a curved one: both are cut where the lines really cross', () => {
    const { walls, d } = run({ op: 'wall.add', floor: 'f', from: [11, 2], to: [13, 2], through: [12, 3] }, { op: 'wall.add', floor: 'f', from: [12, 4], to: [12, 1], split: true });
    const at = walls.slice(3).flatMap((w) => [w.from, w.to]).filter((p) => p[0] === 12 && p[1] === 3);
    expect(at.length).toBe(4);
    expect(d.toString()).toContain('# the bay');
    expect(analyzeWalls(d.house().floors[0].walls).crossings).toEqual([]);
  });
  test('a wall that ends on the curve is a joint, and one that ends on the straight line between is not', () => {
    const { d } = run({ op: 'wall.add', floor: 'f', from: [2, -1], to: [2, -3] }, { op: 'wall.add', floor: 'f', from: [1, 0], to: [1, 3] });
    const g = analyzeWalls(d.house().floors[0].walls), t = g.tJunctions.filter((x) => x.host.index === 0);
    expect(t.map((x) => x.stem.index)).toEqual([3]);
    near(t[0]!.hostOffset, L / 2);
  });
  test('from_end and a typed length are along the arc; its shape stays', () => {
    near(run({ op: 'opening.add', wall: 'f.walls[0]', kind: 'window', width: 0.5, from_end: 0.2 }).walls[0].openings[1].offset, L - 0.7);
    for (const keep of ['start', 'end', 'centre']) {
      const { walls } = run({ op: 'dimension.edit', wall: 'f.walls[0]', value: 6, keep }), w = walls[0];
      const arc = arcOf(w.from, w.to, w.bulge);
      near(arc.length, 6, 0.005);
      near(arc.sweep, arcOf([0, 0], [4, 0], -1).sweep, 0.3);
    }
  });
  test('an offset copy stays the same distance away all along', () => {
    for (const side of ['left', 'right']) {
      const w = run({ op: 'wall.offset', wall: 'f.walls[0]', distance: 0.5, side }).walls[3], copy = arcOf(w.from, w.to, w.bulge);
      const own = { from: [0, 0] as [number, number], to: [4, 0] as [number, number], arc: arcOf([0, 0], [4, 0], -1) };
      for (const k of [0.1, 0.5, 0.9]) near(Math.abs(project(wallFrame({ ...own, arc: copy }, copy.length * k).p, own).d), 0.5);
    }
    expect(refused({ op: 'wall.offset', wall: 'f.walls[0]', distance: 0.5, side: 'left', copy: false })).toContain('curved');
  });
  test('a straight wall is run on to, and cut at, the curve; the curve itself is refused plainly', () => {
    const y = arcMeets(arcOf([0, 0], [4, 0], -1), [3, 4], [3, 1])[0]![1];
    const to = run({ op: 'wall.extend', wall: 'f.walls[2]', end: 'to', to: 'f.walls[0]' }).walls[2].to;
    near(to[1], y);
    const cut = run({ op: 'wall.add', floor: 'f', from: [3, 1], to: [3, -3], id: 'w-long' }, { op: 'wall.trim', wall: 'w-long', at: 'f.walls[0]', keep: 'from' }).walls[3];
    near(cut.to[1], y);
    expect(refused({ op: 'wall.trim', wall: 'f.walls[0]', at: 'f.walls[1]', keep: 'from' })).toContain('A curved wall cannot be trimmed');
    expect(refused({ op: 'wall.extend', wall: 'f.walls[0]', end: 'to', to: [6, 0] })).toContain('A curved wall cannot be extended');
  });
  test('a wall ending on the curve goes along when it moves', () => {
    const { walls } = run({ op: 'wall.add', floor: 'f', from: [2, -1], to: [2, -3] }, { op: 'wall.move', wall: 'f.walls[0]', by: [0, 0.5] });
    expect(walls[3].from).toEqual([2, -0.5]);
  });
});

describe('curved walls as the editor sees them', () => {
  const walls = floorWalls(HouseDocument.parse(HOUSE).raw(), 0), bay = walls[0]!;
  test('picked on the curve, not on the straight line between the ends', () => {
    expect(wallAt([2, -1], walls)?.wall.index).toBe(0);
    near(wallAt([2, -1], walls)!.t, L / 2);
    expect(wallAt([2, 0], walls)).toBeNull();
    near(wallLength(bay), L);
  });
  test('its outline is a band on both sides, and part of it too', () => {
    for (const p of wallShape(bay)) near(Math.abs(project(p, bay).d), 0.1, 0.002);
    const part = wallShape(bay, 0.2, 1, 2).map((p) => project(p, bay).t);
    near(Math.min(...part), 1); near(Math.max(...part), 2);
    expect(wallShape(walls[1]!)).toHaveLength(4);
  });
  test('sides, joining from a face and sliding by the pointer', () => {
    expect(faceSide([2, -1.1], bay)).toBe('right');
    expect(faceSide([2, -0.9], bay)).toBe('left');
    const p = endToCentre([2, -1.1], [2, -3], walls);
    near(p[1], -1);
    near(alongWallFromRay([2, -3], [2, 3], bay), L / 2);
    near(alongWallFromRay([2, -1.05], [2, -1.05], bay), L / 2);
  });
  test('what stands in it: the solid parts are the curve\'s', () => {
    const rings = solidWalls(HouseDocument.parse(HOUSE).raw(), 0), ys = rings.slice(0, -2).flat().map((q) => q[1]);
    near(Math.min(...ys), -1.1, 0.01);
  });
});
