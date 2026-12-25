// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The power flow's tubes and dots. P: the state the core keeps in _power ({ g, flows, feed, dirty ... }).
import * as THREE from 'three';
import { b2t, clamp01 } from './maths.ts';

// shows(floor): whether it is visible in the current view; base: the base floor
// Rebuild the tubes (after a floor change, while floors move apart, or when the watts change)
export function buildPower(P, { floors, base, site, shows }) {
  const g = P.g;
  const node = (k) => floors[k].node;
  const W = (k, p) => node(k).localToWorld(b2t(p));
  const floorY = (k) => floors[k].z + floors[k].lift + 0.15;
  const box = W(g.floor, g.box), showBox = shows(g.floor);
  const radius = (w) => 0.012 + 0.05 * Math.sqrt(Math.min(w, 6000) / 6000);
  const build = (f, pts, show) => {
    const segs = [];
    for (let i = 1; i < pts.length; i++) if (pts[i].distanceTo(pts[i - 1]) > 0.01) segs.push(new THREE.LineCurve3(pts[i - 1], pts[i]));
    f.mesh.visible = f.dots.visible = show && segs.length > 0 && f.w >= 1;
    f.tag.show = f.tag.show && f.mesh.visible;
    if (!f.mesh.visible) return;
    const curve = new THREE.CurvePath();
    for (const s of segs) curve.add(s);
    f.curve = curve;
    f.len = curve.getLength();
    f.mesh.geometry.dispose();
    f.mesh.geometry = new THREE.TubeGeometry(curve, Math.max(8, segs.length * 12), radius(f.w), 6, false);
    f.built = f.w;
  };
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
export function powerFrame(P, dt, floors, rebuild) {
  const moved = Object.values(floors).some((f) => Math.abs(f.lift - f.liftTo) > 0.001);
  if (P.dirty || moved || [...P.flows, P.feed].some((f) => f.mesh.visible && Math.abs(f.w - f.built) > Math.max(5, 0.1 * f.built))) rebuild();
  const v = new THREE.Vector3();
  for (const f of [...P.flows, P.feed]) {
    if (!f.mesh.visible) continue;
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
  return true;
}
