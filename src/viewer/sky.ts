// @ts-nocheck — ported verbatim from ha-home-studio's home-studio-sky.js (95213fb) for the viewer (#78); keep in step with the card's look.
// The night sky behind the house: the moon where it really is and in its real phase, the brightest
// stars in their constellations (they turn with the hour and the season), and the glow round
// outdoor lamps. Drawn around the camera, so nothing here has a distance.
import * as THREE from 'three';

const RAD = Math.PI / 180, R = 150;                    // inside the camera's far plane (200 m)

// right ascension (hours), declination (degrees), magnitude
const STARS = [
  [11.062, 61.75, 1.8], [11.031, 56.38, 2.4], [11.897, 53.69, 2.4], [12.257, 57.03, 3.3], [12.900, 55.96, 1.8], [13.399, 54.93, 2.2], [13.792, 49.31, 1.9],   // the Plough
  [2.530, 89.26, 2.0], [14.845, 74.16, 2.1], [15.345, 71.83, 3.0],                                                        // Ursa Minor, with Polaris
  [0.675, 56.54, 2.2], [0.153, 59.15, 2.3], [0.945, 60.72, 2.2], [1.430, 60.24, 2.7], [1.907, 63.67, 3.4],                // Cassiopeia
  [5.919, 7.41, 0.5], [5.242, -8.20, 0.1], [5.419, 6.35, 1.6], [5.604, -1.20, 1.7], [5.679, -1.94, 1.8], [5.533, -0.30, 2.2], [5.796, -9.67, 2.1],            // Orion
  [6.752, -16.72, -1.5], [7.655, 5.22, 0.4], [7.755, 28.03, 1.1], [7.577, 31.89, 1.6], [4.599, 16.51, 0.9], [5.438, 28.61, 1.7], [5.278, 46.00, 0.1],
  [5.992, 44.95, 1.9], [3.791, 24.11, 2.6], [3.405, 49.86, 1.8], [3.136, 40.96, 2.1], [2.120, 23.46, 2.0],
  [10.139, 11.97, 1.4], [10.333, 19.84, 2.1], [11.818, 14.57, 2.1], [13.420, -11.16, 1.0], [14.261, 19.18, 0.0], [15.578, 26.71, 2.2], [16.490, -26.43, 1.1],
  [18.616, 38.78, 0.0], [20.690, 45.28, 1.3], [20.370, 40.26, 2.2], [20.770, 33.97, 2.5], [19.512, 27.96, 3.1], [19.750, 45.13, 2.9], [19.846, 8.87, 0.8],     // Vega, the Swan, Altair
  [17.582, 12.56, 2.1], [23.079, 15.21, 2.5], [23.063, 28.08, 2.4], [0.221, 15.18, 2.8], [0.140, 29.09, 2.1], [1.162, 35.62, 2.1], [2.065, 42.33, 2.1],
  [21.736, 9.88, 2.4], [22.961, -29.62, 1.2], [0.727, -17.99, 2.0]];

const days = (date) => date.getTime() / 864e5 - 10957.5;      // since noon on 1 January 2000 (UTC)

// A place in the sky (radians) as a direction in the model: x east, y up, z south
export function skyDir(ra, dec, date, lat, lon) {
  const H = (280.16 + 360.9856235 * days(date) + lon) * RAD - ra, f = lat * RAD;
  return new THREE.Vector3(-Math.cos(dec) * Math.sin(H), Math.sin(dec) * Math.sin(f) + Math.cos(dec) * Math.cos(H) * Math.cos(f),
                           -(Math.sin(dec) * Math.cos(f) - Math.cos(dec) * Math.cos(H) * Math.sin(f)));
}

// How far along the ecliptic the moon and the sun are (radians)
const moonLongitude = (date) => { const d = days(date); return (218.316 + 13.176396 * d) * RAD + 6.289 * RAD * Math.sin((134.963 + 13.064993 * d) * RAD); };
const sunLongitude = (date) => { const d = days(date), M = (357.529 + 0.98560028 * d) * RAD; return (280.459 + 0.98564736 * d) * RAD + 1.915 * RAD * Math.sin(M); };

// The moon's right ascension and declination, right to about a degree
export function moonCoords(date) {
  const d = days(date), F = (93.272 + 13.229350 * d) * RAD;
  const l = moonLongitude(date), b = 5.128 * RAD * Math.sin(F), e = 23.4397 * RAD;
  return [Math.atan2(Math.sin(l) * Math.cos(e) - Math.tan(b) * Math.sin(e), Math.cos(l)),
          Math.asin(Math.sin(b) * Math.cos(e) + Math.cos(b) * Math.sin(e) * Math.sin(l))];
}

const END = '#include <tonemapping_fragment>\n#include <colorspace_fragment>';

export class NightSky {
  constructor(scene) {
    this.group = new THREE.Group();
    const pos = [], size = [], alpha = [];
    const add = (ra, dec, mag) => {
      pos.push(Math.cos(dec) * Math.cos(ra) * R, Math.cos(dec) * Math.sin(ra) * R, Math.sin(dec) * R);
      size.push(Math.max(2.6, 6.2 - 1.0 * mag));
      alpha.push(Math.min(1, Math.max(0.35, 1.2 - 0.18 * mag)));
    };
    for (const [ra, dec, mag] of STARS) add(ra * 15 * RAD, dec * RAD, mag);
    let s = 7;                                        // the faint ones are scattered, the same way every time
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) add(rnd() * Math.PI * 2, Math.asin(rnd() * 2 - 1), 3.2 + 1.8 * Math.sqrt(rnd()));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    geo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alpha, 1));
    this.starMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uK: { value: 0 }, uPx: { value: 1 } },
      // views from above look down past the plot's edge, where the backdrop is sky too: stars fade out only far below the horizon
      vertexShader: `attribute float aSize; attribute float aAlpha; uniform float uPx; varying float vA;
void main() {
  vec3 w = mat3(modelMatrix) * position;
  vA = aAlpha * smoothstep(-0.8, -0.45, w.y / ${R.toFixed(1)});
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPx;
}`,
      fragmentShader: `uniform float uK; varying float vA;
void main() {
  float a = vA * uK * smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
  if (a < 0.004) discard;
  gl_FragColor = vec4(0.85, 0.91, 1.0, a);
  ${END}
}` });
    this.stars = new THREE.Points(geo, this.starMat);
    this.stars.matrixAutoUpdate = false;
    this.moonMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uK: { value: 0 }, uSun: { value: new THREE.Vector3(0, 1, 0) } },
      vertexShader: `varying vec3 vN; varying vec3 vP;
void main() { vN = normalize(mat3(modelMatrix) * normal); vP = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      // lit from where the sun is, which gives the phase and its tilt; a few soft dark seas
      fragmentShader: `uniform float uK; uniform vec3 uSun; varying vec3 vN; varying vec3 vP;
float sea(vec3 c, float r) { return smoothstep(r, r * 0.45, distance(normalize(vP), normalize(c))); }
void main() {
  float lit = smoothstep(-0.04, 0.22, dot(normalize(vN), uSun));
  float d = max(max(sea(vec3(-0.35, 0.45, 0.8), 0.55), sea(vec3(0.3, 0.35, 0.85), 0.4)), max(sea(vec3(0.5, 0.0, 0.8), 0.35), sea(vec3(-0.6, -0.05, 0.75), 0.5)));
  gl_FragColor = vec4(vec3(1.0, 0.97, 0.88) * (1.15 - 0.4 * d), uK * max(lit, 0.05));
  ${END}
}` });
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(R * 0.022, 32, 20), this.moonMat);   // drawn about 2.5 degrees wide: five times life size
    // the sun: a bright disc in a soft glow, orange when it is low
    this.sunMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uK: { value: 0 }, uLow: { value: 0 } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uK; uniform float uLow; varying vec2 vUv;
void main() {
  // brighter than white, so that tone mapping leaves it glaring rather than grey
  float r = length(vUv), disc = smoothstep(0.11, 0.095, r), glow = pow(max(0.0, 1.0 - r), 2.2);
  vec3 c = mix(vec3(3.0, 2.85, 2.45), vec3(1.6, 0.62, 0.2), uLow);
  gl_FragColor = vec4(mix(c, mix(vec3(4.0, 3.7, 3.0), vec3(2.4, 1.3, 0.55), uLow), disc), uK * max(disc, (0.5 + 0.3 * uLow) * glow));
  ${END}
}` });
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(R * 0.3, R * 0.3), this.sunMat);
    for (const o of [this.stars, this.moon, this.sun]) { o.frustumCulled = false; o.renderOrder = -5; o.raycast = () => {}; this.group.add(o); }
    this.sun.renderOrder = -6;
    // a rainbow: 40-42 degrees from the point opposite the sun, red outside, and a faint second bow at
    // about 51 degrees with the colours the other way round. Strength from the card (rainbow())
    this.bowMat = new THREE.ShaderMaterial({
      // blended like the stars, its colour at an alpha by its strength: the sky is the page behind a
      // see-through canvas, so light only added (or an alpha of 1) does not show on it (or turns it black)
      transparent: true, depthWrite: false, side: THREE.BackSide,
      uniforms: { uK: { value: 0 }, uAnti: { value: new THREE.Vector3(0, -1, 0) } },
      vertexShader: `varying vec3 vD; void main() { vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uK; uniform vec3 uAnti; varying vec3 vD;
float band(float t, float c, float w) { float x = (t - c) / w; return exp(-x * x); }
void main() {
  vec3 d = normalize(vD);
  float t = degrees(acos(clamp(dot(d, uAnti), -1.0, 1.0)));
  vec3 c = vec3(band(t, 41.9, 0.75), band(t, 41.0, 0.75), band(t, 40.2, 0.75) + 0.6 * band(t, 39.5, 0.6))
         + 0.35 * vec3(band(t, 50.8, 1.0), band(t, 51.8, 1.0), band(t, 52.7, 1.0));
  // the sky inside the bow is a little lighter; it fades towards the ground and high up
  c += vec3(0.05) * smoothstep(41.0, 30.0, t) * smoothstep(20.0, 36.0, t);
  float k = uK * smoothstep(0.0, 0.12, d.y) * (1.0 - 0.4 * smoothstep(0.5, 0.9, d.y));
  float m = max(max(c.r, c.g), c.b);
  if (m * k < 0.004) discard;
  c = mix(vec3(dot(c, vec3(0.33))), c, 0.8) / max(m, 1e-3);   // a little washed out, as a real one is
  gl_FragColor = vec4(c, min(1.0, m) * k * 0.4);
  ${END}
}` });
    this.bow = new THREE.Mesh(new THREE.SphereGeometry(R * 0.8, 64, 32), this.bowMat);
    this.bow.visible = false;
    this.bow.frustumCulled = false;
    this.bow.raycast = () => {};
    this.bow.renderOrder = -4;
    this.group.add(this.bow);
    // northern (or southern) lights: green curtains with pink tops, low over the pole's horizon,
    // their rays drifting slowly. Strength and time from the card (aurora()); blended like the bow
    this.auroraMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.BackSide,
      uniforms: { uK: { value: 0 }, uT: { value: 0 }, uS: { value: 1 } },
      vertexShader: `varying vec3 vD; void main() { vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uK, uT, uS; varying vec3 vD;
void main() {
  vec3 d = normalize(vD);
  float az = atan(d.x, -d.z * uS), el = asin(clamp(d.y, -1.0, 1.0));   // az 0: towards the pole
  if (abs(az) > 1.7 || el < 0.0) discard;
  // the curtain's lower edge wavers along the sky and slowly over time
  float base = 0.035 + 0.018 * sin(az * 2.7 + uT * 0.04) + 0.01 * sin(az * 7.1 - uT * 0.07) + 0.005 * sin(az * 17.0 + uT * 0.11);
  float h = el - base;
  if (h < -0.012) discard;
  float rays = 0.5 + 0.5 * sin(az * 150.0 + 4.0 * sin(az * 6.0 + uT * 0.06) + uT * 0.25);
  rays = 0.35 + 0.65 * rays * (0.6 + 0.4 * sin(az * 47.0 - uT * 0.13));
  float v = smoothstep(-0.012, 0.004, h) * exp(-max(h, 0.0) / (0.06 + 0.025 * sin(az * 3.3 + uT * 0.05)));
  float env = smoothstep(1.7, 0.5, abs(az)) * (0.55 + 0.45 * sin(az * 1.8 + uT * 0.02 + 1.0));
  vec3 c = mix(vec3(0.2, 1.0, 0.45), vec3(0.8, 0.3, 0.9), smoothstep(0.04, 0.14, h));
  float a = v * rays * env * uK * 0.85;
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, min(1.0, a));
  ${END}
}` });
    this.aurora = new THREE.Mesh(new THREE.SphereGeometry(R * 0.82, 96, 32), this.auroraMat);
    this.aurora.visible = false;
    this.aurora.frustumCulled = false;
    this.aurora.raycast = () => {};
    this.aurora.renderOrder = -4;
    this.group.add(this.aurora);
    this.moonDir = new THREE.Vector3(0, -1, 0);
    this.phase = 'full';
    this.moonlight = 0;                                // 0-1: how much light a full, high moon in a clear sky gives
    scene.add(this.group);
  }

  // date, home (degrees), the sun's elevation and azimuth (degrees), and what hides the sky (0-1)
  place(date, lat, lon, sunEl, sunAz, cover) {
    const x = skyDir(0, 0, date, lat, lon), y = skyDir(Math.PI / 2, 0, date, lat, lon), z = skyDir(0, Math.PI / 2, date, lat, lon);
    this.stars.matrix.makeBasis(x, y, z);
    this.stars.matrixWorldNeedsUpdate = true;
    const clear = 1 - Math.min(1, cover), night = 1 - THREE.MathUtils.smoothstep(sunEl, -9, -3);
    this.night = night;
    this.cover = Math.min(1, cover);
    this.starMat.uniforms.uK.value = night * clear;
    const m = skyDir(...moonCoords(date), date, lat, lon), up = THREE.MathUtils.smoothstep(m.y, -0.03, 0.03);
    this.moonDir.copy(m);
    this.moon.position.copy(m).multiplyScalar(R * 0.95);
    this.moon.lookAt(this.group.position);
    const e = sunEl * RAD, a = sunAz * RAD, sun = this.moonMat.uniforms.uSun.value;
    sun.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    this.sun.position.copy(sun).multiplyScalar(R * 0.9);
    this.sun.lookAt(this.group.position);
    this.sunMat.uniforms.uK.value = THREE.MathUtils.smoothstep(sunEl, -1.5, 0.5) * Math.max(0, 1 - 1.6 * Math.min(1, cover));
    this.sunMat.uniforms.uLow.value = 1 - THREE.MathUtils.smoothstep(sunEl, 2, 14);
    this.sun.visible = this.sunMat.uniforms.uK.value > 0.01;
    this.moonMat.uniforms.uK.value = up * (0.35 + 0.65 * night) * (1 - 0.9 * Math.min(1, cover));
    // the phase's name as in the mdi icons: how far the moon has come round from the sun
    const age = ((moonLongitude(date) - sunLongitude(date)) / RAD % 360 + 360) % 360;
    this.phase = ['new', 'waxing-crescent', 'first-quarter', 'waxing-gibbous', 'full', 'waning-gibbous', 'last-quarter', 'waning-crescent'][Math.round(age / 45) % 8];
    this.moonlight = night * clear * Math.max(0, m.y) * (1 - m.dot(sun)) / 2;
    this.stars.visible = this.starMat.uniforms.uK.value > 0.01;
    this.moon.visible = this.moonMat.uniforms.uK.value > 0.01;
  }

  // 0-1: how strongly the rainbow shows (the card knows the rain and the clouds); the sun from place()
  rainbow(k) {
    this.bowMat.uniforms.uK.value = k;
    this.bowMat.uniforms.uAnti.value.copy(this.moonMat.uniforms.uSun.value).negate();
    this.bow.visible = k > 0.01;
  }

  // 0-1: how strongly the northern lights show; t in seconds; south: in the southern hemisphere
  setAurora(k, t, south) {
    const u = this.auroraMat.uniforms;
    u.uK.value = k; u.uT.value = t; u.uS.value = south ? -1 : 1;
    this.aurora.visible = k > 0.01;
  }

  // Shooting stars: rate per minute (0: none); t in seconds; shown only while the stars are. A streak crosses
  // the top part of the view in 0.6 s, its head bright and its tail fading. Returns ms until the next frame it
  // needs (0: none).
  meteor(t, rate, camera) {
    const M = this.met || (this.met = this.makeMeteor()), k = this.starMat.uniforms.uK.value;
    if (k < 0.3 || rate <= 0) { M.mesh.visible = false; M.next = null; M.t0 = null; return 0; }
    if (M.t0 == null) {
      if (M.next == null) M.next = t - Math.log(1 - Math.random()) * 60 / rate;
      if (t < M.next) { M.mesh.visible = false; return Math.min(30000, (M.next - t) * 1000 + 20); }
      const dir = (x, y) => new THREE.Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
      const x = (Math.random() - 0.5) * 1.4, y = 0.6 + Math.random() * 0.3, s = Math.random() < 0.5 ? -1 : 1;
      M.a = dir(x, y); M.b = dir(x + s * (0.25 + Math.random() * 0.2), y - 0.15 - Math.random() * 0.15);
      M.next = null;
      // it falls where the screen shows sky: from a steep view that is ground (hidden behind it),
      // so none flies, nor costs a redraw each frame for a streak nobody sees
      if (M.a.y < 0.08 || M.b.y < 0.03) { M.mesh.visible = false; return 1000; }
      M.t0 = t; M.k = k;
    }
    const e = (t - M.t0) / 0.6;
    if (e >= 1) { M.t0 = null; M.mesh.visible = false; return 1000; }
    const head = new THREE.Vector3().lerpVectors(M.a, M.b, e).normalize();
    const tail = new THREE.Vector3().lerpVectors(M.a, M.b, Math.max(0, e - 0.45)).normalize();
    const w = new THREE.Vector3().crossVectors(head, tail.clone().sub(head)).normalize().multiplyScalar(R * 0.0016);
    const p = M.mesh.geometry.attributes.position, c = M.mesh.geometry.attributes.color, f = M.k * Math.sin(Math.PI * Math.min(1, e * 1.1));
    head.multiplyScalar(R * 0.97); tail.multiplyScalar(R * 0.97);
    p.setXYZ(0, tail.x, tail.y, tail.z); p.setXYZ(1, tail.x, tail.y, tail.z);
    p.setXYZ(2, head.x + w.x, head.y + w.y, head.z + w.z); p.setXYZ(3, head.x - w.x, head.y - w.y, head.z - w.z);
    c.setXYZW(2, 1, 1, 1, f); c.setXYZW(3, 1, 1, 1, f);
    p.needsUpdate = true; c.needsUpdate = true;
    M.mesh.visible = true;
    return 33;
  }

  makeMeteor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute([0.7, 0.8, 1, 0, 0.7, 0.8, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1], 4));
    g.setIndex([0, 2, 3, 1, 3, 2]);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false,
                                                                 blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
    mesh.frustumCulled = false; mesh.visible = false; mesh.raycast = () => {}; mesh.renderOrder = -4;
    this.group.add(mesh);
    return { mesh, next: null, t0: null };
  }

  frame(camera, pixelRatio) {
    this.group.position.copy(camera.position);
    this.starMat.uniforms.uPx.value = pixelRatio;
  }
}

// A soft glow round each of a lamp's bulbs (world positions), as a child of the lamp's own object
// so that it shows and hides with it.
export function makeHalo(node, points, size) {
  node.updateWorldMatrix(true, false);
  const geo = new THREE.BufferGeometry().setFromPoints(points.map((p) => node.worldToLocal(p.clone())));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color() }, uK: { value: 0 }, uSize: { value: size }, uH: { value: 800 } },
    vertexShader: `uniform float uSize; uniform float uH;
void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uSize * projectionMatrix[1][1] * uH * 0.5 / gl_Position.w; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uK;
void main() {
  float r = min(1.0, length(gl_PointCoord - 0.5) * 2.0), g = (1.0 - r) * (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(uColor, uK * g);
  ${END}
}` });
  const halo = new THREE.Points(geo, mat);
  halo.frustumCulled = false;
  halo.visible = false;
  halo.raycast = () => {};
  node.add(halo);
  return halo;
}
