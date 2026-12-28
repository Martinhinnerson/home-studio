// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// What crosses the sky now and then: a flock of birds, and on Christmas Eve the sleigh. A frame function returns the
// ms until it needs the next frame (0: not now).
import * as THREE from 'three';

// Birds: now and then a flock (5-9, in a loose V) crosses the sky over the house, by day in dry weather,
// in the outside view. Each bird is two slim dark triangles, its wings, that beat. (No shadow: it didn't show
// at that size, and would redraw the shadow map every frame of a flight.)
export function birdFlock(scene) {
  const N = 9, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6 * 3), 3));
  const lines = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x2a2d33, side: THREE.DoubleSide }));
  lines.frustumCulled = false;
  lines.visible = false;
  lines.raycast = () => {};
  lines.layers.set(1);
  scene.add(lines);
  return { lines, N, flight: null, nextAt: null, seed: 3 };
}

// ms until the birds need the next frame (0: not now)
export function birdsFrame(B, now, w, { day, floor, game, model, site, low, invalidate }) {
  const ok = floor === 'outdoor' && !game && day > 0.5 && w.rain + w.snow < 0.05 && w.fog < 0.5;
  const rnd = () => (B.seed = (B.seed * 16807) % 2147483647) / 2147483647;
  if (!B.flight) {
    B.lines.visible = false;
    if (!ok) { B.nextAt = null; return 0; }
    if (B.nextAt == null) B.nextAt = now + 20 + rnd() * 40;
    if (now < B.nextAt) return Math.min(30000, (B.nextAt - now) * 1000 + 20);
    if (B.top == null) {                            // clear of the roofs and the treetops
      B.top = -Infinity;
      const bb = new THREE.Box3();
      model.updateMatrixWorld(true);
      model.traverse((o) => { if (o.isMesh && o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); B.top = Math.max(B.top, bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).max.y); } });
    }
    const c = site.outdoor || site.center, a = rnd() * Math.PI * 2, side = (rnd() - 0.5) * 30;
    const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), across = new THREE.Vector3(dir.z, 0, -dir.x);
    B.flight = { t0: now, n: 5 + Math.floor(rnd() * (B.N - 4)), dir, across, h: Math.max(site.high + 9, B.top + 1.5) + rnd() * 5,   // low enough to cross the outside view, which looks down at 52 degrees
                
                 from: new THREE.Vector3(c.x, 0, c.z).addScaledVector(dir, -70).addScaledVector(across, side), v: 10, ph: rnd() * 10 };
  }
  const F = B.flight, t = now - F.t0, pos = B.lines.geometry.attributes.position.array;
  if (!ok || t * F.v > 140) { B.flight = null; B.nextAt = now + 90 + rnd() * 150; B.lines.visible = false; invalidate(); return ok ? 1000 : 0; }
  const p = new THREE.Vector3(), tip = new THREE.Vector3();
  for (let i = 0; i < F.n; i++) {
    // the V: the leader in front, the others behind on alternate sides
    const row = Math.ceil(i / 2), s = i % 2 ? 1 : -1;
    p.copy(F.from).addScaledVector(F.dir, t * F.v - row * 1.6).addScaledVector(F.across, s * row * 1.3);
    p.y = F.h + Math.sin(t * 0.7 + i) * 0.3;
    const flap = Math.sin(t * 9 + i * 1.7 + F.ph) * 0.35, j = i * 18;
    for (const [k, sd] of [[0, -1], [9, 1]]) {           // a wing: its tip, and the body's front and back
      tip.copy(p).addScaledVector(F.across, sd * 0.55).addScaledVector(F.dir, -0.22);
      tip.y += flap;
      pos[j + k] = tip.x; pos[j + k + 1] = tip.y; pos[j + k + 2] = tip.z;
      pos[j + k + 3] = p.x + F.dir.x * 0.18; pos[j + k + 4] = p.y; pos[j + k + 5] = p.z + F.dir.z * 0.18;
      pos[j + k + 6] = p.x - F.dir.x * 0.12; pos[j + k + 7] = p.y; pos[j + k + 8] = p.z - F.dir.z * 0.12;
    }
  }
  B.lines.geometry.setDrawRange(0, F.n * 6);
  B.lines.geometry.attributes.position.needsUpdate = true;
  B.lines.geometry.computeBoundingSphere();
  B.lines.visible = true;
  invalidate();
  return low ? 80 : 40;
}

// S: { flight, nextAt, seed }, to which build(S) adds the sleigh; d: the date and time
// Christmas Eve (sleigh: false turns it off): from dusk on 24 December until six the next morning, in the
// outside view, now and then a sleigh pulled by six reindeer flies over the garden, the leader's red nose
// aglow and a trail of gold sparkles behind. Built when first needed; _sleighForce = true shows it any night.
export function sleighFrame(S, now, w, d, { force, build, ...view }) {
  const { day, floor, game, model, site, low, invalidate } = view;
  const eve = force || (d.getMonth() === 11 && ((d.getDate() === 24 && d.getHours() >= 14) || (d.getDate() === 25 && d.getHours() < 6)));
  const ok = eve && floor === 'outdoor' && !game && day < 0.3 && w.fog < 0.6;
  const rnd = () => (S.seed = (S.seed * 16807) % 2147483647) / 2147483647;
  if (!S.flight) {
    if (S.group) { S.group.visible = false; S.trail.visible = false; }
    if (!ok) { S.nextAt = null; return 0; }
    if (S.nextAt == null) S.nextAt = now + 8 + rnd() * 12;
    if (now < S.nextAt) return Math.min(30000, (S.nextAt - now) * 1000 + 20);
    if (!S.group) build(S);
    if (S.top == null) {                              // clear of the roofs and the treetops
      S.top = -Infinity;
      const bb = new THREE.Box3();
      model.updateMatrixWorld(true);
      model.traverse((o) => { if (o.isMesh && o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); S.top = Math.max(S.top, bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).max.y); } });
    }
    const c = site.outdoor || site.center, a = rnd() * Math.PI * 2, side = (rnd() - 0.5) * 16;
    const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), across = new THREE.Vector3(dir.z, 0, -dir.x);
    S.flight = { t0: now, dir, h: Math.max(site.high + 10, S.top + 3) + rnd() * 3, v: 9,
                 from: new THREE.Vector3(c.x, 0, c.z).addScaledVector(dir, -70).addScaledVector(across, side) };
    S.group.rotation.y = Math.atan2(dir.x, dir.z);
    S.sparks.fill(-1);
  }
  const F = S.flight, t = now - F.t0;
  if (!ok || t * F.v > 140) { S.flight = null; S.nextAt = now + 60 + rnd() * 120; S.group.visible = false; S.trail.visible = false; invalidate(); return ok ? 1000 : 0; }
  const g = S.group;
  g.position.copy(F.from).addScaledVector(F.dir, t * F.v);
  g.position.y = F.h + Math.sin(t * 1.3) * 0.4;
  g.rotation.z = Math.sin(t * 1.3 + 0.6) * 0.05;
  S.deer.forEach((r, i) => { const k = Math.sin(t * 11 + i * 0.9); r.legs.forEach((l, j) => { l.rotation.x = (j % 2 ? 1 : -1) * k * 0.6; }); r.body.position.y = 0.05 * Math.abs(k); });
  S.glow.material.opacity = 0.75 + 0.25 * Math.sin(t * 6);
  // the trail: a spark left behind the sleigh every frame, fading over two seconds
  const n = S.sparks.length / 4, pos = S.trail.geometry.attributes.position.array, col = S.trail.geometry.attributes.color.array;
  const back = g.localToWorld(new THREE.Vector3((rnd() - 0.5) * 0.6, 0.3 + rnd() * 0.3, -1.4));
  const k0 = S.next = ((S.next ?? 0) + 1) % n;
  S.sparks.set([back.x, back.y, back.z, t], k0 * 4);
  for (let i = 0; i < n; i++) {
    const age = S.sparks[i * 4 + 3] < 0 ? 9 : t - S.sparks[i * 4 + 3], f = Math.max(0, 1 - age / 2);
    pos[i * 3] = S.sparks[i * 4]; pos[i * 3 + 1] = S.sparks[i * 4 + 1] - age * 0.4; pos[i * 3 + 2] = S.sparks[i * 4 + 2];
    const tw = 0.6 + 0.4 * Math.sin(i * 7.1 + t * 20);
    col[i * 3] = f * tw; col[i * 3 + 1] = f * tw * 0.8; col[i * 3 + 2] = f * tw * 0.4;
  }
  S.trail.geometry.attributes.position.needsUpdate = true;
  S.trail.geometry.attributes.color.needsUpdate = true;
  g.visible = true; S.trail.visible = true;
  invalidate();
  return low ? 80 : 40;
}

export function buildSleigh(S, scene) {
  const g = new THREE.Group(), M = (c, e = 0) => new THREE.MeshStandardMaterial({ name: 'home-studio sleigh', color: c, roughness: 0.6, emissive: c, emissiveIntensity: e });
  const red = M(0xb3121d, 0.35), gold = M(0xd9a441, 0.4), brown = M(0x6b4528, 0.25), white = M(0xf2f2f2, 0.35), dark = M(0x2a1a10, 0.1);
  const add = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.raycast = () => {}; m.layers.set(1); parent.add(m); return m; };
  // the sleigh (front +z): a body with a high back, gold runners curling up at the front, Santa and his sack
  add(new THREE.BoxGeometry(1.0, 0.45, 1.6), red, 0, 0.45, 0);
  add(new THREE.BoxGeometry(1.0, 0.55, 0.18), red, 0, 0.85, -0.72);
  for (const s of [-1, 1]) {
    add(new THREE.BoxGeometry(0.06, 0.06, 2.0), gold, 0.42 * s, 0.08, 0.1);
    add(new THREE.TorusGeometry(0.18, 0.03, 6, 12, Math.PI), gold, 0.42 * s, 0.26, 1.1).rotation.y = Math.PI / 2;
  }
  add(new THREE.SphereGeometry(0.32, 12, 10), red, 0, 0.98, -0.25);                 // Santa
  add(new THREE.SphereGeometry(0.17, 12, 10), M(0xf1c7a1, 0.3), 0, 1.38, -0.18);
  add(new THREE.SphereGeometry(0.15, 10, 8), white, 0, 1.3, -0.07).scale.set(1, 0.8, 0.6);   // the beard
  add(new THREE.ConeGeometry(0.15, 0.3, 10), red, 0, 1.6, -0.2);
  add(new THREE.SphereGeometry(0.06, 8, 6), white, 0, 1.76, -0.22);
  add(new THREE.SphereGeometry(0.36, 10, 8), M(0x7a5230, 0.25), 0, 0.92, -0.75).scale.set(1, 1.1, 0.8);   // the sack
  // six reindeer in pairs ahead, the leader's nose glowing
  S.deer = [];
  for (let i = 0; i < 6; i++) {
    const r = new THREE.Group(), row = Math.floor(i / 2), sd = i % 2 ? 1 : -1;
    r.position.set(sd * 0.42, 0.25, 2.2 + row * 1.35);
    g.add(r);
    const body = add(new THREE.BoxGeometry(0.28, 0.3, 0.75), brown, 0, 0.55, 0, r);
    add(new THREE.BoxGeometry(0.16, 0.38, 0.16), brown, 0, 0.42, 0.38, body).rotation.x = -0.5;   // the neck
    add(new THREE.BoxGeometry(0.18, 0.18, 0.3), brown, 0, 0.62, 0.52, body);                        // the head
    for (const a of [-1, 1]) add(new THREE.ConeGeometry(0.03, 0.32, 5), dark, a * 0.08, 0.86, 0.48, body).rotation.z = -a * 0.4;   // antlers
    const legs = [];
    for (const [lx, lz] of [[-0.09, 0.28], [0.09, 0.28], [-0.09, -0.28], [0.09, -0.28]]) {
      const pivot = new THREE.Group(); pivot.position.set(lx, -0.15, lz); body.add(pivot);
      add(new THREE.BoxGeometry(0.06, 0.4, 0.06), dark, 0, -0.2, 0, pivot);
      legs.push(pivot);
    }
    S.deer.push({ body, legs });
    if (i === 5) {                                       // the front pair's right one leads, with the red nose
      add(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a20 }), 0, 0.62, 0.69, body);
      const dot = document.createElement('canvas'); dot.width = dot.height = 64;
      const c = dot.getContext('2d'), grd = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,60,40,1)'); grd.addColorStop(0.35, 'rgba(255,40,30,0.4)'); grd.addColorStop(1, 'rgba(255,30,20,0)');
      c.fillStyle = grd; c.fillRect(0, 0, 64, 64);
      S.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(dot), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      S.glow.scale.set(1.1, 1.1, 1); S.glow.position.set(0, 0.62, 0.72); S.glow.layers.set(1); body.add(S.glow);
    }
  }
  // the reins: from the sleigh's front to the leading pair
  const reins = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.3, 0.7, 0.8), new THREE.Vector3(-0.42, 1.0, 5.3), new THREE.Vector3(0.3, 0.7, 0.8), new THREE.Vector3(0.42, 1.0, 5.3)]);
  const rl = new THREE.LineSegments(reins, new THREE.LineBasicMaterial({ color: 0xd9a441 })); rl.layers.set(1); rl.raycast = () => {}; g.add(rl);
  g.scale.setScalar(1.4);                               // a little larger than life, to be seen from the outside view's height
  g.visible = false;
  scene.add(g);
  const N = 60, tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  const sp = document.createElement('canvas'); sp.width = sp.height = 32;            // a soft round spark, not a square
  const sc = sp.getContext('2d'), sg = sc.createRadialGradient(16, 16, 0, 16, 16, 16);
  sg.addColorStop(0, 'rgba(255,255,255,1)'); sg.addColorStop(0.3, 'rgba(255,255,255,0.6)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
  sc.fillStyle = sg; sc.fillRect(0, 0, 32, 32);
  const trail = new THREE.Points(tg, new THREE.PointsMaterial({ size: 0.5, map: new THREE.CanvasTexture(sp), vertexColors: true, blending: THREE.AdditiveBlending,
                                                                depthWrite: false, transparent: true, fog: false }));
  trail.frustumCulled = false; trail.visible = false; trail.layers.set(1); trail.raycast = () => {};
  scene.add(trail);
  Object.assign(S, { group: g, trail, sparks: new Float32Array(N * 4).fill(-1) });
}
