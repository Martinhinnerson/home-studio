// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// New Year's fireworks.
import * as THREE from 'three';

// The rockets, one set of points each
export function rocketPool(low, scene) {
  const dot = document.createElement('canvas');
  dot.width = dot.height = 32;
  const g = dot.getContext('2d'), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.3, 'rgba(255,255,255,0.8)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  const map = new THREE.CanvasTexture(dot), N = low ? 70 : 140;
  const F = { pool: [], nextAt: 0, N, seed: 777 + Math.floor(Math.random() * 1e5) };
  for (let i = 0; i < 5; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.5, map, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
    pts.frustumCulled = false; pts.visible = false; pts.raycast = () => {}; pts.layers.set(1);
    scene.add(pts);
    F.pool.push({ pts, t0: -1 });
  }
  return F;
}

// ms until they need the next frame (0: not now). F: the rockets, or nothing before the first night, when build() makes
// them; d: the date and time; force: any night
// New Year's fireworks (fireworks: false turns them off): from 23:40 on New Year's Eve to 00:40,
// after dark in the outside view, rockets go up round the house and burst in coloured spheres that
// sag and fade, most often round midnight. Up to five at once; drawn only while it lasts.
export function fireworksFrame(F, now, w, d, { force, build, camera, ...view }) {
  const { day, floor, game, low, site, invalidate } = view;
  const m = d.getMonth(), mins = d.getHours() * 60 + d.getMinutes();
  const tonight = force || (m === 11 && d.getDate() === 31 && mins >= 23 * 60 + 40) || (m === 0 && d.getDate() === 1 && mins < 40);
  const ok = tonight && floor === 'outdoor' && !(game && game.cam === 'first') && day < 0.3 && w.fog < 0.6;
  if (!ok) {
    if (F && F.live) { for (const b of F.pool) b.pts.visible = false; F.live = false; invalidate(); }
    return 0;
  }
  if (!F) F = build();
  F.live = true;
  const rnd = () => (F.seed = (F.seed * 16807) % 2147483647) / 2147483647, RISE = 1.1, LIFE = 2.8;
  if (now >= F.nextAt) {                            // a new rocket, from behind the house as seen from here
    const b = F.pool.find((x) => x.t0 < 0 || now - x.t0 > RISE + LIFE);
    if (b) {
      // the view looks steeply down, so there is no sky behind the house to fill: a spot in the upper half
      // of the picture, as high above the ground (13-22 m) as the line of sight there allows
      const cam = camera.position, c0 = site.center, G = site.ground(c0.x, c0.z);
      const ray = new THREE.Vector3(rnd() * 1.6 - 0.8, 0.4 + rnd() * 0.45, 0.5).unproject(camera).sub(cam).normalize();
      const want = G + 13 + rnd() * 9, t = ray.y < -0.05 && cam.y > want + 3 ? (want - cam.y) / ray.y : 45;   // (a low view, into the sky)
      const p = cam.clone().addScaledVector(ray, t);
      const gp = site.ground(p.x, p.z);        // launched from the ground under it
      b.at = new THREE.Vector3(p.x, gp, p.z);
      b.h = Math.max(8, p.y - gp);
      b.size = 0.5 * Math.max(1, cam.distanceTo(p) / 28);   // far ones (in the sky of a low view) as bold as near ones
      b.t0 = now;
      b.v = [];
      for (let i = 0; i < F.N; i++) {                // evenly round a sphere, a little ragged
        const y = 1 - 2 * (i + 0.5) / F.N, r = Math.sqrt(1 - y * y), a = i * 2.39996, sp = 6.5 + rnd() * 1.5;
        b.v.push(new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)).multiplyScalar(sp));
      }
      const col = b.pts.geometry.attributes.color.array, h1 = rnd(), h2 = rnd() < 0.4 ? (h1 + 0.3 + rnd() * 0.4) % 1 : h1, cc = new THREE.Color();
      for (let i = 0; i < F.N; i++) { cc.setHSL(i % 3 ? h1 : h2, 1, 0.58); col.set([cc.r, cc.g, cc.b], i * 3); }
      b.pts.geometry.attributes.color.needsUpdate = true;
    }
    const near = Math.abs(d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 - (d.getHours() ? 24 * 60 : 0)) < 8;   // within minutes of midnight
    F.nextAt = now + (near ? 0.35 + rnd() * 0.9 : 1.2 + rnd() * 3.5);
  }
  for (const b of F.pool) {
    const t = now - b.t0, pos = b.pts.geometry.attributes.position.array, g = b.pts.geometry;
    if (b.t0 < 0 || t > RISE + LIFE) { b.pts.visible = false; continue; }
    b.pts.visible = true;
    if (t < RISE) {                                 // the rocket: one spark climbing, slowing
      const k = t / RISE, y = b.at.y + b.h * (1 - (1 - k) * (1 - k));
      pos[0] = b.at.x; pos[1] = y; pos[2] = b.at.z;
      g.setDrawRange(0, 1);
      b.pts.material.size = b.size * 0.35;           // a small spark, not a ball
      b.pts.material.opacity = 0.9;
    } else {
      const te = t - RISE, sp = (1 - Math.exp(-2.2 * te)) / 2.2, fall = 1.4 * te * te;
      for (let i = 0; i < F.N; i++) {
        const v = b.v[i];
        pos[i * 3] = b.at.x + v.x * sp; pos[i * 3 + 1] = b.at.y + b.h + v.y * sp - fall; pos[i * 3 + 2] = b.at.z + v.z * sp;
      }
      g.setDrawRange(0, F.N);
      b.pts.material.size = b.size;
      const k = te / LIFE;
      b.pts.material.opacity = (1 - k * k) * (0.75 + 0.25 * Math.sin(te * 40 + b.h));   // they twinkle as they fade
    }
    g.attributes.position.needsUpdate = true;
  }
  invalidate();
  return low ? 60 : 33;
}
