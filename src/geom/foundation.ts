// Foundation strategies on sloping plots (#248, roadmap F3, first slice). Pure analysis: for a strategy and the solved
// ground under the house's footprint it reports the exposed foundation height round the perimeter, cut and fill, the
// door thresholds against the ground outside, piers, and the "holes" (ground above the floor inside the footprint).
// The 3D foundation is drawn from the same levels and pier grid (foundation-mesh.ts). Heights are absolute (the floors'
// `z`, the terrain's solved heights).
import type { Foundation, House, P2 } from '../core/spec.ts';
import { cutFill, siteSurface, type Surface } from './cut-fill.ts';
import { areaText, imperial, lenRaw, lenText, rangeText, volText } from '../core/display-units.ts';
import { exteriorDoors } from './runoff.ts';
import { onSite, type SiteFrame } from '../core/frame.ts';
import { inRing, rectsOutline } from './setbacks.ts';
import { buriedOpenings, wellQuantities } from './window-wells.ts';

export type FoundationType = Foundation['type'];
export const FOUNDATION_TYPES: FoundationType[] = ['slab', 'stepped', 'walkout', 'piers', 'raised'];
export const SLAB_DEFAULT = 0.15;    // m, slab thickness when the file gives none
export const WALL_DEFAULT = 0.3;     // m, perimeter foundation wall thickness
export const CRAWL_DEFAULT = 0.4;   // m, clear height under a floor on piers or raised
export const SILL_DEFAULT = 0.15;   // m, a walk-out floor above the lowest ground under it
export const SPACING_DEFAULT = { piers: 2.4, raised: 3 };   // m, pier grid
export const RISER = 0.18;           // m, the highest single step at a door
export const RAMP_RATIO = 12;        // 1:12 ramp length per metre of rise
const LEVEL_TOL = 0.02;              // m, a threshold this close to the ground is level

export interface DoorThreshold {
  id: string; floor: string; at: P2;
  ground: number;                    // ground outside the door
  floorLevel: number;                // the floor at the door under this strategy
  rise: number;                      // floor above the ground outside (negative: ground above the floor)
  kind: 'level' | 'step' | 'stairs' | 'buried';
  steps: number;                     // risers needed (0 when level or buried)
  ramp: boolean;                     // a ramp of rampLength would do (rise up to 0.6 m)
  rampLength: number;
  well?: true;                       // it stands in a window well (#890): `ground` is the well's floor
}
/** A window with its sill under the ground outside (#890). */
export interface BuriedWindow { id: string; floor: string; at: P2; ground: number; sill: number; well: boolean }
export interface FoundationReport {
  type: FoundationType;
  footprint: { rect: [number, number, number, number]; area: number };
  baseLevel: number;                 // the lowest house floor's level as the file has it
  floor: { min: number; max: number };
  ground: { min: number; max: number };     // lowest and highest ground under the footprint
  exposed: { min: number; max: number; buriedLength: number; exposedLength: number; perimeter: number };
  cut: number; fill: number; net: number;    // m³ between the ground and the strategy's bearing surface
  /** retained: a walk-out dug into the slope by design, its buried perimeter wall holding the ground (within its storey, #521);
   *  needsExcavation is then false. */
  holes: { area: number; maxDepth: number; needsExcavation: boolean; retained: boolean };
  doors: DoorThreshold[];
  windows?: BuriedWindow[];          // those under the ground, when there are any
  piers: { count: number; min: number; max: number; short: number; spacing: number } | null;
  quantities: FoundationQuantities;
  warnings: string[];
}
/** Concrete in the foundation proper: the slab under the footprint (slab, stepped, walkout) and the perimeter wall
 *  standing above the ground (every strategy but piers). Walls below the ground (frost footing) are not counted, except a
 *  walk-out's: its perimeter wall where the ground is above the floor is a retaining basement wall (`retaining`, #521). */
export interface FoundationQuantities {
  slab: { thickness: number; area: number; volume: number };
  wall: { length: number; height: number; maxHeight: number; thickness: number; volume: number };
  retaining?: { length: number; height: number; maxHeight: number; thickness: number; volume: number };
  riser?: { length: number; maxHeight: number; thickness: number; volume: number };   // stepped: between two slab levels
  wells?: { count: number; volume: number };   // the retaining edges round the window wells (#890), whatever they are made of
  concrete: number;                  // m³, slab + wall (+ retaining, + riser, + the wells' edges of concrete)
}
export interface FoundationComparison { rows: FoundationReport[]; table: string }

const r3 = (v: number) => Math.round(v * 1e3) / 1e3;
/** True when (x, y) lies on the polygon's boundary (within a millimetre). */
function onEdge(poly: P2[], x: number, y: number): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
    if (Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y) < 1e-3) return true;
  }
  return false;
}

/** The lowest floor of the house (not of a detached building) and its outer walls' box. */
export function baseFootprint(house: House): { floor: House['floors'][number]; rect: [number, number, number, number]; poly: P2[] } | null {
  const floor = house.floors.find((f) => !f.building && f.walls.some((w) => w.outer));
  if (!floor) return null;
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const w of floor.walls) if (w.outer) b = [Math.min(b[0], w.rect[0]), Math.min(b[1], w.rect[1]), Math.max(b[2], w.rect[2]), Math.max(b[3], w.rect[3])];
  // the real outline of the outer walls (an L, a T ...), not their bounding box; the box when it cannot be had
  const poly = rectsOutline(floor.walls.filter((w) => w.outer && !w.angle).map((w) => w.rect as [number, number, number, number]));
  return { floor, rect: b, poly: poly && poly.length >= 3 ? poly : [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]] };
}

const area = (p: P2[]) => Math.abs(p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]; return a + q[0] * n[1] - n[0] * q[1]; }, 0)) / 2;

/** The house as if one detached building were all there is, straight in its own metres, and the ground as it sees it (#604).
 *  Its foundation is its own (`buildings:` entry, #640), else a slab: the house's `foundation:` is the main house's. */
export function buildingAlone(house: House, name: string, ground: Surface = siteSurface(house.site)): { house: House; ground: Surface; frame?: SiteFrame } {
  const floors = house.floors.filter((f) => f.building === name), frame = floors[0]?.frame;
  return { frame, ground: onSite({ frame }, ground), house: { ...house, foundation: house.buildingFoundations?.[name], buildingFoundations: undefined, floors: floors.map((f) => ({ ...f, building: undefined, frame: undefined })) } as House };
}

/** The intervals of the other coordinate inside the outline, along the line where `axis` is `c`. */
export function spansAt(poly: P2[], axis: 'x' | 'y', c: number): [number, number][] {
  const i = axis === 'x' ? 0 : 1, hits: number[] = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    if ((a[i] > c) !== (b[i] > c)) hits.push(a[1 - i] + (b[1 - i] - a[1 - i]) * (c - a[i]) / (b[i] - a[i]));
  }
  hits.sort((a, b) => a - b);
  return Array.from({ length: hits.length >> 1 }, (_, k) => [hits[2 * k], hits[2 * k + 1]] as [number, number]);
}

/** The lowest and highest ground under the footprint (sampled), and the foundation's level at every point. */
export function foundationLevels(f: Foundation, base: NonNullable<ReturnType<typeof baseFootprint>>, ground: Surface) {
  const [x0, y0, x1, y1] = base.rect;
  let low = Infinity, high = -Infinity;
  const gs = 0.25, nx = Math.max(1, Math.ceil((x1 - x0) / gs)), ny = Math.max(1, Math.ceil((y1 - y0) / gs));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const px = x0 + (x1 - x0) * i / nx, py = y0 + (y1 - y0) * j / ny; if (!inRing([px, py], base.poly) && !onEdge(base.poly, px, py)) continue; const g = ground(px, py); low = Math.min(low, g); high = Math.max(high, g); }
  const L0 = f.level ?? (f.type === 'walkout' ? low + (f.sill ?? SILL_DEFAULT) : base.floor.z);
  const axis = f.axis ?? 'x';
  const levelAt = (x: number, y: number): number => {
    if (f.type !== 'stepped') return L0;
    let off = 0; const c = axis === 'x' ? x : y;
    for (const s of f.steps ?? []) if (c >= s.at) off = s.level;
    return L0 + off;
  };
  return { low, high, nx, ny, L0, axis, levelAt };
}

/** Where a stepped foundation changes level inside the footprint: each riser stands under the higher slab, against the
 *  step line (`side` +1: the higher slab is past `at`), across the footprint there. */
export function risers(f: Foundation, poly: P2[], levelAt: (x: number, y: number) => number): { at: number; side: 1 | -1; low: number; high: number; spans: [number, number][] }[] {
  if (f.type !== 'stepped') return [];
  const axis = f.axis ?? 'x', level = (c: number) => (axis === 'x' ? levelAt(c, 0) : levelAt(0, c));
  const out: ReturnType<typeof risers> = [];
  for (const at of new Set((f.steps ?? []).map((s) => s.at))) {
    const a = level(at - 1e-4), b = level(at + 1e-4);
    if (Math.abs(a - b) < 1e-4) continue;
    const side = b > a ? 1 : -1, spans = spansAt(poly, axis, at + side * 1e-4);
    const before = spansAt(poly, axis, at - side * 1e-4);      // only where both slabs are
    const both = spans.flatMap(([p, q]) => before.map(([r, s]) => [Math.max(p, r), Math.min(q, s)] as [number, number])).filter(([p, q]) => q - p > 1e-3);
    if (both.length) out.push({ at, side, low: Math.min(a, b), high: Math.max(a, b), spans: both });
  }
  return out;
}

/** The pier grid of a floor on piers (the whole grid) or raised (the middle only): where each pier stands. */
export function pierGrid(f: Foundation, base: NonNullable<ReturnType<typeof baseFootprint>>): { at: P2[]; spacing: number } {
  const [x0, y0, x1, y1] = base.rect;
  const spacing = f.spacing ?? SPACING_DEFAULT[f.type === 'piers' ? 'piers' : 'raised'];
  const cx = Math.max(1, Math.ceil((x1 - x0) / spacing - 1e-9)), cy = Math.max(1, Math.ceil((y1 - y0) / spacing - 1e-9));
  const at: P2[] = [];
  for (let j = 0; j <= cy; j++) for (let i = 0; i <= cx; i++) {
    const interior = i > 0 && i < cx && j > 0 && j < cy;
    if (f.type === 'raised' && !interior) continue;   // a raised floor sits on a perimeter wall; piers carry the middle
    const x = x0 + (x1 - x0) * i / cx, y = y0 + (y1 - y0) * j / cy;
    if (!inRing([x, y], base.poly) && !onEdge(base.poly, x, y)) continue;   // a pier outside an L's notch carries nothing
    at.push([x, y]);
  }
  return { at, spacing: Math.max((x1 - x0) / cx, (y1 - y0) / cy) };
}

/** One strategy's numbers. `override` replaces the house's own foundation (for comparing). */
export function analyseFoundation(house: House, override?: Partial<Foundation> & { type?: FoundationType }, ground: Surface = siteSurface(house.site)): FoundationReport | null {
  const base = baseFootprint(house);
  if (!base) return null;
  const f: Foundation = { type: 'slab', ...(house.foundation ?? {}), ...(override ?? {}) };
  const [x0, y0, x1, y1] = base.rect;
  const poly = base.poly;
  const baseZ = base.floor.z;
  const warnings: string[] = [];

  const crawl = f.crawl ?? CRAWL_DEFAULT;
  const { low, high, nx, ny, L0, levelAt } = foundationLevels(f, base, ground);
  if (f.type === 'stepped' && !f.steps?.length) warnings.push('stepped foundation without steps: behaves as a slab');
  const piered = f.type === 'piers' || f.type === 'raised';
  // the surface the foundation bears on: the floor (slab, stepped, walkout) or the bottom of the crawl space
  const bearing: Surface = (x, y) => levelAt(x, y) - (piered ? crawl : 0);

  const cf = cutFill(ground, piered ? (x, y) => Math.min(ground(x, y), bearing(x, y)) : bearing, poly, 0.25);

  // perimeter
  const perim: P2[] = [];
  const edge = (a: P2, b: P2) => { const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25)); for (let i = 0; i < n; i++) perim.push([a[0] + (b[0] - a[0]) * (i + 0.5) / n, a[1] + (b[1] - a[1]) * (i + 0.5) / n]); };
  for (let i = 0; i < poly.length; i++) edge(poly[i], poly[(i + 1) % poly.length]);
  const plen = poly.reduce((a, q, i) => { const n = poly[(i + 1) % poly.length]; return a + Math.hypot(n[0] - q[0], n[1] - q[1]); }, 0);
  const seg = plen / perim.length;
  let emin = Infinity, emax = -Infinity, buried = 0, exp = 0, wallV = 0, wallH = 0, burV = 0, burH = 0;
  for (const [x, y] of perim) {
    const e = levelAt(x, y) - ground(x, y);
    if (e > 0) { wallV += e * seg; wallH = Math.max(wallH, e); }
    else if (e < 0) { burV += -e * seg; burH = Math.max(burH, -e); }
    emin = Math.min(emin, e); emax = Math.max(emax, e); if (e < 0) buried += seg; else exp += seg;
  }

  // holes: ground above where the foundation wants to sit
  let hArea = 0, hMax = 0; const cell = 0.25;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const cx = x0 + (i + 0.5) * (x1 - x0) / nx, cy = y0 + (j + 0.5) * (y1 - y0) / ny;
    if (!inRing([cx, cy], poly)) continue;
    const d = ground(cx, cy) - bearing(cx, cy);
    if (d > 1e-3) { hArea += ((x1 - x0) / nx) * ((y1 - y0) / ny); hMax = Math.max(hMax, d); }
  }
  void cell;
  // a walk-out is dug in by design (#521): the ground over its floor is held by its buried perimeter wall, up to the floor above
  const above = house.floors.filter((x) => !x.building && x.z > baseZ + 1e-6).map((x) => x.z);
  const storeyTop = above.length ? Math.min(...above) : baseZ + base.floor.height;
  const retained = f.type === 'walkout' && hArea > 0 && hMax + L0 <= storeyTop + 0.15;
  const holes = { area: r3(hArea), maxDepth: r3(hMax), needsExcavation: hArea > 0 && !retained, retained };
  if (holes.needsExcavation && f.type === 'walkout') warnings.push(`ground rises ${lenText(holes.maxDepth)} above the walk-out floor, ${lenText(hMax + L0 - storeyTop)} past its storey: the floor above is dug in too; needs excavation or a retaining wall`);
  else if (holes.needsExcavation) warnings.push(`ground rises ${lenText(holes.maxDepth)} above the ${piered ? 'crawl space' : 'floor'} over ${areaText(holes.area, 1)}: needs excavation or a retaining wall`);

  // doors
  const doors: DoorThreshold[] = [];
  for (const d of exteriorDoors(house)) {
    const fl = house.floors.find((x) => x.id === d.floor)!;
    if (fl.building) continue;                        // another building's, with a foundation of its own (#604)
    const isBase = fl === base.floor;
    const lvl = isBase ? levelAt(d.at[0], d.at[1]) : fl.z + (levelAt(d.at[0], d.at[1]) - baseZ);
    const [, wi, oi] = /walls\[(\d+)\]\.ops\[(\d+)\]$/.exec(d.id)!, well = fl.walls[Number(wi)].ops[Number(oi)].window_well;
    const outside = ground(d.at[0], d.at[1]), dug = !!well && outside > lvl - well.below, g = dug ? lvl - well!.below : outside;
    const rise = lvl - g;
    const kind: DoorThreshold['kind'] = rise < -LEVEL_TOL ? 'buried' : rise <= LEVEL_TOL ? 'level' : rise <= RISER + LEVEL_TOL ? 'step' : 'stairs';
    const steps = kind === 'step' || kind === 'stairs' ? Math.ceil((rise - LEVEL_TOL) / RISER) : 0;
    doors.push({ id: d.id, floor: d.floor, at: d.at, ground: r3(g), floorLevel: r3(lvl), rise: r3(rise), kind, steps, ramp: rise > LEVEL_TOL && rise <= 0.6, rampLength: rise > LEVEL_TOL ? r3(rise * RAMP_RATIO) : 0, ...(dug ? { well: true as const } : {}) });
    if (kind === 'buried') warnings.push(`door ${d.id}: ground is ${lenText(-rise)} above the threshold (needs a window well or regrading)`);
  }
  // windows under the ground (#890): content with a window well
  const windows: BuriedWindow[] = [];
  for (const b of buriedOpenings(house, { ground: (x, y) => ground(x, y) - (levelAt(x, y) - baseZ) })) {
    if (b.building) continue;
    const shift = levelAt(b.at[0], b.at[1]) - baseZ, id = `${b.wall.src}.ops[${b.wall.ops.indexOf(b.op)}]`;
    windows.push({ id, floor: b.floor, at: b.at, ground: r3(b.ground + shift), sill: r3(b.sill + shift), well: b.well });
    if (!b.well) warnings.push(`window ${id}: ground is ${lenText(b.ground - b.sill)} above the sill (needs a window well or regrading)`);
  }

  // piers
  let piers: FoundationReport['piers'] = null;
  if (piered) {
    const grid = pierGrid(f, base);
    const hs = grid.at.map(([x, y]) => levelAt(x, y) - ground(x, y));
    const short = hs.filter((h) => h < crawl - 1e-6).length;
    piers = { count: hs.length, min: hs.length ? r3(Math.min(...hs)) : 0, max: hs.length ? r3(Math.max(...hs)) : 0, short, spacing: r3(grid.spacing) };
    if (short) warnings.push(`${short} pier(s) shorter than the ${lenRaw(crawl)} crawl height`);
  }

  let fmin = Infinity, fmax = -Infinity;
  for (const [x, y] of [...poly, ...perim]) { const l = levelAt(x, y); fmin = Math.min(fmin, l); fmax = Math.max(fmax, l); }
  const slabT = f.slab ?? SLAB_DEFAULT, wallT = f.wall ?? WALL_DEFAULT, slabArea = area(poly);
  const hasSlab = !piered, hasWall = f.type !== 'piers';
  const slabV = hasSlab ? slabArea * slabT : 0, wv = hasWall ? wallV * wallT : 0, rv = f.type === 'walkout' ? burV * wallT : 0;
  let riserLen = 0, riserH = 0, riserV = 0;
  for (const s of risers(f, poly, levelAt)) { const len = s.spans.reduce((a, [p, q]) => a + q - p, 0); riserLen += len; riserH = Math.max(riserH, s.high - s.low); riserV += len * (s.high - s.low) * wallT; }
  const wells = wellQuantities(house, ground);
  const quantities: FoundationQuantities = {
    slab: { thickness: slabT, area: r3(hasSlab ? slabArea : 0), volume: r3(slabV) },
    wall: { length: r3(hasWall ? exp : 0), height: r3(hasWall && exp > 0 ? wallV / exp : 0), maxHeight: r3(hasWall ? wallH : 0), thickness: wallT, volume: r3(wv) },
    ...(f.type === 'walkout' && buried > 0 ? { retaining: { length: r3(buried), height: r3(burV / buried), maxHeight: r3(burH), thickness: wallT, volume: r3(rv) } } : {}),
    ...(riserV > 0 ? { riser: { length: r3(riserLen), maxHeight: r3(riserH), thickness: wallT, volume: r3(riserV) } } : {}),
    ...(wells ? { wells: { count: wells.count, volume: r3(wells.volume) } } : {}),
    concrete: r3(slabV + wv + rv + riserV + (wells?.concrete ?? 0)),
  };
  return {
    type: f.type, footprint: { rect: base.rect, area: r3(area(poly)) }, baseLevel: baseZ,
    floor: { min: r3(fmin), max: r3(fmax) },
    ground: { min: r3(low), max: r3(high) },
    exposed: { min: r3(emin), max: r3(emax), buriedLength: r3(buried), exposedLength: r3(exp), perimeter: r3(buried + exp) },
    cut: r3(cf.cut), fill: r3(cf.fill), net: r3(cf.net), holes, doors, ...(windows.length ? { windows } : {}), piers, quantities, warnings,
  };
}

/** Side-by-side comparison of strategies on the same ground. Strategy parameters in the house's own `foundation:` apply to all. */
export function compareFoundations(house: House, types: FoundationType[] = ['slab', 'piers'], ground: Surface = siteSurface(house.site)): FoundationComparison | null {
  const rows: FoundationReport[] = [];
  for (const type of types) { const r = analyseFoundation(house, { type }, ground); if (!r) return null; rows.push(r); }
  const ft = imperial(), mw = (m: string) => (ft ? '' : ` ${m}`);
  const L = (m: number, d = 2) => (ft ? lenText(m) : m.toFixed(d));
  const cols: [string, (r: FoundationReport) => string][] = [
    [`floor${mw('m')}`, (r) => r.floor.min === r.floor.max ? L(r.floor.min) : `${L(r.floor.min)}..${L(r.floor.max)}`],
    [`exposed min..max${mw('m')}`, (r) => `${L(r.exposed.min)}..${L(r.exposed.max)}`],
    [ft ? 'cut' : 'cut m³', (r) => ft ? volText(r.cut) : r.cut.toFixed(1)], [ft ? 'fill' : 'fill m³', (r) => ft ? volText(r.fill) : r.fill.toFixed(1)],
    [ft ? 'concrete' : 'concrete m³', (r) => ft ? volText(r.quantities.concrete) : r.quantities.concrete.toFixed(1)],
    [ft ? 'hole' : 'hole m²', (r) => ft ? areaText(r.holes.area, 1) : r.holes.area.toFixed(1)],
    [`door rises${mw('m')}`, (r) => r.doors.map((d) => L(d.rise)).join(' ') || '-'],
    ['piers', (r) => r.piers ? `${r.piers.count} (${rangeText(r.piers.min, r.piers.max)})` : '-'],
    ['warnings', (r) => String(r.warnings.length)],
  ];
  const head = ['', ...rows.map((r) => r.type)];
  const body = cols.map(([n, f]) => [n, ...rows.map(f)]);
  const w = head.map((_, i) => Math.max(...[head, ...body].map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd();
  return { rows, table: [line(head), ...body.map(line)].join('\n') };
}
