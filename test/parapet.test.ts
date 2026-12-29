// A flat roof's parapet (#881): the outer walls carried up round the roof with a capping, in place of an overhang.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { buildRoofs, roofFaces, roofHeights } from '../src/geom/roof.ts';
import { buildFloor, floorOptions } from '../src/geom/floor.ts';
import { buildRoofsKept } from '../src/geom/kept-parts.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { cornerBoards } from '../src/geom/corner-boards.ts';
import { deckPieces, houseParapets } from '../src/geom/parapet.ts';
import { areaTotals } from '../src/geom/area-totals.ts';
import { heatLoss } from '../src/core/heatloss.ts';
import { shadowTest } from '../src/core/sun-study.ts';
import { Materials } from '../src/geom/materials.ts';
import { signedArea, type Mesh } from '../src/geom/mesh.ts';
import { sectionSvg } from '../src/export/section.ts';
import { facadeSvg } from '../src/export/facade.ts';
import { roofPlanSvg } from '../src/app/plan-roof.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/parapet/house.yaml'), 'utf8');
const ROOF = 'parapet: {height: 0.5, cap: black}';
const load = (text: string) => loadHouse(text).house;
const roofs = (h: ReturnType<typeof load>) => { const own: any[] = h.floors.map(() => ({ exterior: [] })); const r = buildRoofs(h, own as never, new Materials(h.materials)); return [...r.nodes, ...own.flatMap((o) => o.exterior)]; };
type P3 = [number, number, number];
const tris = (m: Mesh): P3[][] => [...m.groups.values()].flatMap(({ pos }) => {
  const at = (i: number) => pos.slice(i, i + 3) as P3;
  return Array.from({ length: pos.length / 9 }, (_, k) => [at(k * 9), at(k * 9 + 3), at(k * 9 + 6)]);
});
const node = (h: ReturnType<typeof load>, name: string) => roofs(h).find((n) => n.name === name)!;
const zs = (t: P3[][]) => { const z = t.flat().map((p) => p[2]); return [Math.min(...z), Math.max(...z)]; };
/** The volume inside a mesh: right only when it is closed and its faces look outwards. */
const volume = (t: P3[][]) => t.reduce((s, [a, b, c]) => s + (a![0] * (b![1] * c![2] - b![2] * c![1]) - a![1] * (b![0] * c![2] - b![2] * c![0]) + a![2] * (b![0] * c![1] - b![1] * c![0])) / 6, 0);
const BOX = TEXT.replace(/      - \{from: \[11.85, 8.85\][\s\S]*?(?=    rooms:)/, `      - {from: [11.85, 8.85], to: [0.15, 8.85], outer: true}
      - {from: [0.15, 8.85], to: [0.15, 0.15], outer: true}
`).replace(/    rooms:\n.*\n/, '');

describe('a parapet round an L-shaped house', () => {
  const h = load(TEXT);
  test('the walls go on up in the same plane, thickness and material, with every corner closed', () => {
    const t = tris(node(h, 'Facade parapet').mesh!);
    expect(zs(t).map((z) => +z.toFixed(4))).toEqual([2.5, 3.21]);
    // 0.34 thick (wall 0.3 and facade 0.04) round the L; mitred corners neither overlap nor leave a gap
    const outline: [number, number][] = [[-0.04, -0.04], [12.04, -0.04], [12.04, 9.04], [6.96, 9.04], [6.96, 5.04], [-0.04, 5.04]];
    const inner: [number, number][] = [[0.3, 0.3], [11.7, 0.3], [11.7, 8.7], [7.3, 8.7], [7.3, 4.7], [0.3, 4.7]];
    expect(volume(t)).toBeCloseTo((signedArea(outline) - signedArea(inner)) * 0.71, 4);
    for (const [x, y] of [...outline, ...inner]) expect(t.flat().some((p) => Math.abs(p[0] - x) < 1e-4 && Math.abs(p[1] - y) < 1e-4)).toBe(true);
    // the facade under it ends where it starts, in the same plane
    const mats = new Materials(h.materials), f = buildFloor(h.floors[0]!, h, mats, floorOptions(h, 0));
    const wall = f.objects.filter((n) => n.mesh).flatMap((n) => tris(n.mesh!)).filter((k) => k.every((p) => Math.abs(p[0] - 12.04) < 1e-4));
    expect(Math.max(...wall.flat().map((p) => p[2]))).toBeCloseTo(2.5, 4);
  });
  test('each wall keeps its own facade', () => {
    expect(houseParapets(h)[0]!.shape.edges.map((e) => e.runs.map((r) => r.material))).toEqual([['boards'], ['brick'], ['brick'], ['brick'], ['brick'], ['brick']]);
    const banded = load(TEXT.replace('to: [11.85, 8.85], outer: true}', 'to: [11.85, 8.85], outer: true, finish: {e: [{material: boards_black, offset: 1.85, width: 2}]}}'));
    expect(houseParapets(banded)[0]!.shape.edges[1]!.runs.map((r) => [r.a, r.b, r.material])).toEqual([[0, 2, 'brick'], [2, 4, 'boards_black'], [4, 9, 'brick']]);
  });
  test('the capping is one ring at the top, the roof lies inside, the chimney clears it', () => {
    const t = tris(node(h, 'Roof').mesh!), cap = t.filter((k) => k.every((p) => p[2] > 3.2)), deck = t.filter((k) => k.every((p) => p[2] < 2.76));
    expect(zs(cap).map((z) => +z.toFixed(4))).toEqual([3.21, 3.25]);
    const grow = (d: number): [number, number][] => [[-d, -d], [12 + d, -d], [12 + d, 9 + d], [7 - d, 9 + d], [7 - d, 5 + d], [-d, 5 + d]];
    expect(volume(cap)).toBeCloseTo((signedArea(grow(0.07)) - signedArea(grow(-0.33))) * 0.04, 4);
    const x = deck.flat().map((p) => p[0]), y = deck.flat().map((p) => p[1]);
    expect([Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)].map((v) => +v.toFixed(3))).toEqual([0.29, 11.71, 0.29, 8.71]);
    expect(zs(roofs(h).filter((n) => /chimney/i.test(n.name)).flatMap((n) => tris(n.mesh!)))[1]).toBeGreaterThan(3.5);
  });
  test('areas and heat loss are those of the same roof without an overhang; its height is the parapet\'s', () => {
    const plain = load(TEXT.replace(ROOF, 'overhang: 0, follow: true'));
    expect(areaTotals(h)).toEqual(areaTotals(plain));
    expect(heatLoss(h)).toEqual(heatLoss(plain));
    expect(roofHeights(h, h.site.roofs!)[0]!.ridge).toBeCloseTo(3.25, 6);
    expect(roofHeights(h, h.site.roofs!)[0]!.area).toBeCloseTo(roofHeights(plain, plain.site.roofs!)[0]!.area, 6);
  });
  test('section, facade and roof plan show it', () => {
    const s = sectionSvg(h, { id: 'a', name: 'A', from: [9, -2], to: [9, 11], look: 'left', depth: 50 } as never, { date: '2026-01-01' });
    const wall = s.pieces.filter((p) => p.kind === 'wall').map((p) => [p.s0, p.s1, p.z0, p.z1].map((v) => +v.toFixed(3)));
    expect(wall).toEqual([[2, 2.3, 0, 3.21], [10.7, 11, 0, 3.21]]);                         // one piece: no line where the wall ends
    const roof = s.pieces.filter((p) => p.kind === 'roof').map((p) => [p.s0, p.s1, p.z0, p.z1].map((v) => +v.toFixed(3)));
    expect(roof).toContainEqual([2.3, 10.7, 2.5, 2.75]);
    expect(roof).toContainEqual([1.97, 2.33, 3.21, 3.25]);
    expect(roof.length).toBe(3);
    expect(s.svg).toContain('top of parapet +3.25');
    expect(facadeSvg(h, 'north', { date: '2026-01-01', language: 'sv' } as never).svg).toContain('sargens överkant +3.25');
    expect(roofPlanSvg(h, h.floors[0]!)).not.toBe(roofPlanSvg(load(TEXT.replace(ROOF, 'overhang: 0, follow: true')), h.floors[0]!));
  });
  test('it shades', () => {
    const low = shadowTest(load(TEXT.replace(ROOF, 'overhang: 0, follow: true'))), high = shadowTest(h);
    const o: P3 = [3, 6, 2.5], d: P3 = [0, -0.96, 0.28];                                   // over the plain roof, into the parapet
    expect([low(o, d), high(o, d)]).toEqual([false, true]);
  });
  test('the whole house builds, with the deck on the roof', async () => {
    const r = await build(h, { readFile: async () => new Uint8Array(), now: new Date(0) });
    expect(JSON.stringify(r.building)).not.toContain('NaN');
  });
});

describe('where a parapet stands', () => {
  test('a plain box keeps its box; follow: false takes the box round an L', () => {
    expect(load(BOX).site.roofs![0]!.outline).toBeUndefined();
    expect(load(TEXT).site.roofs![0]!.outline!.points.length).toBe(6);
    expect(load(TEXT.replace(ROOF, `${ROOF}, follow: false`)).site.roofs![0]!.outline).toBeUndefined();
  });
  test('not against a wall, nor along a higher floor\'s: the roof goes up to it', () => {
    const lean = houseParapets(load(BOX.replace(ROOF, `${ROOF}, against: n`)))[0]!.shape;
    expect(lean.edges.map((e) => e.open)).toEqual([false, false, true, false]);
    expect(Math.max(...deckPieces(lean).flat().map((p) => p[1]))).toBeCloseTo(9, 6);
    // an upper floor on the west 5 m of the box
    const upper = load(BOX.replace('  - id: roof\n', `  - id: upper
    z: 2.75
    height: 2.4
    facade: brick
    walls:
      - {from: [0.15, 0.15], to: [4.85, 0.15], outer: true}
      - {from: [4.85, 0.15], to: [4.85, 8.85], outer: true}
      - {from: [4.85, 8.85], to: [0.15, 8.85], outer: true}
      - {from: [0.15, 8.85], to: [0.15, 0.15], outer: true}
  - id: roof
`).replace('type: flat,', 'type: flat, floor: ground, rect: [0, 0, 12, 9],'));
    const s = houseParapets(upper)[0]!.shape;
    expect(s.edges[3]!.open).toBe(true);
    expect(s.edges[0]!.runs.length).toBe(1);
    expect(s.edges[0]!.runs[0]!.a).toBeCloseTo(5.06, 2);                                    // ends at the upper wall's facade
    expect(s.edges[0]!.runs[0]!.b).toBe(12);
  });
  test('a curved wall\'s parapet has the wall\'s own facets', () => {
    const h = load(BOX.replace('to: [11.85, 8.85], outer: true}', 'to: [11.85, 8.85], outer: true, bulge: -1.5}'));
    const bent = (m: P3[][], z: number) => new Set(m.flat().filter((p) => p[0] > 12.05 && Math.abs(p[2] - z) < 1e-3).map((p) => p.slice(0, 2).map((v) => v.toFixed(3)).join()));
    const f = buildFloor(h.floors[0]!, h, new Materials(h.materials), floorOptions(h, 0));
    const wall = bent(f.objects.filter((n) => n.mesh).flatMap((n) => tris(n.mesh!)), 2.5), up = bent(tris(node(h, 'Facade parapet').mesh!), 2.5);
    expect(up.size).toBeGreaterThan(4);
    const far = (p: string) => { const [x, y] = p.split(',').map(Number); return Math.min(...[...wall].map((q) => { const [u, v] = q.split(',').map(Number); return Math.hypot(x! - u!, y! - v!); })); };
    expect(Math.max(...[...up].map(far))).toBeLessThan(0.002);
  });
  test('corner boards go on up to the capping', () => {
    const h = load(TEXT.replace('outer: true, facade: boards,', 'outer: true, facade: boards, corner_boards: {material: white, width: 0.12},'));
    expect(Math.max(...cornerBoards(h, 0, 2.5).flatMap((b) => b.top))).toBeCloseTo(3.21, 6);
  });
  test('a kept build is the same as a new one, also after a wall under it changes', () => {
    const keep = new BuildKeep(), out = (h: ReturnType<typeof load>, k?: BuildKeep) => {
      const own: any[] = h.floors.map((f) => ({ key: f.id, exterior: [] })), r = buildRoofsKept(h, own as never, new Materials(h.materials), k);
      return JSON.stringify([...r.nodes, ...own.flatMap((o) => o.exterior)].map((n) => [n.name, n.mesh && tris(n.mesh), n.mesh && [...n.mesh.groups.values()].map((g: any) => g.material?.name)]));
    };
    out(h0, keep);
    for (const text of [TEXT, TEXT.replace('facade: boards', 'facade: boards_black'), TEXT.replace('facade: brick', 'facade: render')]) expect(out(load(text), keep)).toBe(out(load(text)));
  });
  const h0 = load(TEXT);
});

describe('what may be written', () => {
  test('true, a height or {height, cap}; the overhang waits', () => {
    const of = (s: string) => load(BOX.replace(ROOF, s)).site.roofs![0]!;
    expect(of('parapet: true, overhang: 0.6')).toMatchObject({ parapet: { height: 0.4, cap: 'roof_metal' }, overhang: 0 });
    expect(of('parapet: 0.9').parapet).toEqual({ height: 0.9, cap: 'roof_metal' });
    expect(of('parapet: false, overhang: 0.6')).toMatchObject({ overhang: 0.6 });
    expect(() => load(TEXT.replace('type: flat', 'type: hip'))).toThrow('only a flat roof has a parapet');
    expect(() => of('parapet: 5')).toThrow();
  });
  test('roof.set: merges, takes away, refuses an overhang, and is one step back', () => {
    const d = HouseDocument.parse(BOX.replace(ROOF, 'overhang: 0.6')), first = d.toString();
    const set = (f: object) => applyCommands(d, [{ op: 'roof.set', roof: 'Main', ...f }] as never);
    const raw = () => (d.raw() as any).floors.at(-1).roofs[0];
    set({ parapet: true });
    expect(raw().parapet).toBe(true);
    set({ parapet: { cap: 'black' } });
    set({ parapet: 0.7 });
    expect(raw()).toMatchObject({ overhang: 0.6, parapet: { height: 0.7, cap: 'black' } });
    expect(() => set({ overhang: 0.3 })).toThrow('no overhang');
    expect(() => set({ parapet: 9 })).toThrow('0.1 to 3 m');
    expect(() => set({ parapet: { colour: 'red' } })).toThrow('height and cap');
    set({ parapet: null });
    expect(d.toString()).toBe(first);
    set({ parapet: 0.5 });
    set({ type: 'hip', pitch: 20 });
    expect(raw().parapet).toBeUndefined();
    expect(() => set({ parapet: true })).toThrow('only a flat roof');
  });
  test('faces for areas stay the roof\'s own', () => expect(new Set(roofFaces(load(TEXT)).map((f) => f.parapet))).toEqual(new Set([true])));
});
