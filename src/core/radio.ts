// Wi-Fi, Zigbee and Thread coverage estimated through walls (#589): the radio side of the coverage planner
// (core/coverage.ts does what sensors and cameras see). Pure.
//
// Model: log-distance path loss per band (free space to 1 m, then exponent n, default 2.2) plus a loss for every
// wall, window, door and floor slab the straight line crosses. The line is split where it passes a floor slab;
// each part counts the walls of the floor it runs through, at the height it crosses them (so a window counts as
// glass only between its sill and head). Wall loss comes from the wall's own `radio:`, else its layers or
// construction (the heat-loss keys, #591), its façade or material words, else inner/outer defaults.
// Output: per floor a grid of the best level (dBm), per room the best/worst/mean and weak share, and for Zigbee
// and Thread the mesh: each router's hop path to the coordinator or border router and each end device's parent.
import { lenRaw } from './display-units.ts';
import { doorTransom, lookupStyle } from '../geom/opening-styles.ts';
import { sideLightSpans } from '../geom/plan-walls.ts';
import type { Floor, House, Item, Opening, P2, Wall } from './spec.ts';
import { inQuad, inRoom, wallPieces } from './coverage.ts';
import {
  ATTENUATION, BANDS, FREQ_MHZ, RADIO_DEFAULTS, bandOf, classOfWord, isMesh, scaled, strength,
  type Attenuation, type Band, type DeviceRadio, type RadioMaterial, type RadioSettings, type Role, type Tech,
} from './radio-spec.ts';
import { passesOver } from './wall-top.ts';

export type TechFilter = Tech | 'wifi';
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** One radio of one device. */
export interface RadioNode {
  id: string; name?: string; entity?: string; floor: string; tech: Tech; role: Role;
  at: P2; z: number;               // z: metres above the house's zero
  tx: number;                      // dBm
  power?: 'mains' | 'battery';
  assumed: string[];               // which of role, power, tx, height were defaults
}

/** A wall's or slab's figures and where they came from. */
export interface Loss { cls: string; db: Attenuation; assumed: boolean; from: string }

// --- the walls and slabs ----------------------------------------------------------------------

function materialFigures(m: RadioMaterial, table: Record<string, Attenuation>): Attenuation | undefined {
  if (typeof m === 'string') return table[m];
  if (num(m)) return scaled(m);
  const base = num(m.wifi24) ? scaled(m.wifi24) : num(m.wifi5) ? scaled(m.wifi5 / 1.5) : scaled((m.wifi6e ?? 0) / 1.75);
  return { ...base, ...m };
}
const thick = (a: Attenuation, t: number | undefined): Attenuation => {
  if (!a.ref || !t) return a;
  const k = Math.min(2, Math.max(0.5, t / a.ref));
  return { wifi24: round1(a.wifi24 * k), wifi5: round1(a.wifi5 * k), wifi6e: round1(a.wifi6e * k), ref: a.ref };
};
const wallThickness = (w: Wall) => w.line?.[2] ?? w.thickness ?? Math.min(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]);

/** The strongest class among a list of layers, scaled by that layer's thickness. */
function fromLayers(layers: { name?: string; material?: string; thickness?: number }[], table: Record<string, Attenuation>): { cls: string; db: Attenuation } | undefined {
  let best: { cls: string; db: Attenuation } | undefined;
  for (const l of layers) {
    // a layer's material defaults to concrete in a build-up: trust its name first when it says something
    const cls = classOfWord(l.name) ?? classOfWord(l.material);
    if (!cls || !table[cls]) continue;
    const db = thick(table[cls], l.thickness);
    if (!best || strength(db) > strength(best.db)) best = { cls, db };
  }
  return best;
}

/** What one wall costs a signal crossing it, per band. */
export function wallLoss(w: Wall, house: Pick<House, 'heat' | 'radio'>): Loss {
  const table = { ...ATTENUATION, ...(house.radio?.materials ?? {}) };
  if (w.radio !== undefined) {
    const db = materialFigures(w.radio, table);
    if (db) return { cls: typeof w.radio === 'string' ? w.radio : 'given', db: thick(db, typeof w.radio === 'string' ? wallThickness(w) : undefined), assumed: false, from: 'radio' };
  }
  const cons = house.heat?.constructions ?? {};
  const layers = w.thermal?.layers ?? (w.thermal?.construction ? cons[w.thermal.construction]?.layers : undefined) ?? cons[w.outer ? 'outer_wall' : 'inner_wall']?.layers;
  if (layers?.length) {
    const hit = fromLayers(layers, table);
    if (hit) return { ...hit, assumed: false, from: 'layers' };
  }
  for (const [word, from] of [[w.thermal?.construction, 'construction'], [w.outer ? w.facade : undefined, 'facade'], [w.material, 'material']] as const) {
    const cls = classOfWord(word);
    if (cls && table[cls]) return { cls, db: thick(table[cls], wallThickness(w)), assumed: false, from };
  }
  const cls = w.outer ? 'exterior' : 'drywall';
  return { cls, db: table[cls], assumed: true, from: 'default' };
}

/** What a floor's slab (between it and the floor below) costs a signal crossing it. */
export function slabLoss(f: Floor, house: Pick<House, 'radio'>): Loss {
  const table = { ...ATTENUATION, ...(house.radio?.materials ?? {}) };
  if (f.radio !== undefined) {
    const db = materialFigures(f.radio, table);
    if (db) return { cls: typeof f.radio === 'string' ? f.radio : 'given', db, assumed: false, from: 'radio' };
  }
  if (f.buildup?.length) {
    const hit = fromLayers(f.buildup, table);
    const total = f.buildup.reduce((a, l) => a + (l.thickness ?? 0), 0);
    if (hit && (hit.cls === 'concrete' || hit.cls === 'stone' || hit.cls === 'brick' || hit.cls === 'aerated_concrete')) {
      return { cls: 'concrete_floor', db: thick(table.concrete_floor, total), assumed: false, from: 'buildup' };
    }
    if (hit && hit.cls === 'metal') return { ...hit, assumed: false, from: 'buildup' };
    return { cls: 'timber_floor', db: table.timber_floor, assumed: false, from: 'buildup' };
  }
  return { cls: 'timber_floor', db: table.timber_floor, assumed: true, from: 'default' };
}

// --- one straight path ------------------------------------------------------------------------

interface WallLine { a: P2; b: P2; len: number; w: Wall; loss: Loss; along: (t: number) => number }
interface FloorGeo { floor: Floor; lines: WallLine[]; slab: Loss; building: string }

function wallLine(w: Wall, house: House): WallLine {
  const loss = wallLoss(w, house);
  if (w.angle != null && w.origin && w.length != null) {
    const r = w.angle * Math.PI / 180, a = w.origin, b: P2 = [a[0] + Math.cos(r) * w.length, a[1] + Math.sin(r) * w.length];
    const k = w.arc ? w.arc.length / (w.length || 1) : 1;   // a curved wall: openings are along its arc; the chord stands in
    return { a, b, len: w.length, w, loss, along: t => t * w.length! * k };
  }
  const [x0, y0, x1, y1] = w.rect;
  const a: P2 = w.line ? w.line[0] : w.horiz ? [x0, (y0 + y1) / 2] : [(x0 + x1) / 2, y0];
  const b: P2 = w.line ? w.line[1] : w.horiz ? [x1, (y0 + y1) / 2] : [(x0 + x1) / 2, y1];
  // straight walls: openings are along x (east-west) or y (north-south), in plan coordinates
  return { a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]), w, loss, along: t => w.horiz ? a[0] + (b[0] - a[0]) * t : a[1] + (b[1] - a[1]) * t };
}

/** Where the segment p..q crosses a..b: [t along p..q, s along a..b], or undefined. */
function hit(p: P2, q: P2, a: P2, b: P2): [number, number] | undefined {
  const d1x = q[0] - p[0], d1y = q[1] - p[1], d2x = b[0] - a[0], d2y = b[1] - a[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-12) return undefined;
  const t = ((a[0] - p[0]) * d2y - (a[1] - p[1]) * d2x) / den;
  const s = ((a[0] - p[0]) * d1y - (a[1] - p[1]) * d1x) / den;
  return t > 1e-6 && t < 1 - 1e-6 && s >= -1e-6 && s <= 1 + 1e-6 ? [t, s] : undefined;
}

export interface Crossing { what: string; cls: string; db: number }
export interface PathLoss { dbm: number; distance: number; loss: number; walls: number; slabs: number; crossings: Crossing[] }

export class RadioModel {
  readonly floors = new Map<string, FloorGeo>();
  readonly stacks = new Map<string, FloorGeo[]>();       // by building, lowest first
  readonly exponent: number;
  readonly settings: RadioSettings;
  constructor(readonly house: House) {
    this.settings = house.radio ?? {};
    this.exponent = this.settings.exponent ?? RADIO_DEFAULTS.exponent;
    for (const f of house.floors) {
      if (!f.walls.length && !f.rooms.length) continue;   // a roof storey with nothing to cross
      const g: FloorGeo = { floor: f, lines: f.walls.map(w => wallLine(w, house)), slab: slabLoss(f, house), building: f.building ?? '' };
      this.floors.set(f.id, g);
      (this.stacks.get(g.building) ?? this.stacks.set(g.building, []).get(g.building)!).push(g);
    }
    for (const s of this.stacks.values()) s.sort((a, b) => a.floor.z - b.floor.z);
  }

  /** In the glass beside a door's leaf (#883), under its transom: as a window, not as the door (#912). */
  private sideLight(op: Opening, u: number, z: number, head: number): boolean {
    if (!op.side_lights || !sideLightSpans(op).some(([a, b]) => u >= a && u <= b)) return false;
    const tr = doorTransom(op.style ? lookupStyle(op.style, this.house.openingStyles) : undefined, head);
    return !tr || z <= head - tr.height - tr.bar;
  }

  /** The walls of one floor crossed by p..q, the path's height going from zp to zq along it. */
  private wallsOn(g: FloorGeo, p: P2, q: P2, zp: number, zq: number, band: Band, out: Crossing[]): number {
    let sum = 0;
    for (const l of g.lines) {
      const h = hit(p, q, l.a, l.b);
      if (!h) continue;
      const u = l.along(h[1]), zLocal = zp + (zq - zp) * h[0] - g.floor.z;
      if (passesOver(l.w, zLocal)) continue;                 // over a low wall (#888)
      const op = l.w.ops.find(o => u >= o.a - 1e-6 && u <= o.b + 1e-6);
      let cls = l.loss.cls, db = l.loss.db[band], what = l.w.src;
      if (op) {
        const sill = op.kind === 'window' ? op.sill ?? g.floor.sill : 0, head = op.head ?? (op.kind === 'window' ? g.floor.head : g.floor.door_height);
        if (zLocal >= sill - 1e-6 && zLocal <= head + 1e-6) {
          cls = op.kind === 'window' || this.sideLight(op, u, zLocal, head) ? 'glass' : op.kind === 'door' ? 'door' : 'open';
          const table = { ...ATTENUATION, ...(this.settings.materials ?? {}) };
          db = table[cls][band]; what = `${l.w.src} ${op.kind}`;
        }
      }
      sum += db;
      if (db > 0) out.push({ what, cls, db });
    }
    return sum;
  }

  /** The level at q of a signal sent from p at tx dBm. pf/qf: the floors they are on ('site': outdoors). */
  path(p: { at: P2; z: number; floor: string }, q: { at: P2; z: number; floor: string }, band: Band, tx: number): PathLoss {
    const d = Math.max(0.1, Math.hypot(q.at[0] - p.at[0], q.at[1] - p.at[1], q.z - p.z));
    const fspl1 = 20 * Math.log10(FREQ_MHZ[band]) - 27.55;   // free-space loss at 1 m
    const pl = d <= 1 ? fspl1 + 20 * Math.log10(d) : fspl1 + 10 * this.exponent * Math.log10(d);
    const crossings: Crossing[] = [];
    let extra = 0, slabs = 0;
    const gp = this.floors.get(p.floor), gq = this.floors.get(q.floor);
    if (gp && gq && gp.building === gq.building) {
      // split the line at every slab of this building between the two heights
      const stack = this.stacks.get(gp.building)!;
      const lo = Math.min(p.z, q.z), hi = Math.max(p.z, q.z);
      const cuts: number[] = [0];
      for (const g of stack) if (g.floor.z > lo + 1e-6 && g.floor.z < hi - 1e-6) {
        cuts.push((g.floor.z - p.z) / (q.z - p.z));
        extra += g.slab.db[band]; slabs++;
        crossings.push({ what: `${g.floor.id} slab`, cls: g.slab.cls, db: g.slab.db[band] });
      }
      cuts.push(1); cuts.sort((a, b) => a - b);
      const at = (t: number): P2 => [p.at[0] + (q.at[0] - p.at[0]) * t, p.at[1] + (q.at[1] - p.at[1]) * t];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const t0 = cuts[i], t1 = cuts[i + 1], zm = p.z + (q.z - p.z) * (t0 + t1) / 2;
        // the floor whose storey holds the middle of this part: the highest one starting below it
        const g = [...stack].reverse().find(s => s.floor.z <= zm + 1e-6) ?? stack[0];
        extra += this.wallsOn(g, at(t0), at(t1), p.z + (q.z - p.z) * t0, p.z + (q.z - p.z) * t1, band, crossings);
      }
    } else {
      // different buildings, or outdoors: each end's own floor walls along the whole line, no slabs
      for (const g of new Set([gp, gq])) if (g) extra += this.wallsOn(g, p.at, q.at, p.z, q.z, band, crossings);
    }
    const loss = pl + extra;
    return { dbm: round1(tx - loss), distance: round2(d), loss: round1(loss), walls: crossings.filter(c => !c.what.endsWith(' slab')).length, slabs, crossings };
  }
}

// --- the radios -------------------------------------------------------------------------------

const AP_KINDS = ['access_point', 'router'];
const BATTERY_DOMAINS = ['binary_sensor', 'sensor', 'button', 'event', 'device_tracker'];

/** The radios a device has: its `radio:` entries, or by its kind (an access point, a Zigbee coordinator, a Thread border router). */
export function deviceRadios(it: Item): DeviceRadio[] {
  if (it.radio != null) return (Array.isArray(it.radio) ? it.radio : [it.radio]) as DeviceRadio[];
  const k = String(it.kind ?? '');
  if (AP_KINDS.includes(k)) return [{ tech: 'wifi24', role: 'ap' }, { tech: 'wifi5', role: 'ap' }];
  if (k === 'coordinator') return [{ tech: 'zigbee', role: 'coordinator' }];
  if (k === 'border_router') return [{ tech: 'thread', role: 'border_router' }];
  return [];
}

export function radioNodes(house: House): { nodes: RadioNode[]; skipped: string[] } {
  const nodes: RadioNode[] = [], skipped: string[] = [];
  const tx = { ...RADIO_DEFAULTS.tx, ...(house.radio?.tx ?? {}) };
  const ground = house.floors.find(f => !f.building) ?? house.floors[0];
  const lists: [Item[], string, number][] = house.floors.map(f => [f.devices, f.id, f.z] as [Item[], string, number]);
  lists.push([house.site.outdoor ?? [], 'site', ground?.z ?? 0]);
  for (const [items, floor, base] of lists) for (const it of items) {
    const held = floor === 'site' && typeof it.level === 'string' && !num(it.z) ? house.floors.find(f => f.id === it.level) : undefined, z0 = held?.z ?? base;   // on the floor it names (#925)
    const radios = deviceRadios(it);
    if (!radios.length) continue;
    if (!Array.isArray(it.at) || it.at.length < 2 || !it.at.slice(0, 2).every(Number.isFinite)) { skipped.push(`${it.uid}: no at [x, y], cannot place its radio`); continue; }
    for (const r of radios) {
      const assumed: string[] = [];
      let role = r.role, power = r.power;
      if (!role) {
        if (!isMesh(r.tech)) role = 'client';
        else {
          if (!power) { const dom = String(it.entity ?? '').split('.')[0]; power = BATTERY_DOMAINS.includes(dom) ? 'battery' : 'mains'; assumed.push('power'); }
          role = power === 'battery' ? 'end_device' : 'router';
        }
        assumed.push('role');
      }
      const isRoot = role === 'ap' || role === 'coordinator' || role === 'border_router';
      const h = num(it.z) ? it.z : (assumed.push('height'), isRoot && role === 'ap' ? RADIO_DEFAULTS.apHeight : RADIO_DEFAULTS.deviceHeight);
      if (!num(r.tx_dbm)) assumed.push('tx');
      nodes.push({
        id: radios.length > 1 ? `${it.uid}#${r.tech}` : it.uid, ...(it.name ? { name: String(it.name) } : {}), ...(it.entity ? { entity: String(it.entity) } : {}),
        floor, tech: r.tech, role, at: [it.at[0], it.at[1]], z: round2(z0 + h), tx: num(r.tx_dbm) ? r.tx_dbm : tx[r.tech], ...(power ? { power } : {}), assumed,
      });
    }
  }
  return { nodes, skipped };
}

// --- the report -------------------------------------------------------------------------------

export interface RoomSignal { room: string; name: string; cells: number; best: number; worst: number; mean: number; weakPct: number; source: string | null }
export interface WeakSpot { at: P2; dbm: number; room: string }
export interface FloorSignal {
  floor: string; cell: number; rooms: RoomSignal[]; weakSpots: WeakSpot[]; weakCells: number; cellsTotal: number;
  grid?: { at: P2; dbm: number; source: string | null }[];   // every cell (option `full`: the heat map, the editor overlay)
}
export interface MeshNode {
  id: string; name?: string; role: Role; floor: string;
  parent: string | null; parentDbm: number | null;       // the link to the parent (an end device's best parent)
  hops: number | null; path: string[];                   // from it to the coordinator / border router
  weakest: number | null;                                // the weakest link on that path
  ok: boolean; note?: string;
}
export interface MeshReport { tech: 'zigbee' | 'thread'; root: string[]; nodes: MeshNode[]; problems: string[] }
export interface ClientSignal { id: string; name?: string; floor: string; dbm: number | null; from: string | null; ok: boolean }
export interface TechReport { tech: Tech; weak: number; sources: RadioNode[]; floors: FloorSignal[]; clients?: ClientSignal[]; mesh?: MeshReport }
export interface RadioReport { techs: TechReport[]; nodes: RadioNode[]; walls: { src: string; cls: string; assumed: boolean; db: Attenuation }[]; skipped: string[]; assumptions: string[] }

export interface RadioOptions { tech?: TechFilter; floor?: string; cell?: number; full?: boolean; weak?: number }

const WEAK_SPOT_CAP = 20;
export const isSource = (n: RadioNode) => n.role === 'ap' || n.role === 'coordinator' || n.role === 'border_router' || n.role === 'router';

function weakFor(t: Tech, s: RadioSettings, given?: number): number {
  if (num(given)) return given;
  const w = s.weak ?? {};
  return w[t] ?? (isMesh(t) ? w.mesh : w.wifi) ?? RADIO_DEFAULTS.weak[t];
}

function floorCells(f: Floor, cell: number): { room: Floor['rooms'][number]; cells: P2[] }[] {
  const pieces = f.walls.flatMap(wallPieces);
  return f.rooms.map(room => {
    const xs = room.points?.length ? room.points.map(p => p[0]) : room.rects.flatMap(r => [r[0], r[2]]);
    const ys = room.points?.length ? room.points.map(p => p[1]) : room.rects.flatMap(r => [r[1], r[3]]);
    const cells: P2[] = [];
    for (let i = Math.floor(Math.min(...xs) / cell); i * cell < Math.max(...xs); i++) for (let j = Math.floor(Math.min(...ys) / cell); j * cell < Math.max(...ys); j++) {
      const c: P2 = [(i + 0.5) * cell, (j + 0.5) * cell];
      if (inRoom(c, room) && !pieces.some(p => inQuad(c, p.quad, 0))) cells.push(c);
    }
    return { room, cells };
  });
}

/** A mesh's routes: routers by fewest hops to a root (ties: the strongest weakest link); end devices to their strongest usable parent. */
export function meshRoutes(model: RadioModel, nodes: RadioNode[], tech: 'zigbee' | 'thread', weak: number, offset = 0): MeshReport {
  const mine = nodes.filter(n => n.tech === tech);
  const roots = mine.filter(n => n.role === 'coordinator' || n.role === 'border_router');
  const routers = mine.filter(n => n.role === 'router' || roots.includes(n));
  const ends = mine.filter(n => n.role === 'end_device');
  const problems: string[] = [];
  if (!roots.length) problems.push(`no ${tech === 'zigbee' ? 'Zigbee coordinator' : 'Thread border router'}: nothing can join (kind: ${tech === 'zigbee' ? 'coordinator' : 'border_router'}, or radio: {tech: ${tech}, role: ${tech === 'zigbee' ? 'coordinator' : 'border_router'}})`);
  if (tech === 'zigbee' && roots.length > 1) problems.push(`${roots.length} Zigbee coordinators: each is its own network; routes go to the nearest`);
  // a link's level: the weaker of its two directions
  const lv = (a: RadioNode, b: RadioNode) => round1(model.path(a, b, 'wifi24', Math.min(a.tx, b.tx)).dbm + offset);
  const state = new Map<string, { hops: number; parent: RadioNode | null; dbm: number | null; weakest: number }>();
  for (const r of roots) state.set(r.id, { hops: 0, parent: null, dbm: null, weakest: Infinity });
  let frontier = roots;
  for (let hop = 1; frontier.length; hop++) {
    const next: RadioNode[] = [];
    for (const r of routers) {
      if (state.has(r.id) && state.get(r.id)!.hops < hop) continue;
      for (const p of frontier) {
        const l = lv(p, r);
        if (l < weak) continue;
        const wst = Math.min(state.get(p.id)!.weakest, l), cur = state.get(r.id);
        if (!cur) { state.set(r.id, { hops: hop, parent: p, dbm: l, weakest: wst }); next.push(r); }
        else if (cur.hops === hop && wst > cur.weakest) state.set(r.id, { hops: hop, parent: p, dbm: l, weakest: wst });
      }
    }
    frontier = next;
  }
  const pathOf = (id: string): string[] => { const out = [id]; let s = state.get(id); while (s?.parent) { out.push(s.parent.id); s = state.get(s.parent.id); } return out; };
  const out: MeshNode[] = [];
  for (const r of routers) {
    const s = state.get(r.id), base = { id: r.id, ...(r.name ? { name: r.name } : {}), role: r.role, floor: r.floor };
    if (s) out.push({ ...base, parent: s.parent?.id ?? null, parentDbm: s.dbm, hops: s.hops, path: pathOf(r.id), weakest: s.weakest === Infinity ? null : s.weakest, ok: true });
    else {
      const best = routers.filter(o => o !== r).map(o => ({ o, l: lv(o, r) })).sort((a, b) => b.l - a.l)[0];
      out.push({ ...base, parent: null, parentDbm: best?.l ?? null, hops: null, path: [r.id], weakest: null, ok: false,
        note: roots.length ? `no route above ${weak} dBm${best ? ` (best neighbour ${best.o.id} at ${best.l} dBm)` : ''}` : 'no root' });
    }
  }
  for (const e of ends) {
    const base = { id: e.id, ...(e.name ? { name: e.name } : {}), role: e.role, floor: e.floor };
    const cands = routers.map(o => ({ o, l: lv(o, e) })).sort((a, b) => b.l - a.l);
    const usable = cands.find(c => c.l >= weak && state.has(c.o.id));
    if (usable) {
      const s = state.get(usable.o.id)!;
      out.push({ ...base, parent: usable.o.id, parentDbm: usable.l, hops: s.hops + 1, path: [e.id, ...pathOf(usable.o.id)], weakest: Math.min(s.weakest, usable.l), ok: true });
    } else {
      const best = cands[0];
      out.push({ ...base, parent: null, parentDbm: best?.l ?? null, hops: null, path: [e.id], weakest: null, ok: false,
        note: best ? `no parent above ${weak} dBm (best ${best.o.id} at ${best.l} dBm${state.has(best.o.id) ? '' : ', itself without a route'})` : 'no router or coordinator to join' });
    }
  }
  for (const n of out) if (!n.ok) problems.push(`${n.id} (${n.role.replace('_', ' ')}): ${n.note}`);
  return { tech, root: roots.map(r => r.id), nodes: out, problems };
}

export function radioCoverage(house: House, opts: RadioOptions = {}): RadioReport {
  const model = new RadioModel(house);
  const s = model.settings;
  const { nodes, skipped } = radioNodes(house);
  const table = { ...ATTENUATION, ...(s.materials ?? {}) };
  for (const f of house.floors) {
    if (typeof f.radio === 'string' && !table[f.radio]) skipped.push(`floor ${f.id}: radio class '${f.radio}' is not in the table or radio.materials; its slab uses the default`);
    for (const w of f.walls) if (typeof w.radio === 'string' && !table[w.radio]) skipped.push(`${w.src}: radio class '${w.radio}' is not in the table or radio.materials; ignored`);
  }
  const cell = opts.cell ?? 0.5, height = s.height ?? RADIO_DEFAULTS.height;
  const present = [...new Set(nodes.map(n => n.tech))];
  const techs = (opts.tech === 'wifi' ? BANDS.filter(b => present.includes(b)) : opts.tech ? [opts.tech] : present) as Tech[];
  const floors = house.floors.filter(f => model.floors.has(f.id) && (!opts.floor || f.id === opts.floor) && f.rooms.length);
  const out: TechReport[] = [];
  for (const tech of techs) {
    const weak = weakFor(tech, s, opts.weak), offset = s.offset?.[tech] ?? 0, band = bandOf(tech);
    const sources = nodes.filter(n => n.tech === tech && isSource(n));
    const fl: FloorSignal[] = [];
    for (const f of floors) {
      const rooms: RoomSignal[] = [], spots: WeakSpot[] = [], grid: FloorSignal['grid'] = [];
      let weakCells = 0, total = 0;
      for (const { room, cells } of floorCells(f, cell)) {
        if (!cells.length) continue;
        let best = -Infinity, worst = Infinity, sum = 0, nWeak = 0, bestSrc: string | null = null;
        const srcCount = new Map<string, number>();
        for (const c of cells) {
          let v = -Infinity, src: string | null = null;
          for (const n of sources) {
            const l = model.path(n, { at: c, z: f.z + height, floor: f.id }, band, n.tx).dbm + offset;
            if (l > v) { v = l; src = n.id; }
          }
          if (!sources.length) v = RADIO_DEFAULTS.floor - 30;
          v = round1(Math.max(v, -130));
          if (src) srcCount.set(src, (srcCount.get(src) ?? 0) + 1);
          if (v > best) best = v;
          if (v < worst) worst = v;
          sum += v;
          if (v < weak) { nWeak++; spots.push({ at: [round2(c[0]), round2(c[1])], dbm: v, room: room.key }); }
          if (opts.full) grid.push({ at: c, dbm: v, source: src });
        }
        bestSrc = [...srcCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        weakCells += nWeak; total += cells.length;
        rooms.push({ room: room.key, name: room.name, cells: cells.length, best, worst, mean: round1(sum / cells.length), weakPct: Math.round(1000 * nWeak / cells.length) / 10, source: bestSrc });
      }
      spots.sort((a, b) => a.dbm - b.dbm);
      fl.push({ floor: f.id, cell, rooms, weakSpots: spots.slice(0, WEAK_SPOT_CAP), weakCells, cellsTotal: total, ...(opts.full ? { grid } : {}) });
    }
    const rep: TechReport = { tech, weak, sources, floors: fl };
    if (isMesh(tech)) rep.mesh = meshRoutes(model, nodes, tech as 'zigbee' | 'thread', weak, offset);
    else {
      // Wi-Fi clients: the level from the best access point where they stand
      rep.clients = nodes.filter(n => n.tech === tech && n.role === 'client').map(c => {
        const best = sources.map(a => ({ a, dbm: round1(model.path(a, c, band, a.tx).dbm + offset) })).sort((x, y) => y.dbm - x.dbm)[0];
        return { id: c.id, ...(c.name ? { name: c.name } : {}), floor: c.floor, dbm: best?.dbm ?? null, from: best?.a.id ?? null, ok: !!best && best.dbm >= weak };
      });
    }
    out.push(rep);
  }
  const walls = [...model.floors.values()].flatMap(g => g.lines.map(l => ({ src: l.w.src, cls: l.loss.cls, assumed: l.loss.assumed, db: l.loss.db })));
  const nAssumed = walls.filter(w => w.assumed).length;
  const assumptions = [
    `an estimate: log-distance path loss (free space to ${lenRaw(1)}, then exponent ${model.exponent}) plus a loss per wall, window, door and floor slab on the straight line; no reflections, furniture or people`,
    `cells of ${lenRaw(cell)} in every room, sampled ${lenRaw(height)} above the floor; the best source wins`,
    'wall loss from the wall\'s own radio:, else its layers or construction (the heat-loss keys), its façade or material, else 7 dB at 2.4 GHz for an outer wall and 3 dB for an inner one' + (nAssumed ? ` (${nAssumed} of ${walls.length} walls by default)` : ''),
    'doors count as closed wooden doors (the glass beside one as a window), open passages as nothing, windows as plain glass between sill and head; slabs as a timber floor unless the build-up has concrete',
    'Zigbee and Thread are 2.4 GHz; a mesh link is the weaker of its two directions; mains devices route and battery ones are end devices unless role: says otherwise (power guessed from the entity: sensors are battery)',
    `defaults: Wi-Fi ${RADIO_DEFAULTS.tx.wifi24} dBm, Zigbee/Thread ${RADIO_DEFAULTS.tx.zigbee} dBm; weak under ${RADIO_DEFAULTS.weak.wifi24} dBm (Wi-Fi) and ${RADIO_DEFAULTS.weak.zigbee} dBm (mesh); an access point hangs ${lenRaw(RADIO_DEFAULTS.apHeight)} up, other radios ${lenRaw(RADIO_DEFAULTS.deviceHeight)}, unless z: is given`,
    'buildings apart and the garden: each end\'s own floor walls, no slabs',
  ];
  return { techs: out, nodes, walls, skipped, assumptions };
}

// --- model against measurements ----------------------------------------------------------------

/** One device's reported signal, as exported from Home Assistant (ZHA/Z2M rssi, lqi; Wi-Fi rssi). */
export interface MeasuredSample { device: string; tech?: Tech; rssi?: number; lqi?: number }
export interface Comparison {
  rows: { device: string; node: string | null; tech: Tech | null; model: number | null; measured: number | null; from: 'rssi' | 'lqi' | null; diff: number | null; walls: number | null; residual: number | null; note?: string }[];
  suggestions: { tech: Tech; offset: number; samples: number; perWall?: number; text: string }[];
  unmatched: string[];
}

/** A rough RSSI from an LQI (0-255), when only LQI is reported: chip makers map it differently. */
export const lqiToDbm = (lqi: number) => round1(-95 + Math.max(0, Math.min(255, lqi)) * 55 / 255);

/** Read a measurements file: a list of {device|entity|id|name, rssi?, lqi?, tech?}, {devices: [...]}, or a map by device. */
export function measuredOf(data: unknown): MeasuredSample[] {
  const obj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
  let list: unknown[] = [];
  if (Array.isArray(data)) list = data;
  else if (obj(data) && Array.isArray(data.devices)) list = data.devices;
  else if (obj(data)) list = Object.entries(data).map(([k, v]) => (obj(v) ? { device: k, ...v } : { device: k, rssi: v }));
  const out: MeasuredSample[] = [];
  for (const e of list) {
    if (!obj(e)) continue;
    const attrs = obj(e.attributes) ? e.attributes : {};
    const device = e.device ?? e.entity ?? e.entity_id ?? e.id ?? e.name ?? e.ieee;
    const rssi = num(e.rssi) ? e.rssi : num(attrs.rssi) ? attrs.rssi : undefined, lqi = num(e.lqi) ? e.lqi : num(attrs.lqi) ? attrs.lqi : undefined;
    if (typeof device !== 'string' || (rssi === undefined && lqi === undefined)) continue;
    out.push({ device, ...(typeof e.tech === 'string' ? { tech: e.tech as Tech } : {}), ...(rssi !== undefined ? { rssi } : {}), ...(lqi !== undefined ? { lqi } : {}) });
  }
  return out;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Model against measured, per device, with a suggested correction per technology. Pure: no Home Assistant. */
export function compareMeasured(house: House, report: RadioReport, samples: MeasuredSample[]): Comparison {
  const model = new RadioModel(house);
  const s = model.settings;
  const nodes = report.nodes;
  const find = (dev: string, tech?: Tech): RadioNode | undefined => {
    const d = dev.toLowerCase();
    const hits = nodes.filter(n => [n.id, n.id.split('#')[0], n.entity, n.name].some(v => v?.toLowerCase() === d));
    return hits.find(n => !tech || n.tech === tech) ?? hits[0];
  };
  const rows: Comparison['rows'] = [], unmatched: string[] = [];
  for (const m of samples) {
    const n = find(m.device, m.tech);
    const measured = num(m.rssi) ? m.rssi : num(m.lqi) ? lqiToDbm(m.lqi) : null, from = num(m.rssi) ? 'rssi' as const : num(m.lqi) ? 'lqi' as const : null;
    if (!n) { unmatched.push(m.device); rows.push({ device: m.device, node: null, tech: m.tech ?? null, model: null, measured, from, diff: null, walls: null, residual: null, note: 'no such device with a radio in the house' }); continue; }
    let mdl: number | null = null, walls: number | null = null, note: string | undefined;
    const offset = s.offset?.[n.tech] ?? 0;
    if (isMesh(n.tech)) {
      // ZHA/Z2M report the signal from the device's last hop: model the link to its parent (else its best neighbour)
      const tr = report.techs.find(t => t.tech === n.tech)?.mesh ?? meshRoutes(model, nodes, n.tech as 'zigbee' | 'thread', weakFor(n.tech, s), offset);
      const mn = tr.nodes.find(x => x.id === n.id);
      const parentId = mn?.parent ?? (mn?.path.length && mn.path.length > 1 ? mn.path[1] : null);
      const parent = parentId ? nodes.find(x => x.id === parentId) : nodes.filter(x => x.tech === n.tech && x !== n && isSource(x)).map(x => ({ x, l: model.path(x, n, 'wifi24', x.tx).dbm })).sort((a, b) => b.l - a.l)[0]?.x;
      if (parent) { const p = model.path(n, parent, 'wifi24', n.tx); mdl = round1(p.dbm + offset); walls = p.walls + p.slabs; note = `link to ${parent.id}`; }
      else note = 'no parent to model the link to';
    } else {
      const aps = nodes.filter(x => x.tech === n.tech && x.role === 'ap');
      const best = aps.map(x => ({ x, p: model.path(x, n, bandOf(n.tech), x.tx) })).sort((a, b) => b.p.dbm - a.p.dbm)[0];
      if (best) { mdl = round1(best.p.dbm + offset); walls = best.p.walls + best.p.slabs; note = `from ${best.x.id}`; }
      else note = `no ${n.tech} access point in the house`;
    }
    rows.push({ device: m.device, node: n.id, tech: n.tech, model: mdl, measured, from, diff: mdl != null && measured != null ? round1(measured - mdl) : null, walls, residual: null, ...(note ? { note } : {}) });
  }
  const suggestions: Comparison['suggestions'] = [];
  for (const tech of [...new Set(rows.map(r => r.tech).filter((t): t is Tech => !!t))]) {
    const rs = rows.filter(r => r.tech === tech && r.diff != null);
    if (!rs.length) continue;
    const off = Math.round(median(rs.map(r => r.diff!)));
    for (const r of rs) {
      r.residual = round1(r.diff! - off);
      if (Math.abs(r.residual) > 8) r.note = `${r.note ? r.note + '; ' : ''}${r.residual > 0 ? 'stronger' : 'weaker'} than the rest by ${Math.abs(r.residual)} dB: check its position, the walls between, or interference`;
    }
    // with enough samples through different numbers of walls: is each wall more or less than the table says?
    let perWall: number | undefined;
    const ws = rs.filter(r => r.walls != null);
    if (ws.length >= 4) {
      const mx = ws.reduce((a, r) => a + r.walls!, 0) / ws.length, my = ws.reduce((a, r) => a + r.diff!, 0) / ws.length;
      const sxx = ws.reduce((a, r) => a + (r.walls! - mx) ** 2, 0);
      if (sxx > 0.5) perWall = round1(ws.reduce((a, r) => a + (r.walls! - mx) * (r.diff! - my), 0) / sxx);
    }
    const cur = s.offset?.[tech] ?? 0;
    const text = off === 0 ? `${tech}: the model matches the ${rs.length} measurement(s) (median difference under 1 dB)`
      : `${tech}: measured is ${Math.abs(off)} dB ${off > 0 ? 'stronger' : 'weaker'} than modelled (median of ${rs.length}); set radio: {offset: {${tech}: ${cur + off}}}`;
    suggestions.push({ tech, offset: cur + off, samples: rs.length, ...(perWall !== undefined ? { perWall } : {}),
      text: text + (perWall !== undefined && Math.abs(perWall) >= 1 ? `; each wall seems ${Math.abs(perWall)} dB ${perWall > 0 ? 'lighter' : 'heavier'} than the table (radio.materials, or the walls' radio:)` : '') });
  }
  return { rows, suggestions, unmatched };
}
