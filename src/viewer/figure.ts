// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Game mode's small figure: the one you steer and the ones that stand about.
import * as THREE from 'three';

export function makeFigure(shirt, ghost, low) {
  const M = (c) => low ? new THREE.MeshLambertMaterial({ color: c }) : new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 });
  const g = new THREE.Group(), part = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  const skin = M(0xf1c7a1), dark = M(0x2b2d33);
  part(new THREE.CapsuleGeometry(0.17, 0.3, 6, 16), M(shirt), 0, 0.47, 0);
  part(new THREE.SphereGeometry(0.2, 20, 14), skin, 0, 0.95, 0);
  part(new THREE.SphereGeometry(0.21, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), M(0x5a3b24), 0, 0.97, -0.02).rotation.x = -0.25;   // hair
  for (const s of [-1, 1]) part(new THREE.SphereGeometry(0.028, 8, 6), dark, 0.075 * s, 0.97, 0.185);                            // eyes
  g.userData.feet = [-1, 1].map((s) => { const o = part(new THREE.SphereGeometry(0.085, 12, 8), dark, 0.09 * s, 0.07, 0.03); o.scale.set(1, 0.7, 1.5); return o; });
  g.userData.arms = [-1, 1].map((s) => part(new THREE.SphereGeometry(0.065, 10, 8), skin, 0.2 * s, 0.5, 0));
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
  blob.position.y = 0.015; blob.renderOrder = 2;
  if (ghost) {                                        // the figure you steer shows faintly through whatever hides it
    const see = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24, depthTest: false, depthWrite: false });
    for (const o of [...g.children]) {
      const c = new THREE.Mesh(o.geometry, see);
      c.renderOrder = 8;
      o.add(c);
    }
  }
  g.add(blob);
  return g;
}
