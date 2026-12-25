// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The snowman on the lawn: its shape and a good spot for it.
import * as THREE from 'three';

export function snowmanFigure() {
  const g = new THREE.Group(), white = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.95 });
  const coal = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.7 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3c22, roughness: 0.9 });
  let y = 0;
  for (const r of [0.34, 0.25, 0.18]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), white);
    b.position.y = y + r * 0.92; y += r * 1.75; g.add(b);
  }
  const head = g.children[2].position.y;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.17, 10), new THREE.MeshStandardMaterial({ color: 0xe8741c, roughness: 0.6 }));
  nose.rotation.x = Math.PI / 2; nose.position.set(0, head, 0.24); g.add(nose);
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), coal);
    e.position.set(sx * 0.065, head + 0.06, 0.155); g.add(e);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.5, 6), wood);
    arm.position.set(sx * 0.42, g.children[1].position.y + 0.08, 0); arm.rotation.z = sx * -1.05; g.add(arm);
  }
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), coal);
    b.position.set(0, g.children[1].position.y + 0.12 - i * 0.11, 0.245 - Math.abs(i - 1) * 0.008); g.add(b);
  }
  const hat = new THREE.Group();
  hat.add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 20), coal));
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.18, 20), coal); top.position.y = 0.09; hat.add(top);
  hat.position.y = head + 0.14; hat.rotation.z = 0.12; g.add(hat);
  // on the garden's layer: the exploded view, which floats the floors in the sky, leaves it out
  g.traverse((m) => { m.layers.set(1); if (m.isMesh) { m.castShadow = m.receiveShadow = true; m.raycast = () => {}; } });
  return g;
}

// seen from the usual outside view: viewDir, from what it looks at to the camera. ground, groundMats: the core's lists;
// isUnder(o, root); snowman: its node, if it is there already. Returns { p, dist, face } or null.
export function snowmanSpot({ site, camera, viewDir, ground, groundMats, model, isUnder, snowman }) {
  const fp = site.footprint, G = site.ground;
  // seen from the usual outside view (not wherever the camera is now: a close-up, the game ...)
  const vc = camera.clone(), o0 = site.outdoor || site.center;
  const tgt = new THREE.Vector3(o0.x, G(o0.x, o0.z) + 0.2, o0.z);
  vc.position.copy(tgt).addScaledVector(viewDir, 52);
  vc.lookAt(tgt);
  vc.updateMatrixWorld(true);
  const cam = vc.position;
  const cx = (fp.x0 + fp.x1) / 2, cz = (fp.z0 + fp.z1) / 2, hx = (fp.x1 - fp.x0) / 2, hz = (fp.z1 - fp.z0) / 2;
  const kindOf = (mat) => {
    const gr = ground.find((x) => x.flat === mat);
    const m = gr ? gr.lit : mat, s = groundMats.find((x) => x.m === m);
    return s ? s.kind : null;
  };
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
  const targets = [model, ...ground.map((g) => g.mesh).filter((m) => !isUnder(m, model))];
  const grassAt = (x, z) => {
    const gy = G(x, z);
    ray.set(o.set(x, gy + 30, z), down);
    const hits = [];
    // (the mesh's own test: picking is switched off on many of them)
    for (const t of targets) t.traverse((m) => { if (m.isMesh && m !== snowman) THREE.Mesh.prototype.raycast.call(m, ray, hits); });
    hits.sort((p, q) => p.distance - q.distance);
    const h = hits[0];
    return !!h && Math.abs(h.point.y - gy) < 0.25 && kindOf(h.object.material) === 'grass';
  };
  let best = null;
  for (let a = 0; a < 32; a++) {
    const t = (a / 32) * Math.PI * 2, dx = Math.sin(t), dz = Math.cos(t);
    for (const d of [2.5, 3.5, 4.5, 5.5, 7]) {
      // out from the walls along this direction (the footprint treated as an ellipse round its box)
      const x = cx + dx * (hx + d), z = cz + dz * (hz + d);
      if (!grassAt(x, z)) continue;
      let ok = true, lo = Infinity, hi = -Infinity;   // grass all round, and level enough to stand on (under about 15 %)
      for (let i = 0; i < 8 && ok; i++) {
        const qx = x + Math.sin(i * 0.785) * 0.8, qz = z + Math.cos(i * 0.785) * 0.8, qy = G(qx, qz);
        lo = Math.min(lo, qy); hi = Math.max(hi, qy);
        ok = grassAt(qx, qz) && hi - lo < 0.25;
      }
      if (!ok) continue;
      // well inside the picture (else the nearest spot is often at the bottom edge, cut off), then the nearest
      const gy = G(x, z), sp = new THREE.Vector3(x, gy + 0.6, z).project(vc), inside = Math.abs(sp.x) < 0.7 && sp.y > -0.6 && sp.y < 0.6 && sp.z < 1;
      const dist = Math.hypot(x - cam.x, z - cam.z) + (inside ? 0 : 1000);
      if (!best || dist < best.dist) best = { p: new THREE.Vector3(x, gy, z), dist, face: Math.atan2(cam.x - x, cam.z - z) };
      break;
    }
  }
  return best;
}
