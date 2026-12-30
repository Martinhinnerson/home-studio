// Whether the garden's ground runs through a floor's rooms (#993). A house file's ground has a hole under every
// building, so it can stay in sight from a walk-out floor, its terrace and its windows. An older model's ground is one
// slab right under the house: from a basement it would be seen across the rooms.
import * as THREE from 'three';

/** `spots`: places in the floor's rooms (three.js x, z); from `lo` to `hi`: the rooms' air, m. */
export function groundInside(ground: readonly THREE.Mesh[], spots: readonly { x: number; z: number }[], lo: number, hi: number): boolean {
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), hits: THREE.Intersection[] = [];
  for (const { x, z } of spots) for (const m of ground) {
    ray.set(new THREE.Vector3(x, hi, z), down);
    ray.far = hi - lo;
    THREE.Mesh.prototype.raycast.call(m, ray, hits);      // the land past the plot takes no taps: its own raycast is off
    if (hits.length) return true;
  }
  return false;
}
