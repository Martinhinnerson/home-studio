// The selection and hover highlight (#373, #366): one outline round each thing as it looks on screen, not
// round its parts. After the view is drawn, the marked meshes go into a mask (which thing, where it shows,
// where walls are) and one full-screen pass draws the line round them. A thing keeps a fainter line where
// something is in front of it. A floor or ground surface gets a soft fill and a line only where it shows.
// Nothing is drawn, and nothing allocated, while nothing is marked.

import * as THREE from 'three';
import { WALL_PARTS } from './three-scene.ts';

export const HIGHLIGHT = '#1a6dff';

/** One thing to outline: its meshes (parts of the model, or stand-in solids in house coordinates). */
export interface Mark { meshes: THREE.Mesh[]; surface?: boolean; hover?: boolean }

const IDS = 64;                                  // ids 1..63: things past that share the last one's line
const STEP = 4;
const WALL_ROLES = new Set([...WALL_PARTS, 'door', 'base_slab']);
type Pass = 'all' | 'seen' | 'depth' | 'wall';
type Part = { proxy: THREE.Mesh; source: THREE.Mesh; id: number };

const GLASS = new THREE.MeshBasicMaterial({ visible: false });

const VERTEX = `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The mask: r = id x coverage, g = id x visible coverage, b = wall in front, a = coverage (multisampled).
// Ids are written four times their size, so a quarter-covered pixel of 8 bits still tells which it is.
const FRAGMENT = `uniform sampler2D mask;
uniform vec2 texel;
uniform float ratio;
uniform vec3 accent;
uniform vec2 look[${IDS}];          // per id: strength, 1 for a surface
varying vec2 vUv;

int idOf(vec4 m) { return m.a > 0.0 ? int(m.r / m.a * ${255 / STEP} + 0.5) : 0; }

void main() {
  float line = 2.0 * ratio, halo = ratio, reach = line + halo + 0.5;
  vec4 c = texture2D(mask, vUv);
  int cid = idOf(c);
  float cv = cid > 0 ? min(1.0, c.g * ${255 / STEP} / float(cid)) : 0.0;
  bool csurface = cid > 0 && look[cid].y > 0.5;
  int best = 0, ground = 0;
  float near = 1e5, edge = 1e5, seen = 0.0;
  int r = int(ceil(reach));
  for (int y = -r; y <= r; y++) for (int x = -r; x <= r; x++) {
    float d = length(vec2(x, y));
    if (d > reach) continue;
    vec4 m = texture2D(mask, vUv + vec2(x, y) * texel);
    int id = idOf(m);
    if (id == 0) continue;
    if (look[id].y > 0.5) {
      // a surface: its line runs where what shows of it ends at its own border or at a wall
      float v = min(1.0, m.g * ${255 / STEP} / float(id));
      if (v <= 0.0 || (cid != 0 && c.b < 0.5 && !(cid == id && c.a < 1.0))) continue;
      float t = d + 0.5 - v;
      if (id > ground) { ground = id; edge = t; } else if (id == ground) edge = min(edge, t);
    } else if (id > cid || (id == cid && c.a < 1.0)) {
      float t = d + 0.5 - m.a;
      if (id > best) { best = id; near = t; seen = m.g > 0.0 ? 1.0 : 0.0; }
      else if (id == best) { near = min(near, t); if (m.g > 0.0) seen = 1.0; }
    }
  }
  vec4 color = vec4(0.0);
  if (csurface) color = vec4(accent, 1.0) * 0.16 * cv * look[cid].x;
  int id = best > 0 ? best : ground;
  if (id > 0) {
    float dist = best > 0 ? near : edge;
    float a = clamp(line + 0.5 - dist, 0.0, 1.0);
    float h = (clamp(reach - dist, 0.0, 1.0) - a) * 0.65;
    float k = look[id].x;
    if (best > 0) k *= mix(0.35, 1.0, seen) * (id == cid ? 1.0 - c.a : 1.0);
    else if (cid == ground && c.b < 0.5) k *= 1.0 - cv;
    vec4 stroke = vec4(accent * a + vec3(h), a + h) * k;
    color = stroke + color * (1.0 - stroke.a);
  }
  if (color.a <= 0.0) discard;
  gl_FragColor = color;                       // premultiplied, over the picture
}`;

export class Highlight {
  /** What is outlined: the selection (the leading thing first) and what the pointer is over. */
  selected: Mark[] = [];
  hovered: Mark | null = null;
  private parts: Part[] = [];
  private readonly scene = new THREE.Scene();
  private readonly materials = new Map<string, THREE.Material>();
  private target?: THREE.WebGLRenderTarget;
  private quad?: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly screen = new THREE.Camera();

  /** `model` hides things behind it; `root` places the stand-in solids; `cut` patches a material for the cutaway. */
  constructor(private renderer: THREE.WebGLRenderer, private model: THREE.Object3D, private root: THREE.Object3D, private cut: (m: THREE.Material) => void) {}

  set(selected: Mark[], hovered: Mark | null): void {
    const kept = new Set([...selected, ...(hovered ? [hovered] : [])].flatMap((m) => m.meshes));
    for (const mark of [...this.selected, ...(this.hovered ? [this.hovered] : [])])
      for (const mesh of mark.meshes) if (mesh.userData.solid && !kept.has(mesh)) mesh.geometry.dispose();
    this.selected = selected;
    this.hovered = hovered;
    // the highest id wins where two overlap: surfaces lowest, then the hover, the others, the leading thing
    const marks = [...selected].reverse();
    if (hovered) marks.unshift(hovered);
    marks.sort((a, b) => Number(!!b.surface) - Number(!!a.surface));
    this.scene.clear();
    this.parts = [];
    const look = this.quad?.material.uniforms.look.value as THREE.Vector2[] | undefined ?? Array.from({ length: IDS }, () => new THREE.Vector2());
    marks.forEach((mark, i) => {
      const id = Math.min(IDS - 1, i + 1);
      look[id].set(mark.hover ? 0.55 : 1, mark.surface ? 1 : 0);
      for (const source of mark.meshes) {
        const proxy = new THREE.Mesh(source.geometry);
        proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
        proxy.frustumCulled = false;
        this.parts.push({ proxy, source, id });
        this.scene.add(proxy);
      }
    });
    if (marks.length) this.quad ??= this.makeQuad(look);
  }

  /** Free what this holds on the GPU (a renderer that goes away: split-companion.ts). */
  dispose(): void {
    this.set([], null);
    this.target?.dispose();
    this.quad?.geometry.dispose();
    this.quad?.material.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.materials.clear();
    this.target = this.quad = undefined;
  }

  private makeQuad(look: THREE.Vector2[]): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        mask: { value: null }, texel: { value: new THREE.Vector2() }, ratio: { value: 1 },
        accent: { value: new THREE.Color().setStyle(HIGHLIGHT, THREE.LinearSRGBColorSpace) },   // written to the screen as it is
        look: { value: look },
      },
      vertexShader: VERTEX, fragmentShader: FRAGMENT, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    return new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  }

  /** A material for the mask: cut where the source is cut (its clipping planes, a lowered wall). */
  private material(pass: Pass, id: number, clip: THREE.Plane[] | null, lowered: boolean): THREE.Material {
    const key = `${pass}|${id}|${clip?.length ?? 0}|${lowered}`;
    let m = this.materials.get(key) as THREE.MeshBasicMaterial | undefined;
    if (!m) {
      m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false, fog: false });
      if (pass === 'depth' || pass === 'wall') {
        // only the wall mark: black or blue, and no coverage (an opaque material would write alpha 1)
        m.color.setRGB(0, 0, pass === 'wall' ? 1 : 0);
        m.blending = THREE.CustomBlending;
        m.blendSrc = THREE.OneFactor;
        m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = THREE.ZeroFactor;
      } else {
        const value = (id * STEP) / 255;
        m.color.setRGB(pass === 'all' ? value : 0, pass === 'seen' ? value : 0, 0);
        m.blending = THREE.CustomBlending;
        m.blendEquation = m.blendEquationAlpha = THREE.MaxEquation;
        m.blendSrc = m.blendSrcAlpha = THREE.OneFactor;
        m.blendDst = m.blendDstAlpha = THREE.OneFactor;
        m.depthTest = pass === 'seen';
        m.depthWrite = false;
        m.polygonOffset = true;                   // its own depth, drawn again, passes
        m.polygonOffsetFactor = -1;
        m.polygonOffsetUnits = -4;
      }
      if (lowered) this.cut(m);
      this.materials.set(key, m);
    }
    m.clippingPlanes = clip;
    return m;
  }

  private like(mesh: THREE.Mesh, pass: Pass, id: number): THREE.Material {
    const own = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material | undefined;
    return this.material(pass, id, own?.clippingPlanes ?? null, !!mesh.userData.cutPatched);
  }

  /** The depth of what is opaque in the model, the walls marked: what can be in front of a marked thing. */
  private depth(camera: THREE.Camera): void {
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    this.model.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (list.every((m) => !m.visible)) return;                     // a room's plate: never drawn
      swapped.push([mesh, mesh.material]);
      let role: unknown;
      for (let p: THREE.Object3D | null = mesh; p && role === undefined; p = p.parent) role = p.userData.role;
      // glass hides nothing
      mesh.material = list.every((m) => m.transparent) ? GLASS : this.like(mesh, WALL_ROLES.has(String(role)) ? 'wall' : 'depth', 0);
    });
    try { this.renderer.render(this.model, camera); }
    finally { for (const [mesh, material] of swapped) mesh.material = material; }
  }

  /** The part of the screen (CSS pixels, from the bottom left) the marked things cover; null: all of it. */
  private area(parts: Part[], camera: THREE.Camera, w: number, h: number): [number, number, number, number] | null {
    const box = new THREE.Box2(), p = new THREE.Vector3(), q = new THREE.Vector2();
    for (const { source, proxy } of parts) {
      if (!source.geometry.boundingBox) source.geometry.computeBoundingBox();
      const b = source.geometry.boundingBox!;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        p.set(x, y, z).applyMatrix4(proxy.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera && p.z > -(camera as THREE.PerspectiveCamera).near) return null;
        p.applyMatrix4(camera.projectionMatrix);
        box.expandByPoint(q.set(((p.x + 1) / 2) * w, ((p.y + 1) / 2) * h));
      }
    }
    box.expandByScalar(8);
    const x = Math.max(0, Math.floor(box.min.x)), y = Math.max(0, Math.floor(box.min.y));
    return [x, y, Math.max(0, Math.ceil(Math.min(w, box.max.x)) - x), Math.max(0, Math.ceil(Math.min(h, box.max.y)) - y)];
  }

  /** Draw over the view just rendered. `flat` (the drawn plan): nothing is in front of anything. */
  render(camera: THREE.Camera, flat: boolean): void {
    const parts = this.parts.filter(({ source }) => source.userData.solid || shown(source, this.model));
    if (!parts.length) return;
    const r = this.renderer, size = r.getDrawingBufferSize(new THREE.Vector2()), css = r.getSize(new THREE.Vector2());
    this.target ??= new THREE.WebGLRenderTarget(size.x, size.y, { samples: 4 });
    if (this.target.width !== size.x || this.target.height !== size.y) this.target.setSize(size.x, size.y);
    this.root.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    for (const { proxy, source } of parts) {
      if (!source.userData.solid) source.updateWorldMatrix(true, false);
      proxy.matrixWorld.copy(source.userData.solid ? this.root.matrixWorld : source.matrixWorld);
    }
    const autoClear = r.autoClear, shadows = r.shadowMap.autoUpdate, alpha = r.getClearAlpha(), color = r.getClearColor(new THREE.Color());
    try {
      r.autoClear = false;
      r.shadowMap.autoUpdate = false;
      r.setRenderTarget(this.target);
      r.setClearColor(0x000000, 0);
      r.clear();
      if (!flat) this.depth(camera);
      for (const pass of ['all', 'seen'] as const) {
        for (const part of this.parts) part.proxy.visible = false;
        for (const { proxy, source, id } of parts) { proxy.visible = true; proxy.material = this.like(source, pass, id); }
        r.render(this.scene, camera);
      }
      r.setRenderTarget(null);
      const u = this.quad!.material.uniforms;
      u.mask.value = this.target.texture;
      u.texel.value.set(1 / size.x, 1 / size.y);
      u.ratio.value = r.getPixelRatio();
      const area = this.area(parts, camera, css.x, css.y);
      if (area) { r.setScissor(...area); r.setScissorTest(true); }
      r.render(this.quad!, this.screen);
    } finally {
      r.setScissorTest(false);
      r.setRenderTarget(null);
      r.setClearColor(color, alpha);
      r.autoClear = autoClear;
      r.shadowMap.autoUpdate = shadows;
    }
  }
}

function shown(o: THREE.Object3D | null, model: THREE.Object3D): boolean {
  for (; o && o !== model; o = o.parent) if (!o.visible) return false;
  return !!o;
}
