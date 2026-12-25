// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// A lightning bolt's shape.
import * as THREE from 'three';

// t: what the camera looks at; roof: the height of the model's top; ray: a Raycaster to use
// A lightning bolt for a flash (lightning: false: the flashes only): a jagged glowing ribbon with a branch, from the
// clouds to the ground in the upper part of the view, turned to face the camera. A new one each flash.
export function boltGeometry(cam, t, site, roof, ray) {
  const rnd = (a, b) => a + Math.random() * (b - a);
  const fwd = new THREE.Vector3().subVectors(t, cam.position).setY(0).normalize(), side = new THREE.Vector3(-fwd.z, 0, fwd.x);
  // its foot: where a point of the view meets the ground, on the lawn (within 40 m of the house: further off there is
  // no ground, and a foot out there seemed to stop in mid-air at the horizon); its top: where the line through the top of the view is
  // 25 m up, so it strikes from above the view (a low view looking up: straight above); and a branch to one side.
  // Up to 24 tries for one that stays off the house on the screen (from above, a bolt in front of it seemed to
  // strike the roof), else the last.
  const q = new THREE.Vector3(), tt = new THREE.Vector3(), sp = new THREE.Vector3();
  const c0 = site.center, gy = site.ground(c0.x, c0.z), fp = site.footprint;   // (the foot then drops onto the ground)
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -gy), sky = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(gy + 25));
  const scr = new THREE.Box2();                       // the house's box on the screen, a little larger
  for (const x of [fp.x0 - 0.5, fp.x1 + 0.5]) for (const z of [fp.z0 - 0.5, fp.z1 + 0.5]) for (const y of [gy, roof + 0.5]) {
    sp.set(x, y, z).project(cam); scr.expandByPoint(new THREE.Vector2(sp.x, sp.y));
  }
  const onHouse = (a, b) => { for (let i = 0; i <= 16; i++) { sp.lerpVectors(a, b, i / 16).project(cam); if (sp.z < 1 && scr.containsPoint(new THREE.Vector2(sp.x, sp.y))) return true; } return false; };
  const strand = (a, b, n, jit) => { const pts = []; for (let i = 0; i <= n; i++) { const p = a.clone().lerp(b, i / n); if (i && i < n) p.add(new THREE.Vector3(rnd(-jit, jit), rnd(-jit, jit) * 0.4, rnd(-jit, jit))); pts.push(p); } return pts; };
  let strands = null, front = null;
  const c = site.center, cd = cam.position.distanceTo(new THREE.Vector3(c.x, gy, c.z));
  for (let i = 0; i < 24; i++) {
    let x = rnd(-0.85, 0.85);
    ray.setFromCamera(new THREE.Vector2(x, rnd(-0.3, 0.6)), cam);
    if (!ray.ray.intersectPlane(ground, q) || Math.hypot(q.x - c.x, q.z - c.z) > 40) {
      // that point of the view is beyond the lawn (a low view): a spot on the lawn round the house instead
      const a = rnd(0, Math.PI * 2), r = rnd(12, 38);
      q.set(c.x + Math.cos(a) * r, gy, c.z + Math.sin(a) * r);
      sp.copy(q).project(cam);
      if (sp.z > 1 || Math.abs(sp.x) > 0.9 || sp.y < -0.9 || sp.y > 0.7) continue;
      x = sp.x;
    }
    q.y = site.ground(q.x, q.z);
    ray.setFromCamera(new THREE.Vector2(x + rnd(-0.2, 0.2), 1.1), cam);
    if (!ray.ray.intersectPlane(sky, tt) || tt.distanceTo(q) > 60) tt.copy(q).addScaledVector(side, rnd(-6, 6)).setY(gy + 28);
    const main = strand(tt, q, 14, 1.4), from = main[4 + Math.floor(rnd(0, 4))];
    const end = from.clone().addScaledVector(side, rnd(-1, 1) > 0 ? 6 : -6).setY(from.y - rnd(6, 10));
    strands = [[main, 0.0018], [strand(from, end, 6, 1.0), 0.001]];   // width per metre away: as thin on the screen near the eye as far off
    if (!onHouse(tt, q) && !onHouse(from, end)) { front = null; break; }
    if (!front && cam.position.distanceTo(q) < cd) front = strands;   // none clear yet: one in front of the house beats one behind it
  }
  if (front) strands = front;
  if (!strands) {                                     // no spot of the lawn in view: straight down beyond the house
    q.copy(t).addScaledVector(fwd, 25); q.y = site.ground(q.x, q.z); tt.copy(q).setY(q.y + 28);
    strands = [[strand(tt, q, 14, 1.4), 0.0018]];
  }
  const pos = [], idx = [], v = new THREE.Vector3(), d = new THREE.Vector3(), sd = new THREE.Vector3();
  for (const [pts, wdt] of strands) {
    const base = pos.length / 3;
    pts.forEach((p, i) => {
      d.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
      sd.crossVectors(d, v.subVectors(cam.position, p)).normalize().multiplyScalar(wdt * p.distanceTo(cam.position) * (1 - 0.5 * i / pts.length));
      pos.push(p.x - sd.x, p.y - sd.y, p.z - sd.z, p.x + sd.x, p.y + sd.y, p.z + sd.z);
      if (i) { const q = base + i * 2; idx.push(q - 2, q - 1, q, q - 1, q + 1, q); }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
