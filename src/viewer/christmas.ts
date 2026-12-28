// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// Christmas decorations the house can wear (each off unless its option is set): the shapes and where they hang.
// When they show is the core's (_wreath, _eaveLights, _adventStars).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { houseOutline } from './site.ts';

// A wreath on the front door (door: the core's record, measured shut), hung on its floor's node
export function wreathOn(door, twin, site, node) {
  const box = new THREE.Box3().setFromObject(door.node), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
  const alongX = size.x > size.z, plan = houseOutline(twin || {}, site, 0);
  const n = alongX ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  if (plan.inside(mid.x + n.x * 0.5, -(mid.z + n.z * 0.5))) n.negate();   // outwards: away from the house
  const face = alongX ? (n.z > 0 ? box.max.z : box.min.z) : (n.x > 0 ? box.max.x : box.min.x);
  const at = new THREE.Vector3(alongX ? mid.x : face + n.x * 0.045, box.min.y + 1.45, alongX ? face + n.z * 0.045 : mid.z);
  const g = new THREE.Group(), M = (c, r = 0.8) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const green = M(0x24452c, 0.9), dark = M(0x18311f, 0.9), red = M(0xb3202a, 0.55);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.055, 8, 28), green);
  g.add(ring);
  for (let i = 0; i < 14; i++) {                      // tufts of fir round the ring, and berries
    const a = i / 14 * Math.PI * 2, tuft = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05, 0), i % 2 ? green : dark);
    tuft.position.set(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0.02);
    tuft.scale.set(1.1, 0.8, 0.7);
    tuft.rotation.z = a;
    g.add(tuft);
    if (i % 3 === 1) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), red); b.position.set(Math.cos(a + 0.2) * 0.2, Math.sin(a + 0.2) * 0.2, 0.06); g.add(b); }
  }
  const bow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.03), red);   // the bow at the bottom, its ribbons hanging
  bow.position.set(0, -0.2, 0.06);
  g.add(bow);
  for (const s of [-1, 1]) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.12, 0.012), red); t.position.set(0.035 * s, -0.28, 0.05); t.rotation.z = 0.25 * s; g.add(t); }
  // one mesh per material (26 parts were 26 draw calls)
  const byMat = new Map();
  for (const o of g.children) { o.updateMatrix(); const gg = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); byMat.set(o.material, [...(byMat.get(o.material) || []), gg.applyMatrix4(o.matrix)]); }
  g.clear();
  for (const [mat, geos] of byMat) { const m = new THREE.Mesh(mergeGeometries(geos), mat); m.castShadow = true; m.raycast = () => {}; g.add(m); }
  g.position.copy(node.worldToLocal(at.clone()));
  g.rotation.y = Math.atan2(n.x, n.z);              // its front (+z) outwards
  node.add(g);
  return g;
}

// Bulbs every third of a metre along the lowest edges of each roof, one draw call; null without a roof
export function eaveBulbs(model) {
  const ROOF = /^(roof tiles|roof metal|standing seam|takpannor|plåt svart)$/i, pts = [], seen = new Set();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
    // one material, or (the editor's model, #743) the groups of a mesh with several, each a part of its own
    const parts = !Array.isArray(o.material) ? (ROOF.test(o.material.name || '') ? [[0, n]] : [])
      : o.geometry.groups.filter((g) => ROOF.test(o.material[g.materialIndex]?.name || '')).map((g) => [g.start, Math.min(n, g.start + g.count)]);
    const mid = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());   // bulbs go out past the edge, away from it
    const at = (i) => (idx ? idx.getX(i) : i);
    for (const [from, to] of parts) {
    let low = Infinity;
    for (let i = from; i < to; i++) low = Math.min(low, a.fromBufferAttribute(pos, at(i)).applyMatrix4(o.matrixWorld).y);
    for (let t = from; t + 2 < to; t += 3) {
      const v = [a, b, c].map((w, k) => w.fromBufferAttribute(pos, at(t + k)).applyMatrix4(o.matrixWorld));
      for (const [u, w] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]]) {
        if (u.y > low + 0.03 || w.y > low + 0.03) continue;      // an eave: both ends at the roof's lowest
        const len = u.distanceTo(w), k = Math.max(1, Math.round(len / 0.33));
        if (len < 0.3) continue;
        for (let j = 0; j <= k; j++) {
          p.lerpVectors(u, w, j / k);
          const key = Math.round(p.x / 0.15) + ',' + Math.round(p.z / 0.15);
          if (seen.has(key)) continue;
          seen.add(key);
          // out from the edge, square to it (from above the overhang hid bulbs under it)
          let ox = -(w.z - u.z), oz = w.x - u.x;
          const ol = Math.hypot(ox, oz) || 1;
          if (ox * (p.x - mid.x) + oz * (p.z - mid.z) < 0) { ox = -ox; oz = -oz; }
          pts.push(p.x + ox / ol * 0.08, low + 0.01, p.z + oz / ol * 0.08);
        }
      }
    }
    }
  });
  if (!pts.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const dot = document.createElement('canvas'); dot.width = dot.height = 32;
  const cx = dot.getContext('2d'), grd = cx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,250,235,1)'); grd.addColorStop(0.18, 'rgba(255,225,160,0.9)'); grd.addColorStop(0.45, 'rgba(255,190,100,0.25)'); grd.addColorStop(1, 'rgba(255,170,80,0)');
  cx.fillStyle = grd; cx.fillRect(0, 0, 32, 32);
  const P = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.45, map: new THREE.CanvasTexture(dot), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  // drawn 30 cm towards the eye: the gutter or fascia right next to a bulb mustn't hide it (the roof in
  // front of the far eaves still does)
  P.material.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  mvPosition.xyz += normalize(-mvPosition.xyz) * 0.3;\n  gl_Position = projectionMatrix * mvPosition;'); };
  P.layers.set(1); P.raycast = () => {}; P.visible = false;
  return P;
}

// Stars (withStars) in the windows above ground and candle bridges (withCandles) in the base floor's. els: the elements (a Map by id or a list);
// c, G: the site's center and ground. Returns { group, mat, halo, wax?, flames? }.
export function adventWindows(els, { c, G, floors, baseFloor, withStars, withCandles }) {
  const pts = [];
  for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8 + Math.PI / 2, r = i % 2 ? 0.075 : 0.17; pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
  const geo = new THREE.ShapeGeometry(new THREE.Shape(pts));
  const mat = new THREE.MeshBasicMaterial({ name: 'home-studio advent star', color: 0xffc46b, transparent: true, side: THREE.DoubleSide, fog: false });
  const dot = document.createElement('canvas');
  dot.width = dot.height = 64;
  const g = dot.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,200,120,0.9)'); grad.addColorStop(0.4, 'rgba(255,170,80,0.35)'); grad.addColorStop(1, 'rgba(255,160,60,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const halo = new THREE.MeshBasicMaterial({ name: 'home-studio advent star glow', map: new THREE.CanvasTexture(dot), transparent: true, depthWrite: false,
                                             blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const haloGeo = new THREE.PlaneGeometry(0.9, 0.9);
  const out = { group: new THREE.Group(), mat, halo };
  const cand = { wood: [], wax: [], flames: [], stars: [], halos: [] };
  for (const e of els.values()) {
    // (not on a building with a place of its own: its boxes are not square to the site, #603)
    if (e.kind !== 'window' || !e.box || !floors[e.floor] || floors[e.floor].frame) continue;
    const [x0, y0, z0, x1, y1, z1] = e.box;           // plan x, y and the height in the house (not on its floor)
    if (z1 < G((x0 + x1) / 2, -(y0 + y1) / 2) + 0.5 || z1 - z0 < 0.6 || Math.max(x1 - x0, y1 - y0) < 0.45) continue;   // basement and small windows: none
    const alongX = x1 - x0 > y1 - y0;                // the wall runs along x: the window faces -z or +z (north/south)
    const mx = (x0 + x1) / 2, mz = -(y0 + y1) / 2, top = z1 - 0.32;
    const n = alongX ? new THREE.Vector3(0, 0, mz > c.z ? 1 : -1) : new THREE.Vector3(mx > c.x ? 1 : -1, 0, 0);
    // in the opening, in front of the glass: the outside view tints its windows for the rooms behind
    // them, which it doesn't draw, so a star hung behind the glass would not show
    const half = (alongX ? y1 - y0 : x1 - x0) / 2;
    const p = new THREE.Vector3(mx, top, mz).addScaledVector(n, Math.min(0.06, half * 0.5));
    if (withStars) for (const [gm, list, off] of [[geo, cand.stars, 0], [haloGeo, cand.halos, 0.01]]) {   // merged below: two draw calls for all
      const o = new THREE.Object3D();
      o.position.copy(p).addScaledVector(n, off);
      o.lookAt(o.position.clone().add(n));
      o.updateMatrix();
      list.push(gm.clone().applyMatrix4(o.matrix));
    }
    // an Advent candle bridge on the sill of the base floor's taller windows (advent_candles: true):
    // seven candles stepped up to the middle one, on a dark wooden arch, seen from outside like the star
    if (withCandles && e.floor === baseFloor && z1 - z0 >= 1.0) {
      const W = Math.min(0.55, (alongX ? x1 - x0 : y1 - y0) * 0.6), sx = W / 7.5, base = [], arch = [new THREE.Vector2(-W / 2, 0)];
      for (let i = 0; i < 7; i++) {
        const x = (i - 3) * W / 7, b = 0.05 + (3 - Math.abs(i - 3)) * 0.035;
        base.push([x, b]);
        arch.push(new THREE.Vector2(x - sx / 2, b), new THREE.Vector2(x + sx / 2, b));
      }
      arch.push(new THREE.Vector2(W / 2, 0));
      const place = new THREE.Object3D();
      place.position.set(mx, z0 + 0.03, mz).addScaledVector(n, Math.min(0.06, half * 0.5));
      place.lookAt(place.position.clone().add(n));
      place.updateMatrix();
      cand.wood.push(new THREE.ShapeGeometry(new THREE.Shape(arch)).applyMatrix4(place.matrix));
      for (const [x, b] of base) {
        const g2 = new THREE.PlaneGeometry(0.02, 0.07); g2.translate(x, b + 0.035, 0.002);
        cand.wax.push(g2.applyMatrix4(place.matrix));
        cand.flames.push(new THREE.Vector3(x, b + 0.085, 0.004).applyMatrix4(place.matrix));
      }
    }
  }
  for (const [list, mm] of [[cand.stars, mat], [cand.halos, halo]]) if (list.length) {
    const o = new THREE.Mesh(mergeGeometries(list), mm);
    o.raycast = () => {}; o.layers.set(1); o.renderOrder = 2;
    out.group.add(o);
  }
  if (cand.wood.length) {
    const wood = new THREE.Mesh(mergeGeometries(cand.wood), new THREE.MeshBasicMaterial({ name: 'home-studio advent candles', color: 0x2a1a12, side: THREE.DoubleSide, fog: false }));
    const wax = new THREE.Mesh(mergeGeometries(cand.wax), new THREE.MeshBasicMaterial({ name: 'home-studio advent candle', color: 0xf3ead8, transparent: true, side: THREE.DoubleSide, fog: false }));
    const fl = new THREE.Points(new THREE.BufferGeometry().setFromPoints(cand.flames),
                                new THREE.PointsMaterial({ size: 0.12, map: halo.map, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    for (const o of [wood, wax, fl]) { o.raycast = () => {}; o.layers.set(1); o.renderOrder = 2; out.group.add(o); }
    Object.assign(out, { wax: wax.material, flames: fl.material });
  }
  return out;
}
