// The material library. A house refers to materials by id (`floor: wood_floor`), by a plain
// "#rrggbb" colour, or by its own materials (house file `materials:`). What a viewer does with a
// material beyond its colour is in its extras: `pattern` (planks, tiles, brick ... drawn on it),
// `cover` (how snow, frost and rain show: grass, leaf, roof, paved), `glass`, `screen`.

export interface Material {
  key: string;          // what the house refers to it by (id or #colour)
  name: string;         // its name in the model
  color: string;        // #rrggbb, sRGB
  rough: number;
  metal: number;
  alpha: number;
  emissive?: string;
  extras: Record<string, string | number>;
  oneSided?: true;      // drawn from its front only: a room's ceiling (#892), not seen from above
}

export interface MaterialSpec {
  name?: string;
  color?: string;
  rough?: number;
  metal?: number;
  alpha?: number;
  like?: string;
  pattern?: string;
  cover?: string;
  scale?: number;          // a pattern's size: 2 = twice as large (default 1)
  paint?: PaintRef;        // which maker's paint this colour is (label only; `color` is what renders)
  kind?: string;           // the catalogue's kind (paint, tile, wood ...; #256): for search only
  tags?: string[];         // the catalogue's own words (#256): for search only
}

/** A paint maker's colour a material stands for (#185). Metadata only: the house renders from `color`. */
export interface PaintRef { vendor: string; code: string; name?: string; ncs?: string }

/** Why `v` is not a valid paint record, or null when it is (vendor a-z0-9_, code text, optional name and ncs). */
export function paintProblem(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'paint is {vendor, code, name?, ncs?}';
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!['vendor', 'code', 'name', 'ncs'].includes(k)) return `paint has no field '${k}'; use vendor, code, name, ncs`;
  if (typeof o.vendor !== 'string' || !/^[a-z0-9_]+$/.test(o.vendor)) return 'paint.vendor is lowercase letters, digits and _ (e.g. jotun)';
  if (typeof o.code !== 'string' || !o.code.trim()) return 'paint.code is text (quote it: "0000")';
  for (const k of ['name', 'ncs']) if (o[k] !== undefined && (typeof o[k] !== 'string' || !(o[k] as string).trim())) return `paint.${k} is text`;
  return null;
}

type Entry = [name: string, color: string, rough: number, alpha?: number];

export const LIBRARY: Record<string, Entry> = {
  // walls and the shell
  wall: ['Wall', '#f1ede6', 0.9],
  wall_cap: ['Wall cut', '#3b4046', 0.9],
  ceiling: ['Ceiling', '#f3f1ec', 0.95],
  trim: ['Trim', '#fbfaf8', 0.45],
  chimney: ['Chimney', '#d9d2c7', 0.95],
  frame: ['Window frame', '#fbfaf7', 0.6],
  glass: ['Glass', '#bfe3f2', 0.1, 0.3],
  door: ['Outer door', '#efeeea', 0.6],
  door_inner: ['Inner door', '#fbfaf7', 0.6],
  door_glass: ['Door glass', '#e6eef1', 0.2],
  frosted_glass: ['Frosted glass', '#f4f6f7', 0.85, 0.9],
  car_glass: ['Car glass', '#2d3944', 0.08],
  door_dark: ['Door dark', '#3a3d42', 0.5],
  // façades and roofs
  brick: ['Brick', '#e6e2da', 0.95],
  render: ['Render', '#ece9e2', 0.95],
  panel_white: ['Panel white', '#f3f3f0', 0.8],
  boards_black: ['Boards black', '#3a3e41', 0.85],
  boards: ['Boards', '#4d3d31', 0.8],
  plinth: ['Plinth', '#5b6066', 0.95],
  roof_tiles: ['Roof tiles', '#2e3033', 0.7],
  roof_metal: ['Roof metal', '#222327', 0.5],
  solar_panel: ['Solar panel', '#1b2a41', 0.15],
  roof_seam: ['Standing seam', '#2e3134', 0.45],
  garage_panel: ['Garage panel', '#6f7a86', 0.6],
  // floors
  wood_floor: ['Wood floor', '#c99b6a', 0.7],
  herringbone: ['Herringbone', '#c8955e', 0.7],
  floor_tiles: ['Floor tiles', '#d7dcdf', 0.6],
  stone_tiles: ['Stone tiles', '#9aa1a6', 0.6],
  wall_tiles: ['Wall tiles', '#f5f5f3', 0.4],
  concrete: ['Concrete', '#b9b8b3', 0.9],
  carpet: ['Carpet', '#bcb3a5', 1.0],
  // outside
  ground: ['Ground', '#a9bf8f', 0.95],
  grass: ['Grass', '#8fb070', 0.95],
  lawn: ['Lawn', '#86ad62', 0.95],
  slabs: ['Slabs', '#cfccc5', 0.9],
  pavers: ['Pavers', '#c9c7c2', 0.9],
  gravel: ['Gravel', '#bdb6aa', 0.95],
  asphalt: ['Asphalt', '#4a4d52', 0.9],
  decking: ['Decking', '#b98b5e', 0.8],
  decking_grey: ['Decking grey', '#8f877c', 0.8],
  timber: ['Timber', '#b8895c', 0.75],
  fence: ['Fence', '#e9ebea', 0.8],
  lattice: ['Lattice', '#f2f2ef', 0.8],
  leaves: ['Leaves', '#6e9e5f', 0.9],
  leaves_light: ['Leaves light', '#86b46c', 0.9],
  hedge: ['Hedge', '#5c8a54', 0.95],
  shrub_dark: ['Shrub dark', '#4a7449', 0.95],
  shrub_red: ['Shrub red', '#8a4a45', 0.95],
  grass_tall: ['Ornamental grass', '#c2b27a', 0.95],
  trunk: ['Trunk', '#8a6a4f', 0.9],
  conifer: ['Conifer', '#3f6b4a', 0.95],
  pine_bark: ['Pine bark', '#9a7258', 0.9],
  pine_bark_grey: ['Pine bark grey', '#7c6a5c', 0.95],
  pine_needles: ['Pine needles', '#4b7360', 0.95],
  birch_bark: ['Birch bark', '#e8e4dc', 0.8],
  soil: ['Soil', '#5a4636', 1.0],
  bark_mulch: ['Bark mulch', '#6e5040', 1.0],
  stone: ['Stone', '#a7a49c', 0.9],
  water: ['Water', '#a9dbe8', 0.15],
  pond: ['Pond water', '#4d7f96', 0.2],
  pool_tile: ['Pool tile', '#5fa9c2', 0.35],
  // furniture
  oak: ['Oak', '#d2a878', 0.6],
  walnut: ['Walnut', '#6b4a33', 0.6],
  white: ['White', '#f7f6f3', 0.5],
  black: ['Black', '#1d1e21', 0.4],
  grey: ['Grey', '#8a8f94', 0.6],
  steel: ['Steel', '#aab0b5', 0.3],
  brass: ['Brass', '#b8913f', 0.35],
  fabric: ['Fabric', '#7d8fa3', 0.95],
  fabric_light: ['Fabric light', '#e9dfcd', 1.0],
  fabric_warm: ['Fabric warm', '#dfa94b', 0.95],
  cushion: ['Cushion', '#8fa1b5', 0.95],
  bedding: ['Bedding', '#f4f1ea', 1.0],
  rug: ['Rug', '#e9dfcd', 1.0],
  cabinet: ['Kitchen fronts', '#e4e6e3', 0.5],
  worktop: ['Worktop', '#2b2d30', 0.4],
  plant: ['Plant', '#5e9a5a', 0.9],
  plant_light: ['Plant light', '#86b46c', 0.9],
  pot: ['Pot', '#c9805a', 0.9],
  shade: ['Lamp shade', '#2f3236', 0.5],
  screen: ['Screen', '#111214', 0.3],
  porcelain: ['Porcelain', '#fbfbfa', 0.2],
  room_glow: ['Room glow', '#ffd9a0', 1.0],
};

const METALLIC: Record<string, number> = { brass: 0.8, steel: 0.6 };

// the patterns a viewer draws on a material (the card's FLOOR_PATTERNS)
export const PATTERNS = new Set(['wood_floor', 'floor_tiles', 'stone_tiles', 'decking', 'grass', 'lawn', 'slabs', 'herringbone',
  'decking_grey', 'pavers', 'gravel', 'pavers_herringbone', 'brick', 'roof_tiles', 'fence', 'lattice', 'wall_tiles', 'panel_white',
  'boards_black', 'roof_seam', 'boards', 'garage_panel']);

export const COVER: Record<string, string> = {
  ground: 'grass', grass: 'grass', lawn: 'grass', leaves: 'leaf', leaves_light: 'leaf', hedge: 'leaf', conifer: 'leaf', pine_needles: 'leaf',
  shrub_dark: 'leaf', shrub_red: 'leaf', roof_tiles: 'roof', roof_metal: 'roof', roof_seam: 'roof', slabs: 'paved',
  stone: 'paved', decking: 'paved', decking_grey: 'paved', gravel: 'paved', pavers: 'paved', pavers_herringbone: 'paved',
  concrete: 'paved', asphalt: 'paved',
};

export class MaterialError extends Error {}

/** The materials of one house: the library, the house's own (`materials:`) and plain colours.
 *  The same key always gives the same Material object, so meshes group by it. */
export class Materials {
  private cache = new Map<string, Material>();
  /** Ids asked for that nothing defines (only collected when `lenient`). */
  readonly missing = new Set<string>();
  /** `lenient`: an unknown id gets a magenta stand-in instead of an error (the editor opens such a file). */
  constructor(private custom: Record<string, MaterialSpec> = {}, private lenient = false) {}

  get(ref: string | null | undefined, fallback = 'white'): Material {
    const key = ref == null || ref === '' ? fallback : String(ref);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const m = this.make(key);
    this.cache.set(key, m);
    return m;
  }

  has(ref: string): boolean {
    return ref.startsWith('#') || ref in this.custom || ref in LIBRARY;
  }

  all(): Material[] {
    return [...this.cache.values()];
  }

  /** `m` in a darker (factor < 1) or lighter shade, the rest of it kept: a door's grooves and recessed panels, so
   *  they read in flat light. Cached, so the same shade is the same Material. */
  shade(m: Material, factor: number): Material {
    if (!/^#[0-9a-f]{6}$/i.test(m.color)) return m;
    const key = `shade:${m.key}:${factor}`;
    let s = this.cache.get(key);
    if (!s) {
      const c = (i: number) => Math.max(0, Math.min(255, Math.round(parseInt(m.color.slice(i, i + 2), 16) * factor))).toString(16).padStart(2, '0');
      s = { ...m, key, name: `${m.name} shade ${factor}`, color: '#' + c(1) + c(3) + c(5), extras: { ...m.extras } };
      this.cache.set(key, s);
    }
    return s;
  }

  /** A lamp's glowing material: a viewer finds it by its name ("Glow <entity>") and lights it. */
  glow(entity: string): Material {
    const key = 'glow:' + entity;
    let m = this.cache.get(key);
    if (!m) {
      m = { key, name: 'Glow ' + entity, color: '#fff4dd', rough: 0.4, metal: 0, alpha: 1, emissive: '#000000', extras: { entity_id: entity } };
      this.cache.set(key, m);
    }
    return m;
  }

  private make(key: string): Material {
    if (/^#[0-9a-f]{6}$/i.test(key)) {
      return { key, name: 'Colour ' + key.toLowerCase(), color: key.toLowerCase(), rough: 0.7, metal: 0, alpha: 1, extras: {} };
    }
    const c = this.custom[key];
    if (c) {
      const like = c.like ?? key;
      const base = LIBRARY[like];
      return {
        key,
        name: c.name ?? (base && !c.color ? base[0] : key.replace(/_/g, ' ').replace(/^./, (s) => s.toUpperCase())),
        color: c.color ?? base?.[1] ?? '#cccccc',
        rough: c.rough ?? base?.[2] ?? 0.7,
        metal: c.metal ?? METALLIC[like] ?? 0,
        alpha: c.alpha ?? base?.[3] ?? 1,
        extras: extrasFor(like, c),
      };
    }
    const e = LIBRARY[key];
    if (!e && this.lenient) {
      this.missing.add(key);
      return { key, name: `Unknown ${key}`, color: '#ff00ff', rough: 0.7, metal: 0, alpha: 1, extras: {} };
    }
    if (!e) throw new MaterialError(`unknown material "${key}": use a library id, a "#rrggbb" colour, or add it under materials:`);
    return { key, name: e[0], color: e[1], rough: e[2], metal: METALLIC[key] ?? 0, alpha: e[3] ?? 1, extras: extrasFor(key, {}) };
  }
}

function extrasFor(like: string, c: MaterialSpec): Record<string, string | number> {
  const x: Record<string, string | number> = {};
  const pattern = c.pattern ?? (PATTERNS.has(like) ? like : undefined);
  const cover = c.cover ?? COVER[like];
  if (pattern) x.pattern = pattern;
  if (cover) x.cover = cover;
  if (c.scale !== undefined && pattern) x.scale = c.scale;
  if (like === 'glass') x.glass = 1;
  if (like === 'screen') x.screen = 1;
  if (c.paint) {
    x.paint_vendor = c.paint.vendor;
    x.paint_code = c.paint.code;
    if (c.paint.name) x.paint_name = c.paint.name;
    if (c.paint.ncs) x.paint_ncs = c.paint.ncs;
  }
  return x;
}
