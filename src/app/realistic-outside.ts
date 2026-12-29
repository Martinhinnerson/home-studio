// What the Realistic view (realistic.ts, #415) shows outdoors besides the light: snow, frost, wet paving and a
// season's leaves and garden; falling rain and snow; and, as Render has them, a map under the house and the
// neighbouring buildings. All of it is made by the viewer's own modules (viewer/cover.ts, precip.ts,
// ground-map.ts). View only: nothing is written to the house.
//
// The house's own objects are never changed: the covered materials and the grown plants are put on for the
// length of one frame (apply(), restore()), so a rebuild, the X-ray, picking and fit-to-view see the model as
// it is. The map, the neighbours and the drops hang outside vp.model, so they are never picked or framed.

import * as THREE from 'three';
import { coverColours, coversOutdoors, coverUniforms, COVER_KINDS, freezeWater, isWater, paintCover, sheds, waterOf, type CoverKind, type Covered, type Water } from '../viewer/cover.ts';
import { COVER_GLOW, patchCover } from '../viewer/surface-shaders.ts';
import { fallRain, fallSnow, precipObjects, RAIN_COLOUR, type Drop } from '../viewer/precip.ts';
import { groundMap, neighbourBlocks } from '../viewer/ground-map.ts';
import { plotRing } from '../viewer/neighbours.ts';
import { aroundDistance, contextReach } from '../viewer/around.ts';
import { siteFrom } from '../viewer/site.ts';
import { growthScale, type SeasonState } from '../viewer/season.ts';
import { neighbours } from '../build.ts';
import { neighbourFileVersion } from './neighbour-file.ts';
import { twinTerrain } from '../export/twin.ts';
import { frameKey, toOwn, toSite } from '../core/frame.ts';
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';
import type { Viewport } from './viewport.ts';
import { surroundingsOptions } from './render-map.ts';
import { insideBoxes, type Area } from './realistic-rooms.ts';
import { coverNow, dropsFor, type Precip, type Sky } from './realistic-light.ts';

/** How long rain and snow fall after the view was last moved (ms). Then they hang still: an idle view draws nothing. */
export const FALL = 4000;
const FRAME = 33;
const DROPS = 2000;

export interface Outdoors {
  weather: Sky;
  season: SeasonState | null;
  /** The date a season is shown on. */
  at: Date | null;
  /** Daylight, 0-1. */
  day: number;
  /** The sky's colour, for what puddles mirror. */
  sky: THREE.Color;
  house: House | null;
  rooms: Map<string, Area[]>;
}

type Clone = Covered & { orig: THREE.MeshStandardMaterial; gone: () => void };

export class Outside {
  /** Rain and snow frames drawn by themselves (for tests). */
  stats = { falls: 0 };
  private state: Outdoors | null = null;
  /** Everything added to the scene, in the viewer's world (x east, y up, z south). */
  private readonly world = new THREE.Group();
  private readonly frame = new THREE.Group();
  private clones = new Map<THREE.Material, Clone>();
  private waters = new Map<THREE.Material, Water & { orig: THREE.MeshStandardMaterial }>();
  private readonly skyColour = new THREE.Color();
  private readonly season = { value: new THREE.Vector3() };
  private readonly rain = { value: new THREE.Vector2() };
  private outdoor = new WeakMap<THREE.Mesh, boolean>();
  private outdoorFor = -1;
  private undo: (() => void)[] = [];
  private site: any = null;
  private siteKey = '';
  private siteVersion = -1;
  private map: ReturnType<typeof groundMap> | null = null;
  private mapKey = '';
  private blocks: THREE.Group | null = null;
  private blocksKey = '';
  private drops: Drop[] | null = null;
  private dropsKey = '';
  private precip: ReturnType<typeof precipObjects> | null = null;
  private clock = 7.3;                          // drops at rest stand mid fall, not at the top
  private until = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private fallAt = 0;
  private falling = false;
  private readonly still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  constructor(private ed: Editor, private vp: Viewport) {
    this.world.rotation.x = Math.PI / 2;        // vp.root is house coordinates (z up); inside, the viewer's again
    this.world.name = 'Outside';
    this.frame.add(this.world);
  }

  /** The house or the choices may have changed: make what is wanted and drop what is not. */
  update(state: Outdoors): void {
    this.state = state;
    const vp = this.vp, house = state.house;
    if (!this.frame.parent) vp.root.add(this.frame);
    const [x, y] = toOwn(vp.placedAs, [0, 0]), [ex, ey] = toOwn(vp.placedAs, [1, 0]);
    this.frame.position.set(x, y, 0);
    this.frame.rotation.z = Math.atan2(ey - y, ex - x);
    const around = surroundingsOptions(house ?? undefined);
    this.world.visible = vp.site || vp.roof || vp.showContext;     // the floor alone has no surroundings
    this.ground(house);
    const distance = aroundDistance(around.around);
    this.syncMap(house, around.map && { ...around.map, around: distance });
    this.syncNeighbours(house, around.neighbours !== false, distance);
    this.syncPrecip(state);
  }

  /** The viewer's idea of the site: the plot, the ground's height and where it is on the earth. */
  private ground(house: House | null): void {
    if (this.siteVersion === this.vp.modelVersion && this.site) return;
    this.siteVersion = this.vp.modelVersion;
    const s = house?.site;
    const key = s ? JSON.stringify([s.footprint, s.plot, s.grade, s.geo, s.terrain, s.parcel?.outline]) : '';
    if (key === this.siteKey) return;
    this.siteKey = key;
    this.site = s ? siteFrom({ site: { footprint: s.footprint, plot: s.plot, grade: s.grade, geo: s.geo, terrain: twinTerrain(house!) ?? undefined } }) : null;
  }

  private syncMap(house: House | null, config: { tiles: string; attribution: string; around: number | null } | undefined): void {
    const geo = this.site?.geo;
    const key = config && geo ? `${config.tiles}|${config.around ?? ''}|${this.siteKey}` : '';
    if (key === this.mapKey) return;
    this.dropMap();
    this.mapKey = key;
    if (!key || !house) return;
    const map = groundMap(geo, config, { site: this.site, low: false, renderer: this.vp.renderer, labels: null,
      add: (mesh: THREE.Mesh) => this.world.add(mesh), gone: () => this.mapKey !== key, redraw: () => this.vp.requestRender() });
    this.map = map;
  }

  private dropMap(): void {
    if (!this.map) return;
    const mesh = this.map.mesh as THREE.Mesh, material = mesh.material as THREE.MeshLambertMaterial;
    for (const img of this.map.tiles as HTMLImageElement[]) img.onload = null;
    this.world.remove(mesh);
    mesh.geometry.dispose();
    material.map?.dispose();
    material.dispose();
    this.map = null;
  }

  private syncNeighbours(house: House | null, shown: boolean, distance: number | null): void {
    const s = house?.site;
    const key = s?.context && s.geo ? `${s.context}|${this.ed.source?.label}|${this.siteKey}|${neighbourFileVersion()}|${distance ?? ''}` : '';
    if (this.blocks) this.blocks.visible = shown;
    if (key === this.blocksKey) return;
    this.dropNeighbours();
    this.blocksKey = key;
    if (!key) return;
    const read = this.ed.source?.readFile ?? (async (p: string) => { throw new Error(`no file ${p}`); });
    void neighbours(house!, read, contextReach(distance, s!.geo!.anchor, s!.plot)).then((list) => {
      if (this.blocksKey !== key || !list || !this.site) return;
      const meshes = neighbourBlocks(list, this.site, { ring: plotRing({ parcel: s!.parcel?.outline, plot: s!.plot, footprint: s!.footprint }) as any, around: distance as any });
      if (!meshes) return;
      this.blocks = new THREE.Group();
      this.blocks.name = 'Neighbours';
      this.blocks.add(...meshes);
      this.blocks.visible = surroundingsOptions(this.state?.house ?? undefined).neighbours !== false;
      this.world.add(this.blocks);
      this.vp.requestRender();
    });
  }

  private dropNeighbours(): void {
    if (!this.blocks) return;
    for (const m of this.blocks.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.world.remove(this.blocks);
    this.blocks = null;
  }

  private syncPrecip(state: Outdoors): void {
    const kind: Precip | null = state.season ? null : state.weather === 'rain' || state.weather === 'snow' ? state.weather : null;
    if (!kind || !this.site || !state.house) return this.dropPrecip();
    const floors = state.house.floors, outside = this.vp.site || this.vp.roof;
    const boxes = floors.map((f) => [f.id, f.z, f.height, f.frame]);
    const key = `${this.siteKey}|${JSON.stringify([boxes, [...state.rooms.values()].map((a) => a.map((x) => x.rects))])}`;
    if (key !== this.dropsKey) {
      this.dropsKey = key;
      const frames = new Map(floors.map((f) => [frameKey(f), f.frame]));
      const inside = [...frames].map(([k, frame]) => ({ frame, boxes: insideBoxes(floors.filter((f) => frameKey(f) === k).map((floor) => ({ floor, list: state.rooms.get(floor.id) ?? [] }))) }));
      const roof = Math.max(...floors.map((f) => f.z + f.height)) + 0.2;
      this.drops = dropsFor(DROPS, this.site, roof, (x, north) => inside.some(({ frame, boxes: list }) => {
        const [u, v] = toOwn(frame, [x, north]);
        return list.some((b) => u > b[0] - 0.4 && u < b[2] + 0.4 && v > b[1] - 0.4 && v < b[3] + 0.4);
      }));
    }
    if (!this.precip) {
      this.precip = precipObjects(DROPS);
      for (const o of [this.precip.rain, this.precip.snow]) { o.raycast = () => {}; this.world.add(o); }
      this.stir();
    }
    const { rain, snow } = this.precip, calm = { x: 0, y: 0 };
    const rainN = kind === 'rain' ? Math.round(DROPS * 0.5) : 0, snowN = kind === 'snow' ? Math.round(DROPS * 0.6) : 0;
    rain.visible = rainN > 0;
    snow.visible = snowN > 0;
    rain.material.color.setHex(RAIN_COLOUR).multiplyScalar(0.22 + 0.78 * state.day);
    snow.material.color.setScalar(0.35 + 0.65 * state.day);
    if (rainN) fallRain(rain, this.drops!, rainN, this.clock, calm, outside);
    if (snowN) fallSnow(snow, this.drops!, snowN, this.clock, calm, outside);
    this.rain.value.set(kind === 'rain' ? 0.5 : 0, this.clock % 600);
  }

  private dropPrecip(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.rain.value.set(0, 0);
    if (!this.precip) return;
    this.precip.snow.material.map?.dispose();
    for (const o of [this.precip.rain, this.precip.snow]) { this.world.remove(o); o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    this.precip = null;
  }

  /** The view was moved or the weather chosen: rain and snow fall for a while from now. */
  stir(): void {
    this.until = performance.now() + FALL;
  }

  /** Whether this frame only moves the drops (so no shadows need drawing), and forget it. */
  takeFall(): boolean {
    const was = this.falling;
    this.falling = false;
    return was;
  }

  /** After a frame: ask for the next one while something falls and nobody is at work. */
  after(busy: boolean): void {
    if (busy) { clearTimeout(this.timer); this.timer = undefined; return; }
    if (this.timer || !this.precip || !this.world.visible || this.still?.matches || document.hidden || performance.now() >= this.until) return;
    this.fallAt ||= performance.now();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.precip || document.hidden) return;
      const now = performance.now();
      this.clock += Math.min(0.1, (now - this.fallAt) / 1000);
      this.fallAt = now;
      this.falling = true;
      this.stats.falls++;
      this.vp.requestRender();
    }, FRAME);
  }

  /** Not shown this frame (the plan, a film) or switched off the light. */
  hide(): void {
    this.frame.visible = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  // --- the house's own surfaces, for one frame ----------------------------------------------------

  /** Outdoors: the ground, roofs and outer parts, and whatever stands in no room. */
  private isOutdoors(mesh: THREE.Mesh): boolean {
    let known = this.outdoor.get(mesh);
    if (known === undefined) this.outdoor.set(mesh, known = this.judge(mesh));
    return known;
  }

  private judge(mesh: THREE.Mesh): boolean {
    let floorId: string | null = null;
    for (let o: THREE.Object3D | null = mesh; o && o !== this.vp.model; o = o.parent) {
      if (o.userData.exterior !== undefined || o.userData.role === 'ground') return true;
      if (floorId === null && o.userData.floor !== undefined) floorId = String(o.userData.floor);
    }
    const floor = this.state?.house?.floors.find((f) => f.id === floorId);
    if (!floor) return true;
    mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox();
    const c = mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    const [x, y] = toOwn(floor.frame, toSite(this.vp.placedAs, [c.x, -c.z]));
    if (c.y < floor.z - 0.3 || c.y > floor.z + floor.height + 0.3) return true;
    return !(this.state!.rooms.get(floor.id) ?? []).some((a) => a.rects.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]));
  }

  /** Whether something of no covered kind stands out in the open (the viewer's rule: outside the footprint). */
  private inGarden(mesh: THREE.Mesh): boolean {
    for (let o: THREE.Object3D | null = mesh; o && o !== this.vp.model; o = o.parent)
      if (o.userData.entity_id || o.userData.ownMat || o.userData.upper) return false;
    const fp = this.state?.house?.site.footprint;
    if (!fp) return false;
    mesh.geometry.boundingBox ?? mesh.geometry.computeBoundingBox();
    const c = mesh.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    const [x, y] = toSite(this.vp.placedAs, [c.x, -c.z]);
    return !(x > fp[0] - 0.3 && x < fp[2] + 0.3 && y > fp[1] - 0.3 && y < fp[3] + 0.3);
  }

  private coverFor(mesh: THREE.Mesh, orig: THREE.MeshStandardMaterial): Clone | null {
    const kind: CoverKind | undefined = COVER_KINDS[orig.name] ?? (coversOutdoors(orig, mesh.name) && this.inGarden(mesh) ? 'out' : undefined);
    if (!kind) return null;
    const known = this.clones.get(orig);
    if (known) return known;
    // already patched by someone else (not the lowered walls'): a copy would lose it
    if (orig.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile && !mesh.userData.cutPatched) return null;
    const m = orig.clone();
    m.userData = { ...orig.userData };
    if (mesh.userData.cutPatched) { this.vp.cutaway.patch(m); m.userData.cutPatched = true; }
    const { u, leaf } = coverUniforms(m, kind, { sky: { value: this.skyColour }, rain: () => this.rain, season: this.season, leaves: true, detail: true });
    patchCover(m, u, leaf);
    const clone: Clone = { orig, m, u, kind, base: orig.color.clone(), rough: orig.roughness, sheds: sheds(orig.name) && !leaf, gone: () => this.forget(orig) };
    orig.addEventListener('dispose', clone.gone);
    this.clones.set(orig, clone);
    return clone;
  }

  private forget(orig: THREE.Material): void {
    const c = this.clones.get(orig);
    if (c) { orig.removeEventListener('dispose', c.gone); c.m.dispose(); this.clones.delete(orig); }
    const w = this.waters.get(orig);
    if (w) { w.m.dispose(); this.waters.delete(orig); }
  }

  private waterFor(orig: THREE.MeshStandardMaterial): Water & { orig: THREE.MeshStandardMaterial } {
    let w = this.waters.get(orig);
    if (!w) this.waters.set(orig, w = { ...waterOf(orig.clone()), orig });
    return w;
  }

  /** Put the cover and the season's garden on the model, until restore(). */
  apply(): void {
    this.frame.visible = true;
    const state = this.state;
    if (!state) return;
    const season = state.season, cover = coverNow(state.weather, season);
    if (!cover) return;
    this.season.value.set(season?.autumn ?? 0, season?.winter ?? 0, season?.bare ?? 0);
    this.skyColour.copy(state.sky);
    if (this.outdoorFor !== this.vp.modelVersion) { this.outdoorFor = this.vp.modelVersion; this.outdoor = new WeakMap(); }
    const colours = coverColours(state.day);
    COVER_GLOW.value = 0.25 * (1 - state.day);
    const temperature = season?.temperature ?? (state.weather === 'snow' ? -3 : 10), icy = temperature < 1.5 || cover.snow > 0;
    const painted = new Set<Clone>(), frozen = new Set<Water>(), now = new Date(), at = state.at;
    this.vp.model.updateMatrixWorld();
    this.vp.model.traverseVisible((o) => {
      if (at && o.userData.planted != null) {
        const k = growthScale(o.userData.planted, at, now, Number(o.userData.mature) || 15);
        if (k !== 1) { const was = o.scale.clone(); o.scale.multiplyScalar(k); this.undo.push(() => o.scale.copy(was)); }
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const list = ([] as THREE.MeshStandardMaterial[]).concat(mesh.material as THREE.MeshStandardMaterial);
      let outdoors: boolean | undefined, changed = false, leaves = false;
      const next = list.map((m) => {
        if (!m.isMeshStandardMaterial || !m.visible) return m;
        const water = icy && isWater(m);
        if (!water && !COVER_KINDS[m.name] && !coversOutdoors(m, mesh.name)) return m;
        if (!(outdoors ??= this.isOutdoors(mesh))) return m;
        if (water) { const w = this.waterFor(m); frozen.add(w); changed = true; return w.m as THREE.MeshStandardMaterial; }
        const c = this.coverFor(mesh, m);
        if (!c) return m;
        painted.add(c);
        leaves ||= sheds(m.name);
        changed = true;
        return c.m as THREE.MeshStandardMaterial;
      });
      if (!changed) return;
      const was = mesh.material, shadow = mesh.castShadow;
      mesh.material = Array.isArray(was) ? next : next[0]!;
      if (leaves && (season?.bare ?? 0) > 0.9) mesh.castShadow = false;       // bare crowns cast no leafy shadow
      this.undo.push(() => { mesh.material = was; mesh.castShadow = shadow; });
    });
    for (const c of painted) {
      c.base.copy(c.orig.color);
      c.rough = c.orig.roughness;
      paintCover(c, cover, colours, this.season.value);
    }
    if (frozen.size) freezeWater([...frozen], temperature, cover.snow, colours.snow, state.day);
  }

  restore(): void {
    for (const f of this.undo.reverse()) f();
    this.undo = [];
  }

  /** Switched off: take it all away and free it. */
  dispose(): void {
    this.restore();
    this.dropPrecip();
    this.dropMap();
    this.dropNeighbours();
    this.mapKey = this.blocksKey = this.dropsKey = this.siteKey = '';
    this.siteVersion = -1;
    this.site = this.drops = this.state = null;
    for (const orig of [...this.clones.keys(), ...this.waters.keys()]) this.forget(orig);
    this.frame.removeFromParent();
  }

  /** What is held now (for tests). */
  held(): { covers: number; map: boolean; neighbours: number; precip: boolean } {
    return { covers: this.clones.size, map: !!this.map, neighbours: this.blocks?.children.length ?? 0, precip: !!this.precip };
  }
}
