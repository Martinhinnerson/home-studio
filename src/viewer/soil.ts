// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The earth round a basement, and the shadow under the lowest floor of the exploded view.
import * as THREE from 'three';
import { frameMatrix } from './building-place.ts';
import { CUT } from './cutaway.ts';
import { toSite } from './frames.ts';
import { houseOutline } from './site.ts';

// low: the lowest floor; place: its building's (building-place.ts), {} for the house
// A blurred dark ellipse under the lowest floor (its child, so it moves down with it as the view opens)
export function stackShadow(low, place, footprint) {
  const F = (place.own || place).F || footprint, w = (F.x1 - F.x0) * 1.7, d = (F.z1 - F.z0) * 1.7;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const cx = cv.getContext('2d'), g = cx.createRadialGradient(64, 64, 8, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(0.55, 'rgba(0,0,0,0.28)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  cx.fillStyle = g;
  cx.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
  const mid = toSite(place.frame, [(F.x0 + F.x1) / 2, -(F.z0 + F.z1) / 2]);
  m.position.set(mid[0], low.z - 0.9, -mid[1]);
  if (place.frame) m.rotation.y = THREE.MathUtils.degToRad(place.frame.rot);
  m.renderOrder = -1;
  m.raycast = () => {};
  m.visible = false;
  return m;
}

// f: the floor, k its name, ws its walls; null where it needs none. Not in the scene yet.
// The soil round a floor whose cut lies below the ground (a basement), cut at the same height as its
// walls: a block 3 m wider than the floor with a hole of the floor's own shape (from its outer walls),
// so the basement is seen in the earth rather than hanging in the sky. Made the first time it is needed.
export function soilBlock(f, k, ws, site, day) {
  const rs = ws.filter((w) => w.outer).map((w) => w.rect);
  if (!f || !rs.length) return null;
  const S = 0.1, M = 3;
  const x0 = Math.min(...rs.map((r) => r[0])) - M, y0 = Math.min(...rs.map((r) => r[1])) - M;
  const x1 = Math.max(...rs.map((r) => r[2])) + M, y1 = Math.max(...rs.map((r) => r[3])) + M;
  // on sloping ground (#159) the floor is underground if the ground round it rises above its cut anywhere
  // (in the building's own metres; a building with a place of its own is turned onto the site at the end, #603)
  const at = site.ground, T = site.terrain;
  const G = !f.frame ? at : (x, z) => { const q = toSite(f.frame, [x, -z]); return at(q[0], -q[1]); };
  let hi = site.grade;
  if (T) { hi = -Infinity; for (let y = y0; y <= y1 + 1e-6; y += 0.5) for (let x = x0; x <= x1 + 1e-6; x += 0.5) hi = Math.max(hi, G(x, -y)); }
  if (f.z + CUT.h > hi - 0.1) return null;
  const plan = houseOutline({ walls: { [k]: ws } }, site, 0, k);
  const nx = Math.round((x1 - x0) / S), ny = Math.round((y1 - y0) / S);
  const hole = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && plan.inside(x0 + (i + 0.5) * S, y0 + (j + 0.5) * S);
  // soil: outside the walls, and one cell into them, so no gap opens at their outer face (the cap hides it)
  const soil = (i, j) => !hole(i, j) || !hole(i - 1, j) || !hole(i + 1, j) || !hole(i, j - 1) || !hole(i, j + 1);
  const top = f.z + CUT.h - 0.012, bot = f.z - 0.4, pos = [], nor = [], col = [];
  const quad = (a, b, c, d, n, k2) => {
    for (const v of [a, b, c, a, c, d]) { pos.push(...v); nor.push(...n); col.push(k2, k2, k2); }
  };
  // on sloping ground the top follows the ground where it lies below the cut (a walk-out side), down to the floor
  const hAt = !T ? null : (x, z) => Math.min(top, Math.max(f.z + 0.02, G(x, z) - 0.012));
  if (T) {
    const H = [];                                     // the corners' heights
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) H.push(hAt(x0 + i * S, -(y0 + j * S)));
    const h = (i, j) => H[j * (nx + 1) + i];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!soil(i, j)) continue;
      const xa = x0 + i * S, xb = xa + S, za = -(y0 + j * S), zb = za - S;
      // (a sloping cell's normal is near enough straight up for soil seen from above)
      quad([xa, h(i, j), za], [xb, h(i + 1, j), za], [xb, h(i + 1, j + 1), zb], [xa, h(i, j + 1), zb], [0, 1, 0], 1);
    }
    const X0 = x0, Z1 = -y0;                          // the sides, darker, up to the top along each edge
    for (let i = 0; i < nx; i++) {
      const xa = X0 + i * S, xb = xa + S;
      quad([xa, bot, Z1], [xb, bot, Z1], [xb, h(i + 1, 0), Z1], [xa, h(i, 0), Z1], [0, 0, 1], 0.7);
      const Z0 = -(y0 + ny * S);
      quad([xb, bot, Z0], [xa, bot, Z0], [xa, h(i, ny), Z0], [xb, h(i + 1, ny), Z0], [0, 0, -1], 0.7);
    }
    for (let j = 0; j < ny; j++) {
      const za = -(y0 + j * S), zb = za - S, X1 = x0 + nx * S;
      quad([X1, bot, za], [X1, bot, zb], [X1, h(nx, j + 1), zb], [X1, h(nx, j), za], [1, 0, 0], 0.7);
      quad([X0, bot, zb], [X0, bot, za], [X0, h(0, j), za], [X0, h(0, j + 1), zb], [-1, 0, 0], 0.7);
    }
  }
  for (let j = 0; j < ny && !T; j++) {                 // the top, in runs along each row
    for (let i = 0; i < nx;) {
      if (!soil(i, j)) { i++; continue; }
      let e = i;
      while (e < nx && soil(e, j)) e++;
      const xa = x0 + i * S, xb = x0 + e * S, za = -(y0 + j * S), zb = -(y0 + (j + 1) * S);
      quad([xa, top, za], [xb, top, za], [xb, top, zb], [xa, top, zb], [0, 1, 0], 1);
      i = e;
    }
  }
  const X0 = x0, X1 = x0 + nx * S, Z0 = -(y0 + ny * S), Z1 = -y0;   // the block's sides, darker
  if (!T) {
    quad([X0, bot, Z1], [X1, bot, Z1], [X1, top, Z1], [X0, top, Z1], [0, 0, 1], 0.7);
    quad([X1, bot, Z0], [X0, bot, Z0], [X0, top, Z0], [X1, top, Z0], [0, 0, -1], 0.7);
    quad([X1, bot, Z1], [X1, bot, Z0], [X1, top, Z0], [X1, top, Z1], [1, 0, 0], 0.7);
    quad([X0, bot, Z0], [X0, bot, Z1], [X0, top, Z1], [X0, top, Z0], [-1, 0, 0], 0.7);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const uv = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / 1.5 + pos[i + 1] / 1.5, pos[i + 2] / 1.5 + pos[i + 1] / 1.5);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // speckled earth: a small canvas of grains, repeated
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#6a5542';
  cx.fillRect(0, 0, 256, 256);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 4000; n++) {
    const l = 30 + rnd() * 70;
    cx.fillStyle = `hsl(${24 + rnd() * 14}, ${18 + rnd() * 20}%, ${l * 0.45}%)`;
    cx.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 2.5, 1 + rnd() * 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 1,
    // at night it glows faintly in its own colour, like the unlit night lawn, or the basement sits in a black hole
    emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 * (1 - day) }));
  if (f.frame) m.applyMatrix4(frameMatrix(f.frame));
  m.material.name = 'home-studio soil';
  m.receiveShadow = true;
  m.raycast = () => {};
  m.visible = false;
  return m;
}
