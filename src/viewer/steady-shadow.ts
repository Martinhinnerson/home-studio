// The sun's shadow map while one walks (#992). It covers a square round one point and is drawn anew when that point
// moves. Moved by a part of its own pixel (16 mm at 2048 over 32 m) every shadow's edge and every face the sun grazes
// is cut into pixels in another way, so they crawl at each step and each turn of the head. Moved by whole pixels,
// every spot keeps the very same shadow.
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);

/** The point nearest `p` on the map's own grid (`dir`: towards the sun, `step`: m, whole pixels of the map), into `out`. */
export function onShadowGrid(p: THREE.Vector3, dir: THREE.Vector3, step: number, out: THREE.Vector3): THREE.Vector3 {
  // the axes three.js gives the light's camera (Matrix4.lookAt with y up)
  const z = dir.clone().normalize(), x = new THREE.Vector3().crossVectors(UP, z);
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
  const y = new THREE.Vector3().crossVectors(z, x.normalize()), at = (a: THREE.Vector3) => Math.round(p.dot(a) / step) * step;
  const u = at(x), v = at(y), w = at(z);
  return out.set(0, 0, 0).addScaledVector(x, u).addScaledVector(y, v).addScaledVector(z, w);
}

/** How many pixels the map moves at a time: about 25 cm at 2048, so most frames of a walk need no new map. */
export const SHADOW_STEP = 16;
