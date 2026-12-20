// Lamps: every kind builds a fixture with the entity's glow material, the twin's light entries, a
// light without a fixture (mesh: false), and festoon lights in the outside view.

import { describe, expect, test } from 'bun:test';
import { Materials } from '../src/geom/materials.ts';
import { buildLamp } from '../src/geom/lamps.ts';
import type { ThingContext } from '../src/geom/furniture.ts';
import type { Floor, House, Item } from '../src/core/spec.ts';

const floor = { id: 'upper', z: 2.7, height: 2.5, head: 2.1 } as Floor;
const house = { site: { grade: -0.3 } } as House;
const ctx = (): ThingContext => ({ house, floor, z: 2.7, zBase: 0, ground: false, mats: new Materials(), readFile: async () => new Uint8Array() });
const lamp = (x: Partial<Item>): Item => ({ uid: 'upper:lamp:x', src: 'upper.lamps[0]', type: 'lamp', entity: 'light.hall_lamp', at: [1, 2], ...x });

describe('lamps', () => {
  test.each(['ceiling', 'pendant', 'chandelier', 'crystal', 'floor', 'table', 'mushroom', 'ball', 'window', 'candles', 'wall', 'lantern'])('%s', (kind) => {
    const r = buildLamp(lamp({ kind }), ctx());
    expect(r.nodes.length).toBe(1);
    const n = r.nodes[0];
    expect(n.name).toBe('Lamp Hall lamp');
    expect(n.extras).toEqual({ src: 'upper.lamps[0]', entity_id: 'light.hall_lamp', role: 'lamp', uid: 'upper:lamp:x' });
    expect(n.loc).toEqual([0, 0, 2.7]);
    expect([...n.mesh!.groups.keys()].map((m) => m.name)).toContain('Glow light.hall_lamp');
    expect(r.twinLamps.length).toBe(1);
    const t = r.twinLamps[0] as { points: number[][]; floor: string; entity: string; kind: string };
    expect(t).toMatchObject({ entity: 'light.hall_lamp', floor: 'upper', uid: 'upper:lamp:x', kind: 'POINT', color: [1, 0.78, 0.52] });
    expect(t.points[0][2]).toBeGreaterThan(2.7);
  });

  test('a ceiling lamp hangs under the ceiling; watts and colour from the house file', () => {
    const r = buildLamp(lamp({ watts: 75, color: [1, 1, 1] }), ctx());
    expect(r.twinLamps[0]).toEqual({ entity: 'light.hall_lamp', floor: 'upper', uid: 'upper:lamp:x', kind: 'POINT', watts: 75, color: [1, 1, 1], points: [[1, 2, 4.99]] });
  });

  test('spots: one light per point, SPOT', () => {
    const r = buildLamp(lamp({ kind: 'spots', points: [[1, 1], [2, 1]] }), ctx());
    expect(r.twinLamps[0]).toMatchObject({ kind: 'SPOT', watts: 35, points: [[1, 1, 5.09], [2, 1, 5.09]] });
  });

  test('bollards stand on the garden and have halos', () => {
    const r = buildLamp(lamp({ kind: 'bollard', points: [[0, 0]] }), ctx());
    const z = -0.3 + 0.75 + 0.08;
    expect(r.twinLamps[0]).toMatchObject({ points: [[0, 0, +z.toFixed(3)]], halo: [[0, 0, +z.toFixed(3)]], halo_size: 0.7 });
  });

  test('string lights go to the outside view', () => {
    const r = buildLamp(lamp({ kind: 'string', points: [[0, 0], [2, 0], [2, 2]], z: 2.3 }), ctx());
    expect(r.nodes).toEqual([]);
    expect(r.exterior!.length).toBe(1);
    expect((r.twinLamps[0].points as unknown[]).length).toBe(2);
    expect((r.twinLamps[0].halo as unknown[]).length).toBe(11);
  });

  test('mesh: false: only the light', () => {
    const r = buildLamp(lamp({ mesh: false, points: [[1, 2], [3, 4, 1.5]] }), ctx());
    expect(r.nodes).toEqual([]);
    expect(r.twinLamps[0]).toEqual({ entity: 'light.hall_lamp', floor: 'upper', uid: 'upper:lamp:x', kind: 'POINT', watts: 60, color: [1, 0.78, 0.52], points: [[1, 2, 4.9], [3, 4, 4.2]] });
  });

  test('an unknown kind is an error', () => {
    expect(() => buildLamp(lamp({ kind: 'disco' }), ctx())).toThrow("unknown kind 'disco'");
  });
});
