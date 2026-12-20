// The built model as plain data that crosses to and from the build worker: a SceneNode tree with
// each mesh's groups as Float32Arrays (transferred, not copied), and a hash per floor root so only
// the floors whose model changed are sent and turned into three.js again. No DOM, no three.js.

import type { Material } from '../geom/materials.ts';
import type { SceneNode } from '../geom/scene.ts';

export interface WireGroup { material: Material; pos: Float32Array; nrm: Float32Array }

export interface WireNode {
  name: string;
  loc?: [number, number, number];
  rot?: number;
  scale?: [number, number, number];
  extras?: Record<string, unknown>;
  groups?: WireGroup[];
  children?: WireNode[];
}

/** A floor root: its key (extras.floor), its model's hash and, when it changed, the model. */
export interface WireRoot { key: string; hash: string; node?: WireNode }

export function toWire(n: SceneNode): WireNode {
  const out: WireNode = { name: n.name };
  if (n.loc) out.loc = [n.loc[0], n.loc[1], n.loc[2]];
  if (n.rot) out.rot = n.rot;
  if (n.scale) out.scale = [n.scale[0], n.scale[1], n.scale[2]];
  if (n.extras) out.extras = n.extras;
  if (n.mesh && !n.mesh.empty) {
    out.groups = [];
    for (const g of n.mesh.groups.values()) {
      if (!g.pos.length) continue;
      out.groups.push({ material: g.material, pos: new Float32Array(g.pos), nrm: new Float32Array(g.nrm) });
    }
  }
  if (n.children?.length) out.children = n.children.map(toWire);
  return out;
}

export function rootKey(n: { name: string; extras?: Record<string, unknown> }): string {
  return n.extras?.floor !== undefined ? String(n.extras.floor) : n.name;
}

/** A hash of everything that shows: names, transforms, extras, materials and every vertex. */
export function hashWire(n: WireNode): string {
  let h1 = 0x811c9dc5 | 0, h2 = 0x9e3779b9 | 0;
  const mix = (v: number) => {
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ v, 0x5bd1e995) ^ (h2 >>> 15);
  };
  const str = (s: string) => { for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i)); mix(0); };
  const walk = (x: WireNode) => {
    str(x.name);
    str(JSON.stringify([x.loc ?? null, x.rot ?? 0, x.scale ?? null, x.extras ?? null]));
    for (const g of x.groups ?? []) {
      str(JSON.stringify(g.material));
      for (const a of [g.pos, g.nrm]) {
        const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
        mix(u.length);
        for (let i = 0; i < u.length; i++) mix(u[i]);
      }
    }
    mix(x.children?.length ?? 0);
    for (const c of x.children ?? []) walk(c);
  };
  walk(n);
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

/** The buffers to transfer with a message. */
export function buffers(n: WireNode, out: ArrayBuffer[] = []): ArrayBuffer[] {
  for (const g of n.groups ?? []) out.push(g.pos.buffer as ArrayBuffer, g.nrm.buffer as ArrayBuffer);
  for (const c of n.children ?? []) buffers(c, out);
  return out;
}

/** The roots of a build, each with its hash; the model only for the roots whose hash isn't in `sent`
 *  (the hashes last sent, by key), which is updated. */
export function wireRoots(nodes: SceneNode[], sent: Map<string, string>): WireRoot[] {
  const out: WireRoot[] = [];
  const keys = new Set<string>();
  for (const n of nodes) {
    const node = toWire(n);
    const key = rootKey(n), hash = hashWire(node);
    keys.add(key);
    if (sent.get(key) === hash) out.push({ key, hash });
    else {
      sent.set(key, hash);
      out.push({ key, hash, node });
    }
  }
  for (const k of [...sent.keys()]) if (!keys.has(k)) sent.delete(k);
  return out;
}
