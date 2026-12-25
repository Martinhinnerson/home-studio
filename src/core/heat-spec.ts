// What the heat-loss estimate (#591) reads from the house file, and the U-values it works out. Pure.
//
// An element's U-value (W/m²K) comes from, in this order: its own `u:`; its own `layers:` (thickness / λ per
// layer plus the surface resistances); its `construction:` (a named entry of `heat.constructions`); the kind's
// entry in `heat.constructions` (outer_wall, inner_wall, roof, ground_floor, floor, window, door); else a
// default for the kind, flagged as assumed. λ comes from the layer's own `lambda:`, `heat.lambda` (by material
// id), the built-in table below (by material id, its catalogue name or the layer's name), else it is assumed.
import type { BuildupLayer, Thermal } from './spec.ts';
import { buildupOf } from './buildup.ts';

type Fail = (m: string) => never;
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

export type ElementKind = 'outer_wall' | 'inner_wall' | 'roof' | 'ground_floor' | 'floor' | 'window' | 'door';
export const ELEMENT_KINDS: readonly ElementKind[] = ['outer_wall', 'inner_wall', 'roof', 'ground_floor', 'floor', 'window', 'door'];

/** Defaults by kind (W/m²K) when nothing is given: a house of the 1970s-80s, flagged as assumed. */
export const DEFAULT_U: Record<ElementKind, number> = {
  outer_wall: 0.3, inner_wall: 1.0, roof: 0.2, ground_floor: 0.3, floor: 0.3, window: 1.6, door: 1.5,
};

/** Surface resistances (m²K/W, EN ISO 6946): inside and outside, by kind; the ground and unheated spaces have
 *  no outside film beyond (ground) or an inside one (unheated). */
export const SURFACE_R: Record<ElementKind, [number, number]> = {
  outer_wall: [0.13, 0.04], inner_wall: [0.13, 0.13], roof: [0.1, 0.04], ground_floor: [0.17, 0],
  floor: [0.17, 0.17], window: [0.13, 0.04], door: [0.13, 0.04],
};

/** The design temperatures and rates when the house file and the command give none. */
export const HEAT_DEFAULTS = { indoor: 21, outdoor: -18, ach: 0.5, ground_factor: 0.5, unheated_factor: 0.5 };

/** Thermal conductivity, W/(m·K), of common materials by a word in their id or name (English and Swedish). */
export const LAMBDA: Record<string, number> = {
  concrete: 1.7, betong: 1.7, reinforced_concrete: 2.3, screed: 1.4, avjämning: 1.4,
  lightweight_concrete: 0.2, aerated_concrete: 0.12, lättbetong: 0.12, ytong: 0.12, siporex: 0.12, leca: 0.12,
  brick: 0.6, tegel: 0.6, block: 0.6, stone: 2.3, granite: 2.8, sten: 2.3,
  render: 0.9, plaster: 0.8, puts: 0.8, gypsum: 0.25, plasterboard: 0.25, gips: 0.25,
  wood: 0.13, timber: 0.13, trä: 0.13, pine: 0.13, spruce: 0.13, furu: 0.13, gran: 0.13, oak: 0.18, ek: 0.18,
  boards: 0.13, panel: 0.13, panels: 0.13, plywood: 0.13, plywood_board: 0.13, osb: 0.13, chipboard: 0.14, spånskiva: 0.14,
  wood_fibre: 0.04, fibreboard: 0.05, träfiber: 0.04,
  mineral_wool: 0.037, mineralull: 0.037, glass_wool: 0.037, glasull: 0.037, rock_wool: 0.037, stone_wool: 0.037,
  stenull: 0.037, insulation: 0.037, isolering: 0.037, wool: 0.037, cellulose: 0.04, sawdust: 0.08, kutterspån: 0.08,
  eps: 0.036, cellplast: 0.036, xps: 0.034, pir: 0.023, pur: 0.025, cork: 0.045, kork: 0.045,
  gravel: 2.0, makadam: 2.0, grus: 2.0, sand: 2.0, soil: 1.5, jord: 1.5,
  tile: 1.3, tiles: 1.3, ceramic: 1.3, klinker: 1.0, kakel: 1.3, parquet: 0.14, parkett: 0.14, laminate: 0.17,
  vinyl: 0.2, linoleum: 0.17, carpet: 0.06, matta: 0.06,
  steel: 50, stål: 50, aluminium: 160, glass: 1.0, bitumen: 0.17, felt: 0.17, papp: 0.17, membrane: 0.17, plastic: 0.2,
};

/** Still and ventilated air layers have a resistance, not a λ: still air 0.18 m²K/W; a ventilated gap 0 (the
 *  layers outside it still count, a simplification). */
export const AIR_R: Record<string, number> = { air: 0.18, air_gap: 0.18, luft: 0.18, luftspalt: 0.18, ventilated: 0, ventilerad: 0 };

export interface Construction extends Thermal {}

export interface HeatSettings {
  indoor?: number;          // °C, every heated room
  outdoor?: number;         // °C, the design outdoor temperature
  ach?: number;             // air changes per hour
  ground_factor?: number;   // the share of ΔT across a floor or wall against the ground
  unheated_factor?: number; // the share of ΔT into an unheated room
  lambda?: Record<string, number>;   // λ overrides by material id
  constructions?: Record<string, Construction>;
  rooms?: Record<string, { indoor?: number; ach?: number; heated?: boolean }>;   // by "floor/key" or the room's key
}

const HEAT_KEYS = ['indoor', 'outdoor', 'ach', 'ground_factor', 'unheated_factor', 'lambda', 'constructions', 'rooms'];

function numIn(v: unknown, where: string, lo: number, hi: number, fail: Fail): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) fail(`${where}: a number from ${lo} to ${hi}, got ${JSON.stringify(v)}`);
  return v as number;
}

/** An element's own `u`, `layers` and `construction` keys (a wall, roof, floor, window or door), checked. */
export function thermalOf(o: Record<string, any>, where: string, fail: Fail, allowLayers = true): Thermal | undefined {
  const out: Thermal = {};
  if (o.u !== undefined && o.u !== null) out.u = numIn(o.u, `${where} u`, 0.01, 10, fail);
  if (o.layers !== undefined && o.layers !== null) {
    if (!allowLayers) fail(`${where}: a window or door takes u or construction, not layers`);
    out.layers = buildupOf(o.layers, `${where} layers`, fail);
  }
  if (o.construction !== undefined && o.construction !== null) {
    if (typeof o.construction !== 'string' || !o.construction.trim()) fail(`${where}: construction is the name of an entry in heat.constructions`);
    out.construction = o.construction.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

/** The house file's `heat:` section, checked. */
export function heatSettingsOf(v: unknown, fail: Fail): HeatSettings {
  if (!isObj(v)) fail('heat: a mapping {indoor, outdoor, ach, ground_factor, unheated_factor, lambda, constructions, rooms}');
  const h = v as Record<string, any>, out: HeatSettings = {};
  for (const k of Object.keys(h)) if (!HEAT_KEYS.includes(k)) fail(`heat: no key '${k}' (${HEAT_KEYS.join(', ')})`);
  if (h.indoor != null) out.indoor = numIn(h.indoor, 'heat.indoor', -30, 40, fail);
  if (h.outdoor != null) out.outdoor = numIn(h.outdoor, 'heat.outdoor', -60, 40, fail);
  if (h.ach != null) out.ach = numIn(h.ach, 'heat.ach', 0, 20, fail);
  if (h.ground_factor != null) out.ground_factor = numIn(h.ground_factor, 'heat.ground_factor', 0, 1, fail);
  if (h.unheated_factor != null) out.unheated_factor = numIn(h.unheated_factor, 'heat.unheated_factor', 0, 1, fail);
  if (h.lambda != null) {
    if (!isObj(h.lambda)) fail('heat.lambda: a mapping {material id: W/(m·K)}');
    out.lambda = {};
    for (const [k, x] of Object.entries(h.lambda)) out.lambda[k] = numIn(x, `heat.lambda.${k}`, 0.001, 500, fail);
  }
  if (h.constructions != null) {
    if (!isObj(h.constructions)) fail('heat.constructions: a mapping {name: {u} or {layers}}');
    out.constructions = {};
    for (const [k, c] of Object.entries(h.constructions)) {
      if (!isObj(c)) fail(`heat.constructions.${k}: {u: 0.2} or {layers: [{name, thickness, material}]}`);
      for (const key of Object.keys(c)) if (key !== 'u' && key !== 'layers') fail(`heat.constructions.${k}: no key '${key}' (u, layers)`);
      const t = thermalOf(c, `heat.constructions.${k}`, fail);
      if (!t) fail(`heat.constructions.${k}: give u or layers`);
      out.constructions[k] = t!;
    }
  }
  if (h.rooms != null) {
    if (!isObj(h.rooms)) fail('heat.rooms: a mapping {room: {indoor, ach, heated}}');
    out.rooms = {};
    for (const [k, r] of Object.entries(h.rooms)) {
      if (!isObj(r)) fail(`heat.rooms.${k}: {indoor, ach, heated}`);
      const o: { indoor?: number; ach?: number; heated?: boolean } = {};
      for (const key of Object.keys(r)) if (!['indoor', 'ach', 'heated'].includes(key)) fail(`heat.rooms.${k}: no key '${key}' (indoor, ach, heated)`);
      if (r.indoor != null) o.indoor = numIn(r.indoor, `heat.rooms.${k}.indoor`, -30, 40, fail);
      if (r.ach != null) o.ach = numIn(r.ach, `heat.rooms.${k}.ach`, 0, 20, fail);
      if (r.heated != null) { if (typeof r.heated !== 'boolean') fail(`heat.rooms.${k}.heated: true or false`); o.heated = r.heated; }
      out.rooms[k] = o;
    }
  }
  return out;
}

const words = (s: string) => s.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A layer's λ and where it came from; `assumed` when nothing knew its material. */
export function lambdaOf(layer: BuildupLayer, overrides: Record<string, number> = {}, materialName?: string):
  { lambda?: number; r?: number; from: 'layer' | 'heat.lambda' | 'table'; assumed: boolean; match?: string } {
  if (layer.lambda !== undefined) return { lambda: layer.lambda, from: 'layer', assumed: false };
  if (overrides[layer.material] !== undefined) return { lambda: overrides[layer.material], from: 'heat.lambda', assumed: false };
  // the whole id, then its words, then the catalogue name's, then the layer's name (a layer the file left at the default material)
  const tries = [layer.material.toLowerCase(), ...words(layer.material), ...(materialName ? [materialName.toLowerCase().replace(/\s+/g, '_'), ...words(materialName)] : []),
    layer.name.toLowerCase().replace(/\s+/g, '_'), ...words(layer.name)];
  const defaulted = layer.material === 'concrete';
  // a layer named Insulation over the default material (concrete) is insulation: its name speaks first then
  const order = defaulted ? [...tries.slice(tries.indexOf(layer.name.toLowerCase().replace(/\s+/g, '_'))), ...tries] : tries;
  for (const t of order) {
    if (AIR_R[t] !== undefined) return { r: AIR_R[t], from: 'table', assumed: false, match: t };
    if (LAMBDA[t] !== undefined) return { lambda: LAMBDA[t], from: 'table', assumed: false, match: t };
  }
  return { lambda: 0.5, from: 'table', assumed: true };
}

export interface UResult {
  u: number;
  source: 'u' | 'layers' | 'construction' | 'kind' | 'buildup' | 'default';
  construction?: string;   // the construction's name, for 'construction' and 'kind'
  assumed: boolean;        // a default U, or a layer whose λ is a guess
  notes: string[];         // what was assumed
}

/** U from layers: 1 / (Rsi + Σ thickness/λ + Rse). */
export function uFromLayers(layers: BuildupLayer[], kind: ElementKind, overrides: Record<string, number> = {}, names: Record<string, string> = {}): { u: number; notes: string[] } {
  const [rsi, rse] = SURFACE_R[kind];
  let r = rsi + rse;
  const notes: string[] = [];
  for (const l of layers) {
    const lm = lambdaOf(l, overrides, names[l.material]);
    if (lm.r !== undefined) r += lm.r;
    else r += l.thickness / lm.lambda!;
    if (lm.assumed) notes.push(`layer '${l.name}' (${l.material}): λ ${lm.lambda} W/(m·K) assumed`);
  }
  return { u: 1 / r, notes };
}

/** An element's U-value: its own thermal keys, then the floor's buildup (a floor), the construction by kind, a default. */
export function uValue(kind: ElementKind, own: Thermal | undefined, settings: HeatSettings | undefined,
                       opts: { buildup?: BuildupLayer[]; names?: Record<string, string>; where?: string } = {}): UResult {
  const lam = settings?.lambda ?? {}, names = opts.names ?? {};
  const fromLayers = (layers: BuildupLayer[], source: UResult['source'], construction?: string): UResult => {
    const r = uFromLayers(layers, kind, lam, names);
    return { u: r.u, source, ...(construction ? { construction } : {}), assumed: r.notes.length > 0, notes: r.notes };
  };
  const fromConstruction = (name: string, source: 'construction' | 'kind'): UResult | null => {
    const c = settings?.constructions?.[name];
    if (!c) return null;
    if (c.u !== undefined) return { u: c.u, source, construction: name, assumed: false, notes: [] };
    if (c.layers?.length) return fromLayers(c.layers, source, name);
    return null;
  };
  if (own?.u !== undefined) return { u: own.u, source: 'u', assumed: false, notes: [] };
  if (own?.layers?.length) return fromLayers(own.layers, 'layers');
  if (own?.construction) {
    const c = fromConstruction(own.construction, 'construction');
    if (c) return c;
    return { u: DEFAULT_U[kind], source: 'default', assumed: true,
      notes: [`${opts.where ?? kind}: construction '${own.construction}' is not in heat.constructions; U ${DEFAULT_U[kind]} assumed`] };
  }
  if (opts.buildup?.length) return fromLayers(opts.buildup, 'buildup');
  return fromConstruction(kind, 'kind') ?? { u: DEFAULT_U[kind], source: 'default', assumed: true, notes: [] };
}
