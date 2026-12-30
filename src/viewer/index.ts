// HouseViewer v1 (#78): the Home Studio card's renderer, extracted. `mount(el, opts)` shows a house.glb +
// twin.json pair in `el`, keeps it in step with a StateSource, sends taps through an ActionAdapter and
// asks its host for dialogs and navigation with `request` events. See docs/viewer-contract.md.
//
// Built for ha-home-studio with `bun run build:viewer` (out/viewer/house-viewer.js, three external).

import { VIEWER_API, ViewerError, type ActionAdapter, type BuildingMode, type CameraState, type HouseViewer, type HTMLElementLike, type LensChoice,
  type ModelSource, type MountOptions, type NetworkMap, type ProfileInfo, type SavedView, type SeasonInfo, type SeasonSpec, type StateSource, type TwinLayer, type ViewCamera, type ViewerEvents, type ViewerStyle, type ViewerModule, type WallChoice, type Waypoint } from './contract.ts';
import type { EnergyPicture } from '../core/energy-picture.ts';
import { fromOrbit, pathAt, tweenCamera, toOrbit, transitionMs } from './view-tween.ts';
import { HouseCore, internals } from './core.ts';
import { loadPair } from './model-load.ts';
import { BareHost } from './host.ts';
import { CORE_NAMES, HOST_NAMES } from './host-names.ts';
import { layerList } from './layers.ts';
import { styleName } from './styles.ts';
import { CAMERA, PROFILES } from './profiles.ts';
import * as season from './season.ts';
import { hassPictures } from './camera-picture.ts';
import { addWords, languageFromHass, setLanguage } from './i18n.ts';
import type { RobotTrack } from '../core/robot-track.ts';

export const apiVersion = VIEWER_API;
export const version = '1.20.0';   // 1.2: site.terrain (#159); 1.3: floor build-up lifted apart (#37); 1.4: twin layers (#242); 1.5: saved views and paths (#258); 1.6: styles (#259); 1.7: dry run (#407); 1.8: map and neighbours (#406); 1.9: rendering profiles (#272); 1.10: simulated seasons (#326); 1.11: window coverings (#479); 1.12: a building at an angle, floors[k].frame (#603); 1.13: the problems layer (#395); 1.14: reload() and why a load failed (#663, #664); 1.15: neighbours as fading massing, setNeighbours() (#691); 1.16: the walls and the lens as the host asks, setWalls() and setLens() (#831, #832); 1.17: how far round the plot, `around` (#894); 1.18: the building an apartment is in, site.within and setBuilding() (#917); 1.20: batteries, inverters, printers and sensor tags show their state (#961, #971), and the energy layer, setEnergy() (#960, #963), coloured lamps, effects and strips in segments (#964, #966), robots that drive, setRobotTracks() (#949), and which of them have a map in doubt, the event `robots` (#957), the radio map, setNetwork() (#968), pictures of cameras and what they see, `pictures` (#969), people a radar sees and who is in which room, twin.people (#967), air quality and what else the house says, layersHere() (#970)

/** The user's reduced-motion setting: views then jump instead of moving. */
function reducedMotion(): boolean {
  try { return !!(globalThis as any).matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** MountOptions plus the card's extension: `host`, the object that owns HOST_NAMES (section 6 of the doc). */
type MountExt = MountOptions & { host?: object };

class Viewer implements HouseViewer {
  readonly apiVersion = VIEWER_API;
  get ready(): Promise<void> { return this.core._readyP; }
  /** The ported card (extension point for ha-home-studio's panels; not part of v1). Replaced by reload(). */
  core: any;
  private gone = false;
  private readonly host: object;
  private loading = 0;                          // the newest reload(); an older one that finishes later gives way

  constructor(private readonly el: HTMLElementLike, private opts: MountExt) {
    if (!opts || !opts.model || !opts.model.glbUrl || !(opts.model.twinUrl || opts.model.twin)) {
      throw new ViewerError('load', 'mount() needs model.glbUrl and model.twinUrl or model.twin');
    }
    if (opts.language) setLanguage(opts.language);
    this.host = opts.host ?? new BareHost(el as unknown as HTMLElement, opts);
    const core = (this.core = new (HouseCore as any)(el, opts, this.host));
    core._setStates(opts.states ?? null);
    if (opts.season) core.setSeason(opts.season);
    core._start().catch((err: unknown) => core._fail('internal', err));
  }

  async reload(model: Partial<ModelSource> = {}, o: { version?: string; beforeSwap?: () => void } = {}): Promise<void> {
    this.live();
    const me = ++this.loading, old = this.core;
    const src: ModelSource = { ...old._modelSrc, ...model };
    if (model.twinUrl && !model.twin) delete src.twin;
    const v = o.version ?? String(old._config.version || '1');
    let pre;
    try { pre = await loadPair(src, v, !!this.opts.strict); } catch (err) {
      const e = err as ViewerError;
      if (!this.gone && me === this.loading) old._emit('error', { code: e.code, message: e.message, ...(e.detail && { detail: e.detail }) });
      throw err;
    }
    if (this.gone || me !== this.loading) return;
    // what the house on show has now, for the new one
    const shown = !!old._ready;
    const camera = shown ? old._getCam() : this.opts.camera;
    const layers = shown ? old.layers() : this.opts.layers;
    const style = old.style(), dry = old.getDryRun(), robotsOn = old._robots.on, peopleOn = old._peopleLayer.on, neighbours = old._showNeighbours, building = old._withinMode;
    const walls = { whole: old._fullWalls, lower: old._smartWalls, gables: old._gables }, lens = { ...old._lens }, viewLens = old._viewLens;
    const networkOn = old._network.on, network = old._network.given;
    const S = old._seasonSim, season = S ? { season: S.season, date: S.date, badge: S.badge } : old._seasonWant ?? null;
    if (S) old.setSeason(null);                   // (puts the config back that the simulation changed)
    const states = old._stateSrc, actions = old._actions, events = old._events;
    o.beforeSwap?.();
    this.stopPath();
    old._events = new Map();                      // the listeners move to the new core
    old._keepHost = true;
    old.dispose();
    this.opts = { ...this.opts, model: src, camera, layers };
    const core = (this.core = new (HouseCore as any)(this.el, this.opts, this.host));
    core._events = events;
    core._preloaded = pre;
    if (!dry.pinned) core._dry = { ...core._dry, on: dry.on };
    core._actions = actions;
    core._setStates(states);
    if (style !== 'material') core._style = style;
    core._showNeighbours = neighbours;
    core._withinMode = building;
    core._takeWalls(walls);
    core._takeLens(lens);
    core._viewLens = viewLens;
    core._robots.on = robotsOn;
    core._peopleLayer.on = peopleOn;
    if (this.robots) core._robots.setTracks(this.robots);
    core._network.on = networkOn;
    core._network.set(network);
    if (season) core.setSeason(season);
    core._start().catch((err: unknown) => core._fail('internal', err));
    return core._readyP;
  }

  private live(): void { if (this.gone) throw new ViewerError('disposed', 'this viewer was disposed'); }

  getCamera(): CameraState { this.live(); return this.core._getCam(); }
  setCamera(c: Partial<CameraState>, opts: { animate?: boolean } = {}): void { this.live(); this.core._setCam(c, !!opts.animate); }
  setFloor(floor: string): void {
    this.live();
    const k = this.core;
    if (k._ready && (floor === 'outdoor' || floor === 'all' || (k._floors && k._floors[floor]))) k._setFloor(floor);
    else if (!k._ready) k._floor = floor;
  }
  setStates(src: StateSource | null): void { this.live(); this.core._setStates(src); }
  setActions(a: ActionAdapter | null): void { this.live(); this.core._actions = a; }
  getDryRun(): { on: boolean; pinned: boolean } { this.live(); return this.core.getDryRun(); }
  setDryRun(on: boolean): void { this.live(); this.core.setDryRun(on); }
  setLayers(layers: readonly TwinLayer[]): void { this.live(); this.core.setLayers(layers); }
  setNeighbours(on: boolean): void { this.live(); this.core._setNeighbours(on); }
  getNeighbours(): { on: boolean; available: boolean } { this.live(); return { on: this.core._showNeighbours !== false, available: !!this.core._neighbours }; }
  setBuilding(mode: BuildingMode): void { this.live(); this.core._setWithin(mode); }
  getBuilding(): { mode: BuildingMode; available: boolean } { this.live(); return { mode: this.core._withinMode, available: !!this.core._within }; }
  setWalls(walls: WallChoice): void { this.live(); this.core._setWalls(walls); }
  getWalls(): Required<WallChoice> { this.live(); return { whole: this.core._fullWalls, lower: this.core._smartWalls, gables: this.core._gables }; }
  setLens(lens: LensChoice): void { this.live(); this.core._setLens(lens); }
  getLens(): LensChoice { this.live(); return { ...this.core._lens }; }
  setEnergy(energy: EnergyPicture | null): void { this.live(); this.opts = { ...this.opts, energy: energy ?? undefined }; this.core._energyFlow.set(energy); }
  setRobotTracks(tracks: readonly RobotTrack[] | null): void { this.live(); this.robots = tracks; this.core._robots.setTracks(tracks); }
  private robots: readonly RobotTrack[] | null = null;
  setNetwork(map: NetworkMap | null): void { this.live(); this.core._network.set(map); if (this.core._ready) this.core._emitLayers(); }
  getLayers(): TwinLayer[] { this.live(); return this.core.layers(); }
  layersHere(): TwinLayer[] { this.live(); return this.core._live.here(); }
  setStyle(style: ViewerStyle, opts: { reducedMotion?: boolean } = {}): void {
    this.live();
    const s = styleName(style);
    if (s) this.core.setStyle(s, opts.reducedMotion ?? reducedMotion());
  }
  getStyle(): ViewerStyle { this.live(); return this.core.style(); }
  getProfile(): ProfileInfo { this.live(); return this.core.profileInfo(); }
  setSeason(spec: SeasonSpec | null): void { this.live(); this.core.setSeason(spec); }
  getSeason(): SeasonInfo | null { this.live(); return this.core.getSeason(); }
  getView(): SavedView {
    this.live();
    const c = this.core, cam = c._getCam(), fov = c._viewLens ?? c._lens.orbit;
    return { id: 'current', camera: { ...fromOrbit(cam), ...(fov && { fov }) }, floor: cam.floor, cutaway: !c._fullWalls, layers: c.layers().filter((l: TwinLayer) => l !== 'people'), ...(c._within && { building: c._withinMode }) };
  }
  setView(view: SavedView, opts: { transition?: number; reducedMotion?: boolean } = {}): Promise<void> {
    this.live();
    this.stopPath();
    const from = this.getView().camera;           // before the floor switch moves the camera to its own default
    this.applyDiscrete(view);
    const to = this.sameLens(from, view.camera);
    const ms = transitionMs(opts.transition, opts.reducedMotion ?? reducedMotion());
    if (!ms) { this.place(view.camera); return Promise.resolve(); }
    return this.run(ms, (p) => this.place(p >= 1 ? view.camera : tweenCamera(from, to, p)));
  }
  /** The camera where a saved view has it, with its lens. */
  private place(c: ViewCamera): void { this.core._setViewLens(c.fov); this.core._setCam(toOrbit(c), false); }
  /** Both ends of a move with a lens to ease between, when either has one of its own. */
  private sameLens(from: ViewCamera, to: ViewCamera): ViewCamera {
    const own = this.core._lens.orbit ?? CAMERA.fov;
    if (from.fov === undefined && to.fov === undefined) return to;
    from.fov ??= own;
    return { ...to, fov: to.fov ?? own };
  }
  playPath(way: readonly Waypoint[], opts: { reducedMotion?: boolean } = {}): Promise<void> {
    this.live();
    this.stopPath();
    if (!way.length) return Promise.resolve();
    // a lens of its own in one view: every view has one, to ease between
    if (way.some((w) => w.view.camera.fov !== undefined)) {
      const own = this.core._lens.orbit ?? CAMERA.fov;
      way = way.map((w) => ({ ...w, view: { ...w.view, camera: { ...w.view.camera, fov: w.view.camera.fov ?? own } } }));
    }
    const end = way[way.length - 1].at, last = way[way.length - 1].view;
    if (opts.reducedMotion ?? reducedMotion()) { this.applyDiscrete(last); this.place(last.camera); return Promise.resolve(); }
    let at = '';
    return this.run(end * 1000, (p) => {
      const s = pathAt(way, p * end);
      if (s.view !== at) { at = s.view!; this.applyDiscrete({ id: s.view!, camera: s.camera, floor: s.floor, cutaway: s.cutaway, layers: s.layers as TwinLayer[] | undefined, building: s.building }); }
      this.place(s.camera);
    });
  }
  stopPath(): void { if (this.anim) { const a = this.anim; this.anim = null; a.stop(); } }
  private anim: { stop(): void } | null = null;
  private applyDiscrete(v: SavedView): void {
    if (v.building !== undefined) this.core._setWithin(v.building);      // first: from outside, the floor is framed by it
    if (v.floor !== undefined) this.setFloor(v.floor);
    if (v.cutaway !== undefined && this.core._ready && this.core._fullWalls === v.cutaway) this.core._setFullWalls(!v.cutaway);
    // a view that does not speak of the robots (saved before there was one) leaves them as they are; people are never
    // switched on by a view, only by the person who looks (#967)
    const on = this.core.layers();
    const keep = v.layers && [...v.layers.filter((l) => l !== 'people'), ...(['robots', 'people'] as const).filter((l) => on.includes(l))];
    if (keep) { const now = this.core.layers().join(), want = layerList(keep).join(); if (now !== want) this.core.setLayers(keep); }
  }
  // Runs f(0..1) over ms on animation frames; resolves at 1, or when stopped (replaced, disposed).
  private run(ms: number, f: (p: number) => void): Promise<void> {
    return new Promise((done) => {
      const raf = (globalThis as any).requestAnimationFrame ?? ((cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 16));
      const t0 = Date.now();
      let stopped = false;
      const me = { stop() { stopped = true; done(); } };
      this.anim = me;
      const tick = () => {
        if (stopped || this.gone) return;
        const p = Math.min(1, (Date.now() - t0) / ms);
        f(p);
        if (p >= 1) { if (this.anim === me) this.anim = null; done(); } else raf(tick);
      };
      raf(tick);
    });
  }
  on<K extends keyof ViewerEvents>(type: K, cb: (e: ViewerEvents[K]) => void): () => void {
    this.live();
    const m: Map<string, Set<(e: unknown) => void>> = this.core._events;
    if (!m.has(type)) m.set(type, new Set());
    m.get(type)!.add(cb as (e: unknown) => void);
    return () => { const s = m.get(type); if (s) { s.delete(cb as (e: unknown) => void); if (!s.size) m.delete(type); } };
  }
  invalidate(): void { this.live(); this.core._shadowDirty = true; this.core._invalidate(); }
  dispose(): void { if (this.gone) return; this.stopPath(); this.gone = true; this.core.dispose(); }
}

export function mount(el: HTMLElementLike, opts: MountOptions): HouseViewer {
  return new Viewer(el, opts as MountExt);
}

/** Not part of HouseViewer v1: what ha-home-studio's card needs to stay the viewer's host (docs section 6). */
export const ext = { HOST_NAMES, CORE_NAMES, internals, addWords, languageFromHass, setLanguage, PROFILES, season, hassPictures };

const mod: ViewerModule = { apiVersion, version, mount };
export default mod;
