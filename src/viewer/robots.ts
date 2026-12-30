// Robots in the 3D view (#949): the mower on the plot and the vacuum on its floor, where they are and turned the way they
// drive. What is finished is a see-through tint with an edge, the latest stretch a solid line, what is planned a thin
// dashed one; then their areas and no-go zones, the dock and a small tag. From RobotTrack (core/robot-track.ts) alone; a house without a track gets nothing here, not even a group.
//
// Nothing is guessed: between two updates the robot glides from where it was to where it was heard, and stops there. Old
// data turns it and its lines grey, and the tag says how old. A new update fills only the lines that changed.

import * as THREE from 'three';
import { RobotWatch } from '../core/robot-adapters/watch.ts';
import { latestPart, SWATH, type RobotTrack } from '../core/robot-track.ts';
import { robotTag } from '../core/robot-words.ts';
import type { P2 } from '../core/spec.ts';
import { esc } from './html.ts';
import { t as tr } from './i18n.ts';
import { bands, closed, coverage, hatch, middleOf, sameLines, type Bands } from './robot-lines.ts';

type Lines = readonly (readonly P2[])[];
interface Look { color: number; edge: number; half: number; px: number; dash?: [number, number]; lift: number }
const DRIVEN: Look = { color: 0x1f78ff, edge: 0xffffff, half: 0.055, px: 1.3, lift: 0.045 };
const PLANNED: Look = { color: 0xffffff, edge: 0x1b3a66, half: 0.012, px: 0.4, dash: [0.3, 0.12], lift: 0.04 };
const WORK: Look = { color: 0xffffff, edge: 0x2f7d3a, half: 0.03, px: 0.7, lift: 0.035 };
const NO_GO: Look = { color: 0xe5383b, edge: 0xffffff, half: 0.045, px: 1, lift: 0.035 };
const HATCH: Look = { color: 0xe5383b, edge: 0xe5383b, half: 0.015, px: 0.5, lift: 0.03 };
const OBSTACLE: Look = { color: 0xe08a1e, edge: 0xffffff, half: 0.03, px: 0.8, lift: 0.035 };
const LOOKS = { work: WORK, noGo: NO_GO, hatch: HATCH, obstacle: OBSTACLE, planned: PLANNED, driven: DRIVEN };
type Part = keyof typeof LOOKS;
const GREY = new THREE.Color(0x8b9096);
/** A glide takes this long, and a longer way than FAR is not glided: it was somewhere else. */
const GLIDE_MS = 1200, FAR = 12;
const TAG_MS = 5000;

const CSS = `
.label.hv-robot { background: rgba(16,42,84,0.88); color: #fff; } .label.hv-robot b { color: #fff; }
.label.hv-robot-area { background: rgba(30,80,40,0.72); color: #fff; font-weight: 500; font-size: 11px; }
.label.hv-robot.old { background: rgba(70,74,80,0.9); }`;

/** A line's band: flat on the ground, never thinner than its px on the screen. */
class Band {
  readonly mesh: THREE.Mesh;
  private data: Bands | undefined;
  private lines: Lines = [];
  private readonly u: Record<string, { value: any }>;
  constructor(private readonly look: Look, thin: number, view: { h: { value: number }; scale: { value: number } }, order: number) {
    this.u = { uHalf: { value: look.half * thin }, uPx: { value: look.px }, uEdge: { value: new THREE.Color(look.edge) }, uDash: { value: new THREE.Vector2(...(look.dash ?? [0, 0])) }, uH: view.h, uScale: view.scale };
    const mat = new THREE.MeshBasicMaterial({ color: look.color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 - order, polygonOffsetUnits: -8 * (1 + order) });
    mat.toneMapped = false;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
        attribute vec2 aSide; attribute vec2 aAlong; uniform float uHalf, uPx, uH; varying vec3 vBand;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 bandMv = modelViewMatrix * vec4(position, 1.0);
        float bandPx = (projectionMatrix[2][3] == 0.0 ? 1.0 : max(0.05, -bandMv.z)) * 2.0 / (projectionMatrix[1][1] * uH);
        float bandHalf = max(uHalf, uPx * bandPx);
        transformed += vec3(aSide.x, 0.0, aSide.y) * bandHalf;
        vBand = vec3(aAlong, bandHalf / bandPx);`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        uniform vec3 uEdge; uniform vec2 uDash; uniform float uScale; varying vec3 vBand;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        if (uDash.x > 0.0 && mod(vBand.y, (uDash.x + uDash.y) * uScale) > uDash.x * uScale) discard;
        if (vBand.z > 2.2) diffuseColor.rgb = mix(diffuseColor.rgb, uEdge, smoothstep(0.6, 0.7, abs(vBand.x)));`);
    };
    mat.customProgramCacheKey = () => 'hv-robot-band';
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;                      // the shader widens it, and it is refilled in place
    this.mesh.renderOrder = 2 + order;
    this.mesh.visible = false;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
  }
  /** True when it was filled again. */
  set(lines: Lines, height: (x: number, y: number) => number, step: number, force = false): boolean {
    if (!force && sameLines(lines, this.lines)) return false;
    this.lines = lines;
    const had = this.data, d = (this.data = bands(lines, height, step, had)), g = this.mesh.geometry;
    if (d !== had) {                                      // longer than before: new buffers, with room to grow in
      this.mesh.geometry.dispose();
      const n = (this.mesh.geometry = new THREE.BufferGeometry());
      for (const [name, array, size] of [['position', d.position, 3], ['aSide', d.side, 2], ['aAlong', d.along, 2]] as const) n.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
      n.setIndex(new THREE.BufferAttribute(d.index, 1).setUsage(THREE.DynamicDrawUsage));
    } else {
      for (const [name, size] of [['position', 3], ['aSide', 2], ['aAlong', 2]] as const) {
        const a = g.getAttribute(name) as THREE.BufferAttribute;
        a.clearUpdateRanges(); a.addUpdateRange(0, d.vertices * size); a.needsUpdate = true;
      }
      const i = g.getIndex()!;
      i.clearUpdateRanges(); i.addUpdateRange(0, d.indices); i.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, d.indices);
    this.mesh.visible = d.indices > 0;
    return true;
  }
  old(on: boolean): void {
    const m = this.mesh.material as THREE.MeshBasicMaterial;
    m.color.set(this.look.color); this.u.uEdge!.value.set(this.look.edge);
    if (on) { m.color.lerp(GREY, 0.85); this.u.uEdge!.value.lerp(GREY, 0.5); }
  }
  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.removeFromParent(); }
}

/** What is finished: a soft tint over the ground with a thin edge, so that grass stays grass. A picture of where it has
 *  been (coverage) on a sheet that follows the ground. */
class Mown {
  readonly mesh: THREE.Mesh;
  private lines: Lines = [];
  private tex: THREE.DataTexture | null = null;
  private readonly u = { uMap: { value: null as THREE.Texture | null }, uTint: { value: new THREE.Color(0x1f78ff) }, uRim: { value: new THREE.Color(0x0d3f96) } };
  constructor(private readonly half: number) {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
    mat.toneMapped = false;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n attribute vec2 aAt; varying vec2 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vAt = aAt;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n uniform sampler2D uMap; uniform vec3 uTint, uRim; varying vec2 vAt;')
        .replace('#include <color_fragment>', `float on = texture2D(uMap, vAt).r;
        if (on < 0.02) discard;
        float rim = smoothstep(0.15, 0.4, on) * (1.0 - smoothstep(0.6, 0.85, on));
        diffuseColor = vec4(mix(uTint, uRim, rim), mix(smoothstep(0.3, 0.6, on) * 0.2, 0.6, rim));`);
    };
    mat.customProgramCacheKey = () => 'hv-robot-mown';
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
  }
  set(lines: Lines, height: (x: number, y: number) => number, step: number): void {
    if (sameLines(lines, this.lines)) return;
    this.lines = lines;
    const c = coverage(lines, this.half);
    this.mesh.visible = !!c;
    if (!c) return;
    this.tex?.dispose();
    const t = (this.tex = this.u.uMap.value = new THREE.DataTexture(c.data, c.w, c.h, THREE.RedFormat, THREE.UnsignedByteType));
    t.unpackAlignment = 1; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    const W = c.w * c.cell, H = c.h * c.cell, nx = step ? Math.min(200, Math.ceil(W / step)) : 1, ny = step ? Math.min(200, Math.ceil(H / step)) : 1;
    const at = new Float32Array((nx + 1) * (ny + 1) * 2), pos = new Float32Array((nx + 1) * (ny + 1) * 3), idx: number[] = [];
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      const x = c.x0 + W * i / nx, y = c.y0 + H * j / ny;
      at[k * 2] = i / nx; at[k * 2 + 1] = j / ny;
      pos[k * 3] = x; pos[k * 3 + 1] = height(x, y) + 0.03; pos[k * 3 + 2] = -y;
      if (i < nx && j < ny) idx.push(k, k + 1, k + nx + 1, k + nx + 1, k + 1, k + nx + 2);
    }
    this.mesh.geometry.dispose();
    const g = (this.mesh.geometry = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aAt', new THREE.BufferAttribute(at, 2)); g.setIndex(idx);
  }
  old(on: boolean): void {
    this.u.uTint.value.set(0x1f78ff); this.u.uRim.value.set(0x0d3f96);
    if (on) { this.u.uTint.value.lerp(GREY, 0.85); this.u.uRim.value.lerp(GREY, 0.7); }
  }
  dispose(): void { this.tex?.dispose(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.removeFromParent(); }
}

/** A flat sign on the ground, x east, -z north, 1 m to its rim: polygons one over the other. */
function sign(parts: [THREE.Shape, number][], order: number): THREE.Group {
  const g = new THREE.Group();
  parts.forEach(([shape, color], i) => {
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8 - i, polygonOffsetUnits: -60 - 20 * i });
    m.toneMapped = false;
    m.userData.own = color;
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24).rotateX(-Math.PI / 2), m);
    mesh.position.y = 0.004 * i;
    mesh.renderOrder = order + i;
    g.add(mesh);
  });
  return g;
}
const circle = (r: number) => { const s = new THREE.Shape(); s.absarc(0, 0, r, 0, Math.PI * 2, false); return s; };
const poly = (...p: [number, number][]) => new THREE.Shape(p.map(([x, y]) => new THREE.Vector2(x, y)));
/** Where it is: a disc with an arrow that points the way it drives (north when turned 0). */
const robotSign = () => sign([[circle(1), 0xffffff], [circle(0.84), 0x1f78ff], [poly([0, 1.75], [0.62, 0.86], [-0.62, 0.86]), 0xffffff], [poly([0, 1.55], [0.42, 0.94], [-0.42, 0.94]), 0x1f78ff]], 12);
const dockSign = () => sign([[circle(1), 0xffffff], [circle(0.86), 0x1b3a66], [poly([-0.62, 0.02], [0, 0.6], [0.62, 0.02], [0.4, 0.02], [0.4, -0.5], [-0.4, -0.5], [-0.4, 0.02]), 0xffffff]], 9);
/** The base station: a mast with two waves. */
const baseSign = () => sign([[circle(1), 0xffffff], [circle(0.86), 0x6b3fa0], [poly([-0.1, -0.6], [0.1, -0.6], [0.1, 0.1], [0.3, 0.45], [0, 0.65], [-0.3, 0.45], [-0.1, 0.1]), 0xffffff]], 9);
const grey = (g: THREE.Group, on: boolean) => { for (const m of g.children as THREE.Mesh[]) { const x = m.material as THREE.MeshBasicMaterial; x.color.set(x.userData.own); if (on && x.userData.own !== 0xffffff) x.color.lerp(GREY, 0.85); } };

interface Drawn {
  track: RobotTrack;
  group: THREE.Group;
  bands: Partial<Record<Part, Band>>;
  mown: Mown | null;
  sign: THREE.Group; dock: THREE.Group; base: THREE.Group;
  /** The names of its work areas, by the area's id. */
  names: Map<string, any>;
  tag: any;
  /** Its own model in the house, and how that stands when it is home. */
  node: any; home: { p: THREE.Vector3; q: THREE.Quaternion } | null;
  /** Shown at, and on its way to; heading in degrees. */
  at: { x: number; y: number; h: number } | null;
  from: { x: number; y: number; h: number } | null;
  glide: number;
  floor: string; old: boolean | null; tall: number; own: boolean;
}

export class RobotLayer {
  /** What the host gave (setTracks), and what the house's own states say (#950); the host's win. */
  private given: readonly RobotTrack[] | null = null;
  private heard: readonly RobotTrack[] = [];
  private drawn = new Map<string, Drawn>();
  private style: HTMLStyleElement | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly view = { h: { value: 800 }, scale: { value: 1 } };
  on = true;

  constructor(private readonly core: any) {}

  /** Whether there is any robot to show: the layer is listed only then. */
  get any(): boolean { return this.tracks().length > 0 || !!this.core._twin?.robots?.length; }
  private tracks(): RobotTrack[] {
    if (!this.given) return [...this.heard];
    const ids = new Set(this.given.map((t) => t.id));
    return [...this.given, ...this.heard.filter((t) => !ids.has(t.id))];
  }

  setTracks(tracks: readonly RobotTrack[] | null): void { this.given = tracks; this.apply(); }
  /** What the house's own states say of its robots (twin.json `robots`): listened to anew for each source of states. */
  private listen(): void {
    const core = this.core, robots = core._twin?.robots, src = core._stateSrc;
    if (!robots?.length || !src || !core._hass) { this.heard = []; return; }
    if (this.source !== src) { this.source = src; this.watch = new RobotWatch(robots, core._twin.site?.geo); }
    const w = this.watch!;
    w.hear(core._hass.states, src.answers?.());
    if (src.history && this.on && (src.status === 'live')) {
      void w.backfill((ids, start, end) => src.history(ids, start, end), core._now()).then((filled) => { if (filled && this.watch === w && !core._disposed) this.apply(); });
    }
    // no connection: whatever it was doing, what is known is old
    const cut = src.status === 'disconnected';
    this.heard = w.tracks(core._now().getTime()).map((t) => (cut ? { ...t, freshness: 'stale' as const } : t));
  }
  /** The doubts the host was told last (#957). */
  private said = '';
  private watch: RobotWatch | null = null;
  private source: unknown = null;
  /** Moves this model itself, so the core's own mower drive leaves it alone. */
  drives(node: unknown): boolean { for (const d of this.drawn.values()) if (d.node === node && d.at) return true; return false; }

  apply(): void {
    const core = this.core;
    if (!core._ready || !core._scene) return;
    this.listen();
    const list = this.on && !core._seasonSim ? this.tracks() : [], doubts = list.flatMap((t) => (t.doubt ? [{ id: t.id, ...(t.name && { name: t.name }), doubt: t.doubt }] : [])), said = JSON.stringify(doubts);
    if (said !== this.said && this.any) { this.said = said; core._emit('robots', { doubts }); }
    const keep = new Set(list.map((t) => t.id));
    for (const [id, d] of this.drawn) if (!keep.has(id)) { this.drop(d); this.drawn.delete(id); }
    if (!list.length) return this.rest();
    for (const t of list) this.draw(t);
    this.timer ??= setInterval(() => this.tick(), TAG_MS);
    core._invalidate();
  }

  private floorOf(t: RobotTrack): string | null { return t.frame === 'site' ? this.core._base : this.core._floors[t.frame] ? t.frame : null; }
  private height(d: Drawn): (x: number, y: number) => number {
    const S = this.core._site, z = this.core._floors[d.floor].z;
    return d.track.frame === 'site' ? (x, y) => S.ground(x, -y) : () => z;
  }

  private draw(t: RobotTrack): void {
    const core = this.core, floor = this.floorOf(t);
    let d = this.drawn.get(t.id);
    if (d && (!floor || d.floor !== floor)) { this.drop(d); this.drawn.delete(t.id); d = undefined; }
    if (!floor) return;
    if (!d) {
      const group = new THREE.Group(), sig = robotSign(), dock = dockSign(), base = baseSign();
      group.name = 'robot ' + t.id;
      sig.visible = dock.visible = base.visible = false;
      group.add(dock, base, sig);
      core._scene.add(group);
      if (!this.style) { this.style = document.createElement('style'); this.style.textContent = CSS; core._wrap.appendChild(this.style); }
      d = { track: t, group, bands: {}, mown: null, sign: sig, dock, base, names: new Map(), tag: null, node: null, home: null, at: null, from: null, glide: 1, floor, old: null, tall: 0.3, own: false };
      this.findNode(d);
      this.drawn.set(t.id, d);
    }
    d.track = t;
    const height = this.height(d), slope = t.frame === 'site' && core._site.terrain ? 0.4 : 0;
    const of = (...kinds: string[]) => t.areas.filter((a) => kinds.includes(a.kind)).map((a) => a.outline);
    const put = (part: Part, lines: Lines) => {
      let b = d!.bands[part];
      if (!b && !lines.length) return;
      if (!b) { b = d!.bands[part] = new Band(LOOKS[part], t.kind === 'mower' ? 1 : 0.6, this.view, Object.keys(LOOKS).indexOf(part)); d!.group.add(b.mesh); d!.old = null; }
      const lift = LOOKS[part].lift;
      b.set(lines, (x, y) => height(x, y) + lift, slope);
    };
    put('work', of('work', 'room').map(closed));
    put('noGo', of('no-go').map(closed));
    put('hatch', of('no-go').flatMap((o) => hatch(o)));
    put('obstacle', of('obstacle').map(closed));
    put('planned', t.route);
    const driven = [...t.done, ...t.trail];
    if (driven.length && !d.mown) { d.mown = new Mown(SWATH[t.kind] / 2); d.group.add(d.mown.mesh); d.old = null; }
    d.mown?.set(driven, height, slope);
    put('driven', t.activity === 'docked' ? [] : latestPart(t.trail.length ? t.trail : t.done));
    d.dock.visible = !!t.dock;
    if (t.dock) d.dock.position.set(t.dock[0], height(...t.dock) + 0.06, -t.dock[1]);
    d.base.visible = !!t.base;
    if (t.base) d.base.position.set(t.base[0], height(...t.base) + 0.06, -t.base[1]);
    this.nameAreas(d, height);
    const p = t.position;
    d.sign.visible = !!p;
    if (p) {
      const to = { x: p.x, y: p.y, h: p.heading ?? d.at?.h ?? 90 }, far = d.at && Math.hypot(to.x - d.at.x, to.y - d.at.y);
      if (far === null || far > FAR || t.doubt || still()) { d.at = to; d.from = null; this.place(d); }
      else if (far > 0.005 || Math.abs(turnBy(d.at!.h, to.h)) > 1) { d.from = { ...d.at! }; d.glide = 0; }
    } else if (d.at) { d.at = null; this.goHome(d); }
    this.label(d);
  }

  private nameAreas(d: Drawn, height: (x: number, y: number) => number): void {
    const named = d.track.areas.filter((a) => a.name && (a.kind === 'work' || a.kind === 'room') && a.outline.length > 2), keep = new Set(named.map((a) => a.id));
    for (const [id, tag] of d.names) if (!keep.has(id)) { this.untag(tag); d.names.delete(id); }
    for (const a of named) {
      let tag = d.names.get(a.id);
      if (!tag) { d.names.set(a.id, tag = this.core._addTag('hv-robot-area', d.floor, new THREE.Vector3())); tag.view = true; }
      const [x, y] = middleOf(a.outline);
      tag.pos.set(x, height(x, y) + 0.1, -y);
      this.core._setTag(tag, esc(a.name!), true);
    }
  }
  private untag(tag: any): void {
    tag.el.remove();
    const i = this.core._tags.indexOf(tag), k = (this.core._tapTags || []).findIndex((x: any) => x.tag === tag);
    if (i >= 0) this.core._tags.splice(i, 1);
    if (k >= 0) this.core._tapTags.splice(k, 1);
  }

  /** The robot's own model in the house, when it stands on the floor (or ground) the track is on. */
  private findNode(d: Drawn): void {
    this.core._model.traverse((o: any) => { if (!d.node && o.userData.uid === d.track.id) d.node = o; });
    if (!d.node) return;
    let own = null;
    for (let p = d.node; p && !own; p = p.parent) own = p.userData.floor ?? null;
    if (own && own !== d.floor) { d.node = null; return; }
    d.home = { p: d.node.position.clone(), q: d.node.quaternion.clone() };
    const box = new THREE.Box3().setFromObject(d.node);
    d.tall = Math.max(0.1, box.max.y - box.min.y);
    // a colour of its own: grey when it is old, and no other thing with it (a style's materials are the style's)
    d.own = this.core.style() === 'material';
    if (!d.own) return;
    const copies = new Map<THREE.Material, THREE.Material>();
    const copy = (m: THREE.Material) => { if (!copies.has(m)) copies.set(m, m.clone()); return copies.get(m)!; };
    d.node.traverse((o: any) => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(copy) : copy(o.material); });
  }
  private goHome(d: Drawn): void {
    if (!d.node || !d.home) return;
    d.node.position.copy(d.home.p); d.node.quaternion.copy(d.home.q);
    this.core._shadowDirty = true;
  }

  private place(d: Drawn): void {
    const a = d.at!, y = this.height(d)(a.x, a.y), floor = this.core._floors[d.floor].node;
    d.sign.position.set(a.x, y + 0.07, -a.y);
    d.sign.rotation.y = (a.h - 90) * Math.PI / 180;
    if (d.node) {
      const p = new THREE.Vector3(a.x, y, -a.y);
      floor.updateWorldMatrix(true, false); d.node.parent.updateWorldMatrix(true, false);
      d.node.parent.worldToLocal(floor.localToWorld(p));
      d.node.position.copy(p);
      const q = d.node.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      d.node.quaternion.copy(q.multiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, (a.h - 90) * Math.PI / 180)));
      this.core._shadowDirty = true;
    }
    if (d.tag) d.tag.pos.set(a.x, y + d.tall + 0.35, -a.y);
  }

  private label(d: Drawn): void {
    const core = this.core, t = d.track, now = core._now().getTime(), say = robotTag(t, now, tr);
    if (d.at && !d.tag) {
      d.tag = core._addTag('hv-robot', d.floor, new THREE.Vector3());
      d.tag.view = true;                                  // in every view its floor is in
      if (t.entity) core._tagMoreInfo({ tag: d.tag, entity: t.entity });
      this.place(d);
    }
    if (d.tag) {
      d.tag.el.classList.toggle('old', say.old);
      core._setTag(d.tag, `<b>${esc(say.title)}</b> <small>${esc(say.seen)}</small>`, !!d.at);
    }
    if (say.old !== d.old) {
      d.old = say.old;
      for (const b of Object.values(d.bands)) b!.old(say.old);
      d.mown?.old(say.old);
      grey(d.sign, say.old);
      if (d.node && d.own) core._greyOut(d.node, say.old);
    }
  }

  private tick(): void {
    if (this.core._disposed || !this.core._ready) return;
    let changed = false;
    for (const d of this.drawn.values()) { const was = d.tag?.text; this.label(d); changed ||= was !== d.tag?.text; }
    if (changed) this.core._invalidate();
  }

  /** Before each frame. True while a robot glides. */
  frame(dt: number): boolean {
    if (!this.drawn.size) return false;
    const core = this.core, cam = core._camera, hidden = core._game && core._game.cam === 'first';
    this.view.h.value = core._wrap.clientHeight || 1;
    let moving = false;
    const v = new THREE.Vector3();
    /** Metres that one px on the screen is, at a place. */
    const metres = (o: THREE.Object3D) => (cam.isOrthographicCamera ? 1 : Math.max(0.1, -o.getWorldPosition(v).applyMatrix4(cam.matrixWorldInverse).z)) * 2 / (cam.projectionMatrix.elements[5] * this.view.h.value);
    for (const d of this.drawn.values()) {
      const f = core._floors[d.floor];
      d.group.visible = core._shows(d.floor) && !hidden;
      d.group.position.y = f.node.position.y;
      if (d.from && d.at && d.track.position) {
        const p = d.track.position, to = { x: p.x, y: p.y, h: p.heading ?? d.from.h };
        d.glide = Math.min(1, d.glide + dt * 1000 / GLIDE_MS);
        const u = d.glide * d.glide * (3 - 2 * d.glide);
        d.at = { x: d.from.x + (to.x - d.from.x) * u, y: d.from.y + (to.y - d.from.y) * u, h: d.from.h + turnBy(d.from.h, to.h) * Math.min(1, u * 2) };
        this.place(d);
        if (d.glide >= 1) d.from = null; else moving = true;
      }
      if (!d.group.visible) continue;
      d.group.updateWorldMatrix(true, false);
      const m = metres(d.sign);
      d.sign.scale.setScalar(Math.max(d.track.kind === 'mower' ? 0.5 : 0.28, 9 * m));
      if (d.dock.visible) d.dock.scale.setScalar(Math.max(d.track.kind === 'mower' ? 0.4 : 0.22, 8 * metres(d.dock)));
      if (d.base.visible) d.base.scale.setScalar(Math.max(0.3, 7 * metres(d.base)));
      // dashes keep their size on the ground, and double when they would be too small to tell apart
      this.view.scale.value = 2 ** Math.max(0, Math.ceil(Math.log2(3 * m / PLANNED.dash![1])));
    }
    return moving;
  }

  private drop(d: Drawn): void {
    this.goHome(d);
    if (d.node && d.own && d.old) this.core._greyOut(d.node, false);
    for (const b of Object.values(d.bands)) b!.dispose();
    d.mown?.dispose();
    for (const g of [d.sign, d.dock, d.base]) for (const m of g.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    d.group.removeFromParent();
    if (d.tag) this.untag(d.tag);
    for (const tag of d.names.values()) this.untag(tag);
  }
  private rest(): void {
    if (!this.timer && !this.style) return;               // a house without robots: not even a frame
    clearInterval(this.timer); this.timer = undefined;
    this.style?.remove(); this.style = null;
    this.core._invalidate();
  }
  clear(): void {
    for (const d of this.drawn.values()) this.drop(d);
    this.drawn.clear();
    this.rest();
  }
  /** For tests and measuring. */
  stats(): { robots: number; meshes: number; vertices: number } {
    let meshes = 0, vertices = 0;
    for (const d of this.drawn.values()) for (const b of Object.values(d.bands)) { meshes++; vertices += (b!.mesh.geometry.drawRange.count ?? 0); }
    return { robots: this.drawn.size, meshes, vertices };
  }
}

const turnBy = (a: number, b: number): number => ((b - a) % 360 + 540) % 360 - 180;
function still(): boolean { try { return !!(globalThis as any).matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; } }
