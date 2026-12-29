// #921: where a lower roof (an extension's shed) stands against an upper floor's outer wall from outside, that wall's
// façade and foot trim are not built below the roof's top along it: nothing of them hangs into the room under the roof.
// The wall above it, and every wall no lower roof stands against, are built as before. A made-up house.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { floorOptions } from '../src/geom/floor.ts';
import { build } from '../src/build.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { hashWire, toWire } from '../src/app/wire.ts';
import type { House } from '../src/core/spec.ts';

/** A box house with an attic under a gable; `ext`: the extension's shed roof against the attic's south wall (its eave). */
const text = (ext: number | null, facade = true, extFloor = 'g') => `format: 1
house: Made up
site:
  grade: 0
  roofs:
    - {name: Main, floor: u, type: gable, ridge: x, pitch: 40, overhang: 0.3}
${ext !== null ? `    - {name: Ext, floor: ${extFloor}, type: shed, low: s, against: [n], rect: [2, -3, 6, 0], eave: ${ext}, pitch: 10, overhang: 0.2}\n` : ''}floors:
  - id: g
    z: 0
    height: 2.5
    facade: render
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
  - id: u
    z: 2.5
    height: 2.4
    ceiling: {knee: 0.8}
${facade ? '    facade: boards\n' : ''}    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;

const house = (t: string): House => loadHouse(t, {}).house;
const make = (h: House, keep?: BuildKeep) => build(h, { readFile: async () => { throw new Error('none'); }, now: new Date(0), ...(keep ? { keep } : {}) });
type Tri = { node: string; mat: string; c: number[]; key: string };

/** Every triangle of a floor's wall shell (role walls / wall_upper), z absolute. */
async function shell(h: House, floor: string): Promise<Tri[]> {
  const r = await make(h), out: Tri[] = [];
  const z0 = h.floors.find((f) => f.id === floor)!.z;
  const walk = (n: any) => {
    const role = n.extras?.role;
    if (n.mesh && (role === 'walls' || role === 'wall_upper') && Math.abs((n.loc?.[2] ?? 0) - z0) < 1e-6) {
      for (const g of n.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
        const p = [0, 1, 2].map((k) => [g.pos[i + 3 * k], g.pos[i + 3 * k + 1], g.pos[i + 3 * k + 2] + z0]);
        out.push({ node: n.name, mat: g.material.key, c: [0, 1, 2].map((d) => (p[0]![d]! + p[1]![d]! + p[2]![d]!) / 3), key: `${n.name}|${g.material.key}|${p.flat().map((v) => v.toFixed(5)).join(',')}` });
      }
    }
    for (const c of n.children ?? []) walk(c);
  };
  r.nodes.forEach(walk);
  return out;
}

/** What stands outside the attic's south wall face (y -0.15) over the extension (x 2..6). */
const outside = (t: Tri) => t.c[0]! > 2.05 && t.c[0]! < 5.95 && t.c[1]! < -0.151 && t.c[1]! > -1;

describe('an upper wall over a lower roof against it', () => {
  test('the stretch is an input of the floor, in its own coordinates', () => {
    const h = house(text(2.3)), i = h.floors.findIndex((f) => f.id === 'u');
    const feet = floorOptions(h, i).underRoof!;
    expect(feet.length).toBe(1);
    expect(feet[0]!.side).toBe('s');
    expect(feet[0]!.a).toBeLessThanOrEqual(2 + 1e-9);
    expect(feet[0]!.b).toBeGreaterThanOrEqual(6 - 1e-9);
    expect(feet[0]!.top).toBeGreaterThan(0.2);
    expect(feet[0]!.top).toBeLessThan(1);
    expect(floorOptions(house(text(null)), i).underRoof).toBeUndefined();
    expect(floorOptions(h, h.floors.findIndex((f) => f.id === 'g')).underRoof).toBeUndefined();   // the roof stands far up its wall
  });

  test('without the lower roof the façade is there; with it none hangs below its top, the wall above keeps its façade', async () => {
    const h = house(text(2.3)), top = 2.5 + floorOptions(h, 1).underRoof![0]!.top;
    const before = (await shell(house(text(null)), 'u')).filter(outside);
    expect(before.filter((t) => t.c[2]! < top - 0.05).length).toBeGreaterThan(0);
    const after = (await shell(h, 'u')).filter(outside);
    expect(after.filter((t) => t.c[2]! < top - 0.01)).toEqual([]);
    expect(after.filter((t) => t.c[2]! > top + 0.05 && t.mat === 'boards').length).toBeGreaterThan(0);
  });

  test('without a façade the foot trim outside is left out there', async () => {
    const trim = (ts: Tri[]) => ts.filter((t) => outside(t) && t.c[2]! < 2.5 + 0.08 && t.mat === 'trim');
    expect(trim(await shell(house(text(null, false)), 'u')).length).toBeGreaterThan(0);
    expect(trim(await shell(house(text(2.3, false)), 'u'))).toEqual([]);
  });

  test('the walls no lower roof stands against are built as before, and so is the floor under it', async () => {
    const away = (ts: Tri[]) => ts.filter((t) => t.c[1]! > 0.2).map((t) => t.key).sort();
    expect(away(await shell(house(text(2.3)), 'u'))).toEqual(away(await shell(house(text(null)), 'u')));
    const keys = (ts: Tri[]) => ts.map((t) => t.key).sort();
    expect(keys(await shell(house(text(2.3)), 'g'))).toEqual(keys(await shell(house(text(null)), 'g')));
  });

  test('a lower roof whose top is far below the floor leaves the wall alone', async () => {
    const h = house(text(0.8));
    expect(floorOptions(h, 1).underRoof).toBeUndefined();
    expect((await shell(h, 'u')).map((t) => t.key).sort()).toEqual((await shell(house(text(null)), 'u')).map((t) => t.key).sort());
  });

  test('with parts kept, adding and changing the lower roof builds the wall as a build afresh does', async () => {
    const keep = new BuildKeep();
    const wire = async (h: House, k?: BuildKeep) => (await make(h, k)).nodes.map((n) => hashWire(toWire(n)));
    await wire(house(text(null)), keep);
    for (const eave of [2.3, 2.45, null]) {
      const h = house(text(eave));
      expect(await wire(h, keep)).toEqual(await wire(house(text(eave))));
    }
  });
});
