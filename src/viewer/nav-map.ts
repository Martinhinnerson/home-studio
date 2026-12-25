// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Game mode's walkable map of a floor, and where the figure can stand on it.
import * as THREE from 'three';

// Game mode ("Spelläge"): a small figure walks around the house and garden. The walkable map
// is worked out from the model itself, per floor: a 10 cm grid with the height of the floor
// (or deck, step, ground) in each cell, and whether something stands in the way there.
export function buildNav(key, floors, navSrc, site) {
  const f = floors[key], C = 0.1, TOL = 0.071;
  f.node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(f.node.matrixWorld).invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
  const tris = [];
  // the stairs up from the floor below end on this floor, so they are walked on here too (#586)
  const below = Object.keys(floors).filter((k) => floors[k].of === f.of && floors[k].z < f.z - 1)
    .sort((a, b) => floors[b].z - floors[a].z)[0];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const src of navSrc) {
    const up = src.floor === below && src.stairs;
    if (src.floor !== key && !up) continue;
    const own = up ? new THREE.Matrix4().copy(floors[below].node.matrixWorld).invert() : inv;
    const pos = src.mesh.geometry.attributes.position, idx = src.mesh.geometry.index, n = idx ? idx.count : pos.count;
    const a = new Float32Array(n * 3);
    m.multiplyMatrices(own, src.mesh.matrixWorld);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m);
      a[i * 3] = v.x; a[i * 3 + 1] = v.y; a[i * 3 + 2] = v.z;
      if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.z < z0) z0 = v.z; if (v.z > z1) z1 = v.z;
    }
    tris.push({ a, stairs: src.stairs, wall: src.wall, cap: src.above ? Infinity : src.stairs ? f.z + 1.3 : f.z + 0.12 });
  }
  const P = site.plot;
  x0 = Math.max(x0, P.x0); x1 = Math.min(x1, P.x1); z0 = Math.max(z0, P.z0); z1 = Math.min(z1, P.z1);
  const w = Math.ceil((x1 - x0) / C), h = Math.ceil((z1 - z0) / C), cap = f.z + 0.12;
  const H = new Float32Array(w * h).fill(-1e9), hit = new Uint8Array(w * h);
  // every cell a triangle covers (seen from above), with the triangle's height there
  const each = (a, o, fn) => {
    const ax = a[o], ay = a[o + 1], az = a[o + 2], bx = a[o + 3], by = a[o + 4], bz = a[o + 5], cx = a[o + 6], cy = a[o + 7], cz = a[o + 8];
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - TOL - x0) / C)), i1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) + TOL - x0) / C));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - TOL - z0) / C)), j1 = Math.min(h - 1, Math.floor((Math.max(az, bz, cz) + TOL - z0) / C));
    if (i1 < i0 || j1 < j0) return;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const up = ny > 0.5 * Math.hypot(nx, ny, nz) && ny > 1e-9;         // a surface to stand on
    const lo = Math.min(ay, by, cy), hi = Math.max(ay, by, cy);
    const seg = (px, pz, ux, uz, wx, wz) => {            // squared distance from a point to a segment
      const dx = wx - ux, dz = wz - uz, l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((px - ux) * dx + (pz - uz) * dz) / l)) : 0;
      return (px - ux - t * dx) ** 2 + (pz - uz - t * dz) ** 2;
    };
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * C, pz = z0 + (j + 0.5) * C;
      const d1 = (bx - ax) * (pz - az) - (bz - az) * (px - ax), d2 = (cx - bx) * (pz - bz) - (cz - bz) * (px - bx), d3 = (ax - cx) * (pz - cz) - (az - cz) * (px - cx);
      const inside = (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
      if (!inside && Math.min(seg(px, pz, ax, az, bx, bz), seg(px, pz, bx, bz, cx, cz), seg(px, pz, cx, cz, ax, az)) > TOL * TOL) continue;
      if (up) { const y = Math.max(lo, Math.min(hi, ay - (nx * (px - ax) + nz * (pz - az)) / ny)); fn(j * w + i, y, y, true); }
      else fn(j * w + i, lo, hi, false);
    }
  };
  // Stairs win over whatever floor or ground lies above or below them (they pass through it)
  const onStairs = new Uint8Array(w * h);
  for (const { a, cap: c, stairs } of tris) if (stairs) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo, hi, up) => { if (up && lo <= c && lo > H[k]) { H[k] = lo; onStairs[k] = 1; } });
  for (const { a, cap: c, stairs } of tris) if (!stairs) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo, hi, up) => { if (up && !onStairs[k] && lo <= c && lo > H[k]) H[k] = lo; });
  const solid = new Uint8Array(w * h);                  // where a wall stands, floor under it or not (#586)
  for (const { a, wall } of tris) if (wall) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo) => { if (lo < f.z + 1.0) solid[k] = 1; });
  for (const { a, stairs } of tris) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo, hi, up) => {
    if (up && !stairs && onStairs[k]) return;
    if (hi > H[k] + 0.3 && lo < H[k] + 1.0) hit[k] = 1;
  });
  // keep the figure's body (radius 0.2 m) clear of everything
  const block = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    if (H[k] < -1e8) { block[k] = 1; continue; }
    if (!hit[k]) continue;
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const ii = i + di, jj = j + dj;
      if (di * di + dj * dj <= 5 && ii >= 0 && jj >= 0 && ii < w && jj < h) block[jj * w + ii] = 1;
    }
  }
  return { x0, z0, w, h, C, H, block, solid, cap, inv };
}

// snowman: its node, or null
// The height to stand at in (x, z), or null where the figure can't go from height `from`
export function navAt(nav, x, z, from, step, snowman) {
  const i = Math.floor((x - nav.x0) / nav.C), j = Math.floor((z - nav.z0) / nav.C);
  if (i < 0 || j < 0 || i >= nav.w || j >= nav.h) return null;
  const k = j * nav.w + i;
  if (nav.block[k]) return null;
  // the snowman, built after the map: a round obstacle on the ground where it stands
  const sm = snowman;
  if (sm && sm.visible) {
    if (nav.smAt !== sm) { nav.smAt = sm; nav.sm = sm.position.clone().applyMatrix4(nav.inv); }
    if (Math.hypot(x - nav.sm.x, z - nav.sm.z) < 0.55 && Math.abs(nav.H[k] - nav.sm.y) < 0.5) return null;
  }
  return from != null && Math.abs(nav.H[k] - from) > step ? null : nav.H[k];
}

// The free cell nearest to a point (three.js x/z) at about the floor's own level
export function navSpawn(nav, x, z, level, snowman) {
  for (let r = 0; r < 60; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
    const px = x + di * nav.C, pz = z + dj * nav.C, y = navAt(nav, px, pz, level, 0.3, snowman);
    if (y != null) return { x: px, z: pz, y };
  }
  return { x, z, y: level };
}

// The map as an overlay on its floor; s: the floor's starting point
export function navOverlay(nav, s) {
  const data = new Uint8Array(nav.w * nav.h * 4);
  // green: reachable on foot from the floor's starting point; yellow: free but cut off; red: blocked
  const seen = new Uint8Array(nav.w * nav.h), start = Math.floor((s.z - nav.z0) / nav.C) * nav.w + Math.floor((s.x - nav.x0) / nav.C), queue = [start];
  seen[start] = 1;
  while (queue.length) {
    const k = queue.pop(), i = k % nav.w;
    for (const n of [k - 1, k + 1, k - nav.w, k + nav.w]) {
      if (n < 0 || n >= seen.length || seen[n] || nav.block[n] || Math.abs((n % nav.w) - i) > 1 || Math.abs(nav.H[n] - nav.H[k]) > 0.3) continue;
      seen[n] = 1; queue.push(n);
    }
  }
  for (let k = 0; k < nav.w * nav.h; k++) data.set(nav.block[k] ? [255, 40, 40, 150] : seen[k] ? [40, 255, 90, 110] : [255, 230, 40, 170], k * 4);
  const tex = new THREE.DataTexture(data, nav.w, nav.h);
  tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
  const g = new THREE.BufferGeometry(), y = nav.cap + 0.05, X1 = nav.x0 + nav.w * nav.C, Z1 = nav.z0 + nav.h * nav.C;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([nav.x0, y, nav.z0, X1, y, nav.z0, X1, y, Z1, nav.x0, y, Z1]), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 9;
  return mesh;
}
