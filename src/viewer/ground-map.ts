// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The map on the ground round the plot and the neighbours' houses on it (#406).
import * as THREE from 'three';
import { latLonToTile, metresPerDegree, modelToLatLon, tilesAround, tileUrl, zoomFor } from '../core/geo.ts';
import { aroundAlpha, aroundDistance, neighboursWithin } from './around.ts';
import { NEIGHBOUR_FADE, SHADOW_ALPHA, neighbourAlpha, neighbourMassing } from './neighbours.ts';

// add(mesh): puts the map in the scene; labels: the layer for its attribution; gone(): whether the viewer was
// disposed; redraw(): asks for a frame when a tile has come. mc.around (#894): metres from the plot's edge the map
// reaches, instead of mc.radius round the anchor. Returns { mesh, tiles, attr? }, or null without tiles or at opacity 0.
export function groundMap(geo, mc, { site, low, renderer, labels, add, gone, redraw }) {
  // opacity: absent or not a number means 1; 0 hides the map, so nothing of it is made, credited or fetched (#637)
  const op = mc.opacity;
  if ((typeof op === 'number' || (typeof op === 'string' && op.trim() !== '')) && Number(op) === 0) return null;
  const S = site, out = aroundDistance(mc.around), P = S.plot;
  const R = out === null ? THREE.MathUtils.clamp(Number(mc.radius) || 150, 20, 1000) : out + plotReach(geo, P);
  const z = Math.min(Number(mc.zoom) || 19, zoomFor(geo.lat, R, low ? 16 : 36));
  const tiles = tilesAround(geo, R, z);
  if (!tiles.length) return null;
  const tx0 = Math.min(...tiles.map((t) => t.tile.x)), ty0 = Math.min(...tiles.map((t) => t.tile.y));
  const nx = Math.max(...tiles.map((t) => t.tile.x)) - tx0 + 1, ny = Math.max(...tiles.map((t) => t.tile.y)) - ty0 + 1;
  const cv = document.createElement('canvas');
  cv.width = nx * 256; cv.height = ny * 256;
  const cx = cv.getContext('2d');
  cx.fillStyle = '#d8d6cf'; cx.fillRect(0, 0, cv.width, cv.height);      // plain until the tiles come
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
  // a grid round the anchor (three.js x/z), its lines through the plot's edges, the plot cut out; on the ground
  const ax = geo.anchor[0], az = -geo.anchor[1], STEP = out === null ? 6 : Math.max(6, out / 40);
  const lines = (a0, a1, e0, e1) => [...new Set([a0, a1, e0, e1].concat(Array.from({ length: Math.ceil((a1 - a0) / STEP) }, (_, i) => a0 + i * STEP)))]
    .filter((v) => v >= a0 && v <= a1).sort((p, q) => p - q);
  const XS = out === null ? lines(ax - R, ax + R, P.x0, P.x1) : lines(P.x0 - out, P.x1 + out, P.x0, P.x1);
  const ZS = out === null ? lines(az - R, az + R, P.z0, P.z1) : lines(P.z0 - out, P.z1 + out, P.z0, P.z1), w = XS.length;
  const pos = [], uv = [], col = [], idx = [], fade = (Number(mc.opacity) || 1);
  for (const zz of ZS) for (const xx of XS) {
    pos.push(xx, S.ground(xx, zz) + 0.04, zz);
    const [la, lo] = modelToLatLon(geo, [xx, -zz]), t = latLonToTile(la, lo, z);
    uv.push((t.x - tx0) / nx, 1 - (t.y - ty0) / ny);
    if (out !== null) { col.push(1, 1, 1, fade * aroundAlpha(Math.hypot(Math.max(P.x0 - xx, 0, xx - P.x1), Math.max(P.z0 - zz, 0, zz - P.z1)), out)); continue; }
    const d = Math.hypot(xx - ax, zz - az) / R, k = THREE.MathUtils.clamp((1 - d) / 0.35, 0, 1);
    col.push(1, 1, 1, fade * k * k * (3 - 2 * k));
  }
  for (let j = 0; j < ZS.length - 1; j++) for (let i = 0; i < w - 1; i++) {
    const mx = (XS[i] + XS[i + 1]) / 2, mz = (ZS[j] + ZS[j + 1]) / 2;
    if (mx > P.x0 && mx < P.x1 && mz > P.z0 && mz < P.z1) continue;   // the plot: the model's own ground
    const a = j * w + i;
    idx.push(a, a + w, a + w + 1, a, a + w + 1, a + 1);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geom.setIndex(idx);
  geom.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'Map';
  mesh.renderOrder = -1;                              // over the land and the streets carried on past the plot
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  add(mesh);
  const map = { mesh, tiles: [] };
  for (const t of tiles) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      if (gone()) return;
      cx.drawImage(img, (t.tile.x - tx0) * 256, (t.tile.y - ty0) * 256, 256, 256);
      tex.needsUpdate = true;
      redraw();
    };
    img.src = tileUrl(mc.tiles, t.tile);
    map.tiles.push(img);
  }
  const attr = typeof mc.attribution === 'string' ? mc.attribution : /openstreetmap/i.test(mc.tiles) ? '© OpenStreetMap contributors' : '';
  if (attr && labels) {
    const el = document.createElement('div');
    el.className = 'map-attribution';
    el.textContent = attr;
    el.style.cssText = 'position:absolute;right:4px;bottom:2px;padding:1px 5px;border-radius:3px;font:10px/1.4 sans-serif;'
      + 'color:#333;background:rgba(255,255,255,0.7);pointer-events:none';
    labels.appendChild(el);
    map.attr = el;
  }
  return map;
}

// How far the plot reaches north, south, east or west of the anchor (m): the tiles are asked for in those directions.
function plotReach(geo, P) {
  const k = metresPerDegree(geo.lat);
  return Math.max(...[P.x0, P.x1].flatMap((x) => [P.z0, P.z1].flatMap((z) => {
    const [lat, lon] = modelToLatLon(geo, [x, -z]);
    return [Math.abs(lat - geo.lat) * k.lat, Math.abs(lon - geo.lon) * k.lon];
  })));
}

// The neighbours' houses (#691): simple massing (neighbours.ts), at most two meshes with one material, each building as
// opaque as its distance from the plot says (vertex alpha): `near` (casts shadows) and `far` (faint, casts none).
// fade: metres to nothing; ring: the plot's outline (model metres); around (#894): the chosen distance, whole for longer,
// in place of fade. The nearest MOST_NEIGHBOURS at most. Returns the meshes, or null with nothing to show.
export function neighbourBlocks(list, site, { fade = NEIGHBOUR_FADE, ring = null, around = null } = {}) {
  const S = site, sets = { near: { pos: [], col: [] }, far: { pos: [], col: [] } };
  const wall = new THREE.Color(0xd9d7d2), roof = new THREE.Color(0xbcbab5);    // lighter than the model's ground: context
  const whole = list.map((b) => ({ h: b && b.h, p: Array.isArray(b && b.p) ? b.p.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1])) : [] }))
    .filter((b) => b.p.length >= 3);
  for (const { b, d } of neighboursWithin(whole, ring, around ?? fade).shown) {
    const p = b.p, a = around === null ? neighbourAlpha(d, fade) : aroundAlpha(d, around);
    if (a <= 0.01) continue;
    const m = neighbourMassing(p, b.h), set = a >= SHADOW_ALPHA ? sets.near : sets.far;
    const base = Math.min(...p.map((q) => S.ground(q[0], -q[1]))) - 0.1;
    const put = (xs, c) => {
      for (let i = 0; i < xs.length; i += 3) { set.pos.push(xs[i], base + xs[i + 2], -xs[i + 1]); set.col.push(c.r, c.g, c.b, a); }
    };
    put(m.walls, wall); put(m.roof, roof);
  }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true });
  const out = [];
  for (const [name, s] of Object.entries(sets)) {
    if (!s.pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(s.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(s.col, 4));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'Neighbours';
    mesh.userData.neighbours = name;
    mesh.castShadow = name === 'near';
    mesh.receiveShadow = true;
    mesh.renderOrder = name === 'far' ? 1 : 0;
    mesh.raycast = () => {};
    out.push(mesh);
  }
  if (!out.length) mat.dispose();
  return out.length ? out : null;
}
