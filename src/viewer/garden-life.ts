// @ts-nocheck — the card's code, moved here from core.ts unchanged (#579); see docs/viewer-core.md.
// What moves in the air of the garden: the chimney's smoke and fireflies. The records these functions make
// (_smoke, _flies) are the core's; a frame function moves one and says whether it shows.
import * as THREE from 'three';
import { smooth } from './maths.ts';

// map: a soft dot; opt: the option (true or an entity). Returns { at, puffs, w, opt }, or null without a chimney.
// Chimney smoke (chimney_smoke): soft puffs rise from the chimney's top, grow, drift with the wind and
// fade. Found by the chimney's mesh or material name (Chimney/Skorsten*): its top is the highest point
// and what lies level with it close by (the material may be used elsewhere too). Returns whether it is shown.
export function chimneySmoke(model, map, low, opt, scene) {
  const pts = [], v = new THREE.Vector3(), CH = /^(Chimney|Skorsten)/;
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!o.isMesh) return;
    const mats = [].concat(o.material), pos = o.geometry.attributes.position;
    const groups = Array.isArray(o.material) ? o.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
    const whole = CH.test(o.name) || (o.parent && CH.test(o.parent.name));
    for (const g of groups) {
      if (!whole && !CH.test((mats[g.materialIndex] || {}).name || '')) continue;
      const ix = o.geometry.index, end = Math.min(g.start + g.count, ix ? ix.count : pos.count);
      for (let i = g.start; i < end; i++) pts.push(v.fromBufferAttribute(pos, ix ? ix.getX(i) : i).applyMatrix4(o.matrixWorld).clone());
    }
  });
  if (!pts.length) return null;
  const hi = pts.reduce((a, b) => (b.y > a.y ? b : a)), top = new THREE.Box3();
  for (const q of pts) if (hi.y - q.y < 0.08 && Math.hypot(q.x - hi.x, q.z - hi.z) < 1.2) top.expandByPoint(q);
  const at = new THREE.Vector3((top.min.x + top.max.x) / 2, top.max.y + 0.1, (top.min.z + top.max.z) / 2);
  const puffs = [];
  for (let i = 0; i < (low ? 8 : 14); i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xdadde0, transparent: true, depthWrite: false, opacity: 0 }));
    sp.userData.k = Math.random();
    sp.raycast = () => {};
    sp.visible = false;
    scene.add(sp);
    puffs.push(sp);
  }
  return { at, puffs, w: THREE.MathUtils.clamp(Math.min(top.max.x - top.min.x, top.max.z - top.min.z), 0.25, 0.9), opt };
}

export function smokeFrame(S, now, w, { h, floor, day }) {
  let on = floor === 'outdoor';
  if (on && typeof S.opt === 'string') {
    const st = h && h.states[S.opt];
    on = !!st && !['off', 'unavailable', 'unknown', 'idle', 'standby', '0'].includes(st.state);
  } else if (on) {
    const f = h && h.config && h.config.unit_system && h.config.unit_system.temperature === '°F';
    on = Number.isFinite(w.temp) && (f ? (w.temp - 32) / 1.8 : w.temp) < 5;
  }
  const N = S.puffs.length, life = 7;
  const drift = Math.min(w.ms, 9) * 0.22 + 0.15, dir = w.ms > 0.3 ? w.wind.clone().normalize() : new THREE.Vector2(0.5, 0.3);
  S.puffs.forEach((sp, i) => {
    sp.visible = on;
    if (!on) return;
    const t = THREE.MathUtils.euclideanModulo(now / life + i / N, 1), m = sp.material, k = sp.userData.k;
    const rise = 2.6 * Math.sqrt(t) * (1 - Math.min(0.6, w.ms / 15)), side = drift * t * life * 0.35;
    const wob = 0.12 * Math.sin(now * 0.9 + k * 20) * t;
    sp.position.set(S.at.x + dir.x * side + wob, S.at.y + rise + 0.2 * t, S.at.z + dir.y * side - wob);
    const sc = S.w * (0.7 + 3.0 * t) * (0.85 + 0.3 * k);
    sp.scale.set(sc, sc, 1);
    m.opacity = 0.45 * Math.min(1, t * 16) * (1 - t) * (1 - t) * (0.55 + 0.45 * day);
    m.color.setRGB(0.86, 0.87, 0.88).multiplyScalar(0.25 + 0.75 * day);
  });
  return on;
}

// Fireflies (fireflies): points over the lawn round the house that drift and blink, all in the shader.
// Scattered over the plot in a band from 1 to 9 m outside the walls, 0.3-1.6 m above the ground.
export function fireflies(site, low) {
  const { footprint: fp, plot: pl, ground } = site, N = low ? 24 : 48, pos = [], ph = [];
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let tries = 0; pos.length < N * 3 && tries < 4000; tries++) {
    const x = pl.x0 + rnd() * (pl.x1 - pl.x0), z = pl.z0 + rnd() * (pl.z1 - pl.z0);
    const dx = Math.max(fp.x0 - x, 0, x - fp.x1), dz = Math.max(fp.z0 - z, 0, z - fp.z1), d = Math.hypot(dx, dz);
    if (d < 1 || d > 9) continue;
    pos.push(x, ground(x, z) + 0.3 + rnd() * 1.3, z);
    ph.push(rnd());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('ph', new THREE.Float32BufferAttribute(ph, 1));
  const u = { uT: { value: 0 }, uK: { value: 0 }, uScale: { value: 400 } };
  const m = new THREE.ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float ph;
uniform float uT, uScale;
varying float vB;
void main() {
float a = ph * 6.2832, t = uT;
vec3 p = position + vec3(sin(t * 0.23 + a * 3.0) * 0.9 + sin(t * 0.61 + a) * 0.25,
                         sin(t * 0.37 + a * 5.0) * 0.3,
                         cos(t * 0.19 + a * 7.0) * 0.9 + cos(t * 0.53 + a * 2.0) * 0.25);
// a slow blink: dark most of the time, a soft flash every few seconds, each on its own beat
float b = sin(t * (0.7 + 0.5 * ph) + a * 4.0);
vB = 0.08 + 0.92 * pow(max(b, 0.0), 6.0);
vec4 mv = modelViewMatrix * vec4(p, 1.0);
gl_Position = projectionMatrix * mv;
gl_PointSize = clamp(0.24 * uScale / -mv.z, 4.0, 28.0);        // at least a few pixels: from above they are far away
}`,
    fragmentShader: `uniform float uK;
varying float vB;
void main() {
float d = length(gl_PointCoord - 0.5) * 2.0;
float g = pow(max(0.0, 1.0 - d), 2.2) + 0.6 * smoothstep(0.25, 0.0, d);
gl_FragColor = vec4(vec3(0.78, 1.0, 0.36) * g * vB * uK, 1.0);
}`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.raycast = () => {};
  pts.visible = false;
  pts.renderOrder = 5;
  return { pts, u };
}

// Summer: late May to August (six months on south of the equator), by the date or the simulator's
export function firefliesFrame(F, now, w, { h, d, site, day, floor, game, renderer, camera }) {
  const cfg = (h && h.config) || {};
  const m = (d.getMonth() + d.getDate() / 31 + (Number(cfg.latitude ?? site.latitude) < 0 ? 6 : 0)) % 12;
  const f = cfg.unit_system && cfg.unit_system.temperature === '°F', c = Number.isFinite(w.temp) ? (f ? (w.temp - 32) / 1.8 : w.temp) : 20;
  const k = (1 - smooth(0.05, 0.3, day)) * smooth(4.6, 5.0, m) * (1 - smooth(7.8, 8.2, m)) * smooth(11, 13, c)
          * (1 - Math.min(1, (w.rain + w.snow) * 4));
  const on = floor === 'outdoor' && !(game && game.cam === 'first') && k > 0.01;
  F.pts.visible = on;
  if (!on) return false;
  F.u.uT.value = now;
  F.u.uK.value = k;
  F.u.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  return true;
}
