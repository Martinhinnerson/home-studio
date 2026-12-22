// Helpers for the model feature tests: build a house file from test/fixtures/model/ and look at
// what came out (every node flattened, bounds, materials, triangles under a point).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import type { House } from '../src/core/spec.ts';
import type { BuildResult, SceneNode } from '../src/geom/scene.ts';
import type { V3 } from '../src/geom/mesh.ts';
import { boundsOf } from './site-ref.ts';
import { foldStairCut } from './floor-ref.ts';

export const MODEL = join(import.meta.dir, 'fixtures/model');

export interface Built { house: House; result: BuildResult; nodes: SceneNode[]; get(name: string): SceneNode; all(prefix: string): SceneNode[] }

export async function buildModel(file: string, edit?: (raw: any) => void): Promise<Built> {
  const text = readFileSync(join(MODEL, file), 'utf8');
  const { house } = edit ? { house: loadEdited(text, edit) } : loadHouse(text, { dir: MODEL });
  const result = await build(house, { readFile: async () => { throw new Error('no models here'); }, now: new Date(0) });
  const nodes: SceneNode[] = [];
  const walk = (n: SceneNode) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  nodes.splice(0, nodes.length, ...foldStairCut(nodes));     // a stair cut at the floor's view height is one stair here
  return {
    house, result, nodes,
    get(name: string) {
      const n = nodes.find((x) => x.name === name);
      if (!n) throw new Error(`no node '${name}' (have: ${nodes.map((x) => x.name).join(', ')})`);
      return n;
    },
    all: (prefix: string) => nodes.filter((x) => x.name.startsWith(prefix)),
  };
}

export function loadEdited(text: string, edit: (raw: any) => void): House {
  const { HouseDocument, normalize } = require('../src/core/index.ts');
  const raw = HouseDocument.parse(text).raw();
  edit(raw);
  return normalize(raw);
}

export function loadModel(file: string): any {
  const { HouseDocument } = require('../src/core/index.ts');
  return HouseDocument.parse(readFileSync(join(MODEL, file), 'utf8')).raw();
}

export const bounds = boundsOf;

/** The keys of a node's materials. */
export const materials = (n: SceneNode): string[] => [...(n.mesh?.groups.keys() ?? [])].map((m) => m.key);

/** Every triangle of a node in house coordinates (its loc and turn applied). */
export function triangles(n: SceneNode): { p: [V3, V3, V3]; material: string }[] {
  const out: { p: [V3, V3, V3]; material: string }[] = [];
  const loc = n.loc ?? [0, 0, 0], r = ((n.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  for (const g of n.mesh?.groups.values() ?? []) {
    for (let i = 0; i < g.pos.length; i += 9) {
      const p = [0, 1, 2].map((k) => {
        const x = g.pos[i + 3 * k], y = g.pos[i + 3 * k + 1], z = g.pos[i + 3 * k + 2];
        return [x * c - y * s + loc[0], x * s + y * c + loc[1], z + loc[2]] as V3;
      }) as [V3, V3, V3];
      out.push({ p, material: g.material.key });
    }
  }
  return out;
}

/** The heights at which a node's triangles cover the point (x, y) seen from above. */
export function hitsAt(n: SceneNode, x: number, y: number): number[] {
  const out: number[] = [];
  for (const { p } of triangles(n)) {
    const [a, b, c] = p;
    const d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(d) < 1e-12) continue;
    const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / d;
    const v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / d;
    if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
    out.push(a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
  }
  return out;
}
