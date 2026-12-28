// Headless plan preview: SVG layers in house coordinates (shared with the browser plan: planBounds,
// itemSvg, wallSvg) and a PNG rasterised without Chrome by resvg's WebAssembly build.
import { FLOOR_STRUCTURE } from '../geom/stair-layout.ts';
import { roomInside } from '../geom/room-inside.ts';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Floor, Item, Rect } from '../core/spec.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { planBounds, roomLabelSvg } from '../app/plan.ts';
import { placeRoomLabels } from '../geom/plan-labels.ts';
import { OUTSIDE, PAPER, ROOM } from '../app/plan-style.ts';
import { deviceSymbols, devicesSvg } from '../app/plan-devices.ts';
import { coveringSvg } from '../geom/plan-coverings.ts';
import { itemFootprint as floorItemFootprint, itemSvg, planItemSymbol, type WellWords } from '../app/plan-items.ts';
import { wallSvg } from '../app/plan-walls.ts';
import type { House } from '../core/spec.ts';
import { anchorLayers } from './raster-safe.ts';
import { featureBounds, siteBounds, sitePlanSvg } from '../app/plan-site.ts';
import { itemFootprint } from '../geom/site-features.ts';

export type Layer = 'rooms' | 'walls' | 'furniture' | 'devices' | 'labels' | 'ids' | 'relief';
export const LAYERS: Layer[] = ['rooms', 'walls', 'furniture', 'devices', 'labels', 'ids', 'relief'];
export const DEFAULT_LAYERS: Layer[] = ['rooms', 'walls', 'furniture', 'devices', 'labels'];

export interface PlanOptions {
  layers?: Layer[];
  pixels?: number;          // pixel budget (width x height); default 400 000
  focus?: string;           // item id / uid, room key or wall src: crop to it
  bounds?: Rect;            // crop to exactly these metres
  margin?: number;          // metres around the plan or focus (default .6; .. 1.5 for a focus)
  font?: boolean;           // false: the caller has no font for text, so text layers are dropped
}
export interface Note { kind: string; id: string; reason: string }
export interface Group { reason: string; count: number; ids: string[] }   // ids: the first few
export interface PlanResult {
  svg: string; width: number; height: number; pxPerMetre: number;
  extent: Rect;             // metres, x east / y north: the area drawn
  layers: Layer[]; omitted: Group[]; approximate: Group[];
}

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function things(f: Floor): Item[] { return [...f.furniture, ...f.devices]; }

/** Metres box of an item as the plan draws it, or undefined when the plan cannot place it. */
export function itemRect(it: Item): Rect | undefined {
  if (it.rect) return it.rect;
  if (!it.at) return;
  const [x, y] = it.at.map(Number);
  const r = it.type === 'cylinder' ? Number(it.r ?? .3) : undefined;
  const w = r ? r * 2 : Number(it.size?.[0] ?? 1), d = r ? r * 2 : Number(it.size?.[1] ?? 1);
  const rad = Number(it.rot ?? 0) * Math.PI / 180, c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const dx = (w * c + d * s) / 2, dy = (w * s + d * c) / 2;
  return [x - dx, y - dy, x + dx, y + dy];
}

/** The box a focus names on this floor: an item (id or uid), a room (key), a stair or a wall (src). */
export function focusRect(f: Floor, focus: string): Rect | undefined {
  const it = things(f).find(i => i.uid === focus || i.id === focus || i.src === focus);
  if (it) return itemRect(it);
  const lamp = f.lamps.find(i => i.id === focus || i.src === focus || i.uid === focus);
  const symbol = deviceSymbols(f).find(s => s.src === focus || s.uid === (lamp?.uid ?? focus));
  if (symbol) return union(symbol.points.map(([x, y]) => [x, y, x, y]));
  const room = f.rooms.find(r => r.key === focus);
  if (room) return union(room.rects);
  const stair = f.stairs.find(st => st.src === focus);
  if (stair) return stair.rect;
  return f.walls.find(w => w.src === focus)?.rect;
}
export function floorHasFocus(f: Floor, focus: string) { return focusRect(f, focus) !== undefined; }

/** The 3D box (house metres, z up) of a focus for the iso view: its plan box from focusRect, and its
 *  height: a stair from where it starts to its rise, an item from its own z (one metre tall unless it
 *  says otherwise), anything else the floor's full height. */
export function focusBox3(f: Floor, focus: string): [number, number, number, number, number, number] | undefined {
  const r = focusRect(f, focus);
  if (!r) return;
  let z0 = f.z, z1 = f.z + f.height;
  const st = f.stairs.find(s => s.src === focus);
  const it = things(f).find(i => i.uid === focus || i.id === focus || i.src === focus);
  if (st) {
    z0 = f.z + Number(st.z ?? 0);
    z1 = z0 + Number(st.rise ?? f.height + FLOOR_STRUCTURE);
  } else if (it) {
    z0 = f.z + Number(it.z ?? 0);
    z1 = z0 + (typeof it.height === 'number' ? it.height : 1);
  }
  return [r[0], r[1], z0, r[2], r[3], z1];
}

function union(rs: Rect[]): Rect | undefined {
  return rs.length ? [Math.min(...rs.map(r => r[0])), Math.min(...rs.map(r => r[1])),
    Math.max(...rs.map(r => r[2])), Math.max(...rs.map(r => r[3]))] : undefined;
}

function audit(f: Floor, layers: Layer[]) {
  const omitted: Note[] = [], approximate: Note[] = [];
  if (layers.includes('furniture') || layers.includes('devices')) {
    const items = [...(layers.includes('furniture') ? f.furniture : []), ...(layers.includes('devices') ? f.devices.filter(d => d.kind !== 'listening') : [])];
    for (const it of items) {
      const id = it.uid, footprint = floorItemFootprint(it);
      if (!footprint) omitted.push({ kind: 'item', id, reason: 'no position or size' });
      else if (it.model) approximate.push({ kind: 'item', id, reason: 'drawn as a dashed footprint, not the model' });
      else if (planItemSymbol(it.type, footprint.w, footprint.d, it) === undefined) approximate.push({ kind: 'item', id, reason: `no plan symbol for type '${it.type}': plain box` });
    }
  }
  if (f.walls.some(w => w.angle != null)) approximate.push({ kind: 'walls', id: f.walls.filter(w => w.angle != null).map(w => w.src).join(','), reason: 'angled wall joins are mitred approximately' });
  if (f.rooms.some(r => r.points)) approximate.push({ kind: 'rooms', id: f.rooms.filter(r => r.points).map(r => r.key).join(','), reason: 'polygon rooms drawn by their outline' });
  return { omitted: group(omitted), approximate: group(approximate) };
}

function group(notes: Note[]): Group[] {
  const by = new Map<string, Group>();
  for (const n of notes) {
    const g = by.get(n.reason) ?? by.set(n.reason, { reason: n.reason, count: 0, ids: [] }).get(n.reason)!;
    g.count++;
    if (g.ids.length < 6) g.ids.push(n.id);
  }
  return [...by.values()];
}

/** Same markup as the browser's planDrawing(f, true) when every layer is on, so coordinates agree. */
export function planLayers(f: Floor, layers: Layer[], called?: WellWords): string {
  const rooms: string[] = [], names: string[] = [];
  const has = (l: Layer) => layers.includes(l);
  const places = has('labels') ? placeRoomLabels(f) : [];
  for (const [index, room] of f.rooms.entries()) {
    if (has('rooms')) {
      const path = room.points ? 'M' + room.points.join(' L') + 'Z' :
        room.rects.map(([x,y,u,v]) => 'M'+x+' '+y+'H'+u+'V'+v+'H'+x+'Z').join(' ');
      rooms.push(`<path data-room-index="${index}" d="${path}" fill="${room.floor === null ? OUTSIDE : ROOM}" data-src="${String(room.src).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}"/>`);
    }
    if (has('labels')) {
      const { net: area } = roomInside(f, room), pl = places[index];     // inside the walls, less voids and hatches
      names.push(roomLabelSvg(room.name || room.key, pl.x, pl.y, area, pl.scale, pl.area));
    }
  }
  if (has('ids')) {
    for (const it of things(f)) {
      const r = itemRect(it);
      if (!r || !it.uid) continue;
      names.push(`<text transform="translate(${(r[0]+r[2])/2} ${(r[1]+r[3])/2}) scale(1 -1)" text-anchor="middle" font-family="sans-serif" font-size=".1" stroke="white" stroke-width=".04" paint-order="stroke" fill="#7a2a1e">${esc(it.uid)}</text>`);
    }
  }
  const furniture = has('furniture') || has('devices') ? itemSvg({
    ...f, furniture: has('furniture') ? f.furniture : [], stairs: has('furniture') ? f.stairs : [], wells: has('furniture') ? f.wells : [],
    devices: has('devices') ? f.devices.filter(d => d.kind !== 'listening') : [],
  }, called) : '';
  const walls = has('walls') ? wallSvg(f) + coveringSvg(f) : '';
  return `<g transform="scale(1 -1)">${rooms.join('')}${furniture}${walls}${has('devices') ? devicesSvg(f) : ''}${names.join('')}</g>`;
}

export function planPreview(f: Floor, opt: PlanOptions = {}): PlanResult {
  let layers = opt.layers ?? DEFAULT_LAYERS;
  const notes = audit(f, layers);
  const extra: Note[] = [];
  if (opt.font === false) {
    const dropped = layers.filter(l => l === 'labels' || l === 'ids');
    layers = layers.filter(l => l !== 'labels' && l !== 'ids');
    for (const l of dropped) extra.push({ kind: 'layer', id: l, reason: 'no font available for PNG text (set HOME_STUDIO_FONT)' });
    notes.omitted.push(...group(extra));
  }
  let box = planBounds(f), margin = opt.margin ?? .6;
  if (opt.focus) {
    const r = focusRect(f, opt.focus);
    if (!r) throw Error(`No item, room or wall '${opt.focus}' on floor ${f.id}`);
    margin = opt.margin ?? 1.5;
    const cx = (r[0]+r[2])/2, cy = (r[1]+r[3])/2, hw = Math.max((r[2]-r[0])/2, 1), hh = Math.max((r[3]-r[1])/2, 1);
    box = [cx-hw, cy-hh, cx+hw, cy+hh];
  }
  if (opt.bounds) { box = opt.bounds; margin = opt.margin ?? 0; }
  const [x, y, u, v] = [box[0]-margin, box[1]-margin, box[2]+margin, box[3]+margin];
  const w = u - x, h = v - y;
  const budget = Math.max(2500, opt.pixels ?? 400_000);
  const k = Math.sqrt(budget / (w * h));              // pixels per metre
  const width = Math.max(1, Math.floor(w * k)), height = Math.max(1, Math.floor(h * k));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${-v} ${w} ${h}" width="${width}" height="${height}">` +
    `<rect x="${x}" y="${-v}" width="${w}" height="${h}" fill="${PAPER}"/>${planLayers(f, layers)}</svg>`;
  return { svg, width, height, pxPerMetre: Number(k.toFixed(2)), extent: [x, y, u, v].map(n => Number(n.toFixed(3))) as Rect,
    layers, ...notes };
}

// --- the site ---------------------------------------------------------------------------------

/** The box a focus names in the garden: a feature or an outdoor thing (id or uid). */
export function siteFocusRect(house: House, focus: string): Rect | undefined {
  const f = house.site.features?.find((x) => x.uid === focus || x.id === focus || x.src === focus);
  if (f) return featureBounds(f);
  const it = house.site.outdoor.find((i) => i.uid === focus || i.id === focus || i.src === focus);
  if (!it) return;
  const q = itemFootprint(it);
  if (q) return [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))];
  return it.at ? itemRect({ ...it, size: it.size ?? [1, 1] }) : undefined;
}

/** The site plan (`preview --view plan --floor site`): the plot, the house's footprint (its base
 *  floor's rooms and walls), the garden's features, the outdoor things and their names. Layers:
 *  rooms and walls (the house), furniture (outdoor things), labels, ids. */
export function sitePreview(house: House, opt: PlanOptions = {}): PlanResult {
  let layers = opt.layers ?? DEFAULT_LAYERS;
  const omitted: Note[] = [], approximate: Note[] = [];
  if (opt.font === false) {
    for (const l of layers.filter((x) => x === 'labels' || x === 'ids')) omitted.push({ kind: 'layer', id: l, reason: 'no font available for PNG text (set HOME_STUDIO_FONT)' });
    layers = layers.filter((l) => l !== 'labels' && l !== 'ids');
  }
  const has = (l: Layer) => layers.includes(l);
  if (has('furniture')) {
    for (const it of house.site.outdoor) {
      if (it.model) approximate.push({ kind: 'item', id: it.uid, reason: 'drawn as a dashed footprint, not the model' });
      else if (!it.at && !it.rect && !(it.type === 'stones' && Array.isArray(it.points))) omitted.push({ kind: 'item', id: it.uid, reason: 'no position or size' });
      else if (!['tree', 'bush', 'stones'].includes(it.type) && !itemFootprint(it)) approximate.push({ kind: 'item', id: it.uid, reason: 'no size: drawn 1 m across' });
    }
  }
  let box = siteBounds(house), margin = opt.margin ?? 1;
  if (opt.focus) {
    const r = siteFocusRect(house, opt.focus);
    if (!r) throw Error(`No feature or outdoor thing '${opt.focus}' in the garden`);
    margin = opt.margin ?? 1.5;
    const cx = (r[0] + r[2]) / 2, cy = (r[1] + r[3]) / 2, hw = Math.max((r[2] - r[0]) / 2, 1), hh = Math.max((r[3] - r[1]) / 2, 1);
    box = [cx - hw, cy - hh, cx + hw, cy + hh];
  }
  if (opt.bounds) { box = opt.bounds; margin = opt.margin ?? 0; }
  const [x, y, u, v] = [box[0] - margin, box[1] - margin, box[2] + margin, box[3] + margin];
  const w = u - x, h = v - y;
  const k = Math.sqrt(Math.max(2500, opt.pixels ?? 400_000) / (w * h));
  const width = Math.max(1, Math.floor(w * k)), height = Math.max(1, Math.floor(h * k));
  const body = sitePlanSvg(house, { house: has('rooms') || has('walls'), items: has('furniture'), labels: has('labels'), ids: has('ids'), relief: has('relief') });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${-v} ${w} ${h}" width="${width}" height="${height}">` +
    `<rect x="${x}" y="${-v}" width="${w}" height="${h}" fill="${PAPER}"/>${body}</svg>`;
  return { svg, width, height, pxPerMetre: Number(k.toFixed(2)), extent: [x, y, u, v].map((n) => Number(n.toFixed(3))) as Rect,
    layers, omitted: group(omitted), approximate: group(approximate) };
}

// --- raster -----------------------------------------------------------------------------------

const FONTS: [string, string][] = [
  ['/System/Library/Fonts/Supplemental/Arial.ttf', 'Arial'],
  ['/System/Library/Fonts/Helvetica.ttc', 'Helvetica'],
  ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 'DejaVu Sans'],
  ['/usr/share/fonts/dejavu/DejaVuSans.ttf', 'DejaVu Sans'],
  ['/usr/share/fonts/TTF/DejaVuSans.ttf', 'DejaVu Sans'],
  ['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 'Liberation Sans'],
];
/** The font PNG text uses: HOME_STUDIO_FONT=<file>[,<family>] or a common system sans. */
export function findFont(): { file: string; family: string } | undefined {
  const env = process.env.HOME_STUDIO_FONT;
  if (env) { const [file, family] = env.split(','); return existsSync(file) ? { file, family: family || 'sans-serif' } : undefined; }
  const hit = FONTS.find(([f]) => existsSync(f));
  return hit && { file: hit[0], family: hit[1] };
}

let ready: Promise<unknown> | undefined;
export async function rasterise(svg: string, width: number, font = findFont()): Promise<Uint8Array> {
  const { initWasm, Resvg } = await import('@resvg/resvg-wasm');
  ready ??= readFile(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')).then(b => initWasm(b));
  await ready;
  const fontBuffers = font ? [new Uint8Array(await readFile(font.file))] : [];
  try {
    const r = new Resvg(anchorLayers(svg), { fitTo: { mode: 'width', value: width },
      font: { fontBuffers, defaultFontFamily: font?.family, sansSerifFamily: font?.family, loadSystemFonts: false } });
    const out = r.render().asPng();
    r.free();
    return out;
  } catch (e) {
    // the renderer can abort inside its WebAssembly: say what can be done instead of its bare message
    throw Error(`The PNG renderer failed on this drawing. Write SVG instead (--out name.svg), or try another crop or --pixels. (${(e as Error).message})`);
  }
}
