// The metric grid, ported from the Home Assistant card's grid: one shader plane whose lines are drawn
// by how far apart they are on the screen. The snap step, 0.5 m, 1 m, 10 m and 100 m lines each fade in
// when they are 8 to 20 pixels apart, so the grid never turns into grey blur when zoomed out and gains
// detail as you zoom in. Every metre is a darker line.
import { imperial, showLength, stepUnit } from '../core/display-units.ts';
import * as THREE from 'three';
import { gridInk } from './canvas-theme.ts';

const LINE = 0x16222e;                       // the card's grid ink
/** The grid's levels, finest first: the snap step, then these. */
const LEVELS = [0.5, 1, 10, 100];

const VERT = `
  varying vec2 vP;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vP = vec2(w.x, -w.z);                    // house x, house y (the root is turned: world -z is north)
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

// lines `px` pixels wide every `s` metres; fwidth gives metres per pixel here
const FRAG = `
  uniform float uFine;
  uniform float uUnit;                       // metres in a "1" of the levels below: 1, or a foot (#474)
  uniform vec3 uCol;
  uniform vec3 uFade;                        // x, y of the centre, and the radius the grid fades out to (0: no fade)
  uniform float uAlpha;
  uniform float uPixelRatio;
  varying vec2 vP;
  float lines(vec2 p, float s, float px) {
    vec2 fw = max(fwidth(p), vec2(1e-6));
    vec2 d = abs(fract(p / s + 0.5) - 0.5) * s / fw;
    vec2 a = 1.0 - smoothstep(vec2(px * uPixelRatio * 0.5 - 0.5), vec2(px * uPixelRatio * 0.5 + 0.5), d);
    return max(a.x, a.y);
  }
  void main() {
    vec2 fw = fwidth(vP);
    float mpp = max(max(fw.x, fw.y) * uPixelRatio, 1e-6);
    float fine = uFine > 0.0 ? lines(vP, uFine, 1.0) * smoothstep(8.0, 20.0, uFine / mpp) * 0.32 : 0.0;
    float half_ = lines(vP, 0.5 * uUnit, 1.0) * smoothstep(8.0, 20.0, 0.5 * uUnit / mpp) * 0.45;
    float one = lines(vP, uUnit, 1.5) * mix(0.25, 0.7, smoothstep(10.0, 40.0, uUnit / mpp)) * smoothstep(2.5, 7.0, uUnit / mpp);
    float ten = lines(vP, 10.0 * uUnit, 1.5) * smoothstep(8.0, 20.0, 10.0 * uUnit / mpp) * 0.6;
    float hundred = lines(vP, 100.0 * uUnit, 1.5) * smoothstep(8.0, 20.0, 100.0 * uUnit / mpp) * 0.7;
    float a = max(max(max(fine, half_), max(one, ten)), hundred) * uAlpha;
    if (uFade.z > 0.0) a *= 1.0 - smoothstep(uFade.z * 0.55, uFade.z, length(vP - uFade.xy));
    if (a < 0.01) discard;
    gl_FragColor = vec4(uCol, a);
  }`;

/** The spacing of the finest line drawn at `mpp` metres per pixel, for the status bar ("Grid 50 cm"). Lines
 *  closer than 14 px do not count; a snap step finer than 0.5 m counts only when it is drawn. */
export function gridSpacing(fine: number, mpp: number): number {
  const px = 14, unit = stepUnit();
  return Math.min(...[fine, ...LEVELS.map((s) => s * unit)].filter(s => s / mpp >= px), 100 * unit);
}

export function spacingLabel(step: number): string {
  return imperial() ? showLength(step) : step >= 1 ? step + ' m' : step >= 0.01 ? Math.round(step * 100) + ' cm' : Math.round(step * 1000) + ' mm';
}

/** The grid plane. Parent it to the house root (Z up); `update` places it on the floor under the view. */
export class MetricGrid {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private spacing: number | null = null;

  set pixelRatio(v: number) { (this.mesh.material as THREE.ShaderMaterial).uniforms.uPixelRatio!.value = v; }
  constructor(pixelRatio = 1) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uFine: { value: 0.1 }, uUnit: { value: stepUnit() }, uCol: { value: new THREE.Color(LINE) }, uFade: { value: new THREE.Vector3() }, uAlpha: { value: 0.5 }, uPixelRatio: { value: pixelRatio } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    this.mesh.name = 'metric-grid';
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
  }

  /** Dark ink, or light on the dark drawing area (#582). */
  ink(plan: boolean): void { (this.mesh.material.uniforms.uCol.value as THREE.Color).set(gridInk(LINE, plan)); }

  /** `centre` and `half`: the square (house metres) to cover. `fade`: fade out toward its edge (the 3D view)
   *  and let furniture hide the lines; in the plan they lie over everything. Returns the spacing now drawn, or
   *  null when the grid is off, when it changed (else undefined). */
  update(on: boolean, o: { centre: [number, number]; half: number; z: number; step: number; mpp: number; fade: boolean }): number | null | undefined {
    const m = this.mesh, u = m.material.uniforms;
    m.visible = on;
    let spacing: number | null = null;
    if (on) {
      m.position.set(o.centre[0], o.centre[1], o.z);
      m.scale.set(o.half * 2, o.half * 2, 1);
      u.uFine.value = Math.max(0, o.step);
      u.uFade.value.set(o.centre[0], o.centre[1], o.fade ? o.half : 0);
      u.uAlpha.value = o.fade ? 0.4 : 0.32;
      m.material.depthTest = o.fade;
      spacing = gridSpacing(u.uFine.value, o.mpp);
    }
    if (spacing === this.spacing) return undefined;
    this.spacing = spacing;
    return spacing;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
