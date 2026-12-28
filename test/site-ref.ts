// Test helpers for the site, roofs, furniture and lamps: ha-home-studio's normalized house (Python's
// spec.normalize, saved as a fixture) in the shape of src/core/spec.ts, a reader for Blender's
// house.glb (every object with its extras and bounding box in house coordinates), and a ReadFile
// for the model library.
//
// Regenerate the fixtures (needs ha-home-studio and Blender):
//   bun test/site-ref.ts <ha-home-studio dir> <scratch dir>

import { join } from 'node:path';
import type { House, Floor, Wall, Opening, Item } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import type { V3 } from '../src/geom/mesh.ts';

export const ROOT = join(import.meta.dir, '..');

export interface RefObject {
  name: string;                 // as exported (with Blender's ".001")
  floor: string;
  exterior: boolean;
  extras: Record<string, unknown>;
  min: V3;
  max: V3;
}

export interface Ref {
  objects: RefObject[];
  lamps: Record<string, unknown>[];
  roof: Record<string, unknown> | null;
  devices: Record<string, unknown>[];
}

/** Python's normalized house -> spec.ts's House: openings as objects, items with src, roofs as a list. */
export function fromPython(py: any): House {
  const items = (list: any[], sec: string, name: string): Item[] => (list ?? []).map((it, i) => ({ ...it, src: `${sec}.${name}[${i}]` }));
  const floors: Floor[] = py.floors.map((f: any): Floor => ({
    ...f,
    walls: f.walls.map((w: any): Wall => {
      const ops: Opening[] = w.ops.map((o: any[]) => ({ a: o[0], b: o[1], kind: o[2], ...(o[3] ?? {}) }));
      const out: any = { ...w, ops };
      for (const k of ['facade', 'plinth', 'top']) if (out[k] === null) delete out[k];
      return out;
    }),
    stairs: f.stairs.map((s: any, i: number) => ({ ...s, src: `${f.id}.stairs[${i}]` })),
    furniture: items(f.furniture, f.id, 'furniture'),
    devices: items(f.devices, f.id, 'devices').map((d) => ({ ...d, type: d.type ?? 'box' })),
    lamps: items(f.lamps, f.id, 'lamps'),
  }));
  const { roof, outdoor, ...site } = py.site;
  const roofs = roof ? [{ type: 'gable', pitch: 35, overhang: 0.4, material: 'roof_tiles', gutters: 'roof_metal', ...roof, name: 'Roof', src: 'site.roof' }] : [];
  return {
    format: 1, name: py.name, language: py.language ?? 'en', defaults: py.defaults,
    site: { ...site, roofs, outdoor: items(outdoor, 'site', 'outdoor') },
    materials: py.materials ?? {}, floors, grid: py.grid, car: py.car, extra: py.twin,
  } as House;
}

export async function loadFixture(name: string): Promise<{ house: House; ref: Ref }> {
  const py = JSON.parse(await Bun.file(join(import.meta.dir, `fixtures/site-${name}.normalized.json`)).text());
  const ref = JSON.parse(await Bun.file(join(import.meta.dir, `fixtures/site-${name}.blender.json`)).text());
  return { house: fromPython(py), ref };
}

/** Reads "library:..." from the repository's library/, other paths relative to `dir`. */
export function readFileFor(dir: string) {
  return async (path: string): Promise<Uint8Array> => {
    const p = path.startsWith('library:') ? join(ROOT, 'library', path.slice(8)) : join(dir, path);
    const f = Bun.file(p);
    if (!(await f.exists())) throw new Error(`no file ${p}`);
    return new Uint8Array(await f.arrayBuffer());
  };
}

/** Every object under a floor root of a Blender-built house.glb (and under its exterior). */
export function readRef(bytes: Uint8Array): RefObject[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  const bin = bytes.subarray(20 + jl + 8);
  const out: RefObject[] = [];
  const visit = (ni: number, floor: string, exterior: boolean, parentT: number[]) => {
    const n = j.nodes[ni];
    const t = n.translation ?? [0, 0, 0], q = n.rotation ?? [0, 0, 0, 1];
    if (n.extras?.exterior) {
      for (const ci of n.children ?? []) visit(ci, floor, true, [parentT[0] + t[0], parentT[1] + t[1], parentT[2] + t[2]]);
      return;
    }
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    if (n.mesh !== undefined) {
      for (const p of j.meshes[n.mesh].primitives) {
        const acc = j.accessors[p.attributes.POSITION];
        const bv = j.bufferViews[acc.bufferView];
        const f = new Float32Array(bin.buffer, bin.byteOffset + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * 3);
        for (let i = 0; i < acc.count; i++) {
          const g = rotate(q, [f[3 * i], f[3 * i + 1], f[3 * i + 2]]);
          const gl = [g[0] + t[0] + parentT[0], g[1] + t[1] + parentT[1], g[2] + t[2] + parentT[2]];
          const h: V3 = [gl[0], -gl[2], gl[1]];
          for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], h[k]); max[k] = Math.max(max[k], h[k]); }
        }
      }
    }
    out.push({ name: n.name, floor, exterior, extras: n.extras ?? {}, min, max });
  };
  for (const root of j.nodes) {
    if (!root.extras?.floor || !root.children) continue;
    for (const ci of root.children) visit(ci, root.extras.floor, false, [0, 0, 0]);
  }
  return out;
}

function rotate(q: number[], v: number[]): number[] {
  const [x, y, z, w] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

/** A built node's world bounding box (loc, rot and scale applied). */
export function boundsOf(node: SceneNode): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  const loc = node.loc ?? [0, 0, 0], sc = node.scale ?? [1, 1, 1];
  const r = ((node.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  for (const g of node.mesh?.groups.values() ?? []) {
    for (let i = 0; i < g.pos.length; i += 3) {
      const x = g.pos[i] * sc[0], y = g.pos[i + 1] * sc[1], z = g.pos[i + 2] * sc[2];
      const h: V3 = [x * c - y * s + loc[0], x * s + y * c + loc[1], z + loc[2]];
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], h[k]); max[k] = Math.max(max[k], h[k]); }
    }
  }
  return { min, max };
}

// bun test/site-ref.ts <ha-home-studio dir> <scratch dir>
if (import.meta.main) {
  const [src, scratch] = process.argv.slice(2);
  const { $ } = await import('bun');
  for (const h of ['small-villa', 'bungalow']) {
    const file = `${src}/examples/${h}/house.yaml`;
    const py = await $`cd ${src} && uv run python -c ${'from home_studio_ha import spec; import json, sys; h = spec.normalize(spec.load(sys.argv[1])); h.pop("dir", None); print(json.dumps(h, ensure_ascii=False))'} ${file}`.text();
    await Bun.write(join(import.meta.dir, `fixtures/site-${h}.normalized.json`), JSON.stringify(JSON.parse(py), null, 1));
    await $`cd ${src} && uv run home-studio-ha build ${file} --out ${scratch}/site-${h}`.quiet();
    const refs = readRef(new Uint8Array(await Bun.file(`${scratch}/site-${h}/house.glb`).arrayBuffer()))
      .filter((r) => ['furniture', 'ground_item', 'lamp', 'roof', 'ground'].includes(String(r.extras.role)) || r.name.startsWith('Facade gable'));
    const twin = JSON.parse(await Bun.file(`${scratch}/site-${h}/twin.json`).text());
    const round = (v: number) => Math.round(v * 1e5) / 1e5;
    await Bun.write(join(import.meta.dir, `fixtures/site-${h}.blender.json`), JSON.stringify({
      objects: refs.map((r) => ({ ...r, min: r.min.map(round), max: r.max.map(round) })),
      lamps: twin.lamps, roof: twin.site.roof ?? null, devices: twin.devices,
    }, null, 1));
    console.log(h, refs.length, 'objects');
  }
}
