// Gambrel roofs (brutet tak, #871): two slopes a side, the gable walls' five sides, an attic's ceiling under it,
// what the editor's commands and roof info say, and what it refuses.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { roofInfo } from '../src/core/ops/roof.ts';
import { buildRoofs, roofFaces, roofHeights } from '../src/geom/roof.ts';
import { ceilingOf } from '../src/geom/site.ts';
import { Materials } from '../src/geom/materials.ts';
import { roofWire } from '../src/app/tool-roof.ts';

const tan = (d: number) => Math.tan((d * Math.PI) / 180);
// a house 8 m across (x) and 6 m deep (y): the ridge runs along x, 3 m from each eave wall
const house = (roof: string, attic = '') => `house: G
site: {grade: 0}
defaults: {outer_wall: 0.3}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0.15, 0.15], to: [7.85, 0.15], outer: true}
      - {from: [7.85, 0.15], to: [7.85, 5.85], outer: true}
      - {from: [7.85, 5.85], to: [0.15, 5.85], outer: true}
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
      - {from: [0.15, 0.15], to: [7.85, 0.15], outer: true}
      - {from: [7.85, 0.15], to: [7.85, 5.85], outer: true}
      - {from: [7.85, 5.85], to: [0.15, 5.85], outer: true}
      - {from: [0.15, 5.85], to: [0.15, 0.15], outer: true}
`;
const MAIN = '{name: Main, type: gambrel, ridge: x, pitch: 30, lower_pitch: 60, break: 0.8, overhang: 0.3}';
const load = (text: string) => loadHouse(text, {}).house;
const verts = (text: string, name: string) => {
  const h = load(text), n = buildRoofs(h, [], new Materials(h.materials)).nodes.find((k) => k.name === name)!;
  const out: [number, number, number][] = [];
  for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
  return out;
};

describe('a gambrel roof', () => {
  const ridge = 2.5 + 0.8 * tan(60) + (3 - 0.8) * tan(30);

  test('four slopes: steep from the eaves to the break, flatter to the ridge', () => {
    const faces = roofFaces(load(house(MAIN)));
    expect(faces.length).toBe(4);
    const z = (x: number, y: number) => Math.max(...faces.filter((f) => f.poly.some(([, py]) => Math.abs(py - y) < 1e-9 || true))
      .map((f) => f.plane.a * x + f.plane.b * y + f.plane.c).filter(Number.isFinite));
    const at = (y: number) => {
      const f = faces.find((k) => { const ys = k.poly.map((p) => p[1]); return y >= Math.min(...ys) - 1e-9 && y <= Math.max(...ys) + 1e-9; })!;
      return f.plane.a * 4 + f.plane.b * y + f.plane.c;
    };
    expect(at(0)).toBeCloseTo(2.5, 6);                              // the wall line, at the eaves
    expect(at(0.8)).toBeCloseTo(2.5 + 0.8 * tan(60), 6);            // the break
    expect(at(3)).toBeCloseTo(ridge, 6);                            // the ridge
    expect(at(6 - 0.8)).toBeCloseTo(2.5 + 0.8 * tan(60), 6);
    expect(z(4, 3)).toBeGreaterThan(0);
    expect(roofHeights(load(house(MAIN)), load(house(MAIN)).site.roofs)[0]!.ridge).toBeCloseTo(ridge + 0.12 * Math.hypot(1, tan(30)), 6);
  });

  test('its four slopes are one thickness straight up, so their tops meet at the breaks', () => {
    const faces = roofFaces(load(house(MAIN)));
    const dz = faces.map((f) => f.dz);
    expect(dz.every((d) => d !== undefined && Math.abs(d - dz[0]!) < 1e-12)).toBe(true);
    expect(dz[0]).toBeCloseTo(0.12 * Math.hypot(1, tan(30)), 9);
  });

  test('the gable walls have five sides up to the ridge', () => {
    const g = verts(house(MAIN), 'Facade gable');
    const top = Math.max(...g.map((p) => p[2]));
    expect(top).toBeCloseTo(ridge, 6);
    // the break: corners 0.8 m in from the walls at its height
    const zb = 2.5 + 0.8 * tan(60);
    expect(g.some(([, y, z]) => Math.abs(y - 0.8) < 1e-6 && Math.abs(z - zb) < 1e-6)).toBe(true);
    expect(g.some(([, y, z]) => Math.abs(y - 5.2) < 1e-6 && Math.abs(z - zb) < 1e-6)).toBe(true);
    // nothing of the gable stands outside the roof's profile
    for (const [, y, z] of g) {
      const d = Math.min(y, 6 - y);
      const lim = 2.5 + (d <= 0.8 ? d * tan(60) : 0.8 * tan(60) + (d - 0.8) * tan(30));
      expect(z).toBeLessThanOrEqual(lim + 1e-6);
    }
  });

  test('a default break lies a quarter of the half span in, the lower pitch 60°, the upper 30°', () => {
    const h = load(house('{name: Main, type: gambrel, ridge: x}'));
    expect(h.site.roofs[0].pitch).toBe(30);
    const info = roofInfo(h, 0)!;
    expect(info.ridgeHeight).toBeCloseTo(2.5 + 0.75 * tan(60) + 2.25 * tan(30), 6);
  });

  test('the roof info and the editor wireframe know the break', () => {
    const h = load(house(MAIN)), info = roofInfo(h, 0)!;
    expect(info.ridgeHeight).toBeCloseTo(ridge, 6);
    const wire = roofWire(h.site.roofs[0], info, 0);
    const zs = wire.flat().map((p) => Math.round(p[2] * 1000) / 1000);
    expect(zs).toContain(Math.round((2.5 + 0.8 * tan(60)) * 1000) / 1000);
    expect(Math.max(...zs)).toBeCloseTo(ridge, 3);
  });

  test('an attic under it: its ceiling follows both slopes from the knee walls', () => {
    const h = load(house('{name: Main, type: gambrel, ridge: x, pitch: 25, lower_pitch: 65, break: 0.6, floor: a}', ATTIC));
    const c = ceilingOf(h.floors.find((f) => f.id === 'a')!, h)!;
    expect(c.knee).toBe(0.6);
    expect(c.ceil(4, 0)).toBeCloseTo(0.6, 6);
    expect(c.ceil(4, 0.6)).toBeCloseTo(0.6 + 0.6 * tan(65), 6);
    expect(c.ceil(4, 1.0)).toBeCloseTo(Math.min(2.4, 0.6 + 0.6 * tan(65) + 0.4 * tan(25)), 6);
    expect(c.ceil(4, 3)).toBeCloseTo(2.4, 6);                       // flat at the floor's height
    expect(c.kinks[1]).toContain(0.6);                               // it bends at the break
  });

  test('another roof can run into it', () => {
    const wing = '{name: Wing, type: gable, ridge: y, rect: [3, -4, 5, 0.15], pitch: 30, joins: Main}';
    const h = load(house(`${MAIN}\n      - ${wing}`));
    expect(() => buildRoofs(h, [], new Materials(h.materials))).not.toThrow();
  });

  test('the file refuses what a gambrel cannot be', () => {
    expect(() => load(house('{name: Main, type: gable, lower_pitch: 60}'))).toThrow('only a gambrel roof has a lower pitch');
    expect(() => load(house('{name: Main, type: gambrel, pitch: 30, lower_pitch: 25}'))).toThrow('steeper than its pitch');
    expect(() => load(house('{name: Main, type: gambrel, break: 0}'))).toThrow('above 0');
    expect(() => load(house('{name: Main, type: gambrel, dormers: [{side: s, at: 4, width: 1.2}]}'))).toThrow('dormers');
  });

  test('roof.add and roof.set make and change one; another type drops its gambrel keys', () => {
    const d = HouseDocument.parse(house('{name: Main, type: gable, ridge: x, pitch: 35}'));
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'gambrel', pitch: 28, lower_pitch: 62, break: 0.9 }] as any);
    let r = d.house().site.roofs[0];
    expect([r.type, r.pitch, r.lower_pitch, r.break]).toEqual(['gambrel', 28, 62, 0.9]);
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'gable' }] as any);
    r = d.house().site.roofs[0];
    expect(r.type).toBe('gable');
    expect(r.lower_pitch).toBeUndefined();
    expect(r.break).toBeUndefined();
    expect(() => applyCommands(d, [{ op: 'roof.set', roof: 'Main', break: 1 }] as any)).toThrow('only a gambrel roof has a break');
  });
});

describe('a gambrel elsewhere', () => {
  test('ridge_height sets its upper slopes and keeps the lower ones', () => {
    const d = HouseDocument.parse(house(MAIN));
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', ridge_height: 5 }] as any);
    const h = d.house(), r = h.site.roofs[0];
    expect(r.lower_pitch).toBe(60);
    expect(roofInfo(h, 0)!.ridgeHeight).toBeCloseTo(5, 2);
    expect(() => applyCommands(d, [{ op: 'roof.set', roof: 'Main', ridge_height: 3.5 }] as any)).toThrow("above the gambrel's break");
  });

  test('a house template can have one', async () => {
    const { makeHouse } = await import('../src/core/templates.ts');
    const id = (await import('../src/core/templates.ts')).templates().find((t) => t.params.some((p) => p.name === 'roof'))!.id;
    const h = load(makeHouse(id, { roof: 'gambrel', pitch: 25 }));
    expect(h.site.roofs.some((r) => r.type === 'gambrel' && r.pitch === 25)).toBe(true);
    expect(() => buildRoofs(h, [], new Materials(h.materials))).not.toThrow();
  });
});
