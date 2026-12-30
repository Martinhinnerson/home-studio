// Does each plant fit its place (#1015)? The growing zone, the sun, the soil and how wet it is, and the room it needs when
// grown, held against the plant library's record. Pure and read only: worked out each time, never stored.
//
// A finding is advice, not a fault: `problem` (it is not expected to live or do well there), `caution` (look at it) or
// `note` (worth knowing). What is not known is not judged: no zone on the plot, no soil, a plant the library lacks. The
// limits are general rules of thumb, the same for every garden; docs/garden-plan.md (Place and fit) says where they come
// from. NOT JUDGED: a crown that grows over a window or a roof, soil pH (the plot has none), and a cultivar that differs from
// its record (the record's note goes with a finding about the zone).
import { crownOf } from './crowns.ts';
import { bedGround, ZONE_MAP, ZONE_MAX, type Moisture as Wetness, type Soil as Ground } from './climate.ts';
import { showLength } from './display-units.ts';
import { toSite } from './frame.ts';
import { plantedThings, type PlantedThing } from './garden-planted.ts';
import { findPlant, plantCertainty, type Certainty, type Plant } from './garden-plants.ts';
import { gardenSun, placedHedge, spread, stretches, type GardenSun, type GardenSunPlace, type SunClass, type SunPatch } from './garden-sun.ts';
import type { ContextBuilding } from './geo.ts';
import type { House, Item, P2, SiteFeature } from './spec.ts';
import { wallPieces } from '../geom/clearance.ts';
import { standing } from '../geom/outdoor-level.ts';
import { plantingItems } from '../geom/planting.ts';
import { distPointSeg } from '../geom/setbacks.ts';
import { footprint, itemFootprint, runsOf } from '../geom/site-features.ts';
import { areaOf, inside } from '../geom/site-shape.ts';

export const FIT_LEVELS = ['problem', 'caution', 'note'] as const;
export type FitLevel = (typeof FIT_LEVELS)[number];
export type FitKind = 'hardiness' | 'sun' | 'soil' | 'moisture' | 'space';

/** Metres a plant may be too close before it is said: a plant's place in a drawing is no better than this. */
export const SLACK = 0.1;
/** The plants of a bed may need this many times its area before it is crowded: neighbours grow into each other's edges, and
 *  the outermost hang over the bed's. */
export const CROWDED = 1.2;
/** Metres between the points a hedge is measured at. */
const STEP = 0.25;
/** At most this many of a planting's plants have their sun worked out: they stand for the rest. */
const SAMPLE = 12;

export interface FitFinding {
  level: FitLevel;
  kind: FitKind;
  /** The thing's uid; for a plant listed in a bed, or the bed as a whole, the bed's. Null: the whole garden. */
  uid: string | null;
  src: string | null;
  /** The drawn bed it stands in; null: in none. */
  bed: string | null;
  /** The plant's id; null: about several plants, or the garden. */
  plant: string | null;
  /** Whom it is about, what is said, and both as a sentence. */
  who: string;
  what: string;
  text: string;
  /** The numbers and words it was judged by. */
  used: Record<string, number | string | string[] | null>;
  /** How sure the plant record is of what was used. */
  certainty: Certainty;
  /** What the record says besides. */
  record_note?: string;
}
export interface FitGroup { bed: string | null; name: string; plants: number; findings: FitFinding[] }
export interface GardenFit {
  zone: number | null;
  /** False: the house has no position, so nothing is said about the sun. */
  sun: boolean;
  /** About the garden as a whole. */
  garden: FitFinding[];
  groups: FitGroup[];
  counts: Record<FitLevel, number>;
  /** Things and rows judged; those with a plant the library lacks; those that do not say which plant they are. */
  judged: number;
  unknown: { plant: string; count: number }[];
  no_plant: number;
}

type Shape = { points: P2[]; line: boolean; width: number };
interface Placed { t: PlantedThing; plant: Plant; shape: Shape | null; tree: boolean }

const metres = (m: number) => showLength(m, (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} m`);
const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
const mid = ([a, b]: [number, number]) => (a + b) / 2;
const zones = (z: number) => (z === 1 ? 'growing zone 1' : `growing zones 1 to ${z}`);
const list = (words: readonly string[], or = 'or') => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${or} ${words.at(-1)}`);

/** What a thing's sizes and place are read from, by its uid. */
interface Sources { items: Map<string, Item>; features: Map<string, SiteFeature>; plantings: Map<string, Item[]> }
function sourcesOf(house: House): Sources {
  const plantings = new Map<string, Item[]>();
  for (const it of plantingItems(house)) {
    const id = String((it as { planting?: unknown }).planting);
    plantings.set(id, [...(plantings.get(id) ?? []), it]);
  }
  return { items: new Map(house.site.outdoor.map((it) => [it.uid, standing(house, it)])), features: new Map((house.site.features ?? []).map((f) => [f.uid, f])), plantings };
}

/** The middle line of a hedge, its width and its height over the ground. */
function hedgeOf(t: PlantedThing, s: Sources): { lines: [P2, P2][]; width: number; height: number; z: number } | null {
  const f = s.features.get(t.uid), it = s.items.get(t.uid);
  if (f) return { lines: stretches(f.points, f.closed, f.gates), width: f.width ?? 0.7, height: f.height ?? 1.2, z: f.z };
  const h = it && placedHedge(it);
  return h ? { lines: [[h.a, h.b]], width: h.width, height: h.height, z: Number(it.z ?? 0) } : null;
}
const along = (lines: [P2, P2][], step: number): P2[] => lines.flatMap(([a, b]) => {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  return Array.from({ length: n }, (_, i): P2 => [a[0] + ((b[0] - a[0]) * (i + 0.5)) / n, a[1] + ((b[1] - a[1]) * (i + 0.5)) / n]);
});
const few = <T,>(all: T[], n: number): T[] => (all.length <= n ? all : Array.from({ length: n }, (_, i) => all[Math.floor(((i + 0.5) * all.length) / n)]!));

/** Where a thing with a place of its own grows; null: a row in a bed's list, or in a pot or box. */
function shapeOf(t: PlantedThing, s: Sources): Shape | null {
  if (t.kind === 'tree' || t.kind === 'bush') return { points: [t.at], line: false, width: 0 };
  if (t.kind === 'planting') return { points: (s.plantings.get(t.uid) ?? []).map((it): P2 => [Number(it.at![0]), Number(it.at![1])]), line: false, width: 0 };
  const h = t.kind === 'hedge' ? hedgeOf(t, s) : null;
  return h && { points: along(h.lines, STEP), line: true, width: h.width };
}

/** Where a thing's sun is worked out: the middle of its crown; null: its bed's sun is its own. */
function patchOf(t: PlantedThing, s: Sources): SunPatch | null {
  if (t.kind === 'bed') return null;
  if (t.kind === 'hedge') {
    const h = hedgeOf(t, s);
    return h && { id: t.uid, points: few(along(h.lines, STEP), SAMPLE), mid: h.z + h.height / 2, top: h.height };
  }
  const items = t.kind === 'planting' ? few(s.plantings.get(t.uid) ?? [], SAMPLE) : [s.items.get(t.uid)!];
  if (!items.length) return null;
  const crown = crownOf(items[0]!), z = Number(items[0]!.z ?? 0);
  if (crown) {
    // one plant: its middle and half way out on four sides
    const k = crown.r / 2, round: P2[] = items.length > 1 ? [[0, 0]] : [[0, 0], [k, 0], [-k, 0], [0, k], [0, -k]];
    return { id: t.uid, points: items.flatMap((it) => round.map(([x, y]): P2 => [Number(it.at![0]) + x, Number(it.at![1]) + y])), mid: z + (crown.z0 + crown.z1) / 2, top: crown.z1 };
  }
  const box = itemFootprint(items[0]!), size = Array.isArray(items[0]!.size) ? Number(items[0]!.size[2] ?? 0) : 0;   // a flowerbed or planter: over its soil
  return { id: t.uid, points: box ? spread(box, SAMPLE) : [t.at], mid: z + (size || 0) + 0.1, top: (size || 0) + 0.1 };
}

/** The sun gardenFit needs: every bed, and every plant with a place of its own. */
export function fitSun(house: House, plants: readonly Plant[], place: GardenSunPlace, o: { neighbours?: readonly ContextBuilding[] | null; year?: number } = {}): GardenSun {
  const s = sourcesOf(house);
  const patches = plantedThings(house).flatMap((t) => { const p = findPlant(plants, t.plant) && patchOf(t, s); return p ? [p] : []; });
  return gardenSun(house, place, { ...o, lawns: false, patches });
}

// ---------------------------------------------------------------------------------------------------------------- the checks

type Say = (level: FitLevel, kind: FitKind, what: string, used: FitFinding['used'], certainty: Certainty, more?: { record_note?: string }) => void;
const GUESS: Record<FitKind, string> = { hardiness: 'The hardiness in its plant record is a guess', sun: 'The sun need in its plant record is a guess', soil: 'The soil in its plant record is a guess',
  moisture: 'The moisture in its plant record is a guess', space: 'The grown width in the plant record is a guess' };

function hardiness(p: Plant, cultivar: string | null, house: House, wall: number | null, say: Say) {
  const c = house.site.climate, zone = c?.zone;
  if (zone === undefined) return;
  const h = p.hardiness, note = h.note ? { record_note: h.note } : {}, exposure = c?.exposure ?? null, own = cultivar ? '. Varieties differ: check its own zone' : '';
  if (h.zone !== undefined) {
    const used = { zone: h.zone, site_zone: zone, exposure, wall: wall === null ? null : r2(wall) }, sure = plantCertainty(p, 'hardiness.zone');
    if (zone > h.zone) say('problem', 'hardiness', `too cold here: it is given for ${zones(h.zone)}, and the plot is in zone ${zone}${own}`, used, sure, note);
    // A plant at its own limit gets nothing (the owner, 2026-12-30): the zone it is given for is where it grows.
    return;
  }
  // A to D is a nursery's grade, not a zone. Only where the record's own words tie a less hardy one (C, D) to a zone is that said.
  const named = /\bzones? (\d)\b/i.exec(h.note ?? '');
  if ((h.class === 'C' || h.class === 'D') && named && zone >= Number(named[1]))
    say('caution', 'hardiness', `not surely hardy in zone ${zone} (hardiness ${h.class}). Its record says: ${h.note!.replace(/\.$/, '')}`, { class: h.class, note_zone: Number(named[1]), site_zone: zone, exposure }, plantCertainty(p, 'hardiness.class'), note);
}

const LIGHT: Record<SunClass, number> = { shade: 0, part_shade: 1, full_sun: 2 };
const NEED: Record<Plant['sun'][number], number> = { shade: 0, 'part-shade': 1, sun: 2 };
const PLACE: Record<SunClass, string> = { full_sun: 'full sun', part_shade: 'part shade', shade: 'shade' };
const WANTS: Record<Plant['sun'][number], string> = { sun: 'full sun', 'part-shade': 'part shade', shade: 'shade' };

function sunFit(p: Plant, at: { season: number; midday: number; class: SunClass } | undefined, say: Say) {
  if (!at) return;
  const has = LIGHT[at.class], needs = p.sun.map((s) => NEED[s]);
  const dark = has < Math.min(...needs), bright = has > Math.max(...needs);
  if (!dark && !bright) return;
  const wants = list([...p.sun].sort((a, b) => NEED[b] - NEED[a]).map((s) => WANTS[s]));
  // six hours and still not full sun: the reason is the time of day
  const low = dark && at.class === 'part_shade' && at.season >= 6 ? `, but ${at.midday ? `only ${at.midday.toFixed(1)} h` : 'none'} of it in the middle of the day` : '';
  say('caution', 'sun', `too ${dark ? 'little' : 'much'} sun: it wants ${wants}, and stands in ${PLACE[at.class]} (${at.season.toFixed(1)} h of direct sun a day in the growing season, worked out from the drawing${low})`,
    { needs: [...p.sun], class: at.class, hours: at.season, midday: at.midday }, plantCertainty(p, 'sun'));
}

/** What a plant's record must name one of to be at home in a soil, and what it may name to get by there. Loam suits
 *  every plant well enough. Peat holds water and is sour: only what likes humus is at home. */
const AT_HOME: Partial<Record<Ground, Plant['soil']['types']>> = { sand: ['any', 'sandy', 'well-drained', 'poor'], clay: ['any', 'clay'], peat: ['any', 'humus-rich'] };
const GETS_BY: Partial<Record<Ground, Plant['soil']['types']>> = { clay: ['loam'], peat: ['loam'] };
const HELP: Partial<Record<Ground, string>> = { sand: 'sand dries out and holds little food: dig in compost', clay: 'clay stays wet in winter: drain it or raise the bed', peat: 'peat is sour and holds water' };

function soilFit(p: Plant, soil: Ground, say: Say) {
  const home = AT_HOME[soil];
  if (!home || p.soil.types.some((t) => home.includes(t))) return;
  const by = GETS_BY[soil]?.some((t) => p.soil.types.includes(t));
  say(by ? 'note' : 'caution', 'soil', `${by ? 'not its best soil' : 'the wrong soil'}: it wants ${list(p.soil.types)} soil, and grows in ${soil} (${HELP[soil]})`, { needs: [...p.soil.types], soil }, plantCertainty(p, 'soil.types'));
}

const WET: Record<Wetness, number> = { dry: 0, normal: 1, moist: 2, wet: 3 };
const DRINKS: Record<Plant['moisture'][number], number> = { dry: 0, medium: 1, moist: 2, wet: 3 };
const DRINK_WORDS: Record<Plant['moisture'][number], string> = { dry: 'dry', medium: 'normally moist', moist: 'moist', wet: 'wet' };

function moistureFit(p: Plant, wet: Wetness, say: Say) {
  const has = WET[wet], needs = p.moisture.map((m) => DRINKS[m]);
  const dry = has < Math.min(...needs), soaked = has > Math.max(...needs);
  if (!dry && !soaked) return;
  // an ordinary bed is close to what most plants stand: worth knowing, no more
  say(wet === 'normal' ? 'note' : 'caution', 'moisture', `too ${dry ? 'dry' : 'wet'}: it wants ${list(p.moisture.map((m) => DRINK_WORDS[m]))} ground, and the bed is ${wet === 'normal' ? 'normally moist' : wet}`, { needs: [...p.moisture], moisture: wet }, plantCertainty(p, 'moisture'));
}

interface Barrier { what: string; uid: string | null; kind: 'building' | 'fence' | 'edge'; /** over the ground; what is higher up is over the plant */ from: number; pieces: P2[][]; closed: boolean; half: number }

/** What a plant must not grow into. */
function barriers(house: House): Barrier[] {
  const out: Barrier[] = [], { site } = house;
  for (const f of house.floors) {
    const outer = f.walls.filter((w) => w.outer);
    if (outer.length) out.push({ what: f.building ? `the building ${f.building}` : 'the house', uid: null, kind: 'building', from: f.z - site.grade, closed: true, half: 0, pieces: wallPieces(outer).map((p) => p.body.map((q) => toSite(f.frame, q))) });
  }
  for (const it of site.outdoor) {
    const named = String(it.name ?? it.type);
    if (it.type === 'shed') { const box = itemFootprint(it); if (box) out.push({ what: named, uid: it.uid, kind: 'building', from: 0, closed: true, half: 0, pieces: [box] }); }
    if (it.type === 'fence') { const l = placedHedge(it); if (l) out.push({ what: named, uid: it.uid, kind: 'fence', from: 0, closed: false, half: 0, pieces: [[l.a, l.b]] }); }
  }
  for (const f of site.features ?? []) if (f.type === 'fence' || f.type === 'wall') out.push({ what: f.name || f.type, uid: f.uid, kind: 'fence', from: 0, closed: false, half: (f.width ?? 0.05) / 2, pieces: runsOf(f) });
  const plot = site.parcel?.outline;
  if (plot && plot.length > 2) out.push({ what: 'the edge of the plot', uid: null, kind: 'edge', from: 0, closed: true, half: 0, pieces: [plot] });
  return out;
}

function distance(p: P2, b: Barrier): number {
  let best = Infinity;
  for (const poly of b.pieces) {
    const within = b.closed && inside(p, poly);
    // in a wall: no distance. Outside the plot is another matter (the inspection says it).
    if (b.kind === 'edge' ? !within : within) return b.kind === 'edge' ? Infinity : 0;
    for (let i = 0; i < poly.length - (b.closed ? 0 : 1); i++) best = Math.min(best, distPointSeg(p, poly[i]!, poly[(i + 1) % poly.length]!));
  }
  return Math.max(0, best - b.half);
}
/** How near a thing is: its nearest plant; for a hedge what half of it is nearer than, as a hedge may end against a wall or a fence. */
function nearest(s: Shape, to: (p: P2) => number): number {
  const all = s.points.map(to).sort((a, b) => a - b);
  return all.length ? all[s.line ? Math.floor((all.length - 1) / 2) : 0]! : Infinity;
}

/** Half the width a thing grows to: [at least, in the middle of what the record says]. A hedge is clipped: no wider than it is drawn. */
function reach(x: Placed): [number, number] {
  const { spread: s } = x.plant.size, w = x.shape!.line ? x.shape!.width : Infinity;
  return [Math.min(s[0], w) / 2, Math.min(mid(s), w) / 2];
}
const levelOf = (d: number, [least, most]: [number, number]): FitLevel | null => (d < least - SLACK ? 'caution' : d < most - SLACK ? 'note' : null);
const wide = (p: Plant) => (p.size.spread[0] === p.size.spread[1] ? metres(p.size.spread[0]) : `${metres(p.size.spread[0])} to ${metres(p.size.spread[1])}`);

function roomFit(x: Placed, around: Barrier[], say: Say) {
  const climbs = x.plant.type === 'climber';                      // it is planted against what it climbs
  const near = (kinds: Barrier['kind'][]) => around.filter((b) => kinds.includes(b.kind) && b.from < x.plant.size.height[1])
    .map((b) => ({ b, d: nearest(x.shape!, (p) => distance(p, b)) })).sort((a, b) => a.d - b.d)[0];
  // the nearest building, and the nearest of fences and the plot's edge (a fence often stands on it)
  for (const hit of climbs ? [near(['edge'])] : [near(['building']), near(['fence', 'edge'])]) {
    const level = hit && levelOf(hit.d, reach(x));
    if (!hit || !level) continue;
    const width = x.shape!.line ? `the hedge is ${metres(x.shape!.width)} wide` : `it grows ${wide(x.plant)} wide`;
    say(level, 'space', `close to ${hit.b.what}: ${width}, and its middle is ${metres(hit.d)} away`,
      { distance: r2(hit.d), half_spread: r2(reach(x)[0]), spread: x.plant.size.spread.map(String), near: hit.b.uid ?? hit.b.kind }, plantCertainty(x.plant, 'size.spread'));
  }
}

const WOODY = ['tree', 'shrub', 'hedge', 'fruit', 'berry', 'climber'];
const worst = (a: Certainty, b: Certainty): Certainty => (a === 'guessed' || b === 'guessed' ? 'guessed' : a === 'unmarked' || b === 'unmarked' ? 'unmarked' : 'confirmed');

const nameOf = (t: PlantedThing, p: Plant) => {
  const plant = p.names.en + (t.cultivar ? ` '${t.cultivar}'` : '');
  return t.kind === 'bed' || t.name.toLowerCase() === p.names.en.toLowerCase() ? plant : `${t.name} (${plant})`;
};

/** Every planted thing held against its place. `sun`: from fitSun; null: the house has no position. `bed`: only that bed, by uid or name. */
export function gardenFit(house: House, plants: readonly Plant[], o: { sun?: GardenSun | null; bed?: string } = {}): GardenFit {
  const all = plantedThings(house), s = sourcesOf(house), beds = (house.site.features ?? []).filter((f) => f.type === 'bed');
  const wanted = o.bed === undefined ? null : new Set(beds.filter((f) => f.uid === o.bed || f.name.toLowerCase() === o.bed!.toLowerCase()).map((f) => f.uid));
  const things = wanted ? all.filter((t) => t.bed !== null && wanted.has(t.bed)) : all;
  const placed = (ts: PlantedThing[]): Placed[] => ts.flatMap((t) => {
    const plant = findPlant(plants, t.plant);
    return plant ? [{ t, plant, shape: shapeOf(t, s), tree: t.kind === 'tree' || (t.kind === 'planting' && plant.drawn.as === 'tree') }] : [];
  });
  const mine = placed(things), around = barriers(house), found: FitFinding[] = [];
  const add = (f: Omit<FitFinding, 'text'>) => {
    const what = f.what + (f.certainty === 'guessed' ? `. ${GUESS[f.kind]}` : '');
    found.push({ ...f, what, text: `${f.who}: ${what}.` });
  };

  const patches = new Map((o.sun?.patches ?? []).map((p) => [p.id, p])), places = new Map((o.sun?.places ?? []).map((p) => [p.id, p]));
  for (const x of mine) {
    const { t, plant } = x, bed = t.bed === null ? undefined : s.features.get(t.bed), potted = t.kind === 'planter';
    const say: Say = (level, kind, what, used, certainty, more = {}) => add({ level, kind, uid: t.uid, src: t.src, bed: t.bed, plant: plant.id, who: nameOf(t, plant), what, used, certainty, ...more });
    const walls = around.filter((b) => b.kind === 'building' && b.from < 1), wall = x.shape ? nearest(x.shape, (p) => Math.min(Infinity, ...walls.map((b) => distance(p, b)))) : Infinity;
    hardiness(plant, t.cultivar, house, Number.isFinite(wall) ? wall : null, say);
    sunFit(plant, t.kind === 'bed' ? places.get(t.uid) : patches.get(t.uid), say);
    if (!potted) soilFit(plant, bedGround(house, bed ?? {}).soil, say);
    if (bed?.moisture && !potted) moistureFit(plant, bed.moisture, say);
    if (x.shape) roomFit(x, around, say);
  }

  // two woody plants too near each other: said once, about the smaller
  const wood = placed(all).filter((x) => x.shape && WOODY.includes(x.plant.type));
  for (let i = 0; i < wood.length; i++) for (let j = i + 1; j < wood.length; j++) {
    const [a, b] = [wood[i]!, wood[j]!];
    if ((a.shape!.line && b.shape!.line) || a.t.uid === b.t.uid || a.plant.type === 'climber' || b.plant.type === 'climber') continue;   // hedges meet at corners; a climber may be meant to climb the other
    const [small, big] = reach(a)[0] <= reach(b)[0] ? [a, b] : [b, a];
    if (wanted && !(small.t.bed && wanted.has(small.t.bed))) continue;
    // a bush under a tree is ordinary: there only the bush's own width has to be free of the trunk
    const under = a.tree !== b.tree, [bush] = under ? (a.tree ? [b] : [a]) : [small], sum: [number, number] = under ? reach(bush!) : [reach(a)[0] + reach(b)[0], reach(a)[1] + reach(b)[1]];
    let d = Infinity;
    for (const p of a.shape!.points) for (const q of b.shape!.points) d = Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1]));
    let level = levelOf(d, sum);
    // bushes of one kind side by side are a group or a row, planted to grow together
    if (level && a.plant.id === b.plant.id && !a.tree) level = level === 'caution' ? 'note' : null;
    if (!level) continue;
    add({ level, kind: 'space', uid: small.t.uid, src: small.t.src, bed: small.t.bed, plant: small.plant.id, who: nameOf(small.t, small.plant),
      what: `close to ${nameOf(big.t, big.plant)}: they are ${metres(d)} apart and need about ${metres(sum[1])} when grown`,
      used: { distance: r2(d), needed: r2(sum[0]), needed_middle: r2(sum[1]), near: big.t.uid }, certainty: worst(plantCertainty(a.plant, 'size.spread'), plantCertainty(b.plant, 'size.spread')) });
  }

  // a bed's list has no places: only the sum of what its plants need
  for (const bed of beds) {
    if (wanted && !wanted.has(bed.uid)) continue;
    // bulbs come up between the others and climbers go up; a tree's crown is over the bed
    const inIt = mine.filter((x) => x.t.bed === bed.uid && x.plant.type !== 'bulb' && x.plant.type !== 'climber' && !x.tree && x.t.kind !== 'hedge' && x.t.kind !== 'planter');
    const counted = inIt.map((x) => ({ x, n: x.t.count ?? 1 })), total = counted.reduce((n, c) => n + c.n, 0);
    if (total < 2 || !inIt.some((x) => x.t.kind === 'bed')) continue;
    // vegetables are set at their distances, not at their width
    const need = (p: Plant, w: number) => (p.cultivation?.spacing && p.cultivation.row_spacing ? p.cultivation.spacing * p.cultivation.row_spacing : w * w);
    const least = counted.reduce((a, { x, n }) => a + n * need(x.plant, x.plant.size.spread[0]), 0), middle = counted.reduce((a, { x, n }) => a + n * need(x.plant, mid(x.plant.size.spread)), 0);
    const area = areaOf(footprint(bed)), level: FitLevel | null = least > area * CROWDED ? 'caution' : middle > area * CROWDED ? 'note' : null;
    if (!level) continue;
    const open = inIt.some((x) => x.t.count === null);
    add({ level, kind: 'space', uid: bed.uid, src: bed.src, bed: bed.uid, plant: null, who: bed.name, what: `crowded: its plants need ${open ? 'at least' : 'about'} ${middle.toFixed(1)} m² when grown, and the bed is ${area.toFixed(1)} m²`,
      used: { count: total, needed: r2(least), needed_middle: r2(middle), area: r2(area), plants: [...new Set(inIt.map((x) => x.plant.id))] }, certainty: inIt.map((x) => plantCertainty(x.plant, 'size.spread')).reduce(worst) });
  }

  const zone = house.site.climate?.zone ?? null, garden: FitFinding[] = [];
  if (zone === null && mine.some((x) => x.plant.hardiness.zone !== undefined)) {
    const what = `the growing zone of the plot is not set, so hardiness is not judged. Read it at ${ZONE_MAP} and set it in House settings ▸ Place on map ▸ Growing conditions (site.climate.zone)`;
    garden.push({ level: 'note', kind: 'hardiness', uid: null, src: null, bed: null, plant: null, who: 'The garden', what, text: `The garden: ${what}.`, used: { site_zone: null }, certainty: 'unmarked' });
  }
  const unknown = new Map<string, number>();
  for (const t of things) if (t.plant && !findPlant(plants, t.plant)) unknown.set(t.plant, (unknown.get(t.plant) ?? 0) + 1);
  const order = (f: FitFinding) => FIT_LEVELS.indexOf(f.level);
  const groups = [null, ...beds.map((f) => f.uid)].flatMap((bed): FitGroup[] => {
    const n = mine.filter((x) => x.t.bed === bed).length;
    return n ? [{ bed, name: bed === null ? 'In no bed' : s.features.get(bed)!.name, plants: n, findings: found.filter((f) => f.bed === bed).sort((a, b) => order(a) - order(b)) }] : [];
  });
  const counts = { problem: 0, caution: 0, note: 0 };
  for (const f of [...garden, ...found]) counts[f.level]++;
  return { zone, sun: !!o.sun, garden, groups, counts, judged: mine.length, unknown: [...unknown].map(([plant, count]) => ({ plant, count })), no_plant: things.filter((t) => !t.plant).length };
}

/** Findings that say the same of several plants, as one: who they are, and what is said. */
function together(findings: FitFinding[]): { level: FitLevel; who: string; what: string }[] {
  const out = new Map<string, { level: FitLevel; who: string[]; what: string }>();
  for (const f of findings) {
    const key = `${f.level}|${f.plant}|${f.what}`, had = out.get(key);
    if (had) had.who.push(f.who); else out.set(key, { level: f.level, who: [f.who], what: f.what });
  }
  return [...out.values()].map((g) => ({ ...g, who: g.who.length > 4 ? `${g.who.slice(0, 3).join(', ')} and ${g.who.length - 3} more` : list(g.who, 'and') }));
}

/** The fit as text: bed by bed, problems first, and a summary line. */
export function fitText(fit: GardenFit, noSun = ''): string {
  const line = (g: { level: FitLevel; who: string; what: string }) => `  ${g.level.padEnd(7)}  ${g.who}: ${g.what}.`, out: string[] = [];
  for (const f of fit.garden) out.push(`note: ${f.what}.`);
  if (!fit.sun && noSun) out.push(noSun);
  for (const g of fit.groups) out.push(`${g.name}${g.bed ? ` (${g.bed})` : ''}`, ...(g.findings.length ? together(g.findings).map(line) : ['  nothing to remark on']));
  if (fit.unknown.length) out.push(`not judged, not in the plant library: ${fit.unknown.map((u) => u.plant + (u.count > 1 ? ` x${u.count}` : '')).join(', ')}`);
  if (fit.no_plant) out.push(`not judged, no plant named: ${fit.no_plant}`);
  const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  out.push(`${some(fit.judged, 'plant')} judged: ${some(fit.counts.problem, 'problem')}, ${some(fit.counts.caution, 'caution')}, ${some(fit.counts.note, 'note')}`);
  return out.join('\n');
}
