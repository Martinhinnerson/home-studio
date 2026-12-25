// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// A detached building's place on the site, and boxes in its own metres (#597, #603).
import * as THREE from 'three';
import { boxOnSite, toOwn } from './frames.ts';
import { houseOutline } from './site.ts';

// A detached building's outline and box (three.js x/z), from its floors' outer walls; null without any.
// With a place of its own (#603): F is the upright box round it on the site, `own` its outline and box in its own metres.
export function buildingPlace(name, floors, twin, site) {
  const walls = {};
  let frame;
  for (const [k, f] of Object.entries(floors)) if (f.of === name) { walls[k] = ((twin || {}).walls || {})[k] || []; frame = f.frame || frame; }
  const rs = Object.values(walls).flat().filter((w) => w.outer).map((w) => w.rect);
  if (!rs.length) return null;
  const x0 = Math.min(...rs.map((r) => r[0])), y0 = Math.min(...rs.map((r) => r[1])), x1 = Math.max(...rs.map((r) => r[2])), y1 = Math.max(...rs.map((r) => r[3]));
  const F3 = ([a, b, c, d]) => ({ x0: a, x1: c, z0: -d, z1: -b });
  const F = F3(boxOnSite(frame, [x0, y0, x1, y1]));
  const plan = houseOutline({ walls, floors: (twin || {}).floors }, site);
  return frame ? { F, plan, frame, own: { F: F3([x0, y0, x1, y1]), plan: houseOutline({ walls }, site) } } : { F, plan };
}

// The box of an object in a framed floor's own metres (three.js axes, z = -y); without a frame the world's.
export function ownBox(o, frame, box = new THREE.Box3()) {
  if (!frame) return box.setFromObject(o);
  const m = new THREE.Matrix4(), v = new THREE.Vector3();
  o.updateWorldMatrix(true, true);
  box.makeEmpty();
  o.traverse((c) => {
    const pos = c.geometry && c.geometry.attributes.position;
    if (!pos) return;
    m.copy(c.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      const [x, z] = ownXZ(frame, v);
      box.expandByPoint(v.set(x, v.y, z));
    }
  });
  return box;
}

// A world point's [x, z] in a framed floor's own metres (the same without a frame)
export function ownXZ(frame, p) { const q = toOwn(frame, [p.x, -p.z]); return [q[0], -q[1]]; }

// The matrix that takes a framed floor's own three.js coordinates to the site's
export function frameMatrix(frame) {
  return new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(frame.rot)).setPosition(frame.at[0], 0, -frame.at[1]);
}
