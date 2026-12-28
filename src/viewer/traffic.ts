// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// The street beyond the plot: its lamps and the car that passes now and then.
import * as THREE from 'three';

// The lamps' materials: _lightSky turns head and pool up by the dark
export function lampMaterials() {
  const dot = document.createElement('canvas');
  dot.width = dot.height = 64;
  const g = dot.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,0.55)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  const mats = {
    pole: new THREE.MeshStandardMaterial({ name: 'home-studio street lamp pole', color: 0x3b4046, roughness: 0.6, metalness: 0.4 }),
    head: new THREE.MeshStandardMaterial({ name: 'home-studio street lamp', color: 0x5a5e63, emissive: 0xffd49a, emissiveIntensity: 0, roughness: 0.5 }),
    pool: new THREE.MeshBasicMaterial({ name: 'home-studio street lamp light', color: 0xffd9a8, map: new THREE.CanvasTexture(dot), transparent: true,
                                        opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  };
  mats.pool.userData.ownMat = mats.head.userData.ownMat = true;
  return mats;
}

// s: the street; gb: the ground's box; M: lampMaterials(); streets: the streets a car may drive, to which this one is added
// Street lamps along a street that runs across the plot, on its far side, every 30 m out to 45 m
// past the plot: a pole with an arm over the street and a head that glows after dark, and a soft
// pool of warm light on the asphalt below it (no real light: a lamp outside costs nothing). Children
// of the street, on the garden's layer; _lightSky turns them up by the dark.
export function streetLamps(s, gb, site, M, streets) {
  const q = s.b, c = site.center, along = s.ax, across = along === 'x' ? 'z' : 'x';
  const mid = (q.min[across] + q.max[across]) / 2, out = mid > c[across] ? 1 : -1;
  const edge = out > 0 ? q.max[across] : q.min[across], y = q.max.y;
  const H = 5, arm = 1.4, grp = new THREE.Group();
  const lo = gb.min[along] - 45, hi = gb.max[along] + 45, at = c[along];
  const yAt = s.yAt || (() => y);                    // the street's top along it (on sloping ground it follows the land)
  streets.push({ along, across, mid, y, yAt, w: q.max[across] - q.min[across], lo: lo - 15, hi: hi + 15 });
  const v = (a, b, h) => (along === 'x' ? new THREE.Vector3(a, h, b) : new THREE.Vector3(b, h, a));
  for (let t = at - Math.floor((at - lo) / 30) * 30 + 15; t <= hi; t += 30) {
    const base = edge + out * 0.5, head = edge - out * (arm - 0.5);
    const mesh = (geo, mat, p) => { const m = new THREE.Mesh(geo, mat); m.position.copy(p); m.raycast = () => {}; m.layers.set(1); grp.add(m); return m; };
    const yt = yAt(t);
    mesh(new THREE.CylinderGeometry(0.06, 0.09, H, 8), M.pole, v(t, base, yt + H / 2)).castShadow = true;
    const armM = mesh(new THREE.BoxGeometry(0.06, 0.06, arm + 0.1), M.pole, v(t, (base + head) / 2 + out * 0.25, yt + H - 0.05));
    if (along === 'z') armM.rotation.y = Math.PI / 2;
    const hd = mesh(new THREE.BoxGeometry(0.24, 0.1, 0.55), M.head, v(t, head, yt + H - 0.1));
    if (along === 'z') hd.rotation.y = Math.PI / 2;
    const w = Math.min(5, q.max[across] - q.min[across] + 1.5);   // on the street, longer along it
    const pool = mesh(new THREE.PlaneGeometry(along === 'x' ? 9 : w, along === 'x' ? w : 9), M.pool, v(t, mid, yt + 0.03));
    pool.rotation.x = -Math.PI / 2;
    pool.renderOrder = -1;
  }
  s.mesh.updateWorldMatrix(true, false);
  s.mesh.attach(grp);
}

// The car, into T: { car, paint, front, back, beam }
// Passing traffic (traffic: false turns it off): every minute or two in the outside view a car drives
// along the street beyond the plot (_surround) in its right-hand lane at 40 km/h, with its headlights,
// tail lights and a soft beam on the road after dark. One car, built when first needed.
export function trafficCar(T, lampMats, scene) {
  const car = new THREE.Group();
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.raycast = () => {}; m.layers.set(1); car.add(m); return m; };
  T.paint = new THREE.MeshStandardMaterial({ name: 'home-studio traffic paint', color: 0x8a1c1c, roughness: 0.35, metalness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ name: 'home-studio traffic glass', color: 0x1b2026, roughness: 0.2, metalness: 0.3 });
  T.front = new THREE.MeshStandardMaterial({ name: 'home-studio traffic headlight', color: 0xdddddd, emissive: 0xfff1d6, emissiveIntensity: 0.3 });
  T.back = new THREE.MeshStandardMaterial({ name: 'home-studio traffic tail light', color: 0x661111, emissive: 0xff2a14, emissiveIntensity: 0.3 });
  add(new THREE.BoxGeometry(4.2, 0.56, 1.78), T.paint, 0, 0.64, 0).castShadow = true;
  // the cabin: glass all round with a sloping windscreen and rear window, under a roof in the paint
  const cab = new THREE.Shape([[-1.45, 0], [0.75, 0], [0.2, 0.52], [-1.1, 0.52]].map(([x, y]) => new THREE.Vector2(x, y)));
  const cabGeo = new THREE.ExtrudeGeometry(cab, { depth: 1.58, bevelEnabled: false });
  cabGeo.translate(0, 0, -0.79);
  add(cabGeo, dark, 0, 0.92, 0).castShadow = true;
  add(new THREE.BoxGeometry(1.36, 0.05, 1.62), T.paint, -0.45, 1.46, 0);
  for (const [x, y] of [[0.47, 1.18], [-1.27, 1.18]]) {                                  // pillars between the windows
    for (const z of [-0.8, 0.8]) add(new THREE.BoxGeometry(0.09, 0.5, 0.03), T.paint, x - (x > 0 ? 0.27 : -0.17), y, z).rotation.z = x > 0 ? 0.81 : -0.81;
  }
  add(new THREE.BoxGeometry(3.6, 0.2, 1.6), dark, 0, 0.3, 0);                          // the sills
  const wheel = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 16);
  for (const x of [-1.3, 1.3]) for (const z of [-0.79, 0.79]) add(wheel, dark, x, 0.33, z).rotation.x = Math.PI / 2;
  for (const z of [-0.62, 0.62]) { add(new THREE.BoxGeometry(0.04, 0.13, 0.36), T.front, 2.11, 0.66, z); add(new THREE.BoxGeometry(0.04, 0.12, 0.3), T.back, -2.11, 0.7, z); }
  const beam = lampMats.pool.clone();
  beam.color.set(0xfff0d0);
  T.beam = beam;
  const b = add(new THREE.PlaneGeometry(9, 3.2), beam, 6.5, 0.04, 0);
  b.rotation.x = -Math.PI / 2;
  b.renderOrder = -1;
  for (const m of [T.paint, dark, T.front, T.back, beam]) m.userData.ownMat = true;   // the outdoor snow leaves it alone
  car.visible = false;
  scene.add(car);
  T.car = car;
}

// ms until the car needs the next frame (0: not now). S: the streets; build(): makes the car
export function trafficFrame(T, S, now, { build, ...view }) {
  const { day, floor, game, low, invalidate } = view;
  const ok = S.length && floor === 'outdoor' && !(game && game.cam === 'first');
  const rnd = () => (T.seed = (T.seed * 16807) % 2147483647) / 2147483647;
  if (!T.drive) {
    if (T.car) T.car.visible = false;
    if (!ok) { T.nextAt = null; return 0; }
    if (T.nextAt == null) T.nextAt = now + 10 + rnd() * 30;
    if (now < T.nextAt) return Math.min(30000, (T.nextAt - now) * 1000 + 20);
    if (!T.car) build();
    const st = S[Math.floor(rnd() * S.length)], dir = rnd() < 0.5 ? 1 : -1;
    const d = st.along === 'x' ? new THREE.Vector3(dir, 0, 0) : new THREE.Vector3(0, 0, dir);
    const right = new THREE.Vector3(-d.z, 0, d.x), lane = Math.min(1.6, st.w / 4);
    const from = new THREE.Vector3().setComponent(st.along === 'x' ? 0 : 2, dir > 0 ? st.lo : st.hi).setComponent(st.along === 'x' ? 2 : 0, st.mid);
    from.addScaledVector(right, lane).setY(st.y);
    T.drive = { t0: now, d, from, len: st.hi - st.lo, v: 11, st, ax: st.along === 'x' ? 'x' : 'z' };
    T.paint.color.setHSL(rnd(), 0.15 + rnd() * 0.5, 0.18 + rnd() * 0.45);
    T.car.rotation.set(0, Math.atan2(-d.z, d.x), 0);
  }
  const D = T.drive, t = now - D.t0;
  if (!ok || t * D.v > D.len) { T.drive = null; T.nextAt = now + 40 + rnd() * 110; T.car.visible = false; invalidate(); return ok ? 1000 : 0; }
  const n = 1 - THREE.MathUtils.smoothstep(day, 0.15, 0.55);
  T.front.emissiveIntensity = 0.3 + 2.7 * n;
  T.back.emissiveIntensity = 0.3 + 1.7 * n;
  T.beam.opacity = 0.35 * n;
  T.car.children[T.car.children.length - 1].visible = n > 0.02;
  T.car.position.copy(D.from).addScaledVector(D.d, t * D.v);
  if (D.st.yAt) {                                   // up and down the street with the land, nose along its slope
    const a = T.car.position[D.ax], sgn = D.d[D.ax];
    T.car.position.y = D.st.yAt(a);
    T.car.rotation.z = Math.atan((D.st.yAt(a + sgn) - D.st.yAt(a - sgn)) / 2);
  }
  T.car.visible = true;
  invalidate();
  return low ? 80 : 40;
}
