// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The power flow's tubes and dots. P: the state the core keeps in _power ({ g, flows, feed, dirty ... }).
import * as THREE from 'three';
import { b2t, clamp01 } from './maths.ts';

// Makes one flow: a glowing tube with dots in it. w: watts; back: the power runs from the end to the start; still: it does
// not move (an old value). energy-flow.ts gives it arrows in place of the dots.
export function flowMaker(group) {
  const dot = document.createElement('canvas');
  dot.width = dot.height = 32;
  const dg = dot.getContext('2d'), grad = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.4, 'rgba(255,255,255,0.9)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  dg.fillStyle = grad; dg.fillRect(0, 0, 32, 32);
  const dotTex = new THREE.CanvasTexture(dot);
  return (def, color) => {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthTest: false, depthWrite: false, toneMapped: false });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.renderOrder = 10;
    mesh.userData = { entity_id: def.sensor, power: true };
    const n = 48, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const dots = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.22, map: dotTex, transparent: true, depthTest: false,
                                                                 depthWrite: false, toneMapped: false }));
    dots.renderOrder = 11;
    dots.frustumCulled = false;
    group.add(mesh, dots);
    return { def, color, mesh, dots, w: 0, built: null, curve: null, len: 1, phase: Math.random(), n };
  };
}

/** Every flow there is: the consumers', the feed from the street and those of energy-flow.ts. */
export const allFlows = (P) => [...P.flows, ...(P.feed ? [P.feed] : []), ...(P.extra || [])];

const radius = (w) => 0.012 + 0.05 * Math.sqrt(Math.min(w, 6000) / 6000);
/** The tube of one flow through these points (world coordinates). */
export function tube(f, pts, show) {
  const segs = [];
  for (let i = 1; i < pts.length; i++) if (pts[i].distanceTo(pts[i - 1]) > 0.01) segs.push(new THREE.LineCurve3(pts[i - 1], pts[i]));
  f.mesh.visible = f.dots.visible = show && segs.length > 0 && f.w >= 1;
  if (f.arrows) { f.arrows.visible = f.mesh.visible && !!f.arrows.on; if (f.arrows.on) f.dots.visible = false; }
  if (f.tag && !f.keepTag) f.tag.show = f.tag.show && f.mesh.visible;
  if (!f.mesh.visible) return;
  const curve = new THREE.CurvePath();
  for (const s of segs) curve.add(s);
  f.curve = curve;
  f.len = curve.getLength();
  f.mesh.geometry.dispose();
  f.mesh.geometry = new THREE.TubeGeometry(curve, Math.max(8, segs.length * 12), radius(f.w), 6, false);
  f.built = f.w;
}

// shows(floor): whether it is visible in the current view; base: the base floor
// Rebuild the tubes (after a floor change, while floors move apart, or when the watts change)
export function buildPower(P, { floors, base, site, shows }) {
  const g = P.g;
  const node = (k) => floors[k].node;
  const W = (k, p) => node(k).localToWorld(b2t(p));
  const floorY = (k) => floors[k].z + floors[k].lift + 0.15;
  const box = W(g.floor, g.box), showBox = shows(g.floor);
  const build = tube;
  for (const f of P.flows) {
    const k = f.def.floor, y = floorY(k), end = W(k, f.def.point), o = f.off;
    const start = showBox ? box : new THREE.Vector3(box.x + o, y - 0.8, box.z);
    build(f, [start, new THREE.Vector3(box.x + o, y, box.z + o), new THREE.Vector3(end.x + o, y, box.z + o),
              new THREE.Vector3(end.x + o, y, end.z), end], shows(k));
  }
  // the feed comes in from the street (default: straight north from the fuse box to the plot's edge)
  const gk = base || g.floor, S = site;
  const street = W(gk, g.street || [g.box[0], -S.plot.z0, S.ground(g.box[0], S.plot.z0) - 0.05]);
  const entry = W(gk, g.entry || [g.box[0], -S.footprint.z0 + 0.4, S.ground(g.box[0], S.footprint.z0 - 0.4) - 0.3]);
  const fe = P.feed;
  build(fe, [street, entry, new THREE.Vector3(box.x, entry.y, box.z), showBox ? box : new THREE.Vector3(box.x, floorY(gk), box.z)],
        shows(gk) || showBox);
  P.dirty = false;
}

// rebuild(): builds the tubes again
// still: nothing moves (the reader's reduced-motion setting, with arrows). Says whether anything moved.
export function powerFrame(P, dt, floors, rebuild, still = false) {
  const moved = Object.values(floors).some((f) => Math.abs(f.lift - f.liftTo) > 0.001);
  if (P.dirty || moved || allFlows(P).some((f) => f.mesh.visible && Math.abs(f.w - f.built) > Math.max(5, 0.1 * f.built))) rebuild();
  const v = new THREE.Vector3();
  let moves = !P.extra;
  for (const f of allFlows(P)) {
    if (!f.mesh.visible) continue;
    if (f.arrows && f.arrows.on) { moves = arrowFrame(f, dt, still || f.still) || moves; continue; }
    moves = true;
    const speed = 0.35 + 2.2 * clamp01(Math.log10(1 + f.w) / 3.8);          // metres a second
    f.phase = (f.phase + dt * speed / f.len) % 1;
    const n = Math.min(f.n, Math.max(2, Math.ceil(f.len / 0.45))), pos = f.dots.geometry.attributes.position.array;
    for (let i = 0; i < n; i++) {
      f.curve.getPointAt((f.phase + i / n) % 1, v);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    }
    f.dots.geometry.setDrawRange(0, n);
    f.dots.geometry.attributes.position.needsUpdate = true;
    f.dots.material.size = 0.14 + 0.16 * clamp01(Math.log10(1 + f.w) / 3.8);
  }
  return moves;
}

// Arrows along the tube, pointing the way the power goes: standing still they still say it.
const AT = new THREE.Vector3(), ALONG = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), TURN = new THREE.Quaternion(), SIZE = new THREE.Vector3(), M4 = new THREE.Matrix4();
function arrowFrame(f, dt, still) {
  const strong = clamp01(Math.log10(1 + f.w) / 3.8);
  if (!still) f.phase = (f.phase + dt * (0.35 + 2.2 * strong) / f.len) % 1;
  const n = Math.min(f.arrows.instanceMatrix.count, Math.max(1, Math.round(f.len / 1.3)));
  SIZE.setScalar(0.75 + 0.6 * strong);
  for (let i = 0; i < n; i++) {
    const u = (f.phase + i / n) % 1, at = f.back ? 1 - u : u;
    f.curve.getPointAt(at, AT);
    f.curve.getTangentAt(at, ALONG);
    if (f.back) ALONG.negate();
    f.arrows.setMatrixAt(i, M4.compose(AT, TURN.setFromUnitVectors(UP, ALONG.normalize()), SIZE));
  }
  f.arrows.count = n;
  f.arrows.instanceMatrix.needsUpdate = true;
  return !still;
}
