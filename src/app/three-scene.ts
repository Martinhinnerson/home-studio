// The built model (wire.ts: the builder's SceneNode tree, house coordinates, z up) as three.js
// objects. Each mesh becomes one BufferGeometry with a group per material; loc/rot/scale become the
// object's transform; extras go to userData. The caller puts the result under a group turned -90°
// about x, so house coordinates map to three's y-up world as the GLB writer does: (x, y, z) -> (x, z, -y).

import * as THREE from 'three';
import type { Material } from '../geom/materials.ts';
import type { WireGroup, WireNode } from './wire.ts';
import { patternOfMaterial, patternUvs } from './patterns.ts';

export class MaterialCache {
  private cache = new Map<string, THREE.MeshStandardMaterial>();

  get(m: Material): THREE.MeshStandardMaterial {
    const key = `${m.key}|${m.name}|${m.color}|${m.rough}|${m.metal}|${m.alpha}|${m.emissive ?? ''}`;
    let t = this.cache.get(key);
    if (!t) {
      t = new THREE.MeshStandardMaterial({
        name: m.name,
        color: new THREE.Color(m.color),
        roughness: m.rough,
        metalness: m.metal,
        transparent: m.alpha < 1,
        opacity: m.alpha,
        side: THREE.DoubleSide,
        depthWrite: m.alpha >= 1,
      });
      t.shadowSide = THREE.BackSide;      // closed solids: no shadow acne on lit faces
      if (m.emissive) t.emissive = new THREE.Color(m.emissive);
      t.userData = { ...m.extras, key: m.key };
      const pat = patternOfMaterial(t);       // the card's pattern, drawn on the material (patterns.ts)
      if (pat?.texture) { t.map = pat.texture; t.color.set(0xffffff); }
      this.cache.set(key, t);
    }
    return t;
  }

  get size(): number {
    return this.cache.size;
  }

  /** Dispose of the materials no mesh under `roots` uses any more (after a rebuild: a repainted wall's old colour). */
  prune(roots: THREE.Object3D[]): number {
    const used = new Set<THREE.Material>();
    for (const r of roots) r.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m) for (const x of Array.isArray(m) ? m : [m]) used.add(x);
    });
    let n = 0;
    for (const [k, t] of this.cache) if (!used.has(t)) { t.dispose(); this.cache.delete(k); n++; }
    return n;
  }
}

export function meshGeometry(groups: WireGroup[], mats: MaterialCache): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } {
  const list = groups.filter((g) => g.pos.length);
  let n = 0;
  for (const g of list) n += g.pos.length;
  const one = list.length === 1;
  const pos = one ? list[0].pos : new Float32Array(n), nrm = one ? list[0].nrm : new Float32Array(n);
  const geometry = new THREE.BufferGeometry();
  const materials: THREE.Material[] = [];
  let o = 0, uv: Float32Array | null = null;
  for (const g of list) {
    if (!one) { pos.set(g.pos, o); nrm.set(g.nrm, o); }
    geometry.addGroup(o / 3, g.pos.length / 3, materials.length);
    const mat = mats.get(g.material);
    materials.push(mat);
    const pat = g.material.extras.pattern ? patternOfMaterial(mat) : null;
    if (pat) {                              // no texture coordinates in the model: from the house's x, y, z
      uv ??= new Float32Array((n / 3) * 2);
      uv.set(patternUvs(g.pos, g.nrm, pat.metres, !!pat.def.wall), (o / 3) * 2);
    }
    o += g.pos.length;
  }
  if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return { geometry, materials };
}

export function toThree(node: WireNode, mats: MaterialCache): THREE.Object3D {
  let obj: THREE.Object3D;
  if (node.groups?.some((g) => g.pos.length)) {
    const { geometry, materials } = meshGeometry(node.groups, mats);
    const m = new THREE.Mesh(geometry, materials);
    m.castShadow = true;
    m.receiveShadow = true;
    obj = m;
  } else obj = new THREE.Group();
  obj.name = node.name;
  if (node.loc) obj.position.set(node.loc[0], node.loc[1], node.loc[2]);
  if (node.rot) obj.rotation.z = (node.rot * Math.PI) / 180;
  if (node.scale) obj.scale.set(node.scale[0], node.scale[1], node.scale[2]);
  obj.userData = { ...(node.extras ?? {}) };
  for (const c of node.children ?? []) obj.add(toThree(c, mats));
  return obj;
}

/** Free the geometry of a subtree (materials are shared through the cache: MaterialCache.prune). */
export function dispose(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}

/** Roles of the walls' own objects, which hold several walls each (no src): picked by position.
 *  The windows' objects too: every window of a floor is in one ("Window frames", "Window glass"). */
export const WALL_PARTS = new Set(['walls', 'wall_upper', 'facade', 'trim', 'window']);

/** The extras that tell what a picked object is: the nearest ancestor (or itself) with src or uid;
 *  for the walls' and windows' shared objects the object itself with `wallPart` and its floor: the
 *  editor finds the wall (and the window) from where it was hit. */
export function pickInfo(obj: THREE.Object3D | null): { obj: THREE.Object3D; extras: Record<string, any> } | null {
  for (let o = obj; o; o = o.parent) {
    const x = o.userData as Record<string, any>;
    if (x && (x.uid || x.src)) return { obj: o, extras: x };
    if (x && WALL_PARTS.has(String(x.role))) {
      const floor = floorOf(o);
      return floor === null ? null : { obj: o, extras: { ...x, wallPart: true, floor } };
    }
  }
  return null;
}

/** The garden, a deck or a railing on it: what every level shows and lets one take (extras of a pick). */
export const isGarden = (x: Record<string, any>): boolean => x.role === 'ground_item' || x.role === 'deck';

/** The floor an object belongs to: its floor root's extras.floor (or its exterior group's), or null. */
export function floorOf(obj: THREE.Object3D | null): string | null {
  for (let o = obj; o; o = o.parent) {
    if (typeof o.userData?.exterior === 'string') return o.userData.exterior;
    if (o.userData?.floor !== undefined) return String(o.userData.floor);
  }
  return null;
}
