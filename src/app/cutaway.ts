// Cutaway, as in The Sims: with whole walls, the wall segments that stand between the camera and what
// it looks at are lowered to the cut (the floor's `cut`, 1.25 m by default) and rise again when the
// camera moves round. A port of the card's _cutaway (ha-home-studio home-studio-card.js, "Smart walls"):
// an outer wall whose outside faces the camera, seen from outside, and an inner wall across the view
// on the camera's side of the target. The builder keeps the part of a wall above the cut in
// its own objects (extras `upper`), several walls to an object, so the lowering is done where the card
// does it: the material of those parts discards what lies inside a box above the lowered height (one
// box per lowered wall, animated), shadows included. Doors standing in a lowered wall shrink with it.
// The decision (which walls lower) is a pure function, lowerWalls; picking asks hides(point), so
// a lowered wall is picked where it is still seen.

import * as THREE from 'three';

export const CUT_HEIGHT = 1.25;               // the cut the card uses; a floor's own `cut` wins
const MAX_BOXES = 64;
const SPEED = 5;                              // wall heights per second at full speed (about 0.2 s)

/** The walls of a 3D view: drawn whole, and lowered in front of the camera. Whole or half is a choice for a floor. At
 *  the whole plot and the roof level the house stands closed under its roof, so its walls are always whole (#845). */
export function wallsNow(v: { mode: string; site: boolean; roof: boolean; wholeWalls: boolean; autoHalfWalls: boolean }): { whole: boolean; lower: boolean } {
  const outside = v.site || v.roof;
  return { whole: outside || v.wholeWalls, lower: !outside && v.mode === 'floor' && v.wholeWalls && v.autoHalfWalls };
}

export type Side = 'n' | 's' | 'e' | 'w';
export interface CutWall {
  rect: [number, number, number, number];     // footprint, house coordinates (x0, y0, x1, y1)
  horiz: boolean;
  outer: boolean;
  out?: Side | null;                          // which side is outside, when the house says so
}
export interface CutView {
  cam: { x: number; y: number };              // house coordinates (x east, y north)
  target: { x: number; y: number };
}

const OUTWARD: Record<Side, [number, number]> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

/** The outside of each outer wall: its own `out`, else away from the centre of the outer walls. */
export function outsides(walls: CutWall[]): (Side | null)[] {
  const outer = walls.filter((w) => w.outer);
  const rs = outer.length ? outer.map((w) => w.rect) : [];
  const cx = rs.length ? (Math.min(...rs.map((r) => r[0])) + Math.max(...rs.map((r) => r[2]))) / 2 : 0;
  const cy = rs.length ? (Math.min(...rs.map((r) => r[1])) + Math.max(...rs.map((r) => r[3]))) / 2 : 0;
  return walls.map((w) => {
    if (!w.outer) return null;
    if (w.out) return w.out;
    const [x0, y0, x1, y1] = w.rect;
    return w.horiz ? ((y0 + y1) / 2 > cy ? 'n' : 's') : ((x0 + x1) / 2 > cx ? 'e' : 'w');
  });
}

/** Which walls are lowered for this camera: true per wall. The card's rules:
 *  - an outer wall whose outward normal points towards the camera (more than about 75° off the view
 *    direction away from the target) and whose outside the camera is on;
 *  - an inner wall that crosses the view (not seen edge on) and lies on the camera's side of the target.
 *  Nothing is lowered with the camera right above the target (no view direction). */
export function lowerWalls(walls: CutWall[], view: CutView): boolean[] {
  let dx = view.cam.x - view.target.x, dy = view.cam.y - view.target.y;
  const dl = Math.hypot(dx, dy);
  if (dl <= 0.5) return walls.map(() => false);
  dx /= dl; dy /= dl;
  const out = outsides(walls);
  return walls.map((w, i) => {
    const [x0, y0, x1, y1] = w.rect, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const side = out[i];
    if (w.outer && side) {
      const [nx, ny] = OUTWARD[side];
      return nx * dx + ny * dy > 0.25 && (view.cam.x - cx) * nx + (view.cam.y - cy) * ny > 0;
    }
    const [nx, ny] = w.horiz ? [0, 1] : [1, 0];
    return Math.abs(nx * dx + ny * dy) > 0.3 && (cx - view.target.x) * dx + (cy - view.target.y) * dy > 0.3;
  });
}

/** The box above the cut that a lowered wall hides, in house coordinates: the wall's footprint, a
 *  little out on the façade side, and past an outer wall's ends where no wall goes on (a corner of
 *  the house, where the next wall's façade covers this wall's end). */
export function wallBox(w: CutWall, side: Side | null, walls: CutWall[]): [number, number, number, number] {
  const [x0, y0, x1, y1] = w.rect;
  const a: [number, number, number, number] = [x0 - 0.02, y0 - 0.03, x1 + 0.02, y1 + 0.03];
  if (w.outer && side) {
    const past = (e: number, dir: number) => walls.some((o) => o !== w && (w.horiz
      ? o.rect[1] < y1 + 0.05 && o.rect[3] > y0 - 0.05 && o.rect[0] < e + 0.05 && o.rect[2] > e - 0.05 && (dir > 0 ? o.rect[2] > e + 0.06 : o.rect[0] < e - 0.06)
      : o.rect[0] < x1 + 0.05 && o.rect[2] > x0 - 0.05 && o.rect[1] < e + 0.05 && o.rect[3] > e - 0.05 && (dir > 0 ? o.rect[3] > e + 0.06 : o.rect[1] < e - 0.06)));
    if (w.horiz) { if (!past(x0, -1)) a[0] -= 0.06; if (!past(x1, 1)) a[2] += 0.06; }
    else { if (!past(y0, -1)) a[1] -= 0.06; if (!past(y1, 1)) a[3] += 0.06; }
    const o = 0.06;                              // the façade skin
    if (side === 'n') a[3] += o; else if (side === 's') a[1] -= o; else if (side === 'e') a[2] += o; else a[0] -= o;
  }
  return a;
}

/** One lowered wall: its box (three.js world: x, -y) and the heights it hides (world y). */
export interface LowBox { x0: number; z0: number; x1: number; z1: number; y0: number; y1: number }

/** Is a world point inside a lowered wall's hidden part? */
export function inLowered(boxes: LowBox[], p: { x: number; y: number; z: number }): boolean {
  for (const b of boxes) if (p.x >= b.x0 && p.x <= b.x1 && p.z >= b.z0 && p.z <= b.z1 && p.y >= b.y0 && p.y <= b.y1) return true;
  return false;
}

/** The height a wall of progress t (0 whole, 1 lowered) stands at: from `top` down to `cut`. */
export function loweredTop(cut: number, top: number, t: number): number {
  const e = t * t * (3 - 2 * t);
  return cut + (top - cut) * (1 - e);
}

export interface CutFloor { id: string; z: number; cut: number; height: number; walls?: CutWall[] }
export interface CutFrame {
  model: THREE.Object3D;                      // the floor roots (userData.floor), under the turned root
  floors: CutFloor[];
  shown: (id: string) => boolean;             // a floor drawn with whole walls
  active: boolean;                            // a floor in 3D with whole walls (wallsNow)
  cam: THREE.Vector3;                         // world (three.js)
  target: THREE.Vector3;
  dt: number;                                 // seconds since the last frame
}

const PATCH_KEY = 'cutaway';

export class Cutaway {
  /** The boxes now hidden (a lowered wall's part above its current height). */
  boxes: LowBox[] = [];
  private state = new Map<string, number>();   // `floor:index` -> progress 0..1
  private uniforms = {
    uCutLow: { value: Array.from({ length: MAX_BOXES }, () => new THREE.Vector4()) },
    uCutLowY: { value: Array.from({ length: MAX_BOXES }, () => new THREE.Vector4()) },
    uCutLowN: { value: 0 },
  };
  private clones = new Map<THREE.Object3D, THREE.Material[]>();

  /** Progress of a wall (for tests): 0 whole, 1 lowered. */
  progress(floor: string, index: number): number { return this.state.get(floor + ':' + index) ?? 0; }

  hides(p: { x: number; y: number; z: number }): boolean { return this.boxes.length > 0 && inLowered(this.boxes, p); }

  /** Give the parts above the cut of a new floor root their cutaway materials (own copies, so
   *  nothing else that shares a material is cut). Call for each object added. */
  prepare(root: THREE.Object3D): void {
    const own: THREE.Material[] = [];
    const walk = (o: THREE.Object3D) => {
      const x = o.userData;
      if (x.exterior !== undefined) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && x.upper && (x.role === 'wall_upper' || x.role === 'window') && !x.cutPatched) {
        x.cutPatched = true;
        const clone = (mat: THREE.Material) => { const c = mat.clone(); this.patch(c); own.push(c); return c; };
        m.material = Array.isArray(m.material) ? m.material.map(clone) : clone(m.material);
        const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
        this.patch(depth);
        own.push(depth);
        m.customDepthMaterial = depth;
      }
      for (const c of o.children) walk(c);
    };
    walk(root);
    if (own.length) this.clones.set(root, own);
  }

  /** Free the copies made for a floor root that is taken away. */
  release(root: THREE.Object3D): void {
    for (const m of this.clones.get(root) ?? []) m.dispose();
    this.clones.delete(root);
  }

  /** Make a material discard what lies in a lowered wall (highlight.ts draws its mask with this too). */
  patch(mat: THREE.Material): void {
    const u = this.uniforms;
    mat.customProgramCacheKey = () => PATCH_KEY;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      // centroid: at an antialiased edge a position outside the triangle would slip past the box
      shader.vertexShader = 'centroid varying vec3 vCutPos;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n  vCutPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = `centroid varying vec3 vCutPos;
uniform vec4 uCutLow[${MAX_BOXES}]; uniform vec4 uCutLowY[${MAX_BOXES}]; uniform int uCutLowN;\n` + shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
  for (int i = 0; i < ${MAX_BOXES}; i++) {
    if (i >= uCutLowN) break;
    vec4 r = uCutLow[i]; vec4 y = uCutLowY[i];
    if (vCutPos.x >= r.x && vCutPos.x <= r.z && vCutPos.z >= r.y && vCutPos.z <= r.w && vCutPos.y >= y.x && vCutPos.y <= y.y) discard;
  }`);
    };
  }

  /** Ease the walls towards what the camera asks for and set the boxes. Returns true while any
   *  wall is still moving (the caller renders another frame). */
  update(f: CutFrame): boolean {
    const u = this.uniforms;
    const view: CutView = { cam: { x: f.cam.x, y: -f.cam.z }, target: { x: f.target.x, y: -f.target.z } };
    const bases = f.floors.map((x) => x.z);
    const boxes: LowBox[] = [];
    const seen = new Set<string>();
    let busy = false;
    for (const fl of f.floors) {
      const walls = fl.walls ?? [];
      const want = f.active && f.shown(fl.id) ? lowerWalls(walls, view) : walls.map(() => false);
      const out = outsides(walls);
      const next = Math.min(...bases.filter((b) => b > fl.z + 0.5)), ceil = Number.isFinite(next) ? next + 0.002 : fl.z + fl.height + 5;
      const cut = fl.cut || CUT_HEIGHT, top = fl.z + fl.height + 0.8;
      walls.forEach((w, i) => {
        const key = fl.id + ':' + i;
        seen.add(key);
        let t = this.state.get(key) ?? 0;
        const to = want[i] ? 1 : 0;
        if (t !== to) { t += Math.sign(to - t) * Math.min(Math.abs(to - t), f.dt * SPEED); busy = true; }
        if (t <= 0.001) { this.state.delete(key); return; }
        this.state.set(key, t);
        if (boxes.length >= MAX_BOXES) return;
        const [a0, b0, a1, b1] = wallBox(w, out[i], walls);
        // from a hair above the cut, so the cap at the cut stays and no strip of the upper part is left on it
        boxes.push({ x0: a0, z0: -b1, x1: a1, z1: -b0, y0: fl.z + loweredTop(cut, top - fl.z, t) + 0.0008, y1: ceil });
      });
    }
    for (const k of [...this.state.keys()]) if (!seen.has(k)) this.state.delete(k);
    this.boxes = boxes;
    boxes.forEach((b, i) => { u.uCutLow.value[i].set(b.x0, b.z0, b.x1, b.z1); u.uCutLowY.value[i].set(b.y0, b.y1, 0, 0); });
    u.uCutLowN.value = boxes.length;
    this.doors(f);
    return busy;
  }

  /** Doors standing in a lowered wall (stretched to full height there) shrink with it, and rise again with it,
   *  also after the lowering is switched off (#864). A door drawn low with cut walls is left alone. */
  private doors(f: CutFrame): void {
    const p = new THREE.Vector3();
    const visit = (o: THREE.Object3D, floor: CutFloor | undefined) => {
      const x = o.userData;
      if (x.floor !== undefined) floor = f.floors.find((q) => q.id === String(x.floor));
      if (x.exterior !== undefined) return;
      if (x.stretch && floor?.walls && x.role === 'door' && x.full !== false) {
        let c = x.cutWall as { walls: CutWall[]; i: number } | undefined;
        if (!c || c.walls !== floor.walls) {       // which wall the door stands in (the nearest within 0.3 m of its hinge), found once
          o.updateWorldMatrix(true, false);
          o.getWorldPosition(p);
          let best = 0.3;
          c = { walls: floor.walls, i: -1 };
          floor.walls.forEach((w, i) => {
            const [x0, y0, x1, y1] = w.rect, d = Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(y0 + p.z, 0, -p.z - y1));
            if (d < best) { best = d; c!.i = i; }
          });
          x.cutWall = c;
        }
        const t = c.i >= 0 ? this.progress(floor.id, c.i) : 0, e = t * t * (3 - 2 * t), s = Number(x.stretch);
        o.scale.z = s + (1 - s) * e;
      }
      for (const c of o.children) visit(c, floor);
    };
    for (const r of f.model.children) visit(r, undefined);
  }
}
