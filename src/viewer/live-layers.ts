// Draws the live layers of #970: labels in rooms and on things, coloured floors, the alarm's frame and the legend. What
// they say is made by the layers' own pure files (live-picture.ts). Nothing here acts: labels take no taps, so what is
// behind them does. While no such layer is on nothing is made and nothing runs. Names come from Home Assistant, so every
// text is escaped.

import * as THREE from 'three';
import { airQuality } from './air-quality.ts';
import type { TwinLayer } from './contract.ts';
import { esc } from './html.ts';
import { num, t } from './i18n.ts';
import { TINT_LAYERS } from './layers.ts';
import { liveHouse, TONES, type LiveHouse, type LiveLayer, type LiveLayerId, type LivePicture, type LiveRow, type LiveTag, type Registry, type Tone, type Words } from './live-picture.ts';
import { b2t } from './maths.ts';
import { occupancy } from './occupancy.ts';
import { security } from './security.ts';
import { water } from './water.ts';

export const LIVE_LAYERS: Record<LiveLayerId, { name: string; layer: LiveLayer }> = {
  air_quality: { name: 'Air quality', layer: airQuality },
  security: { name: 'Security', layer: security },
  water: { name: 'Water', layer: water },
  occupancy: { name: 'Occupancy', layer: occupancy },
};
const IDS = Object.keys(LIVE_LAYERS) as LiveLayerId[];

const CSS = `
.label.hv-live { border-radius: 9px; padding: 3px 8px 4px; font: 500 12px/1.3 sans-serif; text-align: left; backdrop-filter: none; }
.hv-live b { font-weight: 700; } .hv-live div { font-weight: 600; }
.hv-wrap .label.hv-live small, .hv-live small { display: block; font-size: 11px; opacity: 1; font-weight: 400; }
.label.hv-live.bare { padding: 2px 7px; }
${Object.entries(TONES).map(([k, v]) => `.label.hv-live[data-tone=${k}] { background: ${v.color}; color: #fff; }\n.hv-live-legend i[data-tone=${k}] { background: ${v.color}; }`).join('\n')}
.hv-live-legend { position: absolute; right: 8px; bottom: 8px; z-index: 5; max-width: min(260px, calc(100% - 16px)); max-height: 45%; overflow: auto; padding: 8px 10px;
  border-radius: 10px; background: rgba(20,20,24,0.9); color: #fff; font: 12px/1.4 sans-serif; pointer-events: none; }
.hv-live-legend.docked { position: static; max-width: none; max-height: none; padding: 0; margin: 8px 0 4px; background: none; color: inherit; border-radius: 0; font-family: inherit; font-size: 12.5px; }
.hv-live-legend section + section { margin-top: 10px; }
.hv-live-legend h5 { margin: 0 0 3px; font-size: 1em; font-weight: 600; }
.hv-live-legend .line { display: flex; gap: 7px; align-items: baseline; padding: 1px 0; }
.hv-live-legend i { flex: none; width: 18px; height: 18px; border-radius: 5px; color: #fff; font: 700 11px/18px sans-serif; text-align: center; align-self: flex-start; }
.hv-live-legend p { margin: 3px 0 0; opacity: 0.85; overflow-wrap: anywhere; }`;

const STILL = 1;          // renderOrder of the floors' colour: over the floor, under the glow of motion

export class LiveLayers {
  private on = new Set<LiveLayerId>();
  private house: LiveHouse | null = null;
  private tags = new Map<string, any>();
  private tints = new Map<string, { floor: string; node: THREE.Object3D; mat: THREE.MeshBasicMaterial }>();
  private frames: { floor: string; node: THREE.Object3D; mat: THREE.Material }[] = [];
  private framed = '';
  private style: HTMLStyleElement | null = null;
  private box: HTMLElement | null = null;
  private written = '';

  constructor(private core: any) {}

  private get twinHouse(): LiveHouse { return (this.house ??= liveHouse(this.core._twin ?? {}, Object.keys(this.core._where ?? {}))); }
  private registry(hass: any): Registry { return { entities: hass?.entities ?? {}, devices: hass?.devices ?? {}, areas: hass?.areas ?? {} }; }
  /** Those of the layers this house has something for. */
  here(): TwinLayer[] {
    const hass = this.core._hass;
    if (!this.core._ready) return [];
    return IDS.filter((id) => LIVE_LAYERS[id].layer.has({ house: this.twinHouse, states: hass?.states ?? {}, registry: this.registry(hass) }));
  }
  /** Those that are on, of what this house has. */
  shown(): TwinLayer[] { return this.on.size ? this.here().filter((id) => this.on.has(id as LiveLayerId)) : []; }
  /** One is on: its ages are kept fresh. */
  get any(): boolean { return this.on.size > 0 && this.shown().length > 0; }

  /** One that colours floors is on. */
  get colours(): boolean { return TINT_LAYERS.some((l) => this.on.has(l as LiveLayerId)); }

  set(layers: readonly TwinLayer[]): void { this.on = new Set(IDS.filter((id) => layers.includes(id))); }
  drop(layers: readonly TwinLayer[]): void { for (const l of layers) this.on.delete(l as LiveLayerId); }

  /** The states as they are now. */
  apply(hass: any): void {
    if (this.on.size) this.core._emitLayers();            // a layer may come with the states: an area's sensor
    const core = this.core, on = hass && !core._seasonSim ? this.shown() as LiveLayerId[] : [];
    if (!on.length) { if (this.style) this.clear(); return; }
    const words: Words = { t, num: (v, dec = 0) => num(v, dec), ago: (iso) => core._ago(iso) };
    const input = { house: this.twinHouse, states: hass.states, registry: this.registry(hass), fresh: core._freshOpts(), words };
    const pictures = on.map((id) => [id, LIVE_LAYERS[id].layer.read(input)] as const);
    if (!this.style) { this.style = document.createElement('style'); this.style.textContent = CSS; core._wrap.appendChild(this.style); }
    this.label(pictures);
    this.colour(pictures.flatMap(([, p]) => p.tints));
    this.frameHouse(pictures.map(([, p]) => p.frame).find(Boolean));
    this.legend(pictures);
    core._invalidate();
  }

  private place(tag: LiveTag): { floor: string; pos: THREE.Vector3 } | null {
    const core = this.core;
    if (tag.room !== undefined) {
      const r = core._twin.rooms.find((x: any) => x.key === tag.room && x.floor === tag.floor);
      return r && core._floors[r.floor] ? { floor: r.floor, pos: b2t([r.center[0], r.center[1], r.center[2] + 1]) } : null;
    }
    const w = tag.entity ? core._where[tag.entity] : null;
    return w ? { floor: core._floors[w.floor] ? w.floor : core._base, pos: w.pos } : null;    // in the garden: with the lowest floor
  }

  private label(pictures: readonly (readonly [LiveLayerId, LivePicture])[]): void {
    const core = this.core, keep = new Set<string>();
    for (const [id, p] of pictures) for (const x of p.tags) {
      const key = `${id}/${x.key}`, at = this.place(x);
      if (!at || keep.has(key)) continue;
      keep.add(key);
      let tag = this.tags.get(key);
      if (!tag) {
        tag = core._addTag('hv-live', at.floor, at.pos.clone());
        tag.view = tag.over = true;                       // with its floor in every view, also while the energy layer is on
        tag.el.dataset.live = id;
        this.tags.set(key, tag);
      }
      tag.el.dataset.tone = x.tone;
      tag.el.classList.toggle('bare', !x.text && !x.small);
      core._setTag(tag, `<b>${x.sign ?? TONES[x.tone].sign} ${esc(x.title)}</b>${x.text ? `<div>${esc(x.text)}</div>` : ''}${x.small ? `<small>${esc(x.small)}</small>` : ''}`, true);
    }
    for (const [key, tag] of this.tags) if (!keep.has(key)) this.untag(key, tag);
  }
  private untag(key: string, tag: any): void {
    tag.el.remove();
    const i = this.core._tags.indexOf(tag);
    if (i >= 0) this.core._tags.splice(i, 1);
    this.tags.delete(key);
  }

  private colour(tints: LivePicture['tints']): void {
    const keep = new Set<string>();
    for (const x of tints) {
      const r = this.core._rooms[x.room], key = `${x.floor}/${x.room}`;
      if (!r || r.def?.floor !== x.floor) continue;
      keep.add(key);
      let own = this.tints.get(key);
      if (!own) {
        const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const node = r.node.clone(true) as THREE.Object3D;
        node.traverse((m: any) => { if (m.isMesh) { m.material = mat; m.renderOrder = STILL; m.raycast = () => {}; } m.userData = {}; });
        r.node.parent.add(node);
        this.tints.set(key, own = { floor: x.floor, node, mat });
      }
      own.mat.color.set(TONES[x.tone].color);
    }
    for (const [key, own] of this.tints) if (!keep.has(key)) { own.node.removeFromParent(); own.mat.dispose(); this.tints.delete(key); }   // (the shapes are the room's own)
  }

  private frameHouse(f: LivePicture['frame']): void {
    if (this.core._alarm) f = undefined;                  // the card draws its alarm itself
    const key = f ? `${f.tone}${f.dashed}` : '';
    if (key === this.framed) return;
    for (const x of this.frames) { x.node.traverse((m: any) => m.geometry?.dispose()); x.node.removeFromParent(); x.mat.dispose(); }
    this.frames = [];
    this.framed = key;
    if (!f) return;
    for (const [floor, walls] of Object.entries(this.core._twin.walls ?? {}) as [string, any[]][]) {
      const own = this.core._floors[floor], clad = new Set(walls.filter((w) => w.skin).map((w) => w.src));
      const lines = walls.filter((w) => w.outer && w.rect && (w.skin || !clad.has(w.src))).map((w) => frameLine(w, own?.z ?? 0));
      if (!own || !lines.length) continue;
      const mat = new THREE.MeshBasicMaterial({ color: TONES[f.tone].color, transparent: true, opacity: 0.9, toneMapped: false, fog: false }), node = new THREE.Group();
      for (const l of lines) for (const [a, b] of cuts(l.length, f.dashed)) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry((b - a), 0.14, l.depth), mat), mid = (a + b) / 2 - l.length / 2;
        bar.position.copy(b2t([l.at[0] + Math.cos(l.turn) * mid, l.at[1] + Math.sin(l.turn) * mid, l.z + 0.07]));
        bar.rotation.y = l.turn;
        bar.raycast = () => {};
        node.add(bar);
      }
      (own.kids ?? own.node).add(node);
      this.frames.push({ floor, node, mat });
    }
  }

  private legend(pictures: readonly (readonly [LiveLayerId, LivePicture])[]): void {
    const line = (r: LiveRow) => `<div class="line"><i data-tone="${r.tone}" aria-hidden="true">${r.sign ?? TONES[r.tone].sign}</i><span>${esc(r.text)}${r.small ? ` <small>${esc(r.small)}</small>` : ''}</span></div>`;
    const html = pictures.map(([id, p]) => `<section data-live="${id}"><h5>${esc(t(LIVE_LAYERS[id].name))}</h5>${p.legend.map(line).join('')}${p.notes.map((n) => `<p>${esc(n)}</p>`).join('')}</section>`).join('');
    if (html === this.written) return;
    this.written = html;
    if (!this.box) {
      const host = this.core._opts.liveBox as HTMLElement | undefined;
      this.box = document.createElement('div');
      this.box.className = host ? 'hv-live-legend docked' : 'hv-live-legend';
      (host ?? this.core._wrap).appendChild(this.box);
    }
    this.box.innerHTML = html;
  }

  /** Before each picture: the coloured floors and the frame show with their floor; a floor's colour not from outside. */
  frame(): void {
    if (!this.tints.size && !this.frames.length) return;
    const core = this.core, first = core._game && core._game.cam === 'first';
    for (const x of this.tints.values()) x.node.visible = !first && core._floor !== 'outdoor' && core._shows(x.floor);
    for (const x of this.frames) x.node.visible = !first && (core._floor === 'outdoor' || core._shows(x.floor));
  }

  /** Remove everything the layers made. */
  clear(): void {
    for (const [key, tag] of this.tags) this.untag(key, tag);
    this.colour([]);
    this.frameHouse(undefined);
    this.style?.remove(); this.box?.remove();
    this.style = this.box = null;
    this.written = '';
  }
}

/** The line of an outer wall that the frame follows, a little outside it on both sides: its middle, turn, length and depth. */
export function frameLine(w: { rect: number[]; line?: number[][] | number[]; z?: number; thickness?: number }, z: number): { at: [number, number]; turn: number; length: number; depth: number; z: number } {
  const p = Array.isArray(w.line) ? w.line.flat().map(Number) : [];
  if (p.length >= 4 && p.slice(0, 4).every(Number.isFinite)) {      // at an angle
    const [x0, y0, x1, y1] = p as [number, number, number, number];
    return { at: [(x0 + x1) / 2, (y0 + y1) / 2], turn: Math.atan2(y1 - y0, x1 - x0), length: Math.hypot(x1 - x0, y1 - y0) + 0.16, depth: (w.thickness ?? p[4] ?? 0.2) + 0.16, z: w.z ?? z };
  }
  const [x0, y0, x1, y1] = w.rect as [number, number, number, number], along = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  return { at: [(x0 + x1) / 2, (y0 + y1) / 2], turn: along ? 0 : Math.PI / 2, length: Math.abs(along ? x1 - x0 : y1 - y0) + 0.16, depth: Math.abs(along ? y1 - y0 : x1 - x0) + 0.16, z: w.z ?? z };
}
/** The whole length, or dashes of 60 cm with 40 cm between. */
export function cuts(length: number, dashed: boolean): [number, number][] {
  if (!dashed || length <= 0.6) return [[0, length]];
  const n = Math.max(1, Math.round((length + 0.4) / 1)), on = length / (n - 0.4) * 0.6, step = length / (n - 0.4);
  return Array.from({ length: n }, (_, i): [number, number] => [i * step, i * step + on]);
}
