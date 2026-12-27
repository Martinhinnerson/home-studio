// Trees from open data (#726): a canopy height model (CHM, such as Skogsstyrelsen's "Trädhöjd laserdata": 1 m cells,
// heights above the ground) and OpenStreetMap trees become site trees with real positions, heights and crown sizes.
// Pure: no file or network access. `home-studio site trees` (src/cli/site.ts) reads the files and writes the house.
//
// - tree tops: local maxima of the CHM in a circle that grows with the height (Popescu & Wynne's window for conifers),
//   at or above a minimum height; a top inside a taller tree's crown, or closer than a spacing to one, is the same tree
// - crown: the connected cells around a top that are at least half its height and go no higher on the way out,
//   claimed tallest tree first (so two crowns never share a cell); its radius is that of a circle of the same area, capped
// - shape: a conifer when the crown is narrow for the height, a birch when it is fairly narrow, else a round broadleaf.
//   Heights alone cannot tell a pine from a spruce: a pine is only one that open data names, or what the caller says
//   the conifers are (`conifers`)
// - the trunk: the part of the height under the crown, never less than a fifth or more than three fifths of it
import type { House, Item, P2 } from '../core/spec.ts';
import { latLonToModel, latLonToTm, modelToLatLon, type SiteGeo } from '../core/geo.ts';
import { converter, geoJsonSystem, systemOf, type System } from '../io/crs.ts';
import type { SurveyGrid } from '../io/terrain-grid.ts';
import { footprint, houseHoles, itemFootprint } from './site-features.ts';
import { buildings } from '../core/outbuild.ts';
import { ringToSite } from '../core/frame.ts';
import { areaOf, boundsOf, inside, type P } from './site-shape.ts';

/** A tree found in the data, in model metres. */
export interface FoundTree { at: P2; h: number; r: number; shape: 'round' | 'birch' | 'conifer' | 'pine'; source: 'chm' | 'osm'; /** open data names it a pine */ named?: boolean }
/** Why a found tree is not added. */
export type SkipReason = 'building' | 'paving' | 'road' | 'water' | 'hedge' | 'outside-plot' | 'near-tree' | 'near-chm';

export const CROWN_SHARE = 0.5;      // the crown is the region at or above this share of the top's height
export const MAX_CROWN = 10;         // no crown radius above this (m)
export const NEAR_TREE = 2;          // a found tree this close to a kept one is that tree (m)
const SPACING = 1.5;                 // tops closer than this are one tree (m)

const r1 = (v: number) => Math.round(v * 10) / 10;

/** The radius (m) of the circle a top must be the highest in: grows with the height. */
export const windowRadius = (h: number) => Math.max(1, (2.51503 + 0.00901 * h * h) / 2);

/** Conifer, birch or round from the crown radius and the height. */
export function shapeFor(h: number, r: number): FoundTree['shape'] {
  const k = r / h;
  return k < 0.22 ? 'conifer' : k < 0.32 ? 'birch' : 'round';
}

export interface Top { col: number; row: number; h: number; r: number }

/** Tree tops in a height raster (metres; NaN where there is none). `cell` is the side of a cell in metres; `box`
 *  [c0, r0, c1, r1] limits where tops are looked for (crowns may reach out of it). `merged` counts tops that were
 *  part of a taller tree. */
export function treeTops(values: ArrayLike<number>, width: number, height: number, cell: number, minHeight: number,
  box: [number, number, number, number] = [0, 0, width - 1, height - 1]): { tops: Top[]; merged: number } {
  const v = (c: number, r: number) => { const x = values[r * width + c]; return Number.isFinite(x) && x > 0 ? x : 0; };
  const [c0, rr0, c1, rr1] = [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(width - 1, box[2]), Math.min(height - 1, box[3])];
  const candidates: { col: number; row: number; h: number; i: number }[] = [];
  for (let row = rr0; row <= rr1; row++) {
    for (let col = c0; col <= c1; col++) {
      const h = v(col, row);
      if (h < minHeight) continue;
      const i = row * width + col, w = Math.ceil(windowRadius(h) / cell), w2 = (windowRadius(h) / cell) ** 2;
      let top = true;
      // the highest in its circle; of equal heights, the first one (row by row)
      for (let dr = -w; dr <= w && top; dr++) {
        const rr = row + dr;
        if (rr < 0 || rr >= height) continue;
        for (let dc = -w; dc <= w; dc++) {
          const cc = col + dc;
          if ((!dr && !dc) || cc < 0 || cc >= width || dr * dr + dc * dc > w2) continue;
          const o = v(cc, rr), j = rr * width + cc;
          if (o > h || (o === h && j < i)) { top = false; break; }
        }
      }
      if (top) candidates.push({ col, row, h, i });
    }
  }
  candidates.sort((a, b) => b.h - a.h || a.i - b.i);
  const owner = new Int32Array(width * height).fill(-1);
  const tops: Top[] = [];
  let merged = 0;
  for (const t of candidates) {
    if (owner[t.i] >= 0 || tops.some((o) => Math.hypot(o.col - t.col, o.row - t.row) * cell < Math.max(SPACING, 0.1 * t.h))) { merged++; continue; }
    const id = tops.length, floor = t.h * CROWN_SHARE, cap = Math.min(MAX_CROWN, Math.max(SPACING, 0.6 * t.h)) / cell;
    // the crown: grown from the top over cells at least half its height that do not climb (into another crown)
    const queue = [t.i];
    owner[t.i] = id;
    let count = 0;
    while (queue.length) {
      const i = queue.pop()!, col = i % width, row = (i - col) / width, h = v(col, row);
      count++;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const cc = col + dc, rr = row + dr;
        if ((!dr && !dc) || cc < 0 || rr < 0 || cc >= width || rr >= height) continue;
        const j = rr * width + cc, o = v(cc, rr);
        if (owner[j] >= 0 || o < floor || o > h + 0.5 || Math.hypot(cc - t.col, rr - t.row) > cap) continue;
        owner[j] = id;
        queue.push(j);
      }
    }
    const r = Math.min(MAX_CROWN, cap * cell, Math.sqrt((count * cell * cell) / Math.PI));
    tops.push({ col: t.col, row: t.row, h: t.h, r });
  }
  return { tops, merged };
}

/** Points of the model in the raster's system, and back. */
function projection(geo: SiteGeo, system: System) {
  const tm = system.tm!;
  return {
    toGrid: (p: P2): P2 => { const [lat, lon] = modelToLatLon(geo, p); return latLonToTm(lat, lon, tm); },
    toModel: (en: P2): P2 => { const [lon, lat] = converter(system, systemOf('EPSG:4326')!)(en); return latLonToModel(geo, lat, lon); },
  };
}

/** Trees in a canopy height model. `area` (model metres [x0, y0, x1, y1]) limits where tops are looked for; without
 *  it the whole raster. Heights in metres. */
export function chmTrees(grid: SurveyGrid, system: System, geo: SiteGeo, minHeight: number, area?: [number, number, number, number], conifers: 'conifer' | 'pine' = 'conifer'):
  { trees: FoundTree[]; merged: number; cells: number } {
  if (!system.tm) throw new Error(`${system.name} is in degrees: a canopy height model must be in metres (SWEREF 99 TM)`);
  const { toGrid, toModel } = projection(geo, system);
  let box: [number, number, number, number] = [0, 0, grid.width - 1, grid.height - 1];
  if (area) {
    const corners = ([[area[0], area[1]], [area[2], area[1]], [area[2], area[3]], [area[0], area[3]]] as P2[]).map(toGrid);
    const es = corners.map((p) => p[0]), ns = corners.map((p) => p[1]);
    box = [Math.floor((Math.min(...es) - grid.west) / grid.dx), Math.floor((grid.north - Math.max(...ns)) / grid.dy),
      Math.ceil((Math.max(...es) - grid.west) / grid.dx), Math.ceil((grid.north - Math.min(...ns)) / grid.dy)];
  }
  const cell = Math.sqrt(grid.dx * grid.dy);
  const { tops, merged } = treeTops(grid.values, grid.width, grid.height, cell, minHeight, box);
  const trees = tops.map((t): FoundTree => {
    const at = toModel([grid.west + t.col * grid.dx, grid.north - t.row * grid.dy]);
    const h = r1(t.h), r = r1(t.r);
    const shape = shapeFor(h, r);
    return { at: [r1(at[0]), r1(at[1])], h, r, shape: shape === 'conifer' ? conifers : shape, source: 'chm' };
  });
  return { trees, merged, cells: Math.max(0, box[2] - box[0] + 1) * Math.max(0, box[3] - box[1] + 1) };
}

/** A number of metres in an OSM tag ("12", "12 m", "12,5"), else NaN. */
const metres = (v: unknown): number => {
  if (typeof v === 'number') return v;
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?)?\s*$/i.exec(String(v ?? ''));
  return m ? Number(m[1].replace(',', '.')) : NaN;
};

/** natural=tree points and natural=wood (or landuse=forest) polygons in an OpenStreetMap GeoJSON export. A tree's
 *  height comes from `height` (default 8 m), its crown from `diameter_crown` (default a third of the height), its
 *  shape from `leaf_type` and `genus`/`species`/`taxon` (Betula is a birch, Pinus or "tall" a pine, Picea a spruce). Woods are counted, never filled. */
export function osmTrees(data: any, geo: SiteGeo, conifers: 'conifer' | 'pine' = 'conifer'): { trees: FoundTree[]; woods: { count: number; area: number } } {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('the OSM file is no GeoJSON FeatureCollection');
  const system = systemOf(geoJsonSystem(data) ?? 'EPSG:4326');
  if (!system) throw new Error(`the OSM file is in ${geoJsonSystem(data)}, which cannot be converted`);
  const toLonLat = converter(system, systemOf('EPSG:4326')!);
  const model = (c: unknown): P2 | null => {
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
    const [lon, lat] = toLonLat([c[0], c[1]]);
    return Number.isFinite(lat) ? latLonToModel(geo, lat, lon) : null;
  };
  const trees: FoundTree[] = [];
  let count = 0, area = 0;
  for (const f of data.features) {
    const p = { ...(f?.properties?.tags ?? {}), ...(f?.properties ?? {}) }, g = f?.geometry;
    if (p.natural === 'tree' && g?.type === 'Point') {
      const at = model(g.coordinates);
      if (!at) continue;
      const tagged = metres(p.height), h = tagged > 0 && tagged < 120 ? tagged : 8;
      const crown = metres(p.diameter_crown), r = Math.min(MAX_CROWN, crown > 0 ? crown / 2 : h / 3);
      const name = ['genus', 'species', 'taxon', 'genus:en', 'species:en', 'genus:sv', 'species:sv'].map((k) => p[k] ?? '').join(' ').toLowerCase();
      const guess = p.leaf_type === 'needleleaved' ? 'conifer' : p.leaf_type === 'broadleaved' ? 'round' : shapeFor(h, r);
      const shape = /betula|birch/.test(name) ? 'birch' : /\b(pinus|pine|tall)\b/.test(name) ? 'pine' : /\b(picea|spruce|gran)\b/.test(name) ? 'conifer'
        : guess === 'conifer' ? conifers : guess;
      trees.push({ at: [r1(at[0]), r1(at[1])], h: r1(h), r: r1(r), shape, source: 'osm', ...(shape === 'pine' && /\b(pinus|pine|tall)\b/.test(name) ? { named: true } : {}) });
    } else if ((p.natural === 'wood' || p.landuse === 'forest') && (g?.type === 'Polygon' || g?.type === 'MultiPolygon')) {
      count++;
      const polys: unknown[][] = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
      for (const rings of polys) {
        if (!Array.isArray(rings)) continue;
        rings.forEach((ring, k) => {
          const pts = Array.isArray(ring) ? ring.map(model).filter((q): q is P2 => !!q) : [];
          if (pts.length >= 3) area += (k ? -1 : 1) * areaOf([pts as P[]]);
        });
      }
    }
  }
  return { trees, woods: { count, area: Math.round(area) } };
}

/** The garden item for a found tree: `h` its height; the trunk the part under the crown as the round and birch shapes
 *  draw it, within a fifth to three fifths of the height. */
export function treeItem(t: FoundTree): Record<string, unknown> {
  const under = t.shape === 'birch' ? t.h - 2.1 * t.r : t.h - 1.6 * t.r;
  const trunk = r1(Math.min(0.6 * t.h, Math.max(0.2 * t.h, under)));
  return { type: 'tree', ...(t.shape === 'round' ? {} : { shape: t.shape }), at: t.at, r: t.r, h: t.h, ...(t.shape === 'conifer' || t.shape === 'pine' ? {} : { trunk }), source: t.source };
}

export interface TreesPlan {
  /** the items to add to site.outdoor */
  add: Record<string, unknown>[];
  /** indices into site.outdoor to remove: earlier trees of the same source, and guessed ones with replaceGuessed */
  remove: number[];
  replaced: number;
  removedGuessed: number;
  kept: { hand: number; guessed: number; other: number };
  skipped: Partial<Record<SkipReason, number>>;
  /** nothing would change */
  unchanged: boolean;
}

export interface TreesOptions {
  /** which sources were read: their earlier trees are replaced */
  sources: ('chm' | 'osm')[];
  replaceGuessed?: boolean;
  /** also outside the plot */
  all?: boolean;
}

const canonical = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/** What `site trees` does to a house with these found trees (CHM ones first: an OSM tree next to one is left out).
 *  `raw` is the house file's own site.outdoor list (to tell an unchanged run). */
export function planTrees(house: House, raw: unknown[], found: FoundTree[], opts: TreesOptions): TreesPlan {
  const remove: number[] = [], keptAt: P2[] = [];
  let replaced = 0, removedGuessed = 0;
  const kept = { hand: 0, guessed: 0, other: 0 };
  house.site.outdoor.forEach((it: Item, i) => {
    if (it.type !== 'tree') return;
    const src = typeof it.source === 'string' ? it.source : undefined;
    if (src && (opts.sources as string[]).includes(src)) { remove.push(i); replaced++; return; }
    if (it.guessed === 'all') {
      if (opts.replaceGuessed) { remove.push(i); removedGuessed++; return; }
      kept.guessed++;
    } else if (src) kept.other++;
    else kept.hand++;
    if (it.at) keptAt.push([Number(it.at[0]), Number(it.at[1])]);
  });

  // where a tree cannot stand
  const zones: [Exclude<SkipReason, 'outside-plot' | 'near-tree' | 'near-chm'>, P[]][] = [];
  const byFeature: Record<string, SkipReason> = { road: 'road', path: 'road', driveway: 'road', paving: 'paving', deck: 'paving', terrace: 'paving',
    water: 'water', pool: 'water', hedge: 'hedge' };
  for (const f of house.site.features ?? []) { const why = byFeature[f.type]; if (why) for (const q of footprint(f)) zones.push([why as any, q]); }
  const byItem: Record<string, SkipReason> = { paving: 'paving', pergola: 'paving', water: 'water', shed: 'building', hedge: 'hedge' };
  for (const it of house.site.outdoor) { const why = byItem[it.type], q = why && itemFootprint(it); if (q) zones.push([why as any, q as P[]]); }
  const rect = (q: number[]): P[] => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]];
  const homes: P[][] = [...houseHoles(house)];
  const fp = house.site.footprint;
  if (fp && fp.every(Number.isFinite) && fp[2] > fp[0]) homes.push(rect(fp));
  for (const [, fs] of buildings(house.floors)) {
    const b = boundsOf(fs[0].walls.filter((w) => w.outer).map((w) => rect(w.rect)));
    if (b) homes.push(ringToSite(fs[0].frame, rect(b)) as P[]);
  }
  const parcel = house.site.parcel?.outline;
  const plot = (p: P) => parcel && parcel.length >= 3 ? inside(p, parcel as P[])
    : p[0] >= house.site.plot[0] && p[0] <= house.site.plot[2] && p[1] >= house.site.plot[1] && p[1] <= house.site.plot[3];

  const skipped: TreesPlan['skipped'] = {};
  const skip = (why: SkipReason) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const placed: FoundTree[] = [];
  for (const t of found) {
    const p = t.at as P;
    if (!opts.all && !plot(p)) { skip('outside-plot'); continue; }
    if (homes.some((q) => inside(p, q))) { skip('building'); continue; }
    const zone = zones.find(([, q]) => inside(p, q));
    if (zone) { skip(zone[0]); continue; }
    if (keptAt.some((k) => Math.hypot(k[0] - p[0], k[1] - p[1]) < NEAR_TREE)) { skip('near-tree'); continue; }
    const near = t.source === 'osm' ? placed.findIndex((c) => c.source === 'chm' && Math.hypot(c.at[0] - p[0], c.at[1] - p[1]) < NEAR_TREE + 0.5) : -1;
    if (near >= 0) {
      // the height data's tree stands, but what open data says it is counts: it cannot tell a pine itself
      if (t.named) placed[near] = { ...placed[near]!, shape: 'pine' };
      skip('near-chm');
      continue;
    }
    placed.push(t);
  }
  const add = placed.map(treeItem);
  // a run that finds the trees it found before changes nothing
  const before = remove.map((i) => canonical(raw[i])).sort(), after = add.map(canonical).sort();
  const unchanged = !removedGuessed && before.length === after.length && before.every((x, k) => x === after[k]);
  return { add, remove, replaced, removedGuessed, kept, skipped, unchanged };
}
