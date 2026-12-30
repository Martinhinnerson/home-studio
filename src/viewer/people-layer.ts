// People in the 3D view (#967): a soft dot on the floor where a radar sees somebody, with a tail that fades in 1.5 s, the
// radar's zones as outlines that light while somebody is in them, and a badge in the middle of the room that a followed
// phone, watch or tag is in. From twin.json `people` (sensor names, zones and rooms) and the states of this moment alone.
//
// Where somebody is lives here, in memory, while it is drawn: it is not in an event, a file, a log or a saved view, and a
// playback or a simulated season shows nobody. What is missing, wrong or old shows nobody either. A house without such
// sensors, or with the layer off, gets no timer, no frame and no object from this file.

import * as THREE from 'three';
import { stampOf, TARGET_STALE_MS, targetFrom, zoneCorners, zoneOn, type TargetState, type TwinRadar } from '../core/radar.ts';
import { roomNamed, WHERE_STALE_MS, type PlaceRoom, type TwinPeople } from '../core/whereabouts.ts';
import type { P2 } from '../core/spec.ts';
import type { TwinLayer } from './contract.ts';
import { frameOfFloor, toSite } from './frames.ts';
import { esc } from './html.ts';
import { lessMotion } from './lamp-light.ts';
import { DEFAULT_LAYERS } from './layers.ts';

const COLOR = 0xd6336c, HALO = 0.34, CORE = 0.15, LIFT = 0.05;
export const TAIL_MS = 1500;
const TAIL = 7, GLIDE_MS = 700;
/** A longer way than this between two readings was not walked: another target took the number. */
const FAR = 2;

const CSS = `
.label.hv-who { display: flex; flex-wrap: wrap; justify-content: center; gap: 2px 8px; background: rgba(122,20,58,0.92); color: #fff; padding: 3px 10px 3px 4px; white-space: nowrap; max-width: 240px; box-sizing: border-box; }
.hv-who span { display: inline-flex; align-items: center; gap: 5px; }
.hv-who i { flex: none; width: 20px; height: 20px; border-radius: 50%; background: #fff; color: #7a143a; display: grid; place-items: center; font: 700 11px/1 sans-serif; }`;

/** Is the layer on at the start? A guest's or shared view shows nobody unless its own settings name the layer. */
export function peopleAtStart(guest: boolean, asked: readonly TwinLayer[], named: boolean): boolean {
  return asked.includes('people') && (named || (!guest && DEFAULT_LAYERS.includes('people')));
}

interface Dot { group: THREE.Group; mats: THREE.MeshBasicMaterial[]; tail: THREE.Mesh[]; floor: string; at: P2; from: P2; to: P2; begun: number; way: { p: P2; t: number }[] }
interface Zone { mesh: THREE.Mesh; fill: THREE.MeshBasicMaterial; line: THREE.MeshBasicMaterial; floor: string; on: boolean }

export class PeopleLayer {
  on = true;
  private dots = new Map<string, Dot>();
  private zones = new Map<string, Zone>();
  private badges = new Map<string, any>();
  private heard = new Map<string, { sign: string; at: number }>();
  private style: HTMLStyleElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disc: THREE.CircleGeometry | null = null;

  constructor(private readonly core: any) {}

  private get twin(): TwinPeople | null { const p = this.core._twin?.people; return p && typeof p === 'object' ? p : null; }
  private get radars(): TwinRadar[] { return Array.isArray(this.twin?.radars) ? this.twin.radars : []; }
  /** Whether the house has any such sensor: the layer is listed only then. */
  get any(): boolean { return this.radars.length > 0 || !!this.twin?.who?.length; }

  show(on: boolean): void { this.on = on; this.apply(); }

  /** Only what is so now, or the made-up states of a simulation. */
  private get now(): boolean {
    const c = this.core;
    return !!c._hass && (c._status === 'live' || c._status === 'simulated') && !c._replay?.ready && !c._seasonSim && !c._sim;
  }

  /** The states changed, or the layer was switched. */
  apply(): void {
    const core = this.core;
    if (!core._ready || !core._scene) return;
    if (!this.any || !this.on || !this.now) { if (this.style) this.clear(); return; }
    if (!this.style) { this.style = document.createElement('style'); this.style.textContent = CSS; core._wrap.appendChild(this.style); }
    clearTimeout(this.timer);
    this.timer = undefined;
    const states = core._hass.states as Record<string, TargetState | undefined>, clock = core._now().getTime(), t = performance.now();
    let next = Infinity;                                   // when the first of what is shown gets old
    const fresh = (key: string, list: (TargetState | undefined)[], limit: number): boolean => {
      const stamps = list.map(stampOf), stamp = Math.max(...stamps.map((s) => s ?? -Infinity)), sign = list.map((s, i) => `${s?.state}@${stamps[i]}`).join();
      const had = this.heard.get(key), at = had ? (had.sign === sign ? had.at : t) : -Infinity;      // heard while we listened: right also when the clocks differ
      this.heard.set(key, { sign, at });
      const left = Math.max(at + limit - t, Math.abs(clock - stamp) <= limit ? limit - Math.max(0, clock - stamp) : -Infinity);
      if (left <= 0) return false;
      next = Math.min(next, left);
      return true;
    };

    const seen = new Set<string>(), lit = new Set<string>();
    this.radars.forEach((r, i) => {
      if (!core._floors[r.floor]) return;
      const frame = frameOfFloor(core._twin, r.floor);
      (r.targets ?? []).forEach(([ex, ey], k) => {
        const p = targetFrom(r, states[ex], states[ey]), key = `${i}:${k}`;
        if (!p || !fresh(key, [states[ex], states[ey]], TARGET_STALE_MS)) return;
        seen.add(key);
        this.move(key, r.floor, toSite(frame, p), t);
      });
      (r.zones ?? []).forEach((z, k) => {
        const key = `${i}:${k}`, s = z.entity ? states[z.entity] : undefined;
        lit.add(key);
        this.zone(key, r.floor, zoneCorners(r, z.rect).map((p) => toSite(frame, p)), !!s && zoneOn(s.state));
      });
    });
    for (const [key, d] of this.dots) if (!seen.has(key)) { this.drop(d); this.dots.delete(key); }
    for (const [key, z] of this.zones) if (!lit.has(key)) { this.dropZone(z); this.zones.delete(key); }
    this.badge(states, fresh);
    if (next < Infinity) this.timer = setTimeout(() => { if (!core._disposed) this.apply(); }, Math.min(next + 50, 2 ** 31 - 1));
    core._invalidate();
  }

  // ---- dots ----------------------------------------------------------------------------------------------------------
  private flat(radius: number, color: number, opacity: number, order: number, y = 0): THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial> {
    this.disc ??= new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2) as THREE.CircleGeometry;
    const m = new THREE.Mesh(this.disc, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, fog: false }));
    m.scale.setScalar(radius);
    m.position.y = y;
    m.renderOrder = order;
    m.raycast = () => {};                                  // never tapped: what is under it is
    return m;
  }

  private move(key: string, floor: string, p: P2, t: number): void {
    let d = this.dots.get(key);
    if (!d) {
      const group = new THREE.Group(), tail = Array.from({ length: TAIL }, () => { const m = this.flat(CORE, COLOR, 0, 40); m.visible = false; return m; });
      const parts = [this.flat(HALO, COLOR, 0.18, 41), this.flat(HALO * 0.7, COLOR, 0.25, 42), this.flat(CORE * 1.25, 0xffffff, 0.95, 43), this.flat(CORE, COLOR, 1, 44)];
      group.name = 'person';
      group.add(...parts);
      this.core._scene.add(group, ...tail);
      this.dots.set(key, d = { group, tail, mats: [...parts, ...tail].map((m) => m.material), floor, at: p, from: p, to: p, begun: t - GLIDE_MS, way: [] });
      return;
    }
    const far = Math.hypot(p[0] - d.to[0], p[1] - d.to[1]);
    if (far < 0.005) return;
    if (far > FAR || lessMotion()) { d.at = d.from = p; d.begun = t - GLIDE_MS; d.way = []; }
    else { d.from = d.at; d.begun = t; }
    d.to = p;
  }

  // ---- zones ---------------------------------------------------------------------------------------------------------
  private zone(key: string, floor: string, corners: P2[], on: boolean): void {
    let z = this.zones.get(key);
    if (!z) {
      const mid: P2 = [(corners[0]![0] + corners[2]![0]) / 2, (corners[0]![1] + corners[2]![1]) / 2];
      // the outline as a band of 5 cm inside the edge, then the middle
      const inner = corners.map((c): P2 => { const dx = mid[0] - c[0], dy = mid[1] - c[1], l = Math.hypot(dx, dy), k = Math.min(0.5, 0.07 / l); return [c[0] + dx * k, c[1] + dy * k]; });
      const pos = [...corners, ...inner].flatMap(([x, y]) => [x, 0, -y]), geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const band = [0, 1, 2, 3].flatMap((i) => { const j = (i + 1) % 4; return [i, j, i + 4, i + 4, j, j + 4]; });
      geo.setIndex([...band, 4, 5, 6, 4, 6, 7]);
      geo.addGroup(0, band.length, 0);
      geo.addGroup(band.length, 6, 1);
      const mat = () => new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
      const line = mat(), fill = mat(), mesh = new THREE.Mesh(geo, [line, fill]);
      mesh.renderOrder = 6;
      mesh.raycast = () => {};
      mesh.name = 'person zone';
      this.core._scene.add(mesh);
      this.zones.set(key, z = { mesh, line, fill, floor, on });
    }
    z.on = on;
    z.line.opacity = on ? 1 : 0.55;
    z.fill.opacity = on ? 0.32 : 0.05;
  }

  // ---- badges --------------------------------------------------------------------------------------------------------
  private badge(states: Record<string, TargetState | undefined>, fresh: (key: string, list: (TargetState | undefined)[], limit: number) => boolean): void {
    const core = this.core, rooms = this.twin!.rooms ?? [], here = new Map<PlaceRoom, string[]>();
    for (const w of this.twin!.who ?? []) {
      const s = states[w.where], who = w.entity ? states[w.entity] : undefined;
      if (who && !['home', 'unknown', 'unavailable'].includes(String(who.state))) continue;      // out: what the phone last said does not count
      const room = s && roomNamed(s.state, rooms, core._hass.areas);
      if (!room || !core._floors[room.floor] || !fresh(w.where, [s], WHERE_STALE_MS)) continue;
      here.set(room, [...(here.get(room) ?? []), nameOf(w.entity ?? w.where, who ?? s)]);
    }
    const keep = new Set([...here.keys()].map((r) => `${r.floor}/${r.key}`));
    for (const [k, tag] of this.badges) if (!keep.has(k)) { this.untag(tag); this.badges.delete(k); }
    for (const [r, names] of here) {
      const k = `${r.floor}/${r.key}`, [x, y] = toSite(frameOfFloor(core._twin, r.floor), r.at);
      let tag = this.badges.get(k);
      if (!tag) {
        tag = core._addTag('hv-who', r.floor, new THREE.Vector3(x, core._floors[r.floor].z + 0.9, -y));
        tag.view = true;
        this.badges.set(k, tag);
      }
      core._setTag(tag, names.map((n) => `<span><i>${esc([...n][0]?.toUpperCase() ?? '')}</i>${esc(n)}</span>`).join(''), true);
    }
  }
  private untag(tag: any): void { tag.el.remove(); const i = this.core._tags.indexOf(tag); if (i >= 0) this.core._tags.splice(i, 1); }

  /** Before each frame: true while a dot moves or its tail fades (the viewer's slow frames, 12 a second, are enough). */
  frame(): boolean {
    if (!this.dots.size && !this.zones.size) return false;
    const core = this.core, cam = core._camera, first = core._game?.cam === 'first', still = !!core._poster || lessMotion(), t = performance.now(), h = core._wrap.clientHeight || 1;
    const seen = (floor: string) => core._shows(floor) && core._floor !== 'outdoor' && !first, up = (floor: string) => core._floors[floor].z + core._floors[floor].node.position.y;
    for (const z of this.zones.values()) { z.mesh.visible = seen(z.floor); z.mesh.position.y = up(z.floor) + 0.035; }
    let moving = false;
    const v = new THREE.Vector3();
    for (const d of this.dots.values()) {
      const u = still ? 1 : Math.min(1, (t - d.begun) / GLIDE_MS), was = d.at;
      d.at = u >= 1 ? d.to : [d.from[0] + (d.to[0] - d.from[0]) * u, d.from[1] + (d.to[1] - d.from[1]) * u];
      if (still) d.way = [];
      else if (was[0] !== d.at[0] || was[1] !== d.at[1]) d.way.push({ p: was, t });
      while (d.way.length && t - d.way[0]!.t > TAIL_MS) d.way.shift();
      if (u < 1 || d.way.length) moving = true;
      const on = seen(d.floor), y = up(d.floor) + LIFT;
      d.group.visible = on;
      d.group.position.set(d.at[0], y, -d.at[1]);
      // never too small to see on a phone
      const px = (cam.isOrthographicCamera ? 1 : Math.max(0.1, -v.copy(d.group.position).applyMatrix4(cam.matrixWorldInverse).z)) * 2 / (cam.projectionMatrix.elements[5] * h);
      const size = Math.max(1, 7 * px / CORE);
      d.group.scale.setScalar(size);
      // a chair or a bed over the feet does not hide somebody; in the whole house its walls and floors do
      for (const m of d.mats) if (m.depthTest !== (core._floor === 'all')) { m.depthTest = core._floor === 'all'; m.needsUpdate = true; }
      d.tail.forEach((m, i) => {
        const back = ((i + 1) / (TAIL + 1)) * TAIL_MS, w = d.way.findLast((x) => t - x.t >= back - TAIL_MS / TAIL && t - x.t <= back);
        m.visible = on && !!w;
        if (!w) return;
        const left = 1 - (t - w.t) / TAIL_MS;
        m.position.set(w.p[0], y - 0.005, -w.p[1]);
        m.scale.setScalar(CORE * size * (0.45 + 0.5 * left));
        m.material instanceof THREE.MeshBasicMaterial && (m.material.opacity = 0.5 * left);
      });
    }
    return moving && !still;
  }

  private drop(d: Dot): void { for (const m of [d.group, ...d.tail]) m.removeFromParent(); for (const m of d.mats) m.dispose(); }
  private dropZone(z: Zone): void { z.mesh.removeFromParent(); z.mesh.geometry.dispose(); z.line.dispose(); z.fill.dispose(); }

  /** What is drawn, counted; never where (tests and hosts read it). */
  get state(): { dots: number; zones: number; lit: number; badges: number; waiting: boolean } {
    return { dots: this.dots.size, zones: this.zones.size, lit: [...this.zones.values()].filter((z) => z.on).length, badges: this.badges.size, waiting: this.timer !== undefined };
  }

  /** Everything away, and with it all that was known of where anybody is. */
  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const d of this.dots.values()) this.drop(d);
    for (const z of this.zones.values()) this.dropZone(z);
    for (const tag of this.badges.values()) this.untag(tag);
    this.dots.clear(); this.zones.clear(); this.badges.clear(); this.heard.clear();
    this.disc?.dispose();
    this.disc = null;
    this.style?.remove();
    this.style = null;
    this.core._invalidate();
  }
}

/** What somebody is called: the person's own name, or the tag's without "area" at its end. */
function nameOf(entity: string, s: TargetState | undefined): string {
  const said = s?.attributes?.friendly_name, own = typeof said === 'string' ? said.trim() : '';
  const name = own || entity.slice(entity.indexOf('.') + 1).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return name.replace(/\s+(area|room|område|rum)$/i, '') || name;
}
