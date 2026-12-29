// What the map placing draws and fits (#742): the outline of the outer walls of the house's ground floor, those of the
// plot's other buildings, where the entrance is, and the plot's edge. Model metres, as they stand on the site.
import type { House, P2, Rect, Wall } from '../core/spec.ts';
import { ringToSite, toSite } from '../core/frame.ts';
import { entrances, houseElements } from '../core/spatial-filter.ts';
import { wallOutline } from './arc.ts';
import { rectsOutline } from './setbacks.ts';
import { offsetOutline } from './block.ts';
import { inPoly } from '../core/capture-rooms.ts';
import { mainDirection } from '../core/map-fit.ts';

/** One outline of the house to try on the map, and what it takes in besides the walls (maps usually draw the roof as
 *  seen from above): the eaves, the terrace and porch roofs named here; `simple`: without its bays and steps. */
export interface Variant { ring: P2[]; eaves: boolean; roofs: string[]; simple: boolean }

export interface HouseShape {
  /** the house's outer walls; null when the file has none to show */
  main: P2[] | null;
  /** the outlines to try on the map, the walls first */
  variants: Variant[];
  /** the plot's other buildings */
  others: P2[][];
  /** the entrance door, or when no door says it is the one, the outer doors of the ground floor */
  doors: P2[];
  /** the parcel, else the plot */
  plot: P2[];
}

/** The floor of a building that stands on the ground: its lowest at or above it, else its lowest. */
function groundFloorOf(house: House, building: string | null) {
  const stack = house.floors.filter((f) => (f.building ?? null) === building && f.walls.length).sort((a, b) => a.z - b.z);
  return stack.find((f) => f.z >= Math.min(0, house.site.grade) - 0.5) ?? stack.at(-1);
}

/** A wall's footprint on the ground: a curved or turned one by its own line, else its rectangle. */
export function footprint(w: Wall): P2[] {
  if (w.arc || w.angle == null || !w.origin) return wallOutline(w);
  const h = (w.thickness ?? 0.12) / 2, c = Math.cos(w.angle * Math.PI / 180), s = Math.sin(w.angle * Math.PI / 180);
  const at = (u: number, v: number): P2 => [w.origin![0] + u * c - v * s, w.origin![1] + u * s + v * c];
  const end = w.length! + h;
  return [at(-h, -h), at(end, -h), at(end, h), at(-h, h)];
}

const CELL = 0.05;
/** The outer outline of walls that are not all square to the axes: drawn on a fine grid, the outside flooded in from
 *  the edge, and the edge of what is left followed (5 cm). */
function traced(polys: P2[][]): P2[] | null {
  const xs = polys.flat().map((p) => p[0]), ys = polys.flat().map((p) => p[1]);
  const x0 = Math.min(...xs) - CELL, y0 = Math.min(...ys) - CELL;
  const cell = Math.max(CELL, Math.sqrt((Math.max(...xs) - x0) * (Math.max(...ys) - y0) / 4e5));
  const nx = Math.ceil((Math.max(...xs) - x0) / cell) + 1, ny = Math.ceil((Math.max(...ys) - y0) / cell) + 1;
  const wall = new Uint8Array(nx * ny), out = new Uint8Array(nx * ny);
  for (const p of polys) {
    const px = p.map((v) => v[0]), py = p.map((v) => v[1]);
    for (let j = Math.floor((Math.min(...py) - y0) / cell); j <= Math.min(ny - 1, (Math.max(...py) - y0) / cell); j++)
      for (let i = Math.floor((Math.min(...px) - x0) / cell); i <= Math.min(nx - 1, (Math.max(...px) - x0) / cell); i++)
        if (!wall[j * nx + i] && inPoly([x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell], p)) wall[j * nx + i] = 1;
  }
  const todo = [0];
  out[0] = 1;
  while (todo.length) {
    const k = todo.pop()!, i = k % nx;
    for (const n of [i ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (n >= 0 && n < out.length && !out[n] && !wall[n]) { out[n] = 1; todo.push(n); }
  }
  const filled = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && !out[j * nx + i];
  const next = new Map<string, [number, number][]>();
  const add = (a: [number, number], b: [number, number]) => { const k = a.join(); (next.get(k) ?? next.set(k, []).get(k)!).push(b); };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!filled(i, j)) continue;
    if (!filled(i, j - 1)) add([i, j], [i + 1, j]);
    if (!filled(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
    if (!filled(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
    if (!filled(i - 1, j)) add([i, j + 1], [i, j]);
  }
  let best: P2[] | null = null, size = 0;
  while (next.size) {
    const start = next.keys().next().value!, ring: [number, number][] = [start.split(',').map(Number) as [number, number]];
    let at = start;
    for (;;) {
      const list = next.get(at);
      if (!list?.length) break;
      const to = list.pop()!;
      if (!list.length) next.delete(at);
      at = to.join();
      if (at === start) break;
      ring.push(to);
    }
    const area = Math.abs(ring.reduce((s, a, i) => { const b = ring[(i + 1) % ring.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0));
    if (area > size) { size = area; best = simplify(ring.map(([i, j]) => [x0 + i * cell, y0 + j * cell] as P2), cell * 1.5); }
  }
  return best;
}

/** Douglas-Peucker on a closed ring. */
function simplify(ring: P2[], tol: number): P2[] {
  const far = ring.reduce((m, p, i) => (Math.hypot(p[0] - ring[0]![0], p[1] - ring[0]![1]) > Math.hypot(ring[m]![0] - ring[0]![0], ring[m]![1] - ring[0]![1]) ? i : m), 0);
  const part = (pts: P2[]): P2[] => {
    const a = pts[0]!, b = pts.at(-1)!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let worst = 0, k = 0;
    pts.forEach((p, i) => { const d = Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l; if (d > worst) { worst = d; k = i; } });
    return worst <= tol ? [a, b] : [...part(pts.slice(0, k + 1)), ...part(pts.slice(k)).slice(1)];
  };
  return [...part(ring.slice(0, far + 1)).slice(0, -1), ...part([...ring.slice(far), ring[0]!]).slice(0, -1)];
}

/** A building's outline on its ground floor, on the site. */
function outlineOf(house: House, building: string | null): P2[] | null {
  const floor = groundFloorOf(house, building);
  if (!floor) return null;
  const outer = floor.walls.filter((w) => w.outer), walls = outer.length ? outer : floor.walls;
  if (!walls.length) return null;
  const square = walls.every((w) => !w.arc && (w.angle == null || !w.origin));
  const ring = square ? rectsOutline(walls.map((w) => w.rect as Rect)) : traced(walls.map(footprint));
  return ring && ring.length >= 3 ? ringToSite(floor.frame, ring) : null;
}

const areaOf = (r: readonly P2[]) => Math.abs(r.reduce((s, a, i) => { const b = r[(i + 1) % r.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
const boxRing = ([x0, y0, x1, y1]: Rect): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A wall part sticking out less than this is a small thing: a bay, a step. */
const SMALL = 1.2;
const axisAligned = (r: readonly P2[]) => r.every((p, i) => { const q = r[(i + 1) % r.length]!; return Math.abs(p[0] - q[0]) < 0.02 || Math.abs(p[1] - q[1]) < 0.02; });

/** A right-angled outline without its parts that stick out or in by less than SMALL: the short step's two walls are
 *  put on one line, the one with less wall on it moving. The outline itself when it has none. */
export function withoutSmallParts(ring: P2[]): P2[] {
  const turn = mainDirection(ring), c = Math.cos(turn), sn = Math.sin(turn);
  let r: P2[] = ring.map((p) => [p[0] * c + p[1] * sn, -p[0] * sn + p[1] * c]);
  if (!axisAligned(r)) return ring;
  let changed = false;
  for (let pass = 0; pass < 24 && r.length > 4; pass++) {
    const n = r.length, at = (i: number) => r[(i + n) % n]!;
    const flat = (i: number) => (Math.abs(at(i)[1] - at(i + 1)[1]) < 0.02 ? 1 : 0);      // 1: runs along x, on a line of y
    const length = (i: number) => Math.hypot(at(i + 1)[0] - at(i)[0], at(i + 1)[1] - at(i)[1]);
    const on = (axis: number, v: number) => r.reduce((sum, _, i) => sum + (flat(i) === axis && Math.abs(at(i)[axis as 0 | 1] - v) < 0.02 ? length(i) : 0), 0);
    let step = -1;
    for (let i = 0; i < n; i++) if (length(i) < SMALL && flat(i - 1) === flat(i + 1) && flat(i) !== flat(i - 1) && (step < 0 || length(i) < length(step))) step = i;
    if (step < 0) break;
    const axis = flat(step - 1), a = at(step - 1)[axis as 0 | 1], b = at(step + 1)[axis as 0 | 1];
    const [move, to] = on(axis, a) < on(axis, b) ? [step - 1, b] : [step + 1, a];
    const next = r.map((p) => [p[0], p[1]] as P2);
    for (const k of [move, move + 1]) next[(k + n) % n]![axis as 0 | 1] = to;
    // points on top of each other, and in the middle of a straight run, go
    const apart = next.filter((p, i) => { const q = next[(i + 1) % next.length]!; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.02; });
    r = apart.filter((p, i) => {
      const a0 = apart[(i + apart.length - 1) % apart.length]!, b0 = apart[(i + 1) % apart.length]!;
      return Math.abs((p[0] - a0[0]) * (b0[1] - p[1]) - (p[1] - a0[1]) * (b0[0] - p[0])) > 1e-3;
    });
    changed = true;
  }
  if (!changed || r.length < 4 || Math.abs(areaOf(r) - areaOf(ring)) > 0.25 * areaOf(ring)) return ring;
  return r.map((p) => [p[0] * c - p[1] * sn, p[0] * sn + p[1] * c]);
}

/** The rectangles a right-angled outline is made of. */
function cells(ring: P2[]): Rect[] {
  const xs = [...new Set(ring.map((p) => p[0]))].sort((a, b) => a - b), ys = [...new Set(ring.map((p) => p[1]))].sort((a, b) => a - b), out: Rect[] = [];
  for (let i = 1; i < xs.length; i++) for (let j = 1; j < ys.length; j++)
    if (inPoly([(xs[i - 1]! + xs[i]!) / 2, (ys[j - 1]! + ys[j]!) / 2], ring)) out.push([xs[i - 1]!, ys[j - 1]!, xs[i]!, ys[j]!]);
  return out;
}

/** The house's outlines: its walls, and each way of adding the eaves and the roofs beside it, with and without the
 *  small wall parts. The simplest of equal ones is kept, the walls first. */
function variantsOf(house: House, main: P2[]): Variant[] {
  const xs = main.map((p) => p[0]), ys = main.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  let dx = 0, dy = 0;                                          // how far the eaves and verges reach past the walls
  let beside: { name: string; rect: Rect; x: number; y: number }[] = [];   // roofs of their own that reach past them
  for (const roof of house.site.roofs) {
    const own = roof.floor ? house.floors.find((f) => f.id === roof.floor) : undefined;
    if (own?.building) continue;
    const r = roof.rect ?? [x0, y0, x1, y1], eave = roof.overhang ?? 0, verge = roof.verge ?? eave;
    const alongX = (roof.ridge ?? (r[2] - r[0] >= r[3] - r[1] ? 'x' : 'y')) === 'x';
    const gable = roof.type === 'gable' || roof.type === 'gambrel' || roof.type === 'half-hip';
    const x = gable ? (alongX ? verge : eave) : eave, y = gable ? (alongX ? eave : verge) : eave;
    if (roof.rect && (r[0] < x0 - 0.3 || r[1] < y0 - 0.3 || r[2] > x1 + 0.3 || r[3] > y1 + 0.3)) {
      if (r[0] <= x1 + 0.6 && r[2] >= x0 - 0.6 && r[1] <= y1 + 0.6 && r[3] >= y0 - 0.6) beside.push({ name: roof.name, rect: r as Rect, x, y });
    } else { dx = Math.max(dx, x); dy = Math.max(dy, y); }
  }
  const size = (r: Rect) => (r[2] - r[0]) * (r[3] - r[1]);
  beside = beside.sort((a, b) => size(b.rect) - size(a.rect)).slice(0, 4);       // at most sixteen ways of taking them
  const simple = withoutSmallParts(main), walls = simple === main ? [main] : [main, simple];
  const out: (Variant & { box: number[] })[] = [];
  const boxOf = (r: P2[]) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
  const subsets = Array.from({ length: 1 << beside.length }, (_, m) => beside.filter((_, i) => m & (1 << i))).sort((a, b) => a.length - b.length);
  for (const extra of subsets) for (const eaves of dx || dy ? [false, true] : [false]) for (const [k, poly] of walls.entries()) {
    const gx = eaves ? dx : 0, gy = eaves ? dy : 0;
    const roofs = extra.map((b): Rect => (eaves ? [b.rect[0] - b.x, b.rect[1] - b.y, b.rect[2] + b.x, b.rect[3] + b.y] : b.rect));
    let ring: P2[] | null = poly;
    if (eaves || roofs.length) {
      if (axisAligned(poly)) ring = rectsOutline([...cells(poly).map((r): Rect => [r[0] - gx, r[1] - gy, r[2] + gx, r[3] + gy]), ...roofs]);
      else {
        const grown = eaves ? offsetOutline(poly, (gx + gy) / 2) : poly;
        ring = roofs.length ? traced([grown, ...roofs.map(boxRing)]) : grown;
      }
    }
    if (!ring || ring.length < 3) continue;
    const box = boxOf(ring), area = areaOf(ring);
    if (out.some((v) => Math.abs(areaOf(v.ring) - area) < 0.005 * area && v.box.every((n, i) => Math.abs(n - box[i]!) < 0.05))) continue;
    out.push({ ring, eaves, roofs: extra.map((b) => b.name), simple: k > 0, box });
  }
  return out.map(({ box, ...v }) => v);
}

export function houseShape(house: House, raw: unknown): HouseShape {
  const names = [...new Set(house.floors.map((f) => f.building).filter((b): b is string => !!b))];
  let main = outlineOf(house, null);
  const others = names.map((n) => outlineOf(house, n)).filter((r): r is P2[] => !!r);
  if (!main) main = others.shift() ?? null;      // every floor belongs to a named building: the first one is placed
  let doors: P2[] = [];
  try {
    const found = entrances(houseElements(house, raw), house);
    doors = (found.pick ? [found.pick] : found.options).map((d) => (d.frame ? toSite(d.frame, d.at) : d.at));
  } catch { /* no doors are marked */ }
  const [x0, y0, x1, y1] = house.site.plot;
  return { main, variants: main ? variantsOf(house, main) : [], others, doors, plot: house.site.parcel?.outline ?? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
}
