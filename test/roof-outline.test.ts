// Roofs that follow curved walls (#546): outlines, slopes, the built mesh, the commands.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { roofInfo } from '../src/core/ops/roof.ts';
import { buildRoofs, roofFaces } from '../src/geom/roof.ts';
import type { Mesh } from '../src/geom/mesh.ts';
import { eavesOf } from '../src/geom/roof-outline.ts';
import { Materials } from '../src/geom/materials.ts';
import type { P2, Roof } from '../src/core/spec.ts';

const file = readFileSync(join(import.meta.dir, 'fixtures/arc/house.yaml'), 'utf8');
const head = `house: Round
site: {grade: 0}
defaults: {outer_wall: 0.3}
`;
const ring = (walls: string, roofs: string) => `${head}floors:
  - id: g
    z: 0
    height: 2.6
    walls:
${walls}  - id: roof
    kind: roof
    roofs:
${roofs}`;
// a round house of two half circles, 3 m to the middle of its walls
const ROUND = `      - {id: a, from: [-3, 0], to: [3, 0], bulge: 3, outer: true}
      - {id: b, from: [3, 0], to: [-3, 0], bulge: 3, outer: true}
`;
// a room with a round west end
const APSE = `      - {id: s, from: [0, 0], to: [8, 0], outer: true}
      - {id: e, from: [8, 0], to: [8, 6], outer: true}
      - {id: n, from: [8, 6], to: [0, 6], outer: true}
      - {id: apse, from: [0, 6], to: [0, 0], bulge: -3, outer: true}
`;
const THICK = 0.12;         // a slope's, straight up (roof.ts T)
const load = (text: string) => loadHouse(text, {}).house;
const area = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
const top = (text: string) => Math.max(...roofFaces(load(text)).flatMap((f) => f.poly.map(([x, y]) => f.plane.a * x + f.plane.b * y + f.plane.c)));
const solid = (roof: Roof, text: string) => {
  const h = load(text), { nodes } = buildRoofs(h, [], new Materials(h.materials));
  return nodes.find((n) => n.extras?.src === roof.src)!.mesh!;
};

describe('a roof along its walls', () => {
  test('a round house gets a cone: its outline outside the walls, one point in the middle', () => {
    const text = ring(ROUND, '      - {type: hip, pitch: 45, overhang: 0.4, gutters: false}\n'), h = load(text), o = h.site.roofs[0].outline!;
    expect(area(o.points)).toBeCloseTo(Math.PI * 3.15 ** 2, 0);
    for (const [x, y] of o.points) expect(Math.abs(Math.hypot(x, y) - 3.15)).toBeLessThan(0.02);
    expect(top(text)).toBeCloseTo(2.6 + 3.15, 1);
    expect(roofInfo(h, 0)!.ridgeHeight).toBeCloseTo(2.6 + 3.15, 1);
    const faces = roofFaces(h);
    expect(faces.reduce((s, f) => s + Math.abs(area(f.poly)), 0)).toBeCloseTo(Math.PI * 3.55 ** 2, 0);
    // from every slope up to the same point
    for (const f of faces) expect(Math.min(...f.poly.map(([x, y]) => Math.hypot(x, y)))).toBeLessThan(0.05);
  });

  test('a flat one covers the round end and nothing beside it', () => {
    const o = load(ring(APSE, '      - {type: flat}\n')).site.roofs[0].outline!;
    expect(area(o.points)).toBeCloseTo(8.15 * 6.3 + (Math.PI * 3.15 ** 2) / 2, 0);
    expect(Math.min(...o.points.map((p) => p[0]))).toBeCloseTo(-3.15, 2);
  });

  test('a ridge runs out in the round end', () => {
    const h = load(ring(APSE, '      - {type: hip, pitch: 30}\n'));
    expect(roofInfo(h, 0)!.ridgeHeight).toBeCloseTo(2.6 + 3.15 * Math.tan(Math.PI / 6), 2);
  });

  test('over a bay: half a cone against the house', () => {
    const text = ring(APSE, '      - {name: End, type: hip, wall: apse, pitch: 45, overhang: 0.4, gutters: false}\n'), h = load(text), r = h.site.roofs[0];
    expect(r.outline!.against).toBe(r.outline!.points.length - 1);
    expect(r.rect!.map((v) => Math.round(v * 100) / 100)).toEqual([-3.15, -0.15, 0, 6.15]);
    expect(top(text)).toBeCloseTo(2.6 + 3.15, 1);
    const xs = positions(solid(r, text)).filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs)).toBeLessThan(0.05);
    expect(Math.min(...xs)).toBeCloseTo(-3.55, 1);
  });

  test('a rectangle, follow: false, dormers or a gable keep the box; an outline with a dent takes a flat roof only', () => {
    const roof = (r: string, walls = APSE) => load(ring(walls, `      - ${r}\n`)).site.roofs[0].outline;
    expect(roof('{type: hip, rect: [0, 0, 8, 6]}')).toBeUndefined();
    expect(roof('{type: hip, follow: false}')).toBeUndefined();
    expect(roof('{type: gable}')).toBeUndefined();
    const straight = APSE.replace(', bulge: -3', '');
    expect(roof('{type: hip}', straight)).toBeUndefined();
    expect(roof('{type: hip, follow: true}', straight)!.points.length).toBe(4);
    const dent = APSE.replace('-3', '1');
    expect(roof('{type: hip}', dent)).toBeUndefined();
    expect(roof('{type: flat}', dent)).toBeDefined();
    expect(roof('{type: flat}', APSE.replace(/.*id: e.*\n/, ''))).toBeUndefined();        // not closed yet
  });

  test('the mesh is closed and faces outwards', () => {
    for (const r of ['{type: hip, gutters: false}', '{type: flat}', '{type: hip, wall: apse, gutters: false}', '{type: flat, wall: apse}']) {
      const text = ring(APSE, `      - ${r}\n`), m = solid(load(text).site.roofs[0], text);
      // as much as its plan times its thickness: open or inside out it would not be
      const eaves = eavesOf(load(text).site.roofs[0].outline!, 0.4);
      expect(volume(m)).toBeCloseTo(area(eaves) * (r.includes('flat') ? 0.25 : THICK), 1);
    }
  });

  test('the made-up cottage with a bay and a round end builds with a flat roof', () => {
    const h = load(`${file}\n  - {id: roof, kind: roof, roofs: [{type: flat}]}\n`);
    expect(h.site.roofs[0].outline).toBeDefined();
    expect(buildRoofs(h, [], new Materials(h.materials)).nodes.length).toBe(1);
  });
});

const positions = (m: Mesh): number[] => [...m.groups.values()].flatMap((g) => g.pos);
/** Of a closed mesh: positive when its triangles face outwards. */
function volume(m: Mesh): number {
  const p = positions(m);
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.slice(i, i + 9);
    v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

describe('commands', () => {
  const doc = () => HouseDocument.parse(ring(APSE.replace('id: apse, ', ''), '      - {name: Main, type: gable, rect: [0, 0, 8, 6], against: w}\n'));
  test('roof.add over a curved wall gives the wall an id and keeps to it', () => {
    const d = doc();
    applyCommands(d, [{ op: 'roof.add', name: 'End', type: 'hip', wall: 'g.walls[3]', pitch: 35 }] as any);
    const raw = d.raw();
    expect(raw.floors[0].walls[3].id).toBe('bay');
    expect(raw.floors[1].roofs[1].wall).toBe('bay');
    expect(() => applyCommands(d, [{ op: 'roof.add', type: 'hip', wall: 'g.walls[0]' }] as any)).toThrow('not a curved wall');
    expect(() => applyCommands(d, [{ op: 'roof.add', type: 'gable', wall: 'bay' }] as any)).toThrow();
  });
  test('roof.set: follow, a rectangle and a gable replace one another', () => {
    const d = doc(), roof = () => d.raw().floors[1].roofs[0];
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'hip', follow: true, against: null }] as any);
    expect(roof().follow).toBe(true);
    expect(roof().rect).toBeUndefined();
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', rect: [0, 0, 8, 6] }] as any);
    expect(roof().follow).toBeUndefined();
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', wall: 'g.walls[3]' }] as any);
    applyCommands(d, [{ op: 'roof.set', roof: 'Main', type: 'gable' }] as any);
    expect(roof().wall).toBeUndefined();
  });
});
