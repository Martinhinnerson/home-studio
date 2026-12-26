// Falling rain and snow: the streaks, the flakes and where they are at a time. Shared by the card's renderer
// (core.ts) and the editor's Realistic view (app/realistic-outside.ts, #415).

import * as THREE from 'three';

/** How high above the garden a drop starts. */
export const DROP_TOP = 18;
export const RAIN_COLOUR = 0xb4cbe0;

/** A drop: where, its place in the fall (0-1), whether it is over the house, the roof's height there, the
 *  ground under it and how much higher than the garden that is. */
export interface Drop { x: number; z: number; phase: number; house: boolean; roof: number; g: number; lift: number }
export interface Wind { x: number; y: number }

/** Room for `n` streaks and `n` flakes, hidden. */
export function precipObjects(n: number): { rain: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>; snow: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> } {
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
  const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: RAIN_COLOUR, transparent: true, opacity: 0.6, depthWrite: false }));
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const dot = document.createElement('canvas');
  dot.width = dot.height = 32;
  const g = dot.getContext('2d')!, grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.8)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.3, map: new THREE.CanvasTexture(dot), transparent: true,
    depthWrite: false, color: 0xffffff }));
  for (const o of [rain, snow]) { o.frustumCulled = false; o.visible = false; }
  return { rain, snow };
}

const HIDE = -500;
/** Where a drop stops: over the house the roof when it is looked at from outside, and never inside. */
const bottomOf = (d: Drop, outside: boolean) => d.house ? (outside ? d.roof : Infinity) : d.g;

/** The first `count` drops as rain streaks at `now` seconds, leaning with the wind (m/s). */
export function fallRain(rain: THREE.LineSegments<THREE.BufferGeometry, any>, drops: Drop[], count: number, now: number, wind: Wind, outside: boolean): void {
  const pos = rain.geometry.attributes.position!.array as Float32Array, v = 8;
  const sx = THREE.MathUtils.clamp(wind.x / v, -0.8, 0.8), sz = THREE.MathUtils.clamp(wind.y / v, -0.8, 0.8);
  for (let i = 0; i < count; i++) {
    const d = drops[i]!, y = d.lift + DROP_TOP - THREE.MathUtils.euclideanModulo(d.phase * DROP_TOP + v * now, DROP_TOP);
    const fall = d.lift + DROP_TOP - y, j = i * 6;
    if (y < bottomOf(d, outside)) { pos[j + 1] = pos[j + 4] = HIDE; continue; }
    pos[j] = d.x + sx * fall; pos[j + 1] = y; pos[j + 2] = d.z + sz * fall;
    pos[j + 3] = pos[j]! - sx * 0.55; pos[j + 4] = y - 0.55; pos[j + 5] = pos[j + 2]! - sz * 0.55;
  }
  rain.geometry.setDrawRange(0, count * 2);
  rain.geometry.attributes.position!.needsUpdate = true;
}

/** The last `count` drops as snowflakes at `now` seconds, swaying as they fall. */
export function fallSnow(snow: THREE.Points<THREE.BufferGeometry, any>, drops: Drop[], count: number, now: number, wind: Wind, outside: boolean): void {
  const pos = snow.geometry.attributes.position!.array as Float32Array, v = 1.1, n = drops.length;
  const sx = THREE.MathUtils.clamp(wind.x * 0.25, -1.5, 1.5), sz = THREE.MathUtils.clamp(wind.y * 0.25, -1.5, 1.5);
  for (let i = 0; i < count; i++) {
    const d = drops[n - 1 - i]!, y = d.lift + DROP_TOP - THREE.MathUtils.euclideanModulo(d.phase * DROP_TOP + v * now, DROP_TOP);
    const fall = d.lift + DROP_TOP - y, j = i * 3, sway = 0.35 * Math.sin(now * 1.3 + d.phase * 40);
    if (y < bottomOf(d, outside)) { pos[j + 1] = HIDE; continue; }
    pos[j] = d.x + sx * fall * 0.3 + sway; pos[j + 1] = y; pos[j + 2] = d.z + sz * fall * 0.3 + sway * 0.6;
  }
  snow.geometry.setDrawRange(0, count);
  snow.geometry.attributes.position!.needsUpdate = true;
}
