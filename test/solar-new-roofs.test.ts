// Solar panels (#878) on the roofs that came at the same time: half-hipped (#886), a ridge off centre with a pitch per
// side (#887), and a hip wing that runs into another roof (#889). They lie on the slope as it is built, by its own plane.
import { describe, expect, test } from 'bun:test';
import { bounds, hitsAt, triangles } from './model-helpers.ts';
import { stageCommands } from '../src/app/commands.ts';
import { roofGrips } from '../src/app/roof-grips.ts';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const HOUSE = (roofs: string) => `house: T
floors:
  - id: g
    z: 0
    height: 2.5
    facade: render
    walls:
      - {from: [0, 0], to: [12, 0], outer: true}
      - {from: [12, 0], to: [12, 8], outer: true}
      - {from: [12, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms: []
  - id: roof
    kind: roof
    roofs:
${roofs}
`;
const add = (text: string, more: object) => stageCommands(text, [{ op: 'solar.add', roof: 'Main', rows: 1, columns: 2, ...more }] as never).document.toString();

/** Every panel's glass 11 cm (8 clear, 3 thick) above the covering under it, square to the slope. */
async function lies(text: string, roof: string) {
  const { house } = loadHouse(text, { lenient: true }), all = (n: SceneNode): SceneNode[] => [n, ...(n.children ?? []).flatMap(all)];
  const nodes = (await build(house, { lenient: true } as never)).nodes.flatMap(all);
  const panels = nodes.filter((n) => n.extras?.part === 'solar'), under = nodes.find((n) => n.extras?.src === roof && (n.mesh?.triangles() ?? 0) > 0)!;
  expect(panels.length).toBe(1);
  const glass = triangles(panels[0]!).filter((t) => t.material === 'solar_panel');
  expect(glass.length).toBeGreaterThan(0);
  for (const { p } of glass) {
    const u = [0, 1, 2].map((i) => p[1]![i]! - p[0]![i]!), v = [0, 1, 2].map((i) => p[2]![i]! - p[0]![i]!);
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], up = n[2]! / Math.hypot(...n);
    const mid = [0, 1, 2].map((i) => (p[0]![i]! + p[1]![i]! + p[2]![i]!) / 3);
    expect((mid[2]! - Math.max(...hitsAt(under, mid[0]!, mid[1]!))) * up).toBeCloseTo(0.11, 3);
  }
  return { house, box: bounds(panels[0]!) };
}

describe('solar panels', () => {
  for (const [name, roof] of [['half-hipped', 'type: half-hip, pitch: 40'], ['off centre', 'type: gable, pitch: 28, ridge_offset: 1.2'], ['two pitches', 'type: gable, pitch: 25, other_pitch: 45']] as const) {
    for (const side of ['s', 'n']) test(`${name}, on the ${side} slope; the handle is in their middle`, async () => {
      const { house, box } = await lies(add(HOUSE(`      - {name: Main, ${roof}}`), { side }), 'roof.roofs[0]');
      const g = roofGrips(house, 0).find((x) => x.kind === 'solar')!;
      expect(g.at[0]).toBeCloseTo((box.min[0]! + box.max[0]!) / 2, 2);
      expect(Math.abs(g.at[1]! - (box.min[1]! + box.max[1]!) / 2)).toBeLessThan(0.1);
    });
  }

  const L = HOUSE('      - {name: Big, type: gable, pitch: 40}\n      - {name: Main, type: hip, pitch: 30, rect: [3, -7, 9, 0], ridge: y, joins: Big}');
  test('a hip wing that runs into the main roof takes them on its built slopes', async () => {
    for (const side of ['w', 'e', 's']) await lies(add(L, { side, columns: 1 }), 'roof.roofs[1]');
  });
  test('and has none on the side where it runs in', () => {
    expect(() => add(L, { side: 'n', columns: 1 })).toThrow();
  });
});
