// The floor builder on its own: from the house file through normalize() (src/core) and the roof's
// sloping ceiling (src/geom/site.ts), against Blender's build; door names and sizes; a wall's
// finish going where the wall goes.

import { describe, expect, test } from 'bun:test';
import { buildFloor, doorSlug, floorOptions, pyRound, type FloorOptions } from '../src/geom/floor.ts';
import { Materials } from '../src/geom/materials.ts';
import { loadHouse } from '../src/core/index.ts';
import { ceilingOf } from '../src/geom/site.ts';
import type { House, Wall } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { foldStairCut, fromPython, refOf, type RefObject } from './floor-ref.ts';

const FIX = `${import.meta.dir}/fixtures`;
const EXAMPLES = `${require('node:os').homedir()}/Projects/ha-home-studio/examples`;

describe('from the house file (normalize, the roof\'s ceiling), against Blender', () => {
  const houses: [string, string][] = [['small-villa', `${EXAMPLES}/small-villa/house.yaml`],
    ['bungalow', `${EXAMPLES}/bungalow/house.yaml`], ['features', `${FIX}/floor-features.yaml`]];
  for (const [name, file] of houses) {
    test.skipIf(!require('node:fs').existsSync(file))(name, async () => {
      const { house } = loadHouse(await Bun.file(file).text(), { lenient: true });
      const ref = await Bun.file(`${FIX}/floor-${name}.blender.json`).json();
      const theirs: RefObject[] = ref.objects.map((t: any) => ({ ...t, min: t.min.map((v: any) => v ?? Infinity), max: t.max.map((v: any) => v ?? -Infinity) }));
      const mats = new Materials(house.materials);
      const bad: string[] = [];
      let count = 0;
      house.floors.forEach((f, i) => {
        const opts = floorOptions(house, i);
        const c = ceilingOf(f, house);
        if (c) Object.assign(opts, { ceil: c.ceil, ceilKinks: c.kinks, knee: c.knee });
        for (const node of foldStairCut(buildFloor(f, house, mats, opts).objects, true)) {
          count++;
          const o = refOf(node, f.id);
          const ds = theirs.filter((t) => t.name === o.name && t.floor === o.floor).map((t) => dist(o, t));
          if (!ds.length || Math.min(...ds) > 0.002) bad.push(`${f.id}/${o.name} ${Math.min(...ds)}`);
        }
      });
      expect(bad).toEqual([]);
      expect(count).toBe(theirs.length);
    });
  }
});

function dist(a: RefObject, b: RefObject): number {
  if (!isFinite(a.min[0]) || !isFinite(b.min[0])) return isFinite(a.min[0]) === isFinite(b.min[0]) ? 0 : 1e9;
  let d = 0;
  for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.min[k] - b.min[k]), Math.abs(a.max[k] - b.max[k]));
  return d;
}

async function features(): Promise<House> {
  return fromPython(await Bun.file(`${FIX}/floor-features.normalized.json`).json());
}

const opts = (h: House, i: number, more: Partial<FloorOptions> = {}): FloorOptions => ({ ...floorOptions(h, i), ...more });

describe('doors', () => {
  test('names: the word door in the house\'s language, ids without it', async () => {
    const h = await features();
    h.language = 'sv';
    const g = h.floors[1];
    const b = buildFloor(g, h, new Materials(h.materials), opts(h, 1));
    expect(b.objects.filter((n) => n.extras?.role === 'door').map((n) => n.name)).toEqual(['Dörr Front door', 'Dörr Corner door', 'Dörr Kitchen door']);
    expect(doorSlug('Dörr Tvättstuga')).toBe('tvattstuga');
    expect(doorSlug('Door Front door')).toBe('front-door');
    expect(doorSlug('Front door')).toBe('front-door');
  });

  test('sizes from the viewer win over the house file', async () => {
    const h = await features();
    const b = buildFloor(h.floors[1], h, new Materials(h.materials), opts(h, 1, { registerSizes: { 'door:front-door': { width: 1.2, height: 2.4 } } }));
    const d = b.bim.doors.find((x) => x.name === 'Front door')!;
    expect(d.width).toBe(1.2);
    expect(d.height).toBe(2.4);
    const n = b.objects.find((o) => o.name === 'Door Front door')!;
    expect(n.extras!.stretch).toBe(pyRound((2.4 / 1.25) * 1e4) / 1e4);
    expect(n.mesh!.bounds()!.max[0]).toBeCloseTo(1.2, 6);
    expect(n.extras!.swing).toBe(-95);
  });
});

describe('a wall\'s finish is the wall\'s', () => {
  const colourAt = (nodes: SceneNode[], colour: string) => {
    let xs: number[] = [];
    for (const n of nodes) for (const g of n.mesh?.groups.values() ?? []) if (g.material.key === colour) for (let i = 0; i < g.pos.length; i += 3) xs.push(g.pos[i] + (n.loc?.[0] ?? 0));
    return xs;
  };

  test('only in the wall\'s own objects, and it moves with the wall', async () => {
    const h = await features();
    const mats = new Materials(h.materials);
    const before = buildFloor(h.floors[1], h, mats, opts(h, 1));
    // no object of its own: every object is a wall part, a window, a door, a room, stairs
    for (const n of before.objects) expect(n.name).toMatch(/^(Walls|Wall upper|Window (frames|glass)|Door |Floor |Room |Stairs )/);
    const inner = (fl: House['floors'][number]) => fl.walls.find((w) => !w.outer)!;
    const owners = before.objects.filter((n) => colourAt([n], '#d0e0d0').length).map((n) => n.name);
    expect(owners.sort()).toEqual(['Wall upper', 'Walls']);
    const x0 = Math.min(...colourAt(before.objects, '#d0e0d0'));
    expect(x0).toBeCloseTo(inner(h.floors[1]).rect[0], 6);        // its west face

    const moved = structuredClone(h);
    const w: Wall = inner(moved.floors[1]);
    w.rect = [w.rect[0] + 0.5, w.rect[1], w.rect[2] + 0.5, w.rect[3]];
    for (const d of moved.floors[1].doors) if (d.src.startsWith(w.src)) { d.hinge[0] += 0.5; d.free[0] += 0.5; }
    const after = buildFloor(moved.floors[1], moved, mats, opts(moved, 1));
    expect(Math.min(...colourAt(after.objects, '#d0e0d0'))).toBeCloseTo(x0 + 0.5, 6);
    expect(Math.max(...colourAt(after.objects, '#d0e0d0'))).toBeCloseTo(x0 + 0.5, 6);
  });

  test('the outside face of an outer wall is the façade\'s, 4 cm out; the plinth stays the plinth', async () => {
    const h = await features();
    h.floors[0].facade = false;                                      // no basement façade: the ground floor's runs down to the garden
    const b = buildFloor(h.floors[1], h, new Materials(h.materials), opts(h, 1));
    const south = b.objects.filter((n) => /^(Walls outside|Wall upper outside)$/.test(n.name));
    let ys: number[] = [];
    for (const n of south) for (const g of n.mesh!.groups.values()) if (g.material.key === '#aa3333') for (let i = 1; i < g.pos.length; i += 3) ys.push(g.pos[i]);
    expect(Math.min(...ys)).toBeCloseTo(-0.19, 6);
    expect(Math.max(...ys)).toBeCloseTo(-0.19, 6);
    const plinth = south.flatMap((n) => [...n.mesh!.groups.values()].filter((g) => g.material.key === '#333333'));
    expect(plinth.length).toBe(1);                                   // its own plinth, in its own object
    const zs: number[] = [];
    for (const g of plinth) for (let i = 2; i < g.pos.length; i += 3) zs.push(g.pos[i]);
    expect(Math.max(...zs)).toBeCloseTo(0, 6);
    expect(Math.min(...zs)).toBeCloseTo(-0.82, 6);                   // down to the garden (grade -0.8) and 2 cm into it
  });
});

describe('painted wall T-junctions (#67)', () => {
  for (const horizontal of [false, true]) for (const high of [false, true]) {
    test(`recess only a buried ${horizontal ? 'horizontal' : 'vertical'} ${high ? 'end' : 'start'}`, () => {
      const point = (a: number, b: number) => horizontal ? [a, b] : [b, a];
      const joint = high ? 4 : 0;
      const walls = [
        { from: point(0, 2), to: point(4, 2) },
        { from: point(joint, 0), to: point(joint, 4) },
      ];
      const { house } = loadHouse(JSON.stringify({ house: 'T', floors: [{ id: 'g', z: 0, walls }] }));
      const f = house.floors[0], axis = horizontal ? 0 : 1;
      const branch = f.walls[0], key = '#1267ab';
      branch.material = key;
      const original: Wall["rect"] = [...branch.rect];
      const extent = () => {
        const parts = buildFloor(f, house, new Materials(house.materials), floorOptions(house, 0)).objects;
        return parts.flatMap(n => {
          const g = [...(n.mesh?.groups.values() ?? [])].find(g => g.material.key === key);
          if (!g) return [];
          const us = g.pos.filter((_, i) => i % 3 === axis);
          return [[Math.min(...us), Math.max(...us)]];
        });
      };
      const ends = extent();
      expect(ends).toHaveLength(2); // cut and upper solids
      for (const [lo, hi] of ends) {
        expect(lo).toBeCloseTo(original[axis] + (high ? 0 : .001), 6);
        expect(hi).toBeCloseTo(original[axis + 2] - (high ? .001 : 0), 6);
      }
      expect(branch.rect).toEqual(original);
      // A doorway at the junction exposes the end. Leave it at full length.
      f.walls[1].ops.push({ kind: 'open', a: 1, b: 3 });
      for (const [lo, hi] of extent()) {
        expect(lo).toBeCloseTo(original[axis], 6);
        expect(hi).toBeCloseTo(original[axis + 2], 6);
      }
    });
  }
});

test('flush corner keeps both long faces without competing short faces (#97)', () => {
  const walls = [{ from: [0, 0], to: [4, 0] }, { from: [4, 0], to: [4, 3] }];
  const { house } = loadHouse(JSON.stringify({ house: 'L', floors: [{ id: 'g', z: 0, walls }] }));
  const f = house.floors[0];
  const colors = ['#1267ab', '#fa1234'];
  f.walls.forEach((w, i) => w.material = colors[i]);
  const parts = buildFloor(f, house, new Materials(house.materials), floorOptions(house, 0)).objects;
  for (const [axis, color] of colors.entries()) {
    const groups = parts.flatMap(n => [...(n.mesh?.groups.values() ?? [])].filter(g => g.material.key === color));
    expect(groups).toHaveLength(2);
    for (const g of groups) {
      const along = g.nrm.filter((_, i) => i % 3 === axis);
      const sign = axis ? -1 : 1;
      expect(along.some(n => n * sign > .99)).toBe(false);
      expect(along.some(n => n * sign < -.99)).toBe(true);
      const outside = g.pos.filter((_, i) => i % 3 === axis && g.nrm[i + 1 - 2 * axis] * sign < -.99);
      expect(axis ? Math.min(...outside) : Math.max(...outside)).toBeCloseTo(axis ? -.06 : 4.06, 6);
    }
  }
});
