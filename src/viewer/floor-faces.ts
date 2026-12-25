// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Hidden side faces inside the floors, dropped as a model is read.
import * as THREE from 'three';

// boxes meet, or a finish sinks into the slab, their side faces stand inside the floor with their top
// edge right under its surface. From a camera low in a room, looking along the floor, such a face is
// seen edge on, its depth is too coarse, and its top edge shows through the surface as a dotted line
// along the view (game mode). A side face is dropped when what is in front of it is inside the floor:
// the nearest level face above that point faces up (the top of a box it is in), within 0.3 m.
export function dropInnerFloorFaces(meshes) {
  const tops = [], v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = new THREE.Vector3();
  const tri = (m, i, idx) => { for (let c = 0; c < 3; c++) v[c].fromBufferAttribute(m.geometry.attributes.position, idx ? idx[i + c] : i + c).applyMatrix4(m.matrixWorld); };
  for (const m of meshes) {
    const idx = m.geometry.index && m.geometry.index.array, cnt = idx ? idx.length : m.geometry.attributes.position.count;
    for (let i = 0; i < cnt; i += 3) {
      tri(m, i, idx);
      n.crossVectors(v[1].clone().sub(v[0]), v[2].clone().sub(v[0])).normalize();
      if (Math.abs(n.y) > 0.99) tops.push({ a: v[0].clone(), b: v[1].clone(), c: v[2].clone(), up: n.y > 0 });
    }
  }
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 1, 0)), hit = new THREE.Vector3();
  const inside = (p) => {
    ray.origin.copy(p);
    let best = 0.3, up = false;
    for (const t of tops) {
      if (!ray.intersectTriangle(t.a, t.b, t.c, false, hit)) continue;
      const d = hit.y - p.y;
      if (d > 0 && d < best) { best = d; up = t.up; }
    }
    return up;
  };
  let dropped = 0;
  for (const m of meshes) {
    const g = m.geometry, idx = g.index && g.index.array, cnt = idx ? idx.length : g.attributes.position.count;
    const keep = [];
    for (let i = 0; i < cnt; i += 3) {
      tri(m, i, idx);
      n.crossVectors(v[1].clone().sub(v[0]), v[2].clone().sub(v[0])).normalize();
      if (Math.abs(n.y) < 0.01) {
        const p = v[0].clone().add(v[1]).add(v[2]).divideScalar(3).addScaledVector(n, 0.01);
        p.x += 1.3e-4; p.z += 0.7e-4;                   // not exactly on a seam between two tops
        if (inside(p)) { dropped++; continue; }
      }
      keep.push(i);
    }
    if (keep.length * 3 === cnt) continue;
    const ni = [];
    for (const i of keep) for (let c = 0; c < 3; c++) ni.push(idx ? idx[i + c] : i + c);
    const geo = g.clone();
    geo.setIndex(ni);
    m.geometry = geo;
  }
  return dropped;
}
