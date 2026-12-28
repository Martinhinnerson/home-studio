// A described piece (core/model-spec.ts) as a picture and as a view that can be turned (#418). The builder's own mesh in
// a small scene of its own; the editor's 3D view is not touched. One renderer draws every card's picture.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelSpec } from '../core/model-spec.ts';
import { buildModel } from '../geom/model-build.ts';

/** The piece in three's axes (y up); its front faces the camera's side (+z). */
function object(spec: ModelSpec): THREE.Group {
  const group = new THREE.Group();
  for (const g of buildModel(spec).groups.values()) {
    // house x, y (front), z (up) -> three -x, z, y: turned round, so the front is seen
    const turn = (a: number[]) => { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) { out[i] = -a[i]!; out[i + 1] = a[i + 2]!; out[i + 2] = a[i + 1]!; } return out; };
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(turn(g.pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(turn(g.nrm), 3));
    const m = g.material;
    const mat = new THREE.MeshStandardMaterial({ color: m.color, roughness: m.rough, metalness: Math.min(m.metal, 0.6), transparent: m.alpha < 1, opacity: m.alpha });
    if (m.emissive) { mat.emissive.set(m.emissive); mat.emissiveIntensity = 0.6; }
    group.add(new THREE.Mesh(geo, mat));
  }
  return group;
}

export function clear(group: THREE.Group): void {
  for (const o of group.children as THREE.Mesh[]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
  group.clear();
}

export function stage(): THREE.Scene {
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight(0xfff4e6, 2.4), back = new THREE.DirectionalLight(0xe6eeff, 0.7);
  sun.position.set(2, 4, 3);
  back.position.set(-3, 2, -2);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b4a8, 1.5), sun, back);
  return scene;
}

/** Stand the camera where the whole piece is seen, a little from above and to one side. */
export function frame(camera: THREE.PerspectiveCamera, group: THREE.Group): THREE.Vector3 {
  const box = new THREE.Box3().setFromObject(group), ball = box.getBoundingSphere(new THREE.Sphere());
  const fit = Math.min(camera.fov, 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect)));
  const far = (Math.max(ball.radius, 0.05) / Math.sin(THREE.MathUtils.degToRad(fit / 2))) * 1.04;
  camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(0.55, 0.45, 1).normalize(), far);
  camera.near = far / 50;
  camera.far = far * 6;
  camera.updateProjectionMatrix();
  camera.lookAt(ball.center);
  return ball.center;
}

let shared: THREE.WebGLRenderer | null = null;
const pictures = new Map<string, string>();
/** A square picture of the piece (data URL), or null where there is no WebGL or the piece cannot be drawn. */
export function modelPicture(spec: ModelSpec): string | null {
  const key = JSON.stringify([spec.size, spec.materials, spec.parts]);
  const hit = pictures.get(key);
  if (hit) return hit;
  let group: THREE.Group | null = null;
  try {
    shared ??= new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    shared.setSize(192, 192, false);
    const scene = stage(), camera = new THREE.PerspectiveCamera(28, 1);
    scene.add(group = object(spec));
    frame(camera, group);
    shared.render(scene, camera);
    const url = shared.domElement.toDataURL('image/png');
    if (pictures.size > 200) pictures.clear();
    pictures.set(key, url);
    return url;
  } catch (e) {
    console.warn('No picture of the piece', e);
    return null;
  } finally { if (group) clear(group); }
}

/** The piece in a box on the page, turned by dragging. Draws only when something changed. */
export class ModelView {
  readonly el = document.createElement('div');
  private renderer: THREE.WebGLRenderer;
  private scene = stage();
  private camera = new THREE.PerspectiveCamera(28, 1);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private size = new ResizeObserver(() => this.resize());
  private due = 0;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.el.className = 'model-view';
    this.el.append(this.renderer.domElement);
    this.scene.add(this.group);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.addEventListener('change', () => this.draw());
    this.size.observe(this.el);
  }

  show(spec: ModelSpec): void {
    clear(this.group);
    this.scene.remove(this.group);
    this.scene.add(this.group = object(spec));
    this.controls.target.copy(frame(this.camera, this.group));
    this.controls.update();
    this.draw();
  }

  private resize(): void {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    if (this.group.children.length) this.controls.target.copy(frame(this.camera, this.group));
    this.draw();
  }

  private draw(): void {
    this.due ||= requestAnimationFrame(() => { this.due = 0; this.renderer.render(this.scene, this.camera); });
  }

  dispose(): void {
    cancelAnimationFrame(this.due);
    this.size.disconnect();
    this.controls.dispose();
    clear(this.group);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
