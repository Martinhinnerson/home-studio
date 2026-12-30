// The viewer core's host (#78). The core (core.ts) is the card's renderer, moved; the names it does not own
// (HOST_NAMES: the card's DOM, panels, config and a few hooks) read and write through to a host object.
// ha-home-studio's card is its own host (MountOptions extension `host`, see docs/viewer-contract.md section 6);
// every other host (Home Studio, tests) gets a BareHost: a wrapper element with the label layer, the
// config made from MountOptions, and inert stand-ins for the card's panels and buttons.

import * as THREE from 'three';
import type { MountOptions } from './contract.ts';

type Obj = Record<string, any>;

/** Define accessors on `target` for `names`, reading and writing `source`'s (methods bound to it). */
export function forwardNames(target: Obj, source: Obj, names: readonly string[]): void {
  for (const n of names) {
    Object.defineProperty(target, n, {
      configurable: true, enumerable: false,
      get: () => { const v = source[n]; return typeof v === 'function' ? v.bind(source) : v; },
      set: (v) => { source[n] = v; },
    });
  }
}

const TEX_KEYS = ['map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap', 'lightMap', 'metalnessMap',
  'normalMap', 'roughnessMap', 'specularMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap',
  'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap',
  'specularIntensityMap', 'specularColorMap', 'gradientMap', 'matcap'];

function disposeMaterial(m: Obj, seen: Set<unknown>): void {
  if (!m || seen.has(m)) return;
  seen.add(m);
  for (const k of TEX_KEYS) disposeTexture(m[k], seen);
  const u = m.uniforms as Obj | undefined;           // shader materials (sky, clouds, rain, glow)
  if (u) for (const v of Object.values(u)) { const x = v && (v as Obj).value; if (x && x.isTexture) disposeTexture(x, seen); else if (Array.isArray(x)) for (const y of x) disposeTexture(y, seen); }
  m.dispose?.();
}

function disposeTexture(t: Obj | null | undefined, seen: Set<unknown>): void {
  if (!t || !t.isTexture || seen.has(t)) return;
  seen.add(t);
  t.dispose();
}

/** Dispose of everything an object tree holds on the GPU: geometries, materials, textures, shadow maps. */
export function disposeTree(root: Obj | null | undefined, seen: Set<unknown> = new Set()): void {
  if (!root || !root.traverse || seen.has(root)) return;
  root.traverse((o: Obj) => {
    if (seen.has(o)) return;
    seen.add(o);
    if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) disposeMaterial(m, seen);
    if (o.isLight && o.shadow && o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; }
    if (o.isLight && o.dispose) o.dispose();
  });
}

/** What the core keeps outside the scene (detached weather, figures, materials kept for later): two levels deep. */
export function disposeAny(v: unknown, seen: Set<unknown>, depth: number): void {
  if (!v || typeof v !== 'object' || seen.has(v) || depth > 2) return;
  const o = v as Obj;
  if (o instanceof THREE.Object3D) return disposeTree(o, seen);
  if (o instanceof THREE.BufferGeometry) { seen.add(o); o.dispose(); return; }
  if (o instanceof THREE.Material) return disposeMaterial(o, seen);
  if (o instanceof THREE.Texture) return disposeTexture(o, seen);
  if (o instanceof THREE.WebGLRenderTarget) { seen.add(o); o.dispose(); return; }
  if (o instanceof THREE.WebGLRenderer || o instanceof Node || o instanceof THREE.Camera) return;
  seen.add(o);
  if (Array.isArray(o)) { for (const x of o) disposeAny(x, seen, depth + 1); return; }
  if (o instanceof Map) { for (const x of o.values()) disposeAny(x, seen, depth + 1); return; }
  if (Object.getPrototypeOf(o) === Object.prototype) for (const x of Object.values(o)) disposeAny(x, seen, depth + 1);
}

// the card's label and wrapper rules (home-studio-card.js _buildDom), for hosts without the card's DOM
const CSS = `
.hv-wrap { position: relative; width: 100%; height: 100%; min-height: 160px; touch-action: none; overflow: hidden; }
.hv-wrap canvas { display: block; width: 100%; height: 100%; outline: none; }
.hv-wrap .labels { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.hv-wrap .label { position: absolute; transform: translate(-50%, -100%); padding: 3px 8px; border-radius: 999px;
  background: rgba(20,20,24,0.62); color: #fff; font: 600 12px/1.25 sans-serif; white-space: nowrap; backdrop-filter: blur(4px); }
.hv-wrap .label small { font-weight: 400; opacity: 0.75; }
.hv-wrap .label.car { background: rgba(30,60,90,0.7); } .hv-wrap .label.car b { color: #ffb74d; }
.hv-wrap .label.htag { background: rgba(20,20,24,0.7); } .hv-wrap .label.htag b { color: #ffb74d; }
.hv-wrap .label.htag.hmusic b { color: #7fc4ff; } .hv-wrap .label.htag.halert { background: rgba(170,30,30,0.85); }
.hv-wrap .label.htag.hmusic { max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
.hv-wrap .label.htag.hmusic img.hart { width: 18px; height: 18px; border-radius: 3px; object-fit: cover; vertical-align: middle; margin: -2px 5px 0 -2px; }
.hv-wrap .label.bat { background: rgba(185,115,10,0.9); font-weight: 500; }
.hv-wrap .label.pw { background: rgba(10,14,20,0.78); font-weight: 500; transform: translate(-50%, -130%); }
.hv-wrap .label.pw b { font-weight: 700; } .hv-wrap .label.pw.grid { background: rgba(250,200,60,0.9); color: #222; }
.hv-wrap .label.pw small { opacity: 0.75; font-weight: 400; }
.hv-wrap .label.act { display: none; }
.hv-wrap .label.tunk { background: rgba(60,60,66,0.78); color: #ddd; } .hv-wrap .label.tstale { background: rgba(70,60,40,0.78); }
.hv-wrap .label.avail { background: rgba(110,40,40,0.88); font-weight: 500; }
.hv-wrap .label.avail[data-freshness=stale] { background: rgba(110,85,30,0.88); }
.hv-wrap .label.avail[data-freshness=unknown] { background: rgba(70,70,78,0.88); }`;

/** The config the card's code reads, from MountOptions (the card's defaults, setConfig). */
export function bareConfig(opts: MountOptions): Obj {
  const f = opts.features ?? {}, d = f.decorations ?? {};
  return {
    model: opts.model?.glbUrl, twin: opts.model?.twinUrl,
    quality: opts.quality ?? 'auto', explicitGraphics: opts.quality !== undefined, persons: [], weather: f.weather === false ? false : 'auto', battery_threshold: 15,
    floor: opts.camera?.floor, info: false, compass: false, language: opts.language,
    ...(f.seasons === false && { seasons: false }),
    ...(f.surroundings === false && { surroundings: false }),
    ...(f.traffic === false && { traffic: false }),
    ...(f.neighbours === false && { neighbours: false }),
    ...(f.building && { building: f.building }),
    ...(opts.map && { map: opts.map }),
    ...(f.ao === false && { ao: false }),
    ...(f.cutaway === false && { smart_walls: false }),
    ...(f.temperatures === true && { temperatures: true }),
    advent_stars: !!d.advent_stars, advent_candles: !!d.advent_candles, wreath: !!d.wreath, eave_lights: d.eave_lights ?? false,
  };
}

/** The host for every viewer but the card's: a wrapper in `el`, nothing else round the view. */
export class BareHost {
  [k: string]: any;
  readonly _elementRequests = true;
  /** A tap never changes what the house shows by itself (the card's doors swing on a tap; here only an allowed action does). */
  readonly _noLocalTaps = true;
  constructor(readonly el: HTMLElement, opts: MountOptions) {
    const doc = el.ownerDocument;
    const wrap = (this._wrap = doc.createElement('div'));
    wrap.className = 'hv-wrap';
    const style = doc.createElement('style');
    style.textContent = CSS;
    wrap.appendChild(style);
    const labels = (this._labelLayer = doc.createElement('div'));
    labels.className = 'labels';
    wrap.appendChild(labels);
    el.appendChild(wrap);
    this._config = bareConfig(opts);
    const div = () => doc.createElement('div');       // detached: the card's chips and buttons, never shown here
    this._msg = div(); this._msg.dataset.loading = '1';
    this._people = div(); this._wxChip = div(); this._legend = (opts.energyBox as unknown as HTMLElement) ?? div(); this._tLegend = div();
    this._gameEl = div(); this._useBtn = div(); this._lockBtn = div(); this._smartBtn = div(); this._powerBtn = div(); this._gameBtn = div();
    this._xrail = div(); this._xthumb = div(); this._xstops = [];
    this._buttons = [];
    this._compassEl = null;
  }
  get isConnected(): boolean { return this.el.isConnected && this._wrap.isConnected; }
  _hassBase(): null { return null; }
  async _posterStart(): Promise<boolean> { return false; }
  _persons(): string[] { return []; }
  _roomTap(): boolean { return false; }
  _edits(): Promise<void> { return Promise.resolve(); }
  _stepExplode(): boolean { return false; }
  _fallback(): void { this._msg.textContent = 'This browser cannot show 3D (WebGL is off)'; }
  _saveOverlays(): void {}
  _alarmHook(): void {}
  _editShow(): void {}
  _exampleHint(): void {}
  _fillExplodeRail(): void {}
  _loadAttention(): void {}
  _loadDevices(): void {}
  _loadEnergy(): void {}
  _pinChip(): void {}
  _setSim(): void {}
  _toast(): void {}
  _floorButtons(): void {}
  _afterReady(): void {}
  _afterStates(): void {}
  _detach(): void { this._wrap.remove(); }
}
