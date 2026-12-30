// The whole power flow (#960): from the solar panels to the inverter and the fuse box, into and out of the battery, in from
// and out to the street, and to the consumers; the panels glow with what they make. And the electricity price now and
// ahead in its list (#963). What it shows is an EnergyPicture from the host: plain numbers. Without one the power flow is
// as it was (power-flow.ts). An unknown value has a "?" and no line. Which way the power goes is said by arrows and by
// words, never by colour alone. `core` is the viewer's HouseCore.
import * as THREE from 'three';
import type { EnergyPicture, PictureReading, PictureThing } from '../core/energy-picture.ts';
import type { PricePicture } from '../core/price-strip.ts';
import { esc } from './html.ts';
import { locale, num, t } from './i18n.ts';
import { flowMaker, tube } from './power-flow.ts';

const COLOUR = { solar: '#ffb020', battery: '#37d6a0', grid: '#ffd54f', cheap: '#7ddc6f', dear: '#ff7a59' };
/** A usual panel's peak for each square metre of it, W: 400 W on 1.134 x 1.722 m (core/solar-panels.ts). */
export const PEAK_PER_M2 = 400 / (1.134 * 1.722);
/** Below this a battery or the grid is at rest. */
const REST = 1;

export const watts = (w: number): string => (Math.abs(w) >= 1000 ? `${num(Math.abs(w) / 1000, 2)} kW` : `${num(Math.round(Math.abs(w)))} W`);
/** A reading in words: '?' when it is not known, with a clock when it is an old one. */
export const said = (r: PictureReading): string => (r.w === null ? '?' : (r.stale ? '◷ ' : '') + watts(r.w));

export interface Row { kind: 'solar' | 'battery' | 'grid' | 'used' | 'consumer' | 'other'; label: string; value: string; note?: string; entity?: string }
/** The list: what is made, stored or taken from the battery, bought or sold and used, each a positive number with its word. */
export function rowsOf(p: EnergyPicture): Row[] {
  const out: Row[] = [], one = (x: PictureThing) => (x.entities[0] ? { entity: x.entities[0] } : {});
  if (p.made) {
    out.push({ kind: 'solar', label: t('Made by the solar panels'), value: said(p.made) });
    if (p.solar.length > 1) for (const s of p.solar) out.push({ kind: 'solar', label: s.name, value: said(s), note: 'part', ...one(s) });
  }
  if (p.grid) {
    const w = p.grid.w;
    out.push({ kind: 'grid', label: w === null ? t('The grid') : w <= -REST ? t('Sold to the grid') : t('Bought from the grid'), value: said(p.grid), ...(p.grid.entities[0] ? { entity: p.grid.entities[0] } : {}) });
  }
  for (const b of p.battery) {
    const w = b.w, name = p.battery.length > 1 ? `${b.name}: ` : '';
    out.push({ kind: 'battery', label: name + (w === null ? t('Battery') : w >= REST ? t('Into the battery') : w <= -REST ? t('From the battery') : t('Battery at rest')),
      value: said(b) + (b.soc === undefined ? '' : ` · ${b.soc === null ? '?' : num(b.soc)} %`), ...one(b) });
  }
  out.push({ kind: 'used', label: t('Used in the home'), value: said(p.used) });
  for (const c of [...p.consumers].sort((a, b) => (b.w ?? -1) - (a.w ?? -1))) if (c.w === null || c.w >= 1) out.push({ kind: 'consumer', label: c.name, value: said(c), note: 'part', ...one(c) });
  if (p.consumers.length) out.push({ kind: 'other', label: t('Not measured on its own'), value: p.other.w !== null ? said(p.other) : p.other.atMost != null ? t('at most {power}', { power: watts(p.other.atMost) }) : '?', note: 'part' });
  return out;
}

// ---- the price (#963) -----------------------------------------------------------------------------

const clock = (ms: number, timeZone?: string, minutes = false) => new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', ...(minutes ? { minute: '2-digit' } : {}), hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).replace(/[^\d:.]/g, '');
/** '02–05', or '01:45–04:45' when it is not on the hour. */
export function hoursText(start: number, end: number, timeZone?: string): string {
  const parts = [clock(start, timeZone, true), clock(end, timeZone, true)], full = parts.every((x) => /\D00$/.test(x));
  return (full ? parts.map((x) => x.slice(0, 2)) : parts).join('–');
}
const money = (v: number, unit: string | null) => `${num(v, Math.abs(v) < 10 ? 2 : 1, 2)}${unit ? ' ' + unit : ''}`;
const LEVEL = { cheap: () => t('cheap now'), normal: () => t('normal price now'), dear: () => t('dear now') };
export function priceHtml(p: PricePicture): string {
  const level = p.level ? LEVEL[p.level]() : '';
  let out = `<div class="price"><i></i><span>${t('Price now')}${level ? ` <em>${esc(level)}</em>` : ''}</span><b>${p.now === null ? '?' : esc((p.stale ? '◷ ' : '') + money(p.now, p.unit))}</b></div>`;
  if (!p.cells?.length) return out;
  const known = p.cells.flatMap((c) => (c.price === null ? [] : [c.price])), low = Math.min(0, ...known), high = Math.max(...known), span = high - low || 1, c = p.cheapest;
  const best = c ? t('Cheapest {hours}', { hours: hoursText(c.start, c.end, p.timeZone) }) : '';
  const bars = p.cells.map((x, i) => {
    const hour = clock(x.start, p.timeZone), inBest = !!c && x.start < c.end && x.start + 3_600_000 > c.start;
    return `<span class="hour${i ? '' : ' now'}${inBest ? ' best' : ''}" data-band="${x.band ?? ''}" title="${esc(`${hoursText(x.start, x.start + 3_600_000, p.timeZone)}: ${x.price === null ? '?' : money(x.price, p.unit)}`)}"><u style="height:${x.price === null ? 0 : Math.round(12 + 88 * (x.price - low) / span)}%"></u>${hour && Number(hour) % 6 === 0 ? `<small>${esc(hour)}</small>` : ''}</span>`;
  }).join('');
  out += `<div class="price-strip" role="img" aria-label="${esc([t('The price for the coming {n} hours', { n: p.cells.length }), best].filter(Boolean).join('. '))}">${bars}</div>`;
  return out + (c ? `<div class="price best"><i></i><span>${esc(best)}</span><b>${esc(money(c.price, p.unit))}</b></div>` : '');
}

// ---- the lines, the panels and the tags --------------------------------------------------------------

interface Spot { floor: string; at: THREE.Vector3; node: THREE.Object3D }
interface Panels extends Spot { src: string; entity?: string; area: number; faces: THREE.Mesh[]; glow: THREE.Mesh[] }
interface Extra { [k: string]: any; from: Spot; to: Spot; off: number; roof?: boolean }

const CONE = () => { const g = new THREE.ConeGeometry(0.085, 0.26, 10); return g; };
const reduced = (): boolean => { try { return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

export class EnergyFlow {
  picture: EnergyPicture | null = null;
  private panels: Panels[] | null = null;
  private things: { spot: Spot; kind: string; ids: string[] }[] = [];
  private make: ((def: any, colour: string) => any) | null = null;
  private cone: THREE.ConeGeometry | null = null;
  private white: THREE.MeshBasicMaterial | null = null;
  private lines = new Map<string, Extra>();
  private tags = new Map<string, any>();
  private box: Spot | null = null;
  private key = '';

  constructor(private readonly core: any) {}

  /** Nothing moves: the reader's setting, and only where arrows say the direction. */
  get still(): boolean { return !!this.picture && reduced(); }

  set(p: EnergyPicture | null): void {
    this.picture = p;
    if (!this.core._ready) return;
    this.ready();
    if (!p) this.clear();
    this.core._applyPower();
    this.core._invalidate();
  }

  /** After the model is there: is there anything to show the picture in? The core's _power is made for it when the house
   *  has no fuse box of its own. */
  ready(): void {
    const core = this.core;
    if (!this.picture || this.panels) return;
    this.find();
    if (!core._power) {
      const group = new THREE.Group();
      group.visible = !!core._powerOn;
      core._scene.add(group);
      core._power = { g: null, flows: [], feed: null, group, total: 0, dirty: true, mk: flowMaker(group) };
      if (core._powerOn) core._setPower(true);
    }
    const g = core._power.g;
    if (g) this.box = { floor: g.floor, at: new THREE.Vector3(g.box[0], g.box[2], -g.box[1]), node: core._floors[g.floor].node };
    this.make = core._power.mk;
  }

  /** The panels on the roofs and the devices that may be the battery or the inverter, with where they are. */
  private find(): void {
    const core = this.core, seen = new Set<THREE.Object3D>();
    this.panels = [];
    core._model.updateWorldMatrix(true, true);
    const spot = (o: THREE.Object3D): Spot | null => {
      let f: THREE.Object3D | null = o;
      while (f && !f.userData.floor) f = f.parent;
      const box = new THREE.Box3().setFromObject(o);
      return f && core._floors[f.userData.floor] && !box.isEmpty() ? { floor: f.userData.floor, at: f.worldToLocal(box.getCenter(new THREE.Vector3())), node: o } : null;
    };
    core._model.traverse((o: THREE.Object3D) => {
      const u = o.userData;
      for (let p = o.parent; p; p = p.parent) if (seen.has(p)) return;
      if (u.part === 'solar' && u.src) {
        const at = spot(o);
        if (!at) return;
        seen.add(o);
        const faces: THREE.Mesh[] = [];
        o.traverse((m) => { if ((m as THREE.Mesh).isMesh && [(m as THREE.Mesh).material].flat().some((x) => /^solar[_ ]panel$/i.test(x.name))) faces.push(m as THREE.Mesh); });
        this.panels!.push({ ...at, src: u.src, entity: u.entity_id, faces, glow: [], area: faces.reduce((n, m) => n + areaOf(m.geometry), 0) });
      } else if (u.kind && (u.entity_id || u.soc || u.power)) {
        const at = spot(o);
        if (at) { seen.add(o); this.things.push({ spot: at, kind: String(u.kind), ids: [u.entity_id, u.soc, u.power, u.uid, u.id].filter((x) => typeof x === 'string') }); }
      }
    });
  }

  /** The groups a source of solar power is: the one it names, those bound to its sensors, else all that are left when it is
   *  the home's only one. */
  private groupsOf(s: EnergyPicture['solar'][number], only: boolean): Panels[] {
    const named = this.panels!.filter((g) => g.src === s.roof || (!!g.entity && s.entities.includes(g.entity)));
    return named.length || !only ? named : this.panels!.filter((g) => !g.entity);
  }
  private batteryOf(b: EnergyPicture['battery'][number], only: boolean): Spot | undefined {
    const ids = [b.device, ...b.entities].filter(Boolean) as string[];
    const own = this.things.find((x) => b.device && x.ids.some((id) => id === b.device || id.endsWith(`:${b.device}`))) ?? this.things.find((x) => x.ids.some((id) => ids.includes(id)));
    if (own) return own.spot;
    const drawn = this.things.filter((x) => x.kind === 'battery');            // the only one there is, of each
    return only && drawn.length === 1 ? drawn[0]!.spot : undefined;
  }

  private tag(key: string, cls: string, at: Spot, text: string): void {
    let g = this.tags.get(key);
    if (!g) {
      g = this.core._addTag(`pw ${cls}`, at.floor, at.at.clone());
      g.any = true;
      g.seen = () => this.seen(at.floor);
      this.tags.set(key, g);
    }
    this.used.add(key);
    this.core._setTag(g, text, true);
  }
  private used = new Set<string>();

  private line(key: string, colour: string, from: Spot, to: Spot, r: PictureReading, entity: string | undefined, back: boolean, off = 0, roof = false): void {
    let f = this.lines.get(key);
    if (!f) { f = Object.assign(this.make!({ sensor: entity }, colour), { from, to, off, roof }) as Extra; this.lines.set(key, f); }
    this.used.add(key);
    f.from = from; f.to = to; f.off = off;
    f.mesh.userData.entity_id = entity;
    this.state(f, r, back);
  }
  /** A flow's watts, direction and arrows. Unknown: no line at all. */
  private state(f: any, r: PictureReading, back: boolean): void {
    if (!f.arrows) {
      this.cone ??= CONE();
      this.white ??= new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
      f.arrows = new THREE.InstancedMesh(this.cone, this.white, 60);
      f.arrows.renderOrder = 12;
      f.arrows.frustumCulled = false;
      this.core._power.group.add(f.arrows);
    }
    f.arrows.on = true;
    f.w = r.w === null ? 0 : Math.abs(r.w);
    f.back = back;
    f.still = !!r.stale;
    f.mesh.material.opacity = r.stale ? 0.35 : 0.75;
  }

  /** Shown in this view? From outside the walls are no hindrance: the lines run through them. */
  private seen(floor: string): boolean { return this.core._floor === 'outdoor' || this.core._shows(floor); }

  /** In place of the plain power flow's own. False without a picture. */
  apply(): boolean {
    const p = this.picture, core = this.core, P = core._power;
    if (!p || !P || !this.make) return false;
    this.used.clear();
    const inverter = this.things.find((x) => x.kind === 'inverter')?.spot, groups = new Map<string, Panels[]>();
    p.solar.forEach((s) => groups.set(s.id, this.groupsOf(s, p.solar.length === 1)));
    const hub = this.box ?? inverter ?? null, end = inverter ?? hub;
    let n = 0;
    for (const s of p.solar) {
      const own = groups.get(s.id)!, area = own.reduce((a, g) => a + g.area, 0), peak = s.peak ?? area * PEAK_PER_M2;
      for (const g of own) this.glow(g, s.w === null || !(peak > 0) ? 0 : s.w / peak);
      const first = [...own].sort((a, b) => b.area - a.area)[0];
      if (!first) continue;
      this.tag(`solar ${s.id}`, 'solar', { ...first, at: first.at.clone().add(new THREE.Vector3(0, 0.3, 0)) }, `<b>${esc(said(s))}</b> ${esc(p.solar.length > 1 ? s.name : t('Solar panels'))}`);
      if (end) this.line(`solar ${s.id}`, COLOUR.solar, first, end, s, s.entities[0], false, n++ * 0.12, true);
    }
    for (const g of this.panels!) if (![...groups.values()].some((l) => l.includes(g))) this.glow(g, 0);
    if (p.made && inverter && this.box && n) this.line('inverter', COLOUR.solar, inverter, this.box, p.made, p.solar[0]?.entities[0], false, 0.06);
    p.battery.forEach((b, i) => {
      const at = this.batteryOf(b, p.battery.length === 1), to = hub === at ? null : hub;
      if (!at) return;
      const word = b.w === null ? t('Battery') : b.w >= REST ? t('Into the battery') : b.w <= -REST ? t('From the battery') : t('Battery at rest');
      this.tag(`battery ${b.id}`, 'battery', { ...at, at: at.at.clone().add(new THREE.Vector3(0, 0.6, 0)) }, `<b>${esc(said(b))}</b> ${esc(word)}${b.soc === undefined ? '' : ` <small>· ${b.soc === null ? '?' : num(b.soc)} %</small>`}`);
      if (to) this.line(`battery ${b.id}`, COLOUR.battery, at, to, b, b.entities[0], (b.w ?? 0) > 0, 0.09 + i * 0.12);
    });
    // the consumers with a place in the house: each by its own sensor
    const byId = new Map(p.consumers.flatMap((c) => c.entities.map((e) => [e, c] as const)));
    for (const f of P.flows) {
      const r = byId.get(f.def.sensor) ?? this.sensor(f.def.sensor);
      this.state(f, r, false);
      f.keepTag = r.w === null;
      core._setTag(f.tag, `<b>${esc(said(r))}</b> ${esc(f.def.label)}`, r.w === null || r.w >= 100);
    }
    const level = p.price?.level;
    if (P.feed) {
      const g = p.grid ?? { w: null, entities: [] as string[] };
      this.state(P.feed, g, (g.w ?? 0) < 0);
      P.feed.mesh.userData.entity_id = g.entities[0] ?? P.g.sensor;
      P.feed.mesh.material.color.set(level === 'cheap' ? COLOUR.cheap : level === 'dear' ? COLOUR.dear : COLOUR.grid);
      P.feed.keepTag = true;
      const word = g.w === null ? t('The grid') : g.w <= -REST ? t('Sold to the grid') : t('Bought from the grid');
      core._setTag(P.feed.tag, `<b>${esc(said(g))}</b> ${esc(word)}${level && level !== 'normal' ? ` <small>· ${esc(LEVEL[level]())}</small>` : ''}`, true);
      P.feed.tag.seen = () => this.seen(P.g.floor);
    }
    for (const [k, f] of this.lines) if (!this.used.has(k)) f.w = 0;
    for (const [k, g] of this.tags) if (!this.used.has(k)) g.show = false;
    P.extra = [...this.lines.values()];
    // built again when a line comes, goes or turns; power-flow.ts sees to it when one grows
    const key = [...P.flows, P.feed, ...P.extra].map((f) => (f && f.w >= 1 ? (f.back ? '-' : '+') : '0')).join('');
    if (key !== this.key) { this.key = key; P.dirty = true; }
    core._legend.innerHTML = this.legend(p);
    return true;
  }

  private legend(p: EnergyPicture): string {
    const flows: any[] = this.core._power.flows;
    const colour = (r: Row) => (r.kind === 'consumer' ? flows.find((f) => f.def.sensor === r.entity)?.color ?? '#9aa0a6' : r.kind === 'used' ? 'transparent' : r.kind === 'other' ? '#777' : COLOUR[r.kind]);
    const D = this.core._energy?.today, E = this.core._energy;                 // the card's own sums since midnight
    return rowsOf(p).map((r) => `<div class="${r.kind === 'used' ? 'tot' : ''}${r.note ?? ''}" data-row="${r.kind}"><i style="background:${colour(r)}"></i><span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`).join('')
      + (D?.hasGrid ? `<div class="eday"><i></i><span>${t('Today')}</span><b>${E.kwh(D.kwh)}${D.cost != null ? ' · ' + esc(E.money(D.cost)) : ''}</b></div>` : '')
      + (p.price ? priceHtml(p.price) : '');
  }

  /** A consumer the picture does not list, by its own sensor. */
  private sensor(id: string): PictureReading {
    const s = this.core._hass?.states[id], n = s && String(s.state).trim() !== '' ? Number(s.state) : NaN, k = ({ W: 1, kW: 1000, MW: 1e6 } as Record<string, number>)[s?.attributes?.unit_of_measurement ?? 'W'];
    return { w: Number.isFinite(n) && k !== undefined ? Math.max(0, n * k) : null };
  }

  /** The panels' own glow, 0 (dark) to 1: laid over them, so that the roof's materials stay as they are. */
  private glow(g: Panels, part: number): void {
    if (!g.glow.length) {
      if (!(part > 0)) return;
      g.glow = g.faces.map((m) => {
        const mat = new THREE.MeshBasicMaterial({ color: COLOUR.solar, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const over = new THREE.Mesh(m.geometry, mat);
        over.layers.mask = m.layers.mask;
        over.raycast = () => {};
        m.add(over);
        return over;
      });
    }
    for (const o of g.glow) {
      o.visible = !!this.core._powerOn && part > 0;
      (o.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.5 * Math.min(1, Math.max(0, part));
    }
  }
  /** The layer is switched on or off. */
  shown(on: boolean): void { if (!on) for (const g of this.panels ?? []) for (const o of g.glow) o.visible = false; }

  /** The lines of this file, after power-flow.ts has built its own. */
  build(): void {
    const core = this.core, P = core._power;
    if (!this.picture || !P?.extra) return;
    const world = (s: Spot) => core._floors[s.floor].node.localToWorld(s.at.clone()) as THREE.Vector3;
    for (const f of P.extra as Extra[]) {
      const k = f.to.floor, level = core._floors[k].z + core._floors[k].lift, from = world(f.from), to = world(f.to), o = f.off;
      const start = this.seen(f.from.floor), stop = this.seen(k);
      const y = f.roof ? level + 2.1 + o : (core._floors[f.from.floor].z + core._floors[f.from.floor].lift) + 0.25;
      if (f.roof) {
        // straight down from the panels, across under the ceiling, and down to the box; without the roof in view it comes from above
        const top = start ? from : new THREE.Vector3(from.x, y + 0.9, from.z);
        tube(f, [top, new THREE.Vector3(from.x, y, from.z), new THREE.Vector3(to.x + o, y, from.z), new THREE.Vector3(to.x + o, y, to.z), stop ? to : new THREE.Vector3(to.x + o, y - 1, to.z)], start || stop);
      } else {
        const last = stop ? to : new THREE.Vector3(to.x + o, y - 0.8, to.z);
        tube(f, [from, new THREE.Vector3(from.x + o, y, from.z), new THREE.Vector3(from.x + o, y, to.z + o), new THREE.Vector3(to.x + o, y, to.z + o), last], start);
      }
    }
    P.dirty = false;
  }

  /** Back to the plain power flow. */
  private clear(): void {
    const P = this.core._power;
    for (const [, g] of this.tags) g.show = false;
    this.shown(false);
    if (!P) return;
    for (const f of [...P.flows, ...(P.feed ? [P.feed] : []), ...this.lines.values()]) {
      if (f.arrows) { f.arrows.on = false; f.arrows.visible = false; }
      f.back = f.still = f.keepTag = false;
      f.mesh.material.opacity = 0.75;
    }
    for (const f of this.lines.values()) f.mesh.visible = f.dots.visible = false;
    if (P.feed) { P.feed.mesh.material.color.set(COLOUR.grid); P.feed.mesh.userData.entity_id = P.g.sensor; P.feed.tag.seen = undefined; }
    P.extra = undefined;
    P.dirty = true;
    this.key = '';
    if (!P.g) this.core._legend.innerHTML = '';
  }
}

/** The upper side's area of a group's panels, m². */
function areaOf(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position'), ix = g.index, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let sum = 0;
  for (let i = 0, n = ix ? ix.count : p.count; i + 2 < n; i += 3) {
    const [x, y, z] = [i, i + 1, i + 2].map((k) => (ix ? ix.getX(k) : k)) as [number, number, number];
    a.fromBufferAttribute(p, x); b.fromBufferAttribute(p, y).sub(a); c.fromBufferAttribute(p, z).sub(a);
    sum += b.cross(c).length() / 2;
  }
  return sum;
}
