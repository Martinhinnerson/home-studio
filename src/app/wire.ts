// The built model as plain data that crosses to and from the build worker: a SceneNode tree with
// each mesh's groups as Float32Arrays (transferred, not copied), and a hash per floor root so only
// the floors whose model changed are sent and turned into three.js again. No DOM, no three.js.

import type { Material } from '../geom/materials.ts';
import type { SceneNode } from '../geom/scene.ts';
import type { Mesh } from '../geom/mesh.ts';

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

/** A floor root that changed, as the difference from the one sent before (`from`, its hash): the root itself without
 *  its children, and for each child now either its model or the place it had among the children before. Deleting a
 *  wall changes the walls' objects of its floor, not the ground and the two hundred trees that share its root. */
export interface WirePatch { from: string; top: WireNode; children: (WireNode | number)[] }

/** A floor root: its key (extras.floor), its model's hash and, when it changed, the model (`node`) or what changed
 *  in it (`patch`). */
export interface WireRoot { key: string; hash: string; node?: WireNode; patch?: WirePatch }

/** Whether the root comes with something to show. */
export const changedRoot = (r: WireRoot): boolean => !!(r.node || r.patch);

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

class Hash {
  private h1 = 0x811c9dc5 | 0;
  private h2 = 0x9e3779b9 | 0;
  mix(v: number): void {
    this.h1 = Math.imul(this.h1 ^ v, 0x01000193);
    this.h2 = Math.imul(this.h2 ^ v, 0x5bd1e995) ^ (this.h2 >>> 15);
  }
  str(s: string): void { for (let i = 0; i < s.length; i++) this.mix(s.charCodeAt(i)); this.mix(0); }
  group(g: WireGroup): void {
    this.str(JSON.stringify(g.material));
    for (const a of [g.pos, g.nrm]) {
      const u = new Uint32Array(a.buffer, a.byteOffset, a.length);
      let h1 = this.h1, h2 = this.h2;
      h1 = Math.imul(h1 ^ u.length, 0x01000193);
      h2 = Math.imul(h2 ^ u.length, 0x5bd1e995) ^ (h2 >>> 15);
      for (let i = 0; i < u.length; i++) {
        const v = u[i]!;
        h1 = Math.imul(h1 ^ v, 0x01000193);
        h2 = Math.imul(h2 ^ v, 0x5bd1e995) ^ (h2 >>> 15);
      }
      this.h1 = h1; this.h2 = h2;
    }
  }
  done(): string { return (this.h1 >>> 0).toString(36) + (this.h2 >>> 0).toString(36); }
}

/** A hash of everything that shows: names, transforms, extras, materials and every vertex. */
export function hashWire(n: WireNode): string {
  const h = new Hash();
  const walk = (x: WireNode) => {
    h.str(x.name);
    h.str(JSON.stringify([x.loc ?? null, x.rot ?? 0, x.scale ?? null, x.extras ?? null]));
    for (const g of x.groups ?? []) h.group(g);
    h.mix(x.children?.length ?? 0);
    for (const c of x.children ?? []) walk(c);
  };
  walk(n);
  return h.done();
}

/** The buffers to transfer with a message. */
export function buffers(n: WireNode, out: ArrayBuffer[] = []): ArrayBuffer[] {
  for (const g of n.groups ?? []) out.push(g.pos.buffer as ArrayBuffer, g.nrm.buffer as ArrayBuffer);
  for (const c of n.children ?? []) buffers(c, out);
  return out;
}

/** The buffers to transfer with a root, whole or as a patch. */
export function rootBuffers(r: WireRoot, out: ArrayBuffer[] = []): ArrayBuffer[] {
  if (r.node) buffers(r.node, out);
  if (r.patch) { buffers(r.patch.top, out); for (const c of r.patch.children) if (typeof c !== 'number') buffers(c, out); }
  return out;
}

/** What wireRoots remembers between builds: the hash of each mesh it has read, by the mesh itself. A mesh that a
 *  build took from the build before (src/geom/keep.ts) is the same object and is not read again. Only for builds
 *  whose kept meshes are never changed, which is what a BuildKeep promises. */
export type WireMemo = WeakMap<Mesh, string>;

/** toWire for one build: a mesh is made into arrays once, also when it was read for its hash first. */
class Wirer {
  private made = new Map<Mesh, WireGroup[]>();
  constructor(private memo?: WireMemo) {}

  /** `send`: the arrays go into a node that is sent, so they are not handed out again (two nodes may share a mesh,
   *  and an array can be transferred once). */
  groups(m: Mesh, send = false): WireGroup[] {
    let g = this.made.get(m);
    if (!g) {
      g = [];
      for (const x of m.groups.values()) if (x.pos.length) g.push({ material: x.material, pos: new Float32Array(x.pos), nrm: new Float32Array(x.nrm) });
      if (!send) this.made.set(m, g);
    } else if (send) this.made.delete(m);
    return g;
  }

  /** A hash of everything that shows in `n` and under it (as hashWire, but a mesh counts by its own hash). */
  hash(n: SceneNode): string {
    const h = new Hash();
    const walk = (x: SceneNode) => {
      h.str(x.name);
      h.str(JSON.stringify([x.loc ?? null, x.rot ?? 0, x.scale ?? null, x.extras ?? null]));
      if (x.mesh && !x.mesh.empty) {
        let mh = this.memo?.get(x.mesh);
        if (mh === undefined) {
          const one = new Hash();
          for (const g of this.groups(x.mesh)) one.group(g);
          mh = one.done();
          this.memo?.set(x.mesh, mh);
        }
        h.str(mh);
      } else h.mix(0);
      h.mix(x.children?.length ?? 0);
      for (const c of x.children ?? []) walk(c);
    };
    walk(n);
    return h.done();
  }

  wire(n: SceneNode, deep = true): WireNode {
    const out: WireNode = { name: n.name };
    if (n.loc) out.loc = [n.loc[0], n.loc[1], n.loc[2]];
    if (n.rot) out.rot = n.rot;
    if (n.scale) out.scale = [n.scale[0], n.scale[1], n.scale[2]];
    if (n.extras) out.extras = n.extras;
    if (n.mesh && !n.mesh.empty) out.groups = this.groups(n.mesh, true);
    if (deep && n.children?.length) out.children = n.children.map((c) => this.wire(c));
    return out;
  }
}

/** The roots of a build, each with its hash; the model only for the roots whose hash isn't in `sent`
 *  (the hashes last sent, by key), which is updated. With `parts` (the children's hashes last sent, by key; updated
 *  too) a root sent before comes as a patch: only its children that are not among the ones sent. With `memo`, a mesh
 *  kept from an earlier build is neither read nor copied again unless its object is sent. */
export function wireRoots(nodes: SceneNode[], sent: Map<string, string>, parts?: Map<string, string[]>, memo?: WireMemo): WireRoot[] {
  const out: WireRoot[] = [];
  const keys = new Set<string>();
  const w = new Wirer(memo);
  for (const n of nodes) {
    const key = rootKey(n);
    const top = w.wire(n, false);
    const kids = (n.children ?? []).map((c) => w.hash(c));
    // the root's hash is made from its children's, so each vertex is read once
    const hash = hashWire({ ...top, extras: { ...(top.extras ?? {}), '#': kids } });
    keys.add(key);
    const before = sent.get(key), had = parts?.get(key);
    if (before === hash) out.push({ key, hash });
    else {
      sent.set(key, hash);
      parts?.set(key, kids);
      const children = n.children ?? [];
      // a patch only between two plain groups of children (a root with a mesh of its own is sent whole)
      if (before !== undefined && had && !top.groups) {
        const at = new Map<string, number[]>();
        had.forEach((h, i) => { const l = at.get(h); if (l) l.push(i); else at.set(h, [i]); });
        out.push({ key, hash, patch: { from: before, top, children: kids.map((h, i) => at.get(h)?.shift() ?? w.wire(children[i]!)) } });
      }
      else out.push({ key, hash, node: children.length ? { ...top, children: children.map((c) => w.wire(c)) } : top });
    }
  }
  for (const k of [...sent.keys()]) if (!keys.has(k)) { sent.delete(k); parts?.delete(k); }
  return out;
}
