// The floor builder against Blender's build of the two ha-home-studio examples and a test house with
// the rest of floor.py's paths (test/fixtures/floor-features.yaml): every object's name, extras and
// bounding box (within 2 mm), roughly its triangles, and the building and viewer data.

import { describe, expect, test } from 'bun:test';
import { buildFloor, floorOptions } from '../src/geom/floor.ts';
import { Materials } from '../src/geom/materials.ts';
import type { FloorBuild } from '../src/geom/scene.ts';
import { foldStairCut, fromPython, refOf, siteCeiling, type RefObject } from './floor-ref.ts';

const FIX = `${import.meta.dir}/fixtures`;

async function load(name: string) {
  const py = await Bun.file(`${FIX}/floor-${name}.normalized.json`).json();
  const house = fromPython(py);
  const ref = await Bun.file(`${FIX}/floor-${name}.blender.json`).json();
  const mats = new Materials(house.materials);
  const builds: FloorBuild[] = house.floors.map((f, i) => {
    const opts = floorOptions(house, i);
    const sl = siteCeiling(py.floors[i], py.site.roof);    // an attic: the ceiling follows the roof (run.py)
    if (sl) [opts.ceil, opts.ceilKinks, opts.knee] = sl;
    return buildFloor(f, house, mats, opts);
  });
  return { house, ref, builds };
}

/** Pairs our objects with Blender's: same floor and name, the nearest bounding box. */
function pair(ours: RefObject[], theirs: RefObject[]) {
  const left = [...theirs];
  const pairs: [RefObject, RefObject | null][] = [];
  for (const o of ours) {
    let best = -1, bd = Infinity;
    left.forEach((t, k) => {
      if (t.name !== o.name || t.floor !== o.floor) return;
      const d = boxDist(o, t);
      if (d < bd) { bd = d; best = k; }
    });
    pairs.push([o, best >= 0 ? left.splice(best, 1)[0] : null]);
  }
  return { pairs, unmatched: left };
}

function boxDist(a: RefObject, b: RefObject): number {
  if (!isFinite(a.min[0]) || !isFinite(b.min[0])) return isFinite(a.min[0]) === isFinite(b.min[0]) ? 0 : 1e9;
  let d = 0;
  // an inner wall flush with the floor above stops 4 cm lower than Blender's (#491, no z-fighting)
  const drop = a.name.startsWith('Wall') && Math.abs(b.max[2] - a.max[2] - 0.04) < 1e-6 ? 0.04 : 0;
  for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(a.min[k] - b.min[k]), Math.abs(a.max[k] + (k === 2 ? drop : 0) - b.max[k]));
  return d;
}

const near = (a: unknown, b: unknown, tol = 1e-3): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tol;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => near(v, b[i], tol));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter((k) => (a as any)[k] !== undefined), kb = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => near((a as any)[k], (b as any)[k], tol));
  }
  return a === b;
};

for (const name of ['small-villa', 'bungalow', 'features']) {
  describe(`floors of ${name}`, async () => {
    const { house, ref, builds } = await load(name);
    const ours = builds.flatMap((b) => foldStairCut(b.objects, true).map((n) => refOf(n, b.key)));
    const theirs: RefObject[] = ref.objects.map((t: any) => ({ ...t,          // an empty object's box: Infinity, saved as null
      min: t.min.map((v: number | null) => v ?? Infinity), max: t.max.map((v: number | null) => v ?? -Infinity) }));
    const { pairs, unmatched } = pair(ours, theirs);

    test('every object Blender made, and no other', () => {
      expect(pairs.filter(([, t]) => !t).map(([o]) => `${o.floor}/${o.name}`)).toEqual([]);
      expect(unmatched.map((t) => `${t.floor}/${t.name}`)).toEqual([]);
    });

    test('the same extras', () => {
      const bad = pairs.filter(([o, t]) => t && !near(o.extras, t.extras)).map(([o, t]) => [o.name, o.extras, t!.extras]);
      expect(bad).toEqual([]);
    });

    test('bounding boxes within 2 mm', () => {
      const bad = pairs.filter(([o, t]) => t && boxDist(o, t) > 0.002)
        .map(([o, t]) => `${o.floor}/${o.name}: ours ${fmt(o)} blender ${fmt(t!)}`);
      expect(bad).toEqual([]);
    });

    test('triangles roughly the same', () => {
      const bad = pairs.filter(([o, t]) => {
        if (!t) return false;
        const door = o.extras.role === 'door';            // bevelled leaves: our rounding has more segments
        return door ? o.tris > t.tris * 2 || o.tris < t.tris * 0.5 : Math.abs(o.tris - t.tris) > Math.max(4, t.tris * 0.15);
      }).map(([o, t]) => `${o.floor}/${o.name}: ${o.tris} vs ${t!.tris}`);
      expect(bad).toEqual([]);
    });

    test('the same materials, on as many triangles (the cap, the façade, the plinth, finishes)', () => {
      const bad = pairs.filter(([o, t]) => {
        if (!t) return false;
        const names = new Set([...Object.keys(o.mats), ...Object.keys(t.mats)]);
        if (o.extras.role === 'door') return [...names].some((m) => !o.mats[m] !== !t.mats[m]);
        // (under a sloping ceiling a profile's end face has points in a line: our triangulation
        // leaves those out, Blender's keeps them, a few triangles more)
        return [...names].some((m) => Math.abs((o.mats[m] ?? 0) - (t.mats[m] ?? 0)) > Math.max(8, (t.mats[m] ?? 0) * 0.2));
      }).map(([o, t]) => `${o.floor}/${o.name}: ${JSON.stringify(o.mats)} vs ${JSON.stringify(t!.mats)}`);
      expect(bad).toEqual([]);
    });

    test('a node loc z is the floor level; door origins on the hinge', () => {
      for (const b of builds) {
        for (const n of b.objects) expect(n.loc![2]).toBeCloseTo(b.z, 9);
        const f = house.floors.find((x) => x.id === b.key)!;
        for (const d of f.doors) {
          const n = b.objects.find((o) => o.extras?.src === d.src)!;
          expect(n.loc![0]).toBeCloseTo(d.hinge[0], 9);
          expect(n.loc![1]).toBeCloseTo(d.hinge[1], 9);
        }
      }
    });

    test('building data as Blender wrote it', () => {
      for (const b of builds) {
        const theirsBim = ref.building[b.key];
        // openings with heights of their own: Blender's builder never wrote them (#911)
        const { stairs: s1, ...a } = { ...b.bim, walls: b.bim.walls.map(({ op_heights, ...w }) => w) } as any;
        const { stairs: s2, ...c } = structuredClone(theirsBim);
        // Blender measured the 1.9 m headroom area to the room's outline (4.00 m of the 3.90 m strip: 15.6). It is inside
        // the walls now (#712): 3.79 m wide, 76 cells of 5 cm = 3.80 m, times 3.90 m = 14.82.
        if (name === 'features') for (const r of c.rooms) if (r.area_190 === 15.6) r.area_190 = 14.82;
        expect(near(a, c, 1e-4) ? a : [a, c]).toEqual(a);
        // run.py reads the stairs through matrix_world, which Blender only updates when something
        // makes it evaluate the scene: in the features house nothing does, so its basement's treads
        // came out a floor level (2.4 m) too high. The examples have it right; ours are relative to the floor.
        if (name !== 'features') expect(near(s1 ?? [], s2 ?? [], 1e-4)).toBe(true);
        else expect(near((s1 ?? []).map((st: any) => st.treads.map((t: any) => t.z - b.z)),
                         (s2 ?? []).map((st: any) => st.treads.map((t: any) => t.z)), 1e-3)).toBe(true);
      }
    });

    test('viewer data: rooms, motion, leaks, power', () => {
      for (const k of ['rooms', 'motion', 'leaks', 'power'] as const) {
        const mine = builds.flatMap((b) => b.twin[k].map((x) => ({ ...x, floor: b.key })));
        expect(near(mine, ref.twin[k], 1e-6) ? mine : [mine, ref.twin[k]]).toEqual(mine);
      }
      for (const b of builds) expect(b.twin.lamps).toEqual([]);
    });
  });
}

function fmt(r: RefObject): string {
  const f = (v: number[]) => '[' + v.map((x) => x.toFixed(4)).join(', ') + ']';
  return f(r.min) + '..' + f(r.max);
}
