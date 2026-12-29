// A room's ceiling with a material of its own (#892): seen from below only, flat or along the roof, counted in the lists.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { applyVisibility } from '../src/app/viewport.ts';
import { applyCommands } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { quantities } from '../src/core/quantities.ts';
import { finishesSchedule, roomsSchedule } from '../src/core/schedules.ts';
import { ceilingArea } from '../src/core/ceiling-area.ts';
import { mergeRooms, splitRoom } from '../src/core/room-repair.ts';
import { facadeBuildings, facadeShell } from '../src/export/facade-model.ts';
import { writeGlb } from '../src/export/glb.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { gather } from '../src/photo/scene.ts';

const TWO = `format: 1
house: Two floors
floors:
  - id: ground
    z: 0
    height: 2.5
    walls: &w
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 6, 4]]}   # keep me
  - id: upper
    z: 2.8
    height: 2.4
    walls: *w
    voids: [{rect: [1, 1, 2, 3], kind: void}]
    rooms: [{key: up, rects: [[0, 0, 6, 4]]}]
`;
const fixture = (name: string) => HouseDocument.parse(readFileSync(`test/fixtures/model/${name}.yaml`, 'utf8'));
const made = async (d: HouseDocument) => (await build(d.house(), { lenient: true, now: new Date(0), readFile: async () => { throw new Error('no files'); } })).nodes;
type Seen = { n: SceneNode; ext: boolean; z: number };
const all = (list: readonly SceneNode[], ext = false, z = 0): Seen[] => list.flatMap((n) => {
  const e = ext || n.extras?.exterior !== undefined, h = z + (n.loc?.[2] ?? 0);
  return [{ n, ext: e, z: h }, ...all(n.children ?? [], e, h)];
});
const finished = (list: readonly SceneNode[]) => all(list).filter((x) => x.n.extras?.finish && x.n.extras.role === 'ceiling');
/** Its triangles in house metres: corners and normals. */
function faces({ n, z }: Seen) {
  const a = ((n.rot ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), out: { p: number[][]; nz: number; area: number }[] = [];
  for (const g of n.mesh!.groups.values()) for (let i = 0; i + 8 < g.pos.length; i += 9) {
    const p = [0, 3, 6].map((k) => { const [x, y, h] = g.pos.slice(i + k, i + k + 3) as [number, number, number]; return [x * c - y * s, x * s + y * c, h + z]; });
    const [u, v] = [1, 2].map((k) => p[k]!.map((q, j) => q - p[0]![j]!)) as [number[], number[]];
    out.push({ p, nz: g.nrm[i + 2]!, area: Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2 });
  }
  return out;
}
const sum = (f: { area: number }[]) => f.reduce((s, x) => s + x.area, 0);

test('a flat ceiling: under the floor above, open at its void, from below only, boards along the long side', async () => {
  const d = HouseDocument.parse(TWO), plain = await made(d);
  expect(finished(plain)).toEqual([]);
  d.set(['floors', 0, 'rooms', 0, 'ceiling'], 'boards');
  expect(d.toString()).toContain('# keep me');
  const nodes = await made(d), [one, ...more] = finished(nodes);
  expect(more).toEqual([]);
  expect(one!.ext).toBe(true);                             // with the outside parts: no floor view shows those
  const f = faces(one!), z = f[0]!.p[0]![2]!;
  expect(z).toBeLessThan(2.5); expect(z).toBeGreaterThan(2.45);
  expect(f.every((t) => t.nz < -0.99 && t.p.every((p) => Math.abs(p[2]! - z) < 1e-6))).toBe(true);
  expect(sum(f)).toBeCloseTo(6 * 4 - 2, 3);
  expect(f.some((t) => { const [x, y] = [0, 1].map((k) => t.p.reduce((s, p) => s + p[k]!, 0) / 3) as [number, number]; return x > 1 && x < 2 && y > 1 && y < 3; })).toBe(false);
  expect(one!.n.rot).toBe(90);                             // wall boards run along the node's y: along x here
  const glb = new TextDecoder().decode(writeGlb(nodes)), json = JSON.parse(glb.slice(20, glb.lastIndexOf('}') + 1).split('\0')[0]!.replace(/[^}\]]*$/, ''));
  expect(json.materials.filter((m: any) => !m.doubleSided).length).toBe(1);
});

test('planks of a floor pattern lie along the long side too, and a plain colour is not turned', async () => {
  const d = HouseDocument.parse(TWO);
  for (const [m, rot] of [['wood_floor', 0], ['#aabbcc', 0]] as const) { d.set(['floors', 0, 'rooms', 0, 'ceiling'], m); expect(finished(await made(d))[0]!.n.rot ?? 0).toBe(rot); }
  d.set(['floors', 0, 'rooms', 0, 'rects'], [[0, 0, 2, 4]]); d.set(['floors', 0, 'rooms', 0, 'ceiling'], 'wood_floor');
  expect(finished(await made(d))[0]!.n.rot).toBe(90);
});

test('under a roof: along the slope, cut out at roof windows, boards up the slope', async () => {
  const d = fixture('roof-windows');
  d.set(['floors', 1, 'rooms', 0, 'ceiling'], 'boards');
  const nodes = await made(d), [one] = finished(nodes), f = faces(one!), h = d.house(), attic = h.floors[1]!;
  expect(one!.ext).toBe(false); expect(one!.n.extras!.upper).toBeDefined();
  expect(f.every((t) => t.nz < 0)).toBe(true);
  expect(one!.n.rot ?? 0).toBe(0);                          // the ridge runs along x: up the slope is y
  const flat = f.filter((t) => t.nz < -0.99), slope = f.filter((t) => t.nz > -0.9);
  expect(sum(flat)).toBeGreaterThan(1); expect(sum(slope)).toBeGreaterThan(30);
  const plain = all(nodes).find((x) => x.n.name.startsWith('Ceiling') && !x.n.extras?.finish && x.n.extras?.role === 'ceiling')!;
  const top = (list: ReturnType<typeof faces>) => Math.max(...list.filter((t) => t.nz < -0.99).flatMap((t) => t.p.map((p) => p[2]!)));
  expect(top(faces(plain)) - top(f)).toBeCloseTo(0.01, 4);
  // the list's area is that of the drawn ceiling inside the walls, slopes and all
  const area = ceilingArea(h, attic, attic.rooms[0]!), floor = 12 * 8;
  expect(area).toBeGreaterThan(floor * 0.98); expect(area).toBeLessThan(sum(f));
});

test("a dormer's ceiling is one with the room's; its step is not a slope to follow", async () => {
  const d = fixture('dormer-front');
  d.set(['floors', 0, 'rooms', 0, 'ceiling'], 'panel_white');
  const f = faces(finished(await made(d))[0]!);
  expect(f.every((t) => t.nz <= 1e-6)).toBe(true);
  const h = d.house(), area = ceilingArea(h, h.floors[0]!, h.floors[0]!.rooms[0]!);
  expect(area).toBeGreaterThan(9.5 * 7.5); expect(area).toBeLessThan((9.5 * 7.5) / Math.cos((38 * Math.PI) / 180));
});

test('the editor shows it in no view, whatever is hidden', async () => {
  for (const [d, fi] of [[HouseDocument.parse(TWO), 0], [fixture('roof-windows'), 1]] as const) {
    d.set(['floors', fi, 'rooms', 0, 'ceiling'], 'panel_white');
    const h = d.house(), shim = (n: SceneNode): any => ({ userData: { ...(n.extras ?? {}) }, visible: true, scale: { z: 1 }, children: (n.children ?? []).map(shim) });
    const nodes = await made(d);
    for (const outside of [false, true]) for (const wholeOwn of [false, true]) {
      const model = { children: nodes.map(shim) };
      applyVisibility(model as any, { floors: h.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height, building: null })) as any, floor: fi, outside, isolated: false, wholeOwn, hidden: new Set() } as any);
      const shown = (o: any, up = true): any[] => (up && o.visible ? [o, ...o.children.flatMap((c: any) => shown(c))] : []);
      expect(model.children.flatMap((o) => shown(o)).filter((o) => o.userData.finish && o.userData.role === 'ceiling')).toEqual([]);
    }
  }
});

test('rendered pictures lay the boards as the views do', async () => {
  const d = HouseDocument.parse(TWO);
  d.set(['floors', 0, 'rooms', 0, 'ceiling'], 'boards');
  const p = gather(await made(d)).pieces.find((x) => x.material.oneSided)!;
  expect(p.turn).toBeCloseTo(Math.PI / 2, 6); expect(p.upSlope).toBeUndefined();
  const a = fixture('roof-windows');
  a.set(['floors', 1, 'rooms', 0, 'ceiling'], 'wood_floor');
  expect(gather(await made(a)).pieces.find((x) => x.material.oneSided)!.upSlope).toBe(true);
});

test('quantities, prices and schedules count it by material; plain ceilings stay one line', () => {
  const d = HouseDocument.parse(TWO + 'prices:\n  ceiling: {price: 10}\n  materials: {boards: {price: 100}}\n');
  const lines = () => quantities(d.raw(), d.house()).rooms.flatMap((r) => r.lines.filter((l) => l.kind === 'ceiling').map((l) => [l.ref, l.measure, l.cost]));
  const [ground, upper] = lines() as [[string, number, number], [string, number, number]];
  expect(ground[0]).toBe('ceiling'); expect(upper[1] - ground[1]).toBeCloseTo(2, 2);        // the void
  const before = [roomsSchedule(d.raw(), d.house()).columns.length, finishesSchedule(d.raw(), d.house()).columns.length];
  d.set(['floors', 0, 'rooms', 0, 'ceiling'], 'boards');
  const [own] = lines() as [[string, number, number]];
  expect(own[0]).toBe('boards'); expect(own[2]).toBeCloseTo(ground[1] * 100, 0);
  const rooms = roomsSchedule(d.raw(), d.house()), fin = finishesSchedule(d.raw(), d.house());
  expect([rooms.columns.length, fin.columns.length]).toEqual([before[0]! + 1, before[1]! + 1]);
  expect(rooms.rows.map((r) => r.at(-1)!.v)).toEqual(['boards', '—']);
  expect(fin.rows.find((r) => String(r[0]!.v).includes('boards'))!.at(-1)!.v).toBeCloseTo(ground[1], 2);
});

test('commands: add, set, replace and clear; a wrong value is refused', () => {
  const d = HouseDocument.parse(TWO), room = () => (d.raw() as any).floors[0].rooms[0];
  applyCommands(d, [{ op: 'room.set', room: 'living', ceiling: 'panel_white' }]);
  expect(room().ceiling).toBe('panel_white');
  applyCommands(d, [{ op: 'material.replace', from: 'panel_white', to: 'boards', surfaces: 'ceilings' }] as any);
  expect(room().ceiling).toBe('boards'); expect(room().floor).toBeUndefined();
  applyCommands(d, [{ op: 'room.set', room: 'living', ceiling: null }]);
  expect('ceiling' in room()).toBe(false);
  expect(() => applyCommands(d, [{ op: 'room.set', room: 'living', ceiling: 3 } as any])).toThrow();
  expect(() => { const e = HouseDocument.parse(TWO); e.set(['floors', 0, 'rooms', 0, 'ceiling'], { knee: 1 }); e.house(); }).toThrow();
});

test('with `counts_as` (#882) beside it, both survive set, split and merge', () => {
  const d = HouseDocument.parse(TWO), rooms = () => (d.raw() as any).floors[0].rooms as any[], both = { ceiling: 'boards', counts_as: 'secondary' };
  applyCommands(d, [{ op: 'room.set', room: 'living', ceiling: 'boards', counts_as: 'secondary' }]);
  expect(rooms()[0]).toMatchObject(both); expect(d.house().floors[0]!.rooms[0]).toMatchObject(both);
  splitRoom(d, { fi: 0, ri: 0, key: 'living' }, [[[0, 0], [3, 0], [3, 4], [0, 4]], [[3, 0], [6, 0], [6, 4], [3, 4]]]);
  expect(rooms().length).toBe(2);
  for (const r of rooms()) expect(r).toMatchObject(both);
  mergeRooms(d, 0, rooms().map((r) => r.key), [[0, 0], [6, 0], [6, 4], [0, 4]]);
  expect(rooms().length).toBe(1); expect(rooms()[0]).toMatchObject(both);
  applyCommands(d, [{ op: 'room.set', room: 'living', counts_as: null }]);
  expect(rooms()[0].ceiling).toBe('boards'); expect('counts_as' in rooms()[0]).toBe(false);
});

test('façade drawings are the same with and without it, flat and sloping', () => {
  for (const [make, fi] of [[() => HouseDocument.parse(TWO), 0], [() => fixture('roof-windows'), 1], [() => fixture('roof-windows'), 0]] as const) {
    const a = make(), b = make();
    b.set(['floors', fi, 'rooms', 0, 'ceiling'], 'boards');
    for (const n of facadeBuildings(a.house())) {
      const [x, y] = [facadeShell(a.house(), n), facadeShell(b.house(), n)];
      expect(x.triangles.length).toBeGreaterThan(0);
      expect(y.triangles).toEqual(x.triangles); expect(y.parts).toEqual(x.parts);
    }
  }
});

test('the opening over a spiral stair, round or square: neither drawn nor counted, by its own shape', () => {
  const at = (shape: string, room: string) => HouseDocument.parse(TWO.replace("    voids: [{rect: [1, 1, 2, 3], kind: void}]\n", '')
    .replace('{key: living, name: Living, rects: [[0, 0, 6, 4]]}', `{key: living, name: Living, ${room}, ceiling: boards}`)
    .replace('  - id: upper', `    stairs: [{rect: [2, 1, 4, 3], up: n, shape: spiral, turn: left, degrees: 270, well_shape: ${shape}}]\n  - id: upper`));
  const cross = (p: number[][], i: number, x: number, y: number) => { const [a, b] = [p[i]!, p[(i + 1) % 3]!]; return (b[0]! - a[0]!) * (y - a[1]!) - (b[1]! - a[1]!) * (x - a[0]!); };
  return Promise.all(['rects: [[0, 0, 6, 4]]', 'points: [[0, 0], [6, 0], [6, 4], [0, 4]]'].flatMap((room) => ['round', 'square'].map(async (shape) => {
    const d = at(shape, room), h = d.house(), [well] = h.floors[1]!.wells!;
    expect(well!.polys!.length).toBeGreaterThan(0);
    const ring = (q: number[][]) => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % q.length]!; return s + a[0]! * b[1]! - b[0]! * a[1]!; }, 0)) / 2;
    const open = well!.polys!.reduce((s, q) => s + ring(q), 0), box = well!.rects[0]!, f = faces(finished(await made(d))[0]!);
    expect(open).toBeLessThan((box[2]! - box[0]!) * (box[3]! - box[1]!) - 0.05);
    expect(f.every((t) => t.nz < -0.99)).toBe(true);
    expect(sum(f)).toBeCloseTo(24 - open, 2);
    const over = (x: number, y: number) => f.some((t) => { const c = [0, 1, 2].map((i) => cross(t.p, i, x, y)); return c.every((v) => v > 1e-9) || c.every((v) => v < -1e-9); });
    for (const q of well!.polys!) expect(over(q.reduce((s, p) => s + p[0]!, 0) / q.length, q.reduce((s, p) => s + p[1]!, 0) / q.length)).toBe(false);
    expect(over(2.031, 1.037)).toBe(shape === 'round');                 // the corner of the box: open only when square
    const plain = at(shape, room); plain.remove(['floors', 0, 'stairs']); const g = plain.house();
    expect(ceilingArea(g, g.floors[0]!, g.floors[0]!.rooms[0]!) - ceilingArea(h, h.floors[0]!, h.floors[0]!.rooms[0]!)).toBeCloseTo(open, 2);
  })));
});
