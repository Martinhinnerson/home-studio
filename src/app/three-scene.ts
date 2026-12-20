// The builder's SceneNode tree (house coordinates, z up) as three.js objects. Each mesh becomes one
// BufferGeometry with a group per material; loc/rot/scale become the object's transform; extras
// go to userData. The caller puts the result under a group turned -90° about x, so house
// coordinates map to three's y-up world as the GLB writer does: (x, y, z) -> (x, z, -y).

import * as THREE from 'three';
import type { Material } from '../geom/materials.ts';
import type { Mesh } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';

export class MaterialCache {
  private cache = new Map<string, THREE.MeshStandardMaterial>();

  get(m: Material): THREE.MeshStandardMaterial {
    const key = `${m.key}|${m.color}|${m.rough}|${m.metal}|${m.alpha}|${m.emissive ?? ''}`;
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
      this.cache.set(key, t);
    }
    return t;
  }

  /** Every material made so far (to give them all the same clipping planes). */
  all(): THREE.MeshStandardMaterial[] {
    return [...this.cache.values()];
  }
}

export function meshGeometry(mesh: Mesh, mats: MaterialCache): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } {
  let n = 0;
  for (const g of mesh.groups.values()) n += g.pos.length;
  const pos = new Float32Array(n), nrm = new Float32Array(n);
  const geometry = new THREE.BufferGeometry();
  const materials: THREE.Material[] = [];
  let o = 0;
  for (const g of mesh.groups.values()) {
    if (!g.pos.length) continue;
    pos.set(g.pos, o);
    nrm.set(g.nrm, o);
    geometry.addGroup(o / 3, g.pos.length / 3, materials.length);
    materials.push(mats.get(g.material));
    o += g.pos.length;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return { geometry, materials };
}

export function toThree(node: SceneNode, mats: MaterialCache): THREE.Object3D {
  let obj: THREE.Object3D;
  if (node.mesh && !node.mesh.empty) {
    const { geometry, materials } = meshGeometry(node.mesh, mats);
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

/** Free the geometry of a subtree (materials are shared through the cache). */
export function dispose(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}

/** The extras that tell what a picked object is: the nearest ancestor (or itself) with src or uid. */
export function pickInfo(obj: THREE.Object3D | null): { obj: THREE.Object3D; extras: Record<string, any> } | null {
  for (let o = obj; o; o = o.parent) {
    const x = o.userData as Record<string, any>;
    if (x && (x.uid || x.src)) return { obj: o, extras: x };
  }
  return null;
}

/** The floor root an object is under (extras.floor), or null (site). */
export function floorOf(obj: THREE.Object3D | null): string | null {
  for (let o = obj; o; o = o.parent) if (o.userData?.floor !== undefined) return String(o.userData.floor);
  return null;
}
