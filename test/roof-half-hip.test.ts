// Half-hipped roofs (halvvalmat tak, #886): the long slopes cut along the hips, the hips down to a level eave across
// each gable, the gable wall under them, an attic's ceiling, dormers and roof windows clear of the hips, the editor's
// commands and wireframe, and what it refuses.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { roofInfo } from '../src/core/ops/roof.ts';
import { buildRoofs, roofFaces } from '../src/geom/roof.ts';
import { ceilingOf } from '../src/geom/site.ts';
import { Materials } from '../src/geom/materials.ts';
import { roofWire } from '../src/app/tool-roof.ts';
import { sectionSvg } from '../src/export/section.ts';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);
// a house 10 m along x and 6 m deep (y): the ridge runs along x, 3 m from each eave wall
const house = (roof: string, attic = '') => `house: H
site: {grade: 0}
defaults: {outer_wall: 0.3}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0.15, 0.15], to: [9.85, 0.15], outer: true}
      - {from: [9.85, 0.15], to: [9.85, 5.85], outer: true}
      - {from: [9.85, 5.85], to: [0.15, 5.85], outer: true}
      - {from: [0.15, 5.85], to: [0.15, 0.15], outer: true}
${attic}  - id: roof
    kind: roof
    roofs:
      - ${roof}
`;
const ATTIC = `  - id: a
    z: 2.7
    height: 2.4
    ceiling: {knee: 0.6}
    walls:
      - {from: [0.15, 0.15], to: [9.85, 0.15], outer: true}
      - {from: [9.85, 0.15], to: [9.85, 5.85], outer: true}
      - {from: [9.85, 5.85], to: [0.15, 5.85], outer: true}
      - {from: [0.15, 5.85], to: [0.15, 0.15], outer: true}
`;
const MAIN = '{name: Main, type: half-hip, ridge: x, pitch: 40, hip_drop: 1, overhang: 0.3}';
const load = (text: string) => loadHouse(text, {}).house;
const build = (text: string) => { const h = load(text); return buildRoofs(h, [], new Materials(h.materials)).nodes; };
const verts = (text: string, name: string) => {
  const n = build(text).find((k) => k.name === name)!;
  const out: [number, number, number][] = [];
  for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
  return out;
};
const zAt = (p: { a: number; b: number; c: number }, x: number, y: number) => p.a * x + p.b * y + p.c;

describe('a half-hipped roof', () => {
  const s = tan(40), ridge = 2.5 + 3 * s, zh = ridge - 1, run = 1 / s;

  test('two long slopes and a hip at each end, meeting along the hips', () => {
    const faces = roofFaces(load(house(MAIN)));
    expect(faces.length).toBe(4);
    const hips = faces.filter((f) => Math.abs(f.plane.a) > 1e-9);
    expect(hips.length).toBe(2);
    // a hip's underside is at the hips' eaves on the gable wall line, and at the ridge where the ridge starts
    const w = hips.find((f) => f.plane.a > 0)!;
    expect(zAt(w.plane, 0, 3)).toBeCloseTo(zh, 6);
    expect(zAt(w.plane, run, 3)).toBeCloseTo(ridge, 6);
    // the long slopes rise from the eaves to the ridge; the ridge is shortened by the hips
    const south = faces.find((f) => f.plane.b > 0)!;
    expect(zAt(south.plane, 5, 0)).toBeCloseTo(2.5, 6);
    expect(zAt(south.plane, 5, 3)).toBeCloseTo(ridge, 6);
    const top = south.poly.filter(([, y]) => Math.abs(y - 3) < 1e-9).map(([x]) => x).sort((a, b) => a - b);
    expect(top[0]).toBeCloseTo(run, 6);
    expect(top[1]).toBeCloseTo(10 - run, 6);
    // along a hip line the two faces are at one height
    const k = (zh - 2.5) / s;
    for (const t of [0.2, 0.5, 0.8]) {
      const x = t * run, y = k + x;
      expect(zAt(south.plane, x, y)).toBeCloseTo(zAt(w.plane, x, y), 6);
    }
  });

  test('the gable wall stops under the hip; the hip has its eave with a gutter', () => {
    const g = verts(house(MAIN), 'Facade gable');
    expect(Math.max(...g.map((p) => p[2]))).toBeCloseTo(zh, 6);
    const k = (zh - 2.5) / s;
    expect(g.some(([, y, z]) => Math.abs(y - k) < 1e-6 && Math.abs(z - zh) < 1e-6)).toBe(true);
    // the roof's mesh reaches out over the gable wall to the hip's eave, below the hips' eaves at the wall line
    const r = verts(house(MAIN), 'Roof');
    expect(Math.min(...r.map((p) => p[0]))).toBeLessThan(-0.29);
    expect(r.some(([x, , z]) => x < -0.3 && z < zh - 0.3 * s + 0.01 && z > zh - 0.3 * s - 0.2)).toBe(true);
  });

  test('a default hip comes a third of the way down; the roof info and wireframe agree', () => {
    const h = load(house('{name: Main, type: half-hip, ridge: x}'));
    expect(h.site.roofs[0].pitch).toBe(35);
    const info = roofInfo(h, 0)!;
    expect(info.ridgeHeight).toBeCloseTo(2.5 + 3 * tan(35), 6);
    const faces = roofFaces(h), w = faces.find((f) => f.plane.a > 1e-9)!;
    expect(zAt(w.plane, 0, 3)).toBeCloseTo(2.5 + 2 * tan(35), 6);
    const wire = roofWire(h.site.roofs[0], info, 0);
    const zs = wire.flat().map((p) => p[2]);
    expect(Math.max(...zs)).toBeCloseTo(info.ridgeHeight, 6);
    expect(zs.some((z) => Math.abs(z - (2.5 + 2 * tan(35) - 0.4 * tan(35))) < 1e-6)).toBe(true);   // the hips' eaves
  });

  test('an attic under it: the ceiling slopes under the hips too', () => {
    const h = load(house('{name: Main, type: half-hip, ridge: x, pitch: 40, hip_drop: 1.5, floor: a}', ATTIC));
    const c = ceilingOf(h.floors.find((f) => f.id === 'a')!, h)!;
    expect(c.ceil(5, 0)).toBeCloseTo(0.6, 6);
    expect(c.ceil(5, 3)).toBeCloseTo(2.4, 6);
    const k = (3 * s - 1.5) / s;                                    // where the slope reaches the hips' eaves
    expect(c.ceil(0, 3)).toBeCloseTo(Math.min(2.4, 0.6 + k * s), 6);  // at the gable wall, under the hip
    expect(c.ceil(0, 3)).toBeLessThan(2.4);
    expect(c.kinks[0].length).toBe(2);
  });

  test('dormers and roof windows go on the long slopes, clear of the hips', () => {
    const ok = '{name: Main, type: half-hip, ridge: x, pitch: 40, dormers: [{type: gable, side: s, at: 5, width: 1.6}], windows: [{side: n, at: 5, up: 1, width: 0.8, height: 1.2}]}';
    const nodes = build(house(ok));
    expect(nodes.some((n) => n.name === 'Roof dormer 1')).toBe(true);
    expect(nodes.some((n) => n.name === 'Roof window 1')).toBe(true);
    expect(() => build(house('{name: Main, type: half-hip, ridge: x, pitch: 40, hip_drop: 2.2, dormers: [{type: gable, side: s, at: 1.2, width: 1.6}]}'))).toThrow('into the hip');
    expect(() => build(house('{name: Main, type: half-hip, ridge: x, pitch: 40, hip_drop: 2.2, windows: [{side: n, at: 0.8, up: 1.5, width: 0.8, height: 1.2}]}'))).toThrow('clear of the hips');
  });

  test('the section cuts through the hip', () => {
    const h = load(house(MAIN));
    const d = sectionSvg(h, { from: [0.5, -1], to: [0.5, 7], look: 'left', id: 'a' } as any);
    const roofs = d.pieces.filter((p) => p.kind === 'roof');
    expect(roofs.length).toBeGreaterThan(0);
    // near the gable wall the cut passes under the hip, lower than the ridge
    expect(Math.max(...roofs.map((p) => p.z1))).toBeLessThan(ridge);
  });

  test('another roof can run into it; an end against a wall has no hip', () => {
    const wing = '{name: Wing, type: gable, ridge: y, rect: [4, -4, 6, 0.15], pitch: 30, joins: Main}';
    expect(() => build(house(`${MAIN}\n      - ${wing}`))).not.toThrow();
    const faces = roofFaces(load(house('{name: Main, type: half-hip, ridge: x, pitch: 40, against: [e]}')));
    expect(faces.filter((f) => Math.abs(f.plane.a) > 1e-9).length).toBe(1);
  });

  test('the file refuses what a half-hip cannot be', () => {
    expect(() => load(house('{name: Main, type: gable, hip_drop: 1}'))).toThrow('only a half-hipped roof');
    expect(() => load(house('{name: Main, type: half-hip, hip_drop: 0}'))).toThrow('above 0');
    expect(() => load(house('{name: Main, type: half-hip, joins: Other}'))).toThrow('cannot run into another roof yet');
    expect(() => build(house('{name: Main, type: half-hip, ridge: x, hip_drop: 3}'))).toThrow('hips come down to the eaves');
    expect(() => build(house('{name: Main, type: half-hip, ridge: x, pitch: 40, hip_drop: 2.4, rect: [0, 0, 3, 6]}'))).toThrow('meet');
    expect(() => build(house('{name: Main, type: half-hip, ridge: x, dormers: [{type: gable, side: w, at: 3, width: 1}]}'))).toThrow();
  });

  test('roof.set makes and changes one; another type drops hip_drop', () => {
    const d = HouseDocument.parse(house('{name: Main, type: gable, ridge: x, pitch: 35}'));
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'half-hip', hip_drop: 1.2 }] as any);
    let r = d.house().site.roofs[0];
    expect([r.type, r.hip_drop]).toEqual(['half-hip', 1.2]);
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'gable' }] as any);
    r = d.house().site.roofs[0];
    expect(r.type).toBe('gable');
    expect(r.hip_drop).toBeUndefined();
    expect(() => applyCommands(d, [{ op: 'roof.set', roof: 'Main', hip_drop: 1 }] as any)).toThrow('only a half-hipped roof');
  });
});
