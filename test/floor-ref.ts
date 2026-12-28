// Test helpers for the floor builder: ha-home-studio's normalized house (Python's spec.normalize, saved
// as a fixture) in the shape of src/core/spec.ts, and a few lines that read a Blender .glb into
// per-object references (name, extras, bounding box in house coordinates, triangles).
//
// Regenerate the fixtures (needs ha-home-studio and Blender):
//   bun test/floor-ref.ts <ha-home-studio dir> <scratch dir>

import type { House, Floor, Wall, Opening } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { Mesh, type V3 } from '../src/geom/mesh.ts';

export interface RefObject {
  name: string;                 // without Blender's ".001"
  floor: string;
  extras: Record<string, unknown>;
  min: V3;
  max: V3;
  tris: number;
  mats: Record<string, number>; // triangles per material name
}

/** Python's normalized house -> spec.ts's House (openings as objects, stairs with src, roofs). */
export function fromPython(py: any): House {
  const floors: Floor[] = py.floors.map((f: any): Floor => ({
    ...f,
    walls: f.walls.map((w: any): Wall => {
      const ops: Opening[] = w.ops.map((o: any[]) => ({ a: o[0], b: o[1], kind: o[2], ...(o[3] ?? {}) }));
      const out: any = { ...w, ops };
      for (const k of ['facade', 'plinth', 'top']) if (out[k] === null) delete out[k];
      return out;
    }),
    stairs: f.stairs.map((s: any, i: number) => ({ ...s, src: `${f.id}.stairs[${i}]` })),
  }));
  const { roof, ...site } = py.site;
  return {
    format: 1, name: py.name, language: py.language ?? 'en', defaults: py.defaults,
    site: { ...site, roofs: roof ? [{ ...roof, name: 'Roof', src: 'site.roof' }] : [] },
    materials: py.materials ?? {}, floors, grid: py.grid, car: py.car, extra: py.twin,
  } as House;
}

/** The floor objects of a Blender-built house.glb: every mesh or empty under a floor_* root that is
 *  not furniture, a device or a lamp (those are another task's). */
export function readGlb(bytes: Uint8Array): RefObject[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  const binStart = 20 + jl + 8;
  const bin = bytes.subarray(binStart);
  const out: RefObject[] = [];
  for (const root of j.nodes) {
    if (!root.extras?.floor || !root.children) continue;
    for (const ci of root.children) {
      const n = j.nodes[ci];
      const ex = n.extras ?? {};
      if (ex.uid || ex.lamp || ex.exterior || ['furniture', 'device', 'lamp', 'ground', 'ground_item', 'fitting'].includes(ex.role)) continue;
      if (/^(Lamp|Glow|Light) /.test(n.name)) continue;
      const t = n.translation ?? [0, 0, 0], q = n.rotation ?? [0, 0, 0, 1];
      const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
      let tris = 0;
      const mats: Record<string, number> = {};
      if (n.mesh !== undefined) {
        for (const p of j.meshes[n.mesh].primitives) {
          const acc = j.accessors[p.attributes.POSITION];
          const bv = j.bufferViews[acc.bufferView];
          const f = new Float32Array(bin.buffer, bin.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * 3);
          const nt = (p.indices !== undefined ? j.accessors[p.indices].count : acc.count) / 3;
          tris += nt;
          const mn = p.material !== undefined ? j.materials[p.material].name : '';
          mats[mn] = (mats[mn] ?? 0) + nt;
          for (let i = 0; i < acc.count; i++) {
            const g = rotate(q, [f[3 * i], f[3 * i + 1], f[3 * i + 2]]);
            const gl = [g[0] + t[0], g[1] + t[1], g[2] + t[2]];
            const h: V3 = [gl[0], -gl[2], gl[1]];          // glTF y-up -> house z-up
            for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], h[k]); max[k] = Math.max(max[k], h[k]); }
          }
        }
      }
      out.push({ name: n.name.replace(/\.\d{3}$/, ''), floor: root.extras.floor, extras: ex, min, max, tris, mats });
    }
  }
  return out;
}

function rotate(q: number[], v: number[]): number[] {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

/** The same for what buildFloor made: world bounding box (loc, rot applied) and triangles. */
export function refOf(node: SceneNode, floor: string): RefObject {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  const loc = node.loc ?? [0, 0, 0], r = ((node.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  if (node.mesh) {
    for (const g of node.mesh.groups.values()) {
      for (let i = 0; i < g.pos.length; i += 3) {
        const x = g.pos[i], y = g.pos[i + 1], z = g.pos[i + 2];
        const h: V3 = [x * c - y * s + loc[0], x * s + y * c + loc[1], z + loc[2]];
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], h[k]); max[k] = Math.max(max[k], h[k]); }
      }
    }
  }
  const mats: Record<string, number> = {};
  for (const g of node.mesh?.groups.values() ?? []) if (g.pos.length) mats[g.material.name] = (mats[g.material.name] ?? 0) + g.pos.length / 9;
  return { name: node.name, floor, extras: node.extras ?? {}, min, max, tris: node.mesh?.triangles() ?? 0, mats };
}

/** ha-home-studio site.py's ceiling() (task D ports it for real): a floor under a gable or hip roof,
 *  or a sloping ceiling given on its own. Returns [ceil, kinks, knee] or null. */
export function siteCeiling(fs: any, roof: any): [(x: number, y: number) => number, [number[], number[]], number | null] | null {
  const c = fs.ceiling, r = roof ?? {};
  if (c && typeof c === 'object' && 'slope' in c) {
    const full = fs.height, knee = c.knee ?? 1, slope = c.slope, across = c.across ?? 'y', lo = c.from, hi = c.to;
    const flats: number[][] = c.flat ?? [];
    const ceil = (x: number, y: number) => {
      if (flats.some((q) => q[0] <= x && x <= q[2] && q[1] <= y && y <= q[3])) return full;
      const u = across === 'y' ? y : x;
      return Math.min(full, knee + Math.max(0, Math.min(u - lo, hi - u)) * slope);
    };
    const run = (full - knee) / slope, ks = [lo + run, hi - run];
    const fx = flats.flatMap((q) => [q[0], q[2]]), fy = flats.flatMap((q) => [q[1], q[3]]);
    return [ceil, across === 'y' ? [fx, [...ks, ...fy]] : [[...ks, ...fx], fy], null];
  }
  if (c == null || c === false || (r.type ?? 'gable') === 'flat') return null;
  const knee = typeof c === 'object' ? c.knee ?? 1 : Number(c);
  const outer = fs.walls.filter((w: any) => w.outer).map((w: any) => w.rect);
  if (!outer.length) return null;
  const x0 = Math.min(...outer.map((q: number[]) => q[0])), y0 = Math.min(...outer.map((q: number[]) => q[1]));
  const x1 = Math.max(...outer.map((q: number[]) => q[2])), y1 = Math.max(...outer.map((q: number[]) => q[3]));
  const slope = Math.tan(((r.pitch ?? 35) * Math.PI) / 180), full = fs.height;
  const axis = r.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y'), hip = r.type === 'hip';
  const run = (full - knee) / slope;
  const ceil = (x: number, y: number) => {
    const ds = [...(axis === 'x' ? [y - y0, y1 - y] : [x - x0, x1 - x]),
                ...(hip && axis === 'x' ? [x - x0, x1 - x] : hip ? [y - y0, y1 - y] : [])];
    return Math.min(full, knee + Math.max(0, Math.min(...ds)) * slope);
  };
  return [ceil, [axis === 'y' || hip ? [x0 + run, x1 - run] : [], axis === 'x' || hip ? [y0 + run, y1 - run] : []], knee];
}

// bun test/floor-ref.ts <ha-home-studio dir> <scratch dir>: builds both examples with Python and
// Blender and saves the fixtures this test reads
if (import.meta.main) {
  const [src, scratch] = process.argv.slice(2);
  const { $ } = await import('bun');
  const houses: [string, string][] = [['small-villa', `${src}/examples/small-villa/house.yaml`],
    ['bungalow', `${src}/examples/bungalow/house.yaml`], ['features', `${import.meta.dir}/fixtures/floor-features.yaml`]];
  for (const [h, file] of houses) {
    const py = (await $`cd ${src} && uv run python -c ${'from home_studio_ha import spec; import json, sys; print(json.dumps(spec.normalize(spec.load(sys.argv[1]))))'} ${file}`.text());
    const norm = JSON.parse(py);
    delete norm.dir;                                       // a local path
    await Bun.write(`${import.meta.dir}/fixtures/floor-${h}.normalized.json`, JSON.stringify(norm, null, 1));
    await $`cd ${src} && uv run home-studio-ha build ${file} --out ${scratch}/floor-${h}`.quiet();
    const refs = readGlb(new Uint8Array(await Bun.file(`${scratch}/floor-${h}/house.glb`).arrayBuffer()));
    const building = JSON.parse(await Bun.file(`${scratch}/floor-${h}/building.json`).text());
    const twin = JSON.parse(await Bun.file(`${scratch}/floor-${h}/twin.json`).text());
    const round = (v: number) => Math.round(v * 1e5) / 1e5;
    await Bun.write(`${import.meta.dir}/fixtures/floor-${h}.blender.json`, JSON.stringify({
      objects: refs.map((r) => ({ ...r, min: r.min.map(round), max: r.max.map(round) })),
      building: building.floors,
      twin: { rooms: twin.rooms, motion: twin.motion, leaks: twin.leaks, power: twin.power },
    }, null, 1));
    console.log(h, refs.length, 'objects');
  }
}

/** A stair cut at the floor's view height is two objects ("Stairs 1" and "Stairs 1 upper"): the one
 *  Blender made again (stair_cut is ours). dropWells: without the balustrades round stairwell openings. */
export function foldStairCut(nodes: SceneNode[], dropWells = false): SceneNode[] {
  const out: SceneNode[] = [];
  for (const n of nodes) {
    if (dropWells && n.extras?.well) continue;
    const base = n.extras?.upper && n.extras.role === 'stairs' ? out.find((o) => o.name + ' upper' === n.name) : undefined;
    if (base) {
      const m = new Mesh();
      if (base.mesh) m.add(base.mesh);
      if (n.mesh) m.add(n.mesh, [n.loc![0] - base.loc![0], n.loc![1] - base.loc![1], n.loc![2] - base.loc![2]]);
      base.mesh = m;
      continue;
    }
    if (n.extras && 'stair_cut' in n.extras) { const { stair_cut: _, ...extras } = n.extras; out.push({ ...n, extras }); } else out.push(n);
  }
  return out;
}
