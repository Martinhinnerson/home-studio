// The material catalogue (#256, roadmap G1): every material a house can use (the builder's library, the house's own
// `materials:` and plain #rrggbb colours it names), searchable by name, kind, vendor, code, colour, tags and favourites,
// and "where is this used": rooms, wall faces and floors with their areas. Pure: a raw house and its normalized House in.
import { ceilingArea } from './ceiling-area.ts';
import { leafHeight } from '../geom/openings.ts';
import type { FinishBand, House, Wall } from './spec.ts';
import { LIBRARY, PATTERNS, type MaterialSpec, type PaintRef } from '../geom/materials.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomInside } from '../geom/room-inside.ts';
import { materialUses } from './ops/material.ts';

import { MATERIAL_KINDS, type MaterialKind } from './material-kinds.ts';
import { wallTop } from './wall-top.ts';
export { MATERIAL_KINDS, type MaterialKind };

const LIB_KIND: Record<string, MaterialKind> = {
  wall: 'paint', ceiling: 'paint', trim: 'paint', door: 'paint', door_inner: 'paint', door_dark: 'paint', frame: 'paint', white: 'paint', black: 'paint', grey: 'paint',
  render: 'plaster', chimney: 'plaster', plinth: 'concrete', concrete: 'concrete', asphalt: 'concrete',
  wood_floor: 'wood', herringbone: 'wood', oak: 'wood', walnut: 'wood', decking: 'wood', decking_grey: 'wood', timber: 'wood', fence: 'wood', lattice: 'wood', cabinet: 'laminate', worktop: 'stone',
  floor_tiles: 'tile', wall_tiles: 'tile', pool_tile: 'tile', stone_tiles: 'stone', slabs: 'stone', pavers: 'stone', gravel: 'stone', stone: 'stone',
  brick: 'brick', boards: 'cladding', boards_black: 'cladding', panel_white: 'cladding', garage_panel: 'cladding',
  roof_tiles: 'roofing', roof_metal: 'roofing', roof_seam: 'roofing', steel: 'metal', brass: 'metal',
  glass: 'glass', door_glass: 'glass', frosted_glass: 'glass', carpet: 'carpet', rug: 'carpet', fabric: 'fabric', fabric_light: 'fabric', fabric_warm: 'fabric', cushion: 'fabric', bedding: 'fabric', shade: 'fabric',
  ground: 'ground', grass: 'ground', lawn: 'ground', soil: 'ground', bark_mulch: 'ground', water: 'ground', pond: 'ground',
  leaves: 'plant', leaves_light: 'plant', hedge: 'plant', shrub_dark: 'plant', shrub_red: 'plant', grass_tall: 'plant', trunk: 'plant', conifer: 'plant', pine_needles: 'plant', pine_bark: 'plant', pine_bark_grey: 'plant', birch_bark: 'plant', plant: 'plant', plant_light: 'plant',
};
const LIB_TAG: Record<string, string> = {
  wood_floor: 'floor', herringbone: 'floor', floor_tiles: 'floor', stone_tiles: 'floor', carpet: 'floor', concrete: 'floor',
  wall: 'wall', wall_tiles: 'wall', panel_white: 'wall', ceiling: 'ceiling', trim: 'wall',
  brick: 'facade', render: 'facade', boards: 'facade', boards_black: 'facade', garage_panel: 'facade', plinth: 'facade', chimney: 'facade',
  roof_tiles: 'roof', roof_metal: 'roof', roof_seam: 'roof',
};
/** Library ids that are the builder's internals, not finishes anyone picks. */
const HIDDEN = new Set(['wall_cap', 'room_glow', 'car_glass', 'screen', 'solar_panel']);

export interface CatalogueEntry {
  id: string; name: string; kind: MaterialKind; color: string; source: 'library' | 'house' | 'colour';
  paint?: PaintRef; pattern?: string; scale?: number; rough: number; metal: number; tags: string[]; favourite: boolean;
  /** How many places in the file name it (any section). */
  uses: number;
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;
const r2 = (n: number) => Math.round(n * 100) / 100;
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Keys whose text is a kind or a style, never a material (a door's `type: door` is not the material `door`). */
export const NOT_A_REF = new Set(['type', 'kind', 'style', 'shape', 'role', 'pattern', 'cover', 'op', 'category', 'opens', 'hinge', 'side', 'up', 'turn', 'railing', 'ridge', 'low']);
/** Every place that names material `id` as a material. */
export const materialRefs = (raw: any, id: string) => materialUses(raw, id).filter((p) => !NOT_A_REF.has(String(p[p.length - 1])));

/** Every string the house names in a place a material can be: the ids in use, among other values. */
export function usedMaterialIds(raw: any): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, key: string) => {
    if (typeof v === 'string') { if (!NOT_A_REF.has(key) && !['name', 'id', 'uid', 'key', 'entity', 'label', 'area', 'src', 'text'].includes(key)) out.add(v); return; }
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!(v === raw && (k === 'materials' || k === 'models' || k === 'material_favourites'))) walk(x, k);
  };
  walk(raw, '');
  return out;
}

/** The house's favourite material ids (`material_favourites:`), in order. */
export const favourites = (raw: any): string[] => (Array.isArray(raw?.material_favourites) ? raw.material_favourites.filter((x: unknown) => typeof x === 'string') : []);

/** A house material's kind: its own `kind`, paint when it carries a paint record, else its pattern's or `like`'s. */
export function kindOf(id: string, spec?: MaterialSpec): MaterialKind {
  if (HEX.test(id)) return 'colour';
  if (spec?.kind && (MATERIAL_KINDS as readonly string[]).includes(spec.kind)) return spec.kind as MaterialKind;
  if (spec?.paint) return 'paint';
  if (spec) return LIB_KIND[spec.pattern ?? ''] ?? LIB_KIND[spec.like ?? ''] ?? LIB_KIND[id] ?? 'other';
  return LIB_KIND[id] ?? 'other';
}

/** Every material string the house names in a reference (to list its plain colours). */
function colourRefs(raw: any): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, top: boolean) => {
    if (typeof v === 'string') { if (HEX.test(v)) out.add(v.toLowerCase()); return; }
    if (Array.isArray(v)) v.forEach((x) => walk(x, false));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) if (!(top && (k === 'materials' || k === 'models'))) walk(x, false);
  };
  walk(raw, true);
  return [...out];
}

/** The catalogue: the house's own materials, the colours it names, then the builder's library. */
export function catalogue(raw: any): CatalogueEntry[] {
  const own: Record<string, MaterialSpec> = isObj(raw?.materials) ? raw.materials : {};
  const fav = new Set(favourites(raw));
  const count = (id: string) => materialRefs(raw, id).length;
  const out: CatalogueEntry[] = [];
  for (const [id, c] of Object.entries(own)) {
    if (!isObj(c)) continue;
    const like = c.like ?? id, base = LIBRARY[like];
    const pattern = c.pattern ?? (PATTERNS.has(like) ? like : undefined);
    out.push({
      id, name: c.name ?? (base && !c.color ? base[0] : id.replace(/_/g, ' ').replace(/^./, (s) => s.toUpperCase())),
      kind: kindOf(id, c), color: (c.color ?? base?.[1] ?? '#cccccc').toLowerCase(), source: 'house',
      ...(c.paint ? { paint: c.paint } : {}), ...(pattern ? { pattern } : {}), ...(c.scale ? { scale: c.scale } : {}),
      rough: c.rough ?? base?.[2] ?? 0.7, metal: c.metal ?? 0, tags: ['house', ...(Array.isArray(c.tags) ? c.tags.map(String) : []), ...(LIB_TAG[like] ? [LIB_TAG[like]] : [])],
      favourite: fav.has(id), uses: count(id),
    });
  }
  for (const hex of colourRefs(raw)) {
    out.push({ id: hex, name: 'Colour ' + hex, kind: 'colour', color: hex, source: 'colour', rough: 0.7, metal: 0, tags: ['colour'], favourite: fav.has(hex), uses: count(hex) });
  }
  for (const [id, [name, color, rough]] of Object.entries(LIBRARY)) {
    if (HIDDEN.has(id) || own[id]) continue;
    out.push({
      id, name, kind: kindOf(id), color, source: 'library', ...(PATTERNS.has(id) ? { pattern: id } : {}),
      rough, metal: id === 'brass' ? 0.8 : id === 'steel' ? 0.6 : 0, tags: ['library', ...(LIB_TAG[id] ? [LIB_TAG[id]] : [])], favourite: fav.has(id), uses: count(id),
    });
  }
  return out;
}

export interface CatalogueQuery {
  /** Words that must all appear in the id, name, vendor, code, paint name, NCS or tags (any case). */
  q?: string; kind?: string; vendor?: string; code?: string;
  /** #rrggbb: only materials within `near` (sRGB distance 0–1.7, default 0.08), nearest first. */
  color?: string; near?: number; tag?: string; favourites?: boolean; used?: boolean; source?: CatalogueEntry['source'];
}

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
export const colourDistance = (a: string, b: string) => { const p = rgb(a), q = rgb(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

/** Filter the catalogue. */
export function searchCatalogue(list: CatalogueEntry[], f: CatalogueQuery): CatalogueEntry[] {
  const words = (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  let out = list.filter((e) => {
    if (f.kind && e.kind !== f.kind) return false;
    if (f.source && e.source !== f.source) return false;
    if (f.vendor && e.paint?.vendor !== f.vendor.toLowerCase()) return false;
    if (f.code && (e.paint?.code ?? '').toLowerCase() !== f.code.toLowerCase()) return false;
    if (f.tag && !e.tags.includes(f.tag)) return false;
    if (f.favourites && !e.favourite) return false;
    if (f.used && !e.uses) return false;
    if (f.color && colourDistance(e.color, f.color) > (f.near ?? 0.08)) return false;
    if (!words.length) return true;
    const hay = [e.id, e.name, e.kind, e.paint?.vendor, e.paint?.code, e.paint?.name, e.paint?.ncs, ...e.tags].filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  if (f.color) out = out.sort((a, b) => colourDistance(a.color, f.color!) - colourDistance(b.color, f.color!));
  return out;
}

// ---- where a material is used -------------------------------------------------------------------------------------

export interface FaceSample {
  /** Along the wall's axis, as finish bands' a/b (straight walls: the world axis; angled: metres from `from`). */
  at: number; dl: number;
  /** Net face height here (openings cut out), metres. */
  h: number;
  /** The openings here: [sill, head] above the floor. */
  open: [number, number][];
  room: string | null;
}
export interface WallFace {
  wall: Wall; wi: number; side: string;
  /** The face's full height. */
  H: number;
  /** The file's finish keys that name this face. */
  keys: string[];
  samples: FaceSample[];
}
export interface FloorRooms { key: string; label: string; ri: number; area: number; contains: (p: [number, number]) => boolean;
  /** Whether a point is on its floor inside the walls (#712): what a wall face there looks into. */
  faces: (p: [number, number]) => boolean }

export function roomsOf(h: House, fi: number): FloorRooms[] {
  const out: FloorRooms[] = [];
  h.floors[fi].rooms.forEach((room, ri) => {
    try {
      const g = roomGeometry({ rects: room.rects, points: room.points }), inside = roomInside(h.floors[fi], room);
      out.push({ key: room.key, label: room.name || room.key, ri, area: inside.area, contains: (p) => g.contains(p), faces: (p) => inside.contains(p) });
    }
    catch { /* an unusable outline has no area and faces nothing */ }
  });
  return out;
}

/** Each wall face of a floor, sampled every 5 cm: which room it faces there and its net height. */
export function wallFaces(h: House, fi: number, rooms = roomsOf(h, fi)): WallFace[] {
  const f = h.floors[fi], out: WallFace[] = [], step = 0.05;
  f.walls.forEach((w) => {
    const m = /walls\[(\d+)\]$/.exec(w.src);
    if (!m) return;
    let a: [number, number], u: [number, number], len: number, t: number;
    if (w.line) { const [p, q, th] = w.line; len = Math.hypot(q[0] - p[0], q[1] - p[1]); a = p; u = len ? [(q[0] - p[0]) / len, (q[1] - p[1]) / len] : [1, 0]; t = th; }
    else { const ang = ((w.angle ?? 0) * Math.PI) / 180; a = w.origin ?? [w.rect[0], w.rect[1]]; u = [Math.cos(ang), Math.sin(ang)]; len = w.length ?? 0; t = w.thickness ?? 0.1; }
    if (len <= 0) return;
    const angled = w.angle !== undefined && !w.line;
    const nrm: [number, number] = [-u[1], u[0]];
    const H = wallTop(w, f), n = Math.max(1, Math.ceil(len / step)), dl = len / n;
    const sillHead = (o: Wall['ops'][number]): [number, number] => [o.sill ?? (o.kind === 'window' ? f.sill : 0), (o.kind === 'window' ? o.head ?? f.head : o.kind === 'door' ? leafHeight(o.head, f) : o.head ?? f.door_height)];
    for (const left of [true, false]) {
      let side: string, keys: string[];
      if (angled) { side = left ? 'left' : 'right'; keys = [side]; }
      else {
        side = w.horiz ? ((left ? u[0] >= 0 : u[0] < 0) ? 'n' : 's') : ((left ? u[1] >= 0 : u[1] < 0) ? 'w' : 'e');
        keys = [side, left ? 'left' : 'right'];
      }
      const samples: FaceSample[] = [];
      for (let k = 0; k < n; k++) {
        const s = (k + 0.5) * dl, p: [number, number] = [a[0] + u[0] * s, a[1] + u[1] * s];
        const along = angled ? s : (w.horiz ? p[0] : p[1]);
        const open = w.ops.filter((o) => along >= o.a && along <= o.b).map(sillHead);
        const cut = open.reduce((mx, [sl, hd]) => Math.max(mx, Math.max(0, hd - sl)), 0);
        const d = (t / 2 + 0.06) * (left ? 1 : -1), q: [number, number] = [p[0] + nrm[0] * d, p[1] + nrm[1] * d];
        samples.push({ at: along, dl, h: Math.max(0, H - cut), open, room: rooms.find((r) => r.faces(q))?.label ?? null });
      }
      out.push({ wall: w, wi: Number(m[1]), side, H, keys, samples });
    }
  });
  return out;
}

export interface RoomUse { floor: string; room: string; floorArea: number; wallArea: number; /** when it is on a ceiling (#892) */ ceilingArea?: number }
export interface MaterialUsage {
  id: string;
  rooms: RoomUse[];
  /** Totals, m²: room floors and wall faces looking into rooms (net of openings). */
  floorArea: number; wallArea: number; ceilingArea?: number;
  /** Every place in the file that names it, as a path ("floors.0.walls.2.finish.n"). */
  places: string[];
}

/** Where a material is used: per room its floor area and the wall area facing the room in it, and every place in the file. */
export function materialUsage(raw: any, h: House, id: string): MaterialUsage {
  const by = new Map<string, RoomUse>();
  const get = (floor: string, room: string) => by.get(floor + '|' + room) ?? by.set(floor + '|' + room, { floor, room, floorArea: 0, wallArea: 0 }).get(floor + '|' + room)!;
  h.floors.forEach((f, fi) => {
    const rooms = roomsOf(h, fi);
    for (const r of rooms) if (h.floors[fi].rooms[r.ri].floor === id) get(f.id, r.label).floorArea += r.area;
    for (const r of rooms) { const room = f.rooms[r.ri]!; if (room.ceiling === id) { const u = get(f.id, r.label); u.ceilingArea = (u.ceilingArea ?? 0) + ceilingArea(h, f, room); } }
    for (const face of wallFaces(h, fi, rooms)) {
      const base = (face.wall.finish as Record<string, string> | undefined)?.[face.side] ?? face.wall.material;
      const bands = (face.wall.bands as Record<string, FinishBand[]> | undefined)?.[face.side] ?? [];
      for (const s of face.samples) {
        if (!s.room) continue;
        let rest = s.h, mine = 0;
        for (const b of bands) {
          if (s.at < (b.a ?? -Infinity) || s.at > (b.b ?? Infinity)) continue;
          let z = overlap(b.z0 ?? 0, b.z1 ?? face.H, 0, face.H);
          for (const [sl, hd] of s.open) z -= overlap(b.z0 ?? 0, b.z1 ?? face.H, sl, hd);
          z = Math.max(0, z); rest -= z;
          if (b.material === id) mine += z;
        }
        if (base === id) mine += Math.max(0, rest);
        if (mine > 0) get(f.id, s.room).wallArea += mine * s.dl;
      }
    }
  });
  const rooms = [...by.values()].map((r) => ({ ...r, floorArea: r2(r.floorArea), wallArea: r2(r.wallArea), ...(r.ceilingArea ? { ceilingArea: r2(r.ceilingArea) } : {}) })).filter((r) => r.floorArea || r.wallArea || r.ceilingArea);
  const lids = rooms.reduce((s, r) => s + (r.ceilingArea ?? 0), 0);
  return {
    id, rooms,
    floorArea: r2(rooms.reduce((s, r) => s + r.floorArea, 0)), wallArea: r2(rooms.reduce((s, r) => s + r.wallArea, 0)), ...(lids ? { ceilingArea: r2(lids) } : {}),
    places: materialRefs(raw, id).map((p) => p.join('.')),
  };
}
