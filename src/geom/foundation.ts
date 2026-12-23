// Foundation strategies on sloping plots (#248, roadmap F3, first slice). Pure analysis: for a strategy and the solved
// ground under the house's footprint it reports the exposed foundation height round the perimeter, cut and fill, the
// door thresholds against the ground outside, piers, and the "holes" (ground above the floor inside the footprint).
// It does not change the meshes yet. Heights are absolute (the floors' `z`, the terrain's solved heights).
import type { Foundation, House, P2 } from '../core/spec.ts';
import { cutFill, siteSurface, type Surface } from './cut-fill.ts';
import { exteriorDoors } from './runoff.ts';

export type FoundationType = Foundation['type'];
export const FOUNDATION_TYPES: FoundationType[] = ['slab', 'stepped', 'walkout', 'piers', 'raised'];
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
}
export interface FoundationReport {
  type: FoundationType;
  footprint: { rect: [number, number, number, number]; area: number };
  baseLevel: number;                 // the lowest house floor's level as the file has it
  floor: { min: number; max: number };
  exposed: { min: number; max: number; buriedLength: number; exposedLength: number; perimeter: number };
  cut: number; fill: number; net: number;    // m³ between the ground and the strategy's bearing surface
  holes: { area: number; maxDepth: number; needsExcavation: boolean };
  doors: DoorThreshold[];
  piers: { count: number; min: number; max: number; short: number; spacing: number } | null;
  warnings: string[];
}
export interface FoundationComparison { rows: FoundationReport[]; table: string }

const r3 = (v: number) => Math.round(v * 1e3) / 1e3;

/** The lowest floor of the house (not of a detached building) and its outer walls' box. */
export function baseFootprint(house: House): { floor: House['floors'][number]; rect: [number, number, number, number] } | null {
  const floor = house.floors.find((f) => !f.building && f.walls.some((w) => w.outer));
  if (!floor) return null;
  let b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const w of floor.walls) if (w.outer) b = [Math.min(b[0], w.rect[0]), Math.min(b[1], w.rect[1]), Math.max(b[2], w.rect[2]), Math.max(b[3], w.rect[3])];
  return { floor, rect: b };
}

/** One strategy's numbers. `override` replaces the house's own foundation (for comparing). */
export function analyseFoundation(house: House, override?: Partial<Foundation> & { type?: FoundationType }, ground: Surface = siteSurface(house.site)): FoundationReport | null {
  const base = baseFootprint(house);
  if (!base) return null;
  const f: Foundation = { type: 'slab', ...(house.foundation ?? {}), ...(override ?? {}) };
  const [x0, y0, x1, y1] = base.rect;
  const poly: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const baseZ = base.floor.z;
  const warnings: string[] = [];

  // lowest ground under the footprint (walkout), sampled
  let low = Infinity, high = -Infinity;
  const gs = 0.25, nx = Math.max(1, Math.ceil((x1 - x0) / gs)), ny = Math.max(1, Math.ceil((y1 - y0) / gs));
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const g = ground(x0 + (x1 - x0) * i / nx, y0 + (y1 - y0) * j / ny); low = Math.min(low, g); high = Math.max(high, g); }

  const crawl = f.crawl ?? 0.4;
  const L0 = f.level ?? (f.type === 'walkout' ? low + (f.sill ?? 0.15) : baseZ);
  const axis = f.axis ?? 'x';
  if (f.type === 'stepped' && !f.steps?.length) warnings.push('stepped foundation without steps: behaves as a slab');
  const levelAt = (x: number, y: number): number => {
    if (f.type !== 'stepped') return L0;
    let off = 0; const c = axis === 'x' ? x : y;
    for (const s of f.steps ?? []) if (c >= s.at) off = s.level;
    return L0 + off;
  };
  const piered = f.type === 'piers' || f.type === 'raised';
  // the surface the foundation bears on: the floor (slab, stepped, walkout) or the bottom of the crawl space
  const bearing: Surface = (x, y) => levelAt(x, y) - (piered ? crawl : 0);

  const cf = cutFill(ground, piered ? (x, y) => Math.min(ground(x, y), bearing(x, y)) : bearing, poly, 0.25);

  // perimeter
  const perim: P2[] = [];
  const edge = (a: P2, b: P2) => { const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25)); for (let i = 0; i < n; i++) perim.push([a[0] + (b[0] - a[0]) * (i + 0.5) / n, a[1] + (b[1] - a[1]) * (i + 0.5) / n]); };
  for (let i = 0; i < 4; i++) edge(poly[i], poly[(i + 1) % 4]);
  const seg = 2 * ((x1 - x0) + (y1 - y0)) / perim.length;
  let emin = Infinity, emax = -Infinity, buried = 0, exp = 0;
  for (const [x, y] of perim) { const e = levelAt(x, y) - ground(x, y); emin = Math.min(emin, e); emax = Math.max(emax, e); if (e < 0) buried += seg; else exp += seg; }

  // holes: ground above where the foundation wants to sit
  let hArea = 0, hMax = 0; const cell = 0.25;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const cx = x0 + (i + 0.5) * (x1 - x0) / nx, cy = y0 + (j + 0.5) * (y1 - y0) / ny;
    const d = ground(cx, cy) - bearing(cx, cy);
    if (d > 1e-3) { hArea += ((x1 - x0) / nx) * ((y1 - y0) / ny); hMax = Math.max(hMax, d); }
  }
  void cell;
  const holes = { area: r3(hArea), maxDepth: r3(hMax), needsExcavation: hArea > 0 };
  if (holes.needsExcavation) warnings.push(`ground rises ${holes.maxDepth.toFixed(2)} m above the ${piered ? 'crawl space' : 'floor'} over ${holes.area.toFixed(1)} m²: needs excavation or a retaining wall`);

  // doors
  const doors: DoorThreshold[] = [];
  for (const d of exteriorDoors(house)) {
    const fl = house.floors.find((x) => x.id === d.floor)!;
    const g = ground(d.at[0], d.at[1]);
    const isBase = fl === base.floor;
    const lvl = isBase ? levelAt(d.at[0], d.at[1]) : fl.z + (levelAt(d.at[0], d.at[1]) - baseZ);
    const rise = lvl - g;
    const kind: DoorThreshold['kind'] = rise < -LEVEL_TOL ? 'buried' : rise <= LEVEL_TOL ? 'level' : rise <= RISER + LEVEL_TOL ? 'step' : 'stairs';
    const steps = kind === 'step' || kind === 'stairs' ? Math.ceil((rise - LEVEL_TOL) / RISER) : 0;
    doors.push({ id: d.id, floor: d.floor, at: d.at, ground: r3(g), floorLevel: r3(lvl), rise: r3(rise), kind, steps, ramp: rise > LEVEL_TOL && rise <= 0.6, rampLength: rise > LEVEL_TOL ? r3(rise * RAMP_RATIO) : 0 });
    if (kind === 'buried') warnings.push(`door ${d.id}: ground is ${(-rise).toFixed(2)} m above the threshold (needs a light well or regrading)`);
  }

  // piers
  let piers: FoundationReport['piers'] = null;
  if (piered) {
    const spacing = f.spacing ?? (f.type === 'piers' ? 2.4 : 3);
    const cx = Math.max(1, Math.ceil((x1 - x0) / spacing - 1e-9)), cy = Math.max(1, Math.ceil((y1 - y0) / spacing - 1e-9));
    const hs: number[] = [];
    for (let j = 0; j <= cy; j++) for (let i = 0; i <= cx; i++) {
      const interior = i > 0 && i < cx && j > 0 && j < cy;
      if (f.type === 'raised' && !interior) continue;   // a raised floor sits on a perimeter wall; piers carry the middle
      const x = x0 + (x1 - x0) * i / cx, y = y0 + (y1 - y0) * j / cy;
      hs.push(levelAt(x, y) - ground(x, y));
    }
    const short = hs.filter((h) => h < crawl - 1e-6).length;
    piers = { count: hs.length, min: hs.length ? r3(Math.min(...hs)) : 0, max: hs.length ? r3(Math.max(...hs)) : 0, short, spacing: r3(Math.max((x1 - x0) / cx, (y1 - y0) / cy)) };
    if (short) warnings.push(`${short} pier(s) shorter than the ${crawl} m crawl height`);
  }

  let fmin = Infinity, fmax = -Infinity;
  for (const [x, y] of [...poly, ...perim]) { const l = levelAt(x, y); fmin = Math.min(fmin, l); fmax = Math.max(fmax, l); }
  return {
    type: f.type, footprint: { rect: base.rect, area: r3((x1 - x0) * (y1 - y0)) }, baseLevel: baseZ,
    floor: { min: r3(fmin), max: r3(fmax) },
    exposed: { min: r3(emin), max: r3(emax), buriedLength: r3(buried), exposedLength: r3(exp), perimeter: r3(buried + exp) },
    cut: r3(cf.cut), fill: r3(cf.fill), net: r3(cf.net), holes, doors, piers, warnings,
  };
}

/** Side-by-side comparison of strategies on the same ground. Strategy parameters in the house's own `foundation:` apply to all. */
export function compareFoundations(house: House, types: FoundationType[] = ['slab', 'piers']): FoundationComparison | null {
  const ground = siteSurface(house.site);
  const rows: FoundationReport[] = [];
  for (const type of types) { const r = analyseFoundation(house, { type }, ground); if (!r) return null; rows.push(r); }
  const cols: [string, (r: FoundationReport) => string][] = [
    ['floor m', (r) => r.floor.min === r.floor.max ? r.floor.min.toFixed(2) : `${r.floor.min.toFixed(2)}..${r.floor.max.toFixed(2)}`],
    ['exposed min..max m', (r) => `${r.exposed.min.toFixed(2)}..${r.exposed.max.toFixed(2)}`],
    ['cut m³', (r) => r.cut.toFixed(1)], ['fill m³', (r) => r.fill.toFixed(1)],
    ['hole m²', (r) => r.holes.area.toFixed(1)],
    ['door rises m', (r) => r.doors.map((d) => d.rise.toFixed(2)).join(' ') || '-'],
    ['piers', (r) => r.piers ? `${r.piers.count} (${r.piers.min.toFixed(2)}..${r.piers.max.toFixed(2)} m)` : '-'],
    ['warnings', (r) => String(r.warnings.length)],
  ];
  const head = ['', ...rows.map((r) => r.type)];
  const body = cols.map(([n, f]) => [n, ...rows.map(f)]);
  const w = head.map((_, i) => Math.max(...[head, ...body].map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd();
  return { rows, table: [line(head), ...body.map(line)].join('\n') };
}
