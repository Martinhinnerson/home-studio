// A gable roof with its ridge off centre, or unlike pitches (#887): the slopes' planes, the eaves at their own
// heights, the wall under the higher eaves, an attic's knee walls and ceiling, dormers and roof windows on either
// slope, the editor's commands and what it refuses.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { roofInfo } from '../src/core/ops/roof.ts';
import { buildRoofs, roofFaces } from '../src/geom/roof.ts';
import { ceilingOf } from '../src/geom/site.ts';
import { dormerFrame, slopeOf } from '../src/geom/dormer.ts';
import { Materials } from '../src/geom/materials.ts';
import { roofWire } from '../src/app/tool-roof.ts';
import { topAt } from '../src/geom/roof-faces.ts';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);
// a house 10 m along x and 6 m deep (y): the ridge runs along x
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
const OFF = '{name: Main, type: gable, ridge: x, pitch: 40, ridge_offset: 1, overhang: 0.3}';
const TWO = '{name: Main, type: gable, ridge: x, pitch: 45, other_pitch: 25, overhang: 0.3}';
const load = (text: string) => loadHouse(text, {}).house;
const build = (text: string) => { const h = load(text); return buildRoofs(h, [], new Materials(h.materials)).nodes; };
const zAt = (p: { a: number; b: number; c: number }, x: number, y: number) => p.a * x + p.b * y + p.c;
const under = (faces: ReturnType<typeof roofFaces>, x: number, y: number) =>
  Math.min(...faces.filter((f) => { const ys = f.poly.map((p) => p[1]); return y >= Math.min(...ys) - 1e-9 && y <= Math.max(...ys) + 1e-9; }).map((f) => zAt(f.plane, x, y)));

describe('a gable roof with its ridge off centre', () => {
  const s = tan(40), ridge = 2.5 + 4 * s;      // the ridge 4 m from the south wall, 2 m from the north one

  test('the long slope keeps the eaves; the short one\'s stand higher', () => {
    const faces = roofFaces(load(house(OFF)));
    expect(under(faces, 5, 0)).toBeCloseTo(2.5, 6);
    expect(under(faces, 5, 4)).toBeCloseTo(ridge, 6);
    expect(under(faces, 5, 6)).toBeCloseTo(ridge - 2 * s, 6);       // the north eaves, 2 m below the ridge
    expect(roofInfo(load(house(OFF)), 0)!.ridgeHeight).toBeCloseTo(ridge, 6);
  });

  test('a wall is carried up under the higher eaves, the gable reaches the ridge, the gutters sit at each side\'s eaves', () => {
    const nodes = build(house(OFF));
    const g = nodes.find((n) => n.name === 'Facade gable')!;
    const pts: [number, number, number][] = [];
    for (const grp of g.mesh!.groups.values()) for (let i = 0; i < grp.pos.length; i += 3) pts.push([grp.pos[i], grp.pos[i + 1], grp.pos[i + 2]]);
    expect(Math.max(...pts.map((p) => p[2]))).toBeCloseTo(ridge, 6);
    expect(pts.some(([, y, z]) => Math.abs(y - 5.7) < 1e-6 && Math.abs(z - (ridge - 1.7 * s)) < 1e-6)).toBe(true);   // the band along the north wall
    const roof = nodes.find((n) => n.name === 'Roof')!, rp: number[] = [];
    for (const grp of roof.mesh!.groups.values()) for (let i = 2; i < grp.pos.length; i += 3) rp.push(grp.pos[i]);
    expect(Math.min(...rp)).toBeLessThan(2.5 - 0.3 * s);            // the south gutter, under the lower eaves
  });

  test('the covering\'s top runs on over the ridge without a step', () => {
    const faces = roofFaces(load(house(TWO)));
    const top = (y: number) => {
      const f = faces.find((k) => { const ys = k.poly.map((p) => p[1]); return y >= Math.min(...ys) - 1e-9 && y <= Math.max(...ys) + 1e-9; })!;
      return topAt(f, 5, y);
    };
    const ys = [...new Set(faces.flatMap((f) => f.poly.map((p) => p[1])))].filter((y) => y > -0.29 && y < 6.29);
    for (const y of ys) expect(Math.abs(top(y - 1e-6) - top(y + 1e-6))).toBeLessThan(1e-4);
  });

  test('an attic under it: the knee wall is higher under the higher eaves, the ceiling follows each slope', () => {
    const h = load(house('{name: Main, type: gable, ridge: x, pitch: 40, ridge_offset: 1, floor: a}', ATTIC));
    const c = ceilingOf(h.floors.find((f) => f.id === 'a')!, h)!;
    expect(c.ceil(5, 0)).toBeCloseTo(0.6, 6);
    expect(c.ceil(5, 6)).toBeCloseTo(Math.min(2.4, 0.6 + 2 * s), 6);
    expect(c.ceil(5, 0.5)).toBeCloseTo(0.6 + 0.5 * s, 6);
    expect(c.ceil(5, 4)).toBeCloseTo(2.4, 6);
  });

  test('dormers and roof windows sit on their own slope, at its eaves and pitch', () => {
    const h = load(house(`{name: Main, type: gable, ridge: x, pitch: 45, other_pitch: 25, overhang: 0.3, windows: [{side: n, at: 5, up: 0.5, width: 0.8, height: 1.2}], dormers: [{type: shed, side: n, at: 2.5, width: 1.4, pitch: 5, eave: 3.6}]}`));
    const nodes = buildRoofs(h, [], new Materials(h.materials)).nodes;
    expect(nodes.some((n) => n.name === 'Roof window 1')).toBe(true);
    expect(nodes.some((n) => n.name === 'Roof dormer 1')).toBe(true);
    const roof = h.site.roofs[0], rect = [0, 0, 10, 6] as [number, number, number, number];
    const sl = slopeOf(roof, 'x', rect, 'n');
    expect(sl.pitch).toBe(25);
    const r0 = (6 * tan(25)) / (tan(45) + tan(25));
    expect(sl.span).toBeCloseTo(6 - r0, 6);
    expect(sl.lift).toBeCloseTo(0, 6);                               // eaves level when no offset
    const f = dormerFrame(roof.dormers![0], roof, rect, 2.5, 'x', null, 0.12);
    expect(f.slope).toBeCloseTo(tan(25), 6);
    expect(f.zb).toBeCloseTo(2.5 + roof.dormers![0].setback * tan(25), 6);
  });

  test('the wireframe draws each eave at its height', () => {
    const h = load(house(OFF)), info = roofInfo(h, 0)!;
    const zs = roofWire(h.site.roofs[0], info, 0).flat().map((p) => p[2]);
    expect(zs.some((z) => Math.abs(z - (2.5 - 0.3 * s)) < 1e-6)).toBe(true);
    expect(zs.some((z) => Math.abs(z - (ridge - 2.3 * s)) < 1e-6)).toBe(true);
    expect(Math.max(...zs)).toBeCloseTo(ridge, 6);
  });

  test('a plain gable is built as before', () => {
    const a = JSON.stringify(build(house('{name: Main, type: gable, ridge: x, pitch: 40}')).map((n) => [n.name, n.mesh?.triangles()]));
    expect(a).toContain('Roof');
    expect(roofFaces(load(house('{name: Main, type: gable, ridge: x, pitch: 40}'))).length).toBe(2);
  });

  test('the file and the commands refuse what it cannot be', () => {
    expect(() => load(house('{name: Main, type: hip, ridge_offset: 1}'))).toThrow('only a gable roof');
    expect(() => load(house('{name: Main, type: shed, other_pitch: 20}'))).toThrow('only a gable roof');
    expect(() => load(house('{name: Main, type: gable, other_pitch: 85}'))).toThrow('under 80');
    expect(() => build(house('{name: Main, type: gable, ridge: x, ridge_offset: 3.5}'))).toThrow('outside the walls');
    const d = HouseDocument.parse(house('{name: Main, type: gable, ridge: x, pitch: 35}'));
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', ridge_offset: -0.8, other_pitch: 30 }] as any);
    let r = d.house().site.roofs[0];
    expect([r.ridge_offset, r.other_pitch]).toEqual([-0.8, 30]);
    expect(() => applyCommands(d, [{ op: 'roof.set', roof: 'Main', ridge_height: 5 }] as any)).toThrow('pitch per side');
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'hip' }] as any);
    r = d.house().site.roofs[0];
    expect(r.ridge_offset).toBeUndefined();
    expect(r.other_pitch).toBeUndefined();
    expect(() => applyCommands(d, [{ op: 'roof.set', roof: 'Main', ridge_offset: 1 }] as any)).toThrow('only a gable roof');
  });

  test('ridge_height on one with only its ridge off centre sets the pitch from the longer slope', () => {
    const d = HouseDocument.parse(house(OFF));
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', ridge_height: 5 }] as any);
    expect(roofInfo(d.house(), 0)!.ridgeHeight).toBeCloseTo(5, 2);
  });
});

describe('the editor on a gable with its ridge off centre (#887)', () => {
  test('the pitch handle sits on the ridge, the arrows fall from it, a window\'s handle on its own slope', async () => {
    const { roofGrips } = await import('../src/app/roof-grips.ts');
    const { roofShapes } = await import('../src/app/plan-roof.ts');
    const h = load(house('{name: Main, type: gable, ridge: x, pitch: 45, other_pitch: 25, ridge_offset: 1, windows: [{side: n, at: 5, up: 0.5, width: 0.8, height: 1}]}'));
    const grips = roofGrips(h, 0), pitch = grips.find((g) => g.kind === 'pitch')!;
    expect(pitch.at[1]).toBeCloseTo(4, 6);                          // 1 m north of the middle
    expect(pitch.at[2]).toBeCloseTo(roofInfo(h, 0)!.ridgeHeight, 6);
    // the window's handle lies on the north slope's plane (its eaves higher, at 25°)
    const win = grips.find((g) => g.kind === 'window')!, faces = roofFaces(h);
    expect(win.at[2]).toBeCloseTo(under(faces, win.at[0], win.at[1]), 6);
    // the fall arrows start from the ridge's line: from y = 4 towards each eave
    const falls = roofShapes(h)[0]!.falls;
    expect(falls.length).toBe(2);
    for (const [a, b] of falls) expect(Math.sign(b[1] - a[1])).toBe(a[1] > 4 ? 1 : -1);
    expect(falls.map(([a]) => a[1]).sort()).toEqual([4 - 0.25 * 4, 4 + 0.25 * 2].sort());
    // a plain gable's stay in the middle
    const plain = load(house('{name: Main, type: gable, ridge: x, pitch: 40}'));
    expect(roofGrips(plain, 0).find((g) => g.kind === 'pitch')!.at[1]).toBe(3);
  });
});
