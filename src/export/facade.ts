// Facade drawings (#874): a whole side of a building seen straight on, at a standard scale, for a permit or a sale.
// The building is the one src/build.ts makes (facade-model.ts), its lines are found by hidden-lines.ts, so what is
// drawn is what stands in 3D: every floor, the roof whatever its type, dormers, chimneys, gutters, doors and
// windows, balconies and decks. Round it: the ground line, marks for the floors, the eaves and the ridge, the roof's
// pitch and the overall width and heights. A side is named by where it looks, as the plan names walls (elevation-names.ts):
// by compass when the house says where north is, else top, right, bottom and left of the plan. Pure.

import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import { floorTitle } from '../core/outbuild.ts';
import { dirToSite } from '../core/frame.ts';
import { FACADE_SIDES, type FacadeSide } from '../core/sheets.ts';
import type { House, P2, Side } from '../core/spec.ts';
import type { DrawingScale, Orientation, SheetSize, Units } from './drawing.ts';
import { checkLine } from './drawing.ts';
import { sheetWords, type SheetLanguage, type SheetWords } from './sheet-words.ts';
import { COMPASS, compassWord, facadeName } from './elevation-names.ts';
import { facadeBuildings, facadeShell, type Shell, type ShellTriangle } from './facade-model.ts';
import { seenThings, type FacadeModels } from './facade-things.ts';
import { byThing, joined, visibleLines, type LineKind, type P2D, type SeenLine, type SeenTriangle } from './hidden-lines.ts';
import { INK, Ink, LW, THIN, esc, f2, frame, levelText, place, placeBare, slug, svgDoc, type Pt } from './sheet.ts';

export { FACADE_SIDES, type FacadeSide } from '../core/sheets.ts';

export interface FacadeOptions extends SheetLanguage, PlannedOption {
  /** A detached building's name; default the house itself. */
  building?: string | null;
  sheet?: SheetSize; scale?: DrawingScale; orientation?: Orientation;
  title?: string; date?: Date | string; units?: Units; note?: string; check?: boolean;
  bare?: boolean;            // only the drawing at `scale` (required), no frame or title block (#230)
  models?: FacadeModels;     // the model files of what stands outside (facade-things.ts facadeModels, #907); without them those are boxes
  loose?: boolean;           // garden furniture and other things outside that are not fixed to the building too; default off: they are named as left out (#907)
}
export interface FacadeLevel { kind: 'floor' | 'eaves' | 'ridge' | 'roof'; label: string; z: number }
/** x: metres from the facade's left end as seen; z: the house's heights (the ground floor is 0). */
export interface FacadeDrawing {
  svg: string; width: number; height: number; sheet: SheetSize; orientation: Orientation; scale: DrawingScale;
  title: string; name: string; fileName: string;
  building: string | null; side: Side;
  /** The facade's width between the outer walls' outsides. */
  length: number;
  lines: SeenLine[];
  /** The ground where it meets the building, [x, z], carried on past its ends. */
  ground: P2D[];
  levels: FacadeLevel[];
  /** The roofs' pitches in degrees, the largest roof first. */
  pitches: number[];
  notes: string[];
  /** The heights of the chain on the left: the lowest ground at the building's ends, the eaves, the ridge. */
  heights: number[];
  toSheet(x: number, z: number): Pt;
}
export interface FacadeChoice { side: FacadeSide; building: string | null; name: string }

const SIDES: Side[] = ['n', 'e', 's', 'w'];
const r3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
const PAST = 1.5;             // the ground line runs on this far past the building

/** Every facade of a house: four a building, the house's own first, starting with the one that looks most to the north. */
export function facadeChoices(house: House, o: SheetLanguage & PlannedOption = {}): FacadeChoice[] {
  house = forOthers(house, o.planned);
  const words = sheetWords(o, house.language);
  return facadeBuildings(house).flatMap((building) => (['north', 'east', 'south', 'west'] as const).map((side) => ({
    side, building, name: nameOf(house, building, sideOfFacade(house, side, building), words) })));
}

/** `north`, or `Garage:north` for a detached building: how a choice is written; parseFacade reads it. */
export const facadeKey = (c: { side: FacadeSide; building: string | null }): string => (c.building ? `${c.building}:${c.side}` : c.side);

/** Which of the building's own four sides looks (most nearly) to `want`. */
export function sideOfFacade(house: House, want: FacadeSide, building: string | null = null): Side {
  const turn = { north: 0, northeast: 45, east: 90, southeast: 135, south: 180, southwest: 225, west: 270, northwest: 315 }[want];
  const fr = house.floors.find((f) => (f.building ?? null) === building && f.frame)?.frame, north = house.site.geo?.north ?? 0;
  // the bearing of the building's own up side; the four are a quarter turn apart, so one count finds them all, each once
  const up = dirToSite(fr, COMPASS.n), bearing = Math.atan2(up[0], up[1]) * 180 / Math.PI + north;
  const k = Math.ceil((turn - bearing) / 90 - 0.5 - 1e-6);
  return SIDES[((k % 4) + 4) % 4]!;
}

function nameOf(house: House, building: string | null, side: Side, words: SheetWords): string {
  const fr = house.floors.find((f) => (f.building ?? null) === building && f.frame)?.frame;
  return facadeName(house, dirToSite(fr, COMPASS[side]) as P2, side, words) + (building ? ` · ${building}` : '');
}

/** `north` or `Garage:north`, as the command line and the dialogs write a choice. */
export function parseFacade(house: House, text: string): { side: FacadeSide; building: string | null } {
  const i = text.lastIndexOf(':'), side = text.slice(i + 1).trim().toLowerCase(), building = i < 0 ? null : text.slice(0, i).trim() || null;
  if (!FACADE_SIDES.includes(side as FacadeSide)) throw Error(`A facade is ${FACADE_SIDES.slice(0, 4).join(', ')} (or ${FACADE_SIDES.slice(4).join(', ')}), not '${side}'`);
  checkBuilding(house, building);
  return { side: side as FacadeSide, building };
}
function checkBuilding(house: House, building: string | null): void {
  const all = facadeBuildings(house);
  if (!all.includes(building)) throw Error(building === null ? 'The house has no walls to draw a facade of' : `No building '${building}'; buildings: ${all.filter(Boolean).join(', ') || 'none'}`);
}

/** What does not depend on the sheet: kept for a house while it is the same object, as a dialog draws it over and over. */
interface Seen { side: Side; length: number; lines: SeenLine[]; ground: P2D[]; ends: { x0: number; x1: number; z0: number; z1: number }; roofs: RoofFacts[]; shell: Shell; /** what is not drawn from this side */ left: string[] }
interface RoofFacts { name: string; parapet?: true; area: number; eaves: number; ridge: number; pitches: { deg: number; at?: P2D; turn: number }[] }
const shells = new WeakMap<House, Map<string, { shell: Shell; models?: FacadeModels }>>(), views = new WeakMap<Shell, Map<Side, Seen>>();

function shellOf(house: House, building: string | null, models?: FacadeModels, loose = false): Shell {
  const m = shells.get(house) ?? shells.set(house, new Map()).get(house)!, k = `${loose ? 'loose' : ''}:${building ?? ''}`, kept = m.get(k);
  if (kept && kept.models === models) return kept.shell;
  const shell = facadeShell(house, building, models, loose);
  m.set(k, { shell, models });
  return shell;
}

function look(shell: Shell, side: Side): Seen {
  const kept = views.get(shell) ?? views.set(shell, new Map()).get(shell)!, hit = kept.get(side);
  if (hit) return hit;
  const n = COMPASS[side], right: P2 = [-n[1], n[0]];             // the viewer's right, facing the house
  const X = (p: readonly number[]) => p[0]! * right[0] + p[1]! * right[1], D = (p: readonly number[]) => -(p[0]! * n[0] + p[1]! * n[1]);
  const [w0, w1] = wallEnds(shell, X);
  const tris: SeenTriangle[] = shell.triangles.map((t) => ({ p: t.p.map((p) => [X(p) - w0, p[2], D(p)]) as SeenTriangle['p'], mat: t.mat, smooth: t.smooth, part: t.part, ...(t.clear ? { clear: true } : {}) }));
  const at = (x: number, d: number): P2 => [(x + w0) * right[0] - d * n[0], (x + w0) * right[1] - d * n[1]];
  const groundAt = (x: number, d: number) => shell.ground(...at(x, d));
  const wall = least(tris.flatMap((t) => (WALLS.has(shell.parts[t.part]!.role) ? t.p.map((p) => p[2]) : [])));
  const things = !shell.things.length ? null : seenThings(shell.things, (p) => [X(p) - w0, p[2], D(p)], shell.firstThing, wall, (from, to) => {   // #907
    const line = groundLine(shell, tris, w1 - w0, groundAt, Math.min(0, from), Math.max(w1 - w0, to) + 0.1);
    return (x) => heightOn(line, x);
  });
  if (things) tris.push(...things.tris);
  const reach = tris.flatMap((t) => t.p.filter((p) => p[1] < groundAt(p[0], p[2]) + 0.05).map((p) => p[0]));   // a deck past the end wall stands on it too
  const ground = groundLine(shell, tris, w1 - w0, groundAt, Math.min(-PAST, least(reach) - 0.4), Math.max(w1 - w0 + PAST, most(reach) + 0.4));
  const lines = visibleLines(tris, {
    buried: (x, z, d) => z < groundAt(x, d) - 0.002,
    ...(shell.flat === null ? { groundRange: [Math.min(...ground.map((p) => p[1])) - 3, Math.max(...ground.map((p) => p[1])) + 3] as [number, number] } : { groundRange: [shell.flat, shell.flat] as [number, number] }),
  });
  const xs = [...lines.flatMap((l) => [l.a[0], l.b[0]]), ...ground.map((p) => p[0])], hs = [...lines.flatMap((l) => [l.a[1], l.b[1]]), ...ground.map((p) => p[1])];
  const seen: Seen = { side, length: w1 - w0, lines, ground, shell, left: things?.left ?? [], roofs: roofFacts(shell, tris, lines),
    ends: { x0: least(xs), x1: most(xs), z0: least(hs), z1: most(hs) } };
  kept.set(side, seen);
  return seen;
}
const least = (a: readonly number[]) => a.reduce((m, v) => Math.min(m, v), Infinity), most = (a: readonly number[]) => a.reduce((m, v) => Math.max(m, v), -Infinity);

const WALLS = new Set(['walls', 'wall_upper']);
/** The outsides of the end walls across the view, from the model's own faces: a sill or a corner's trim is not the wall. */
function wallEnds(shell: Shell, X: (p: readonly number[]) => number): [number, number] {
  const area = new Map<number, number>();
  let lo = Infinity, hi = -Infinity, a0 = Infinity, a1 = -Infinity;
  for (const t of shell.triangles) {
    const x = t.p.map(X);
    a0 = Math.min(a0, ...x); a1 = Math.max(a1, ...x);
    const part = shell.parts[t.part]!;
    if (!WALLS.has(part.role) || part.corner || t.mat === 'trim') continue;
    const s = size(t), flat = Math.max(...x) - Math.min(...x) < 1e-4;
    if (flat) { const k = Math.round(x[0]! * 1000); area.set(k, (area.get(k) ?? 0) + s); }
    else if (s > 0.3) { lo = Math.min(lo, ...x); hi = Math.max(hi, ...x); }       // a slanting or curved wall has no end face of its own
  }
  for (const [k, s] of area) if (s > 0.4) { lo = Math.min(lo, k / 1000); hi = Math.max(hi, k / 1000); }
  return lo < hi ? [lo, hi] : a0 < a1 ? [a0, a1] : [0, 0];
}
function size(t: ShellTriangle): number {
  const [a, b, c] = t.p, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
}

/** The ground's height along the building's foot: at each place under the wall nearest the viewer that comes down to it. */
function groundLine(shell: Shell, tris: readonly SeenTriangle[], width: number, h: (x: number, d: number) => number, from: number, to: number): P2D[] {
  if (shell.flat !== null) return [[from, shell.flat], [to, shell.flat]];
  const feet = tris.filter((t) => { const r = shell.parts[t.part]!.role; return WALLS.has(r) || r === 'door' || r === 'window'; });
  const xs: number[] = [], step = 0.1;
  for (let x = 0; x < width; x += step) xs.push(x);
  xs.push(width);
  const depth = xs.map((x) => {
    const u = Math.min(Math.max(x, 0.002), width - 0.002);
    let best = Infinity;
    for (const t of feet) {
      const [a, b, c] = t.p;
      if (Math.min(a[0], b[0], c[0]) > u || Math.max(a[0], b[0], c[0]) < u) continue;
      // the triangle's part at u: its lowest point and how far away that is
      let z = Infinity, d = 0;
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        if ((p[0] - u) * (q[0] - u) > 0) continue;
        const f = Math.abs(q[0] - p[0]) < 1e-9 ? 0 : (u - p[0]) / (q[0] - p[0]), pz = p[1] + (q[1] - p[1]) * f, pd = p[2] + (q[2] - p[2]) * f;
        if (pz < z) { z = pz; d = pd; }
      }
      if (d < best && z <= h(u, d) + 0.3) best = d;
    }
    return best;
  });
  const known = depth.map((d, i) => [d, i] as const).filter(([d]) => Number.isFinite(d));
  if (!known.length) known.push([least(tris.flatMap((t) => t.p.map((p) => p[2]))), 0]);
  const of = (i: number) => (Number.isFinite(depth[i]!) ? depth[i]! : known.reduce((m, k) => (Math.abs(k[1] - i) < Math.abs(m[1] - i) ? k : m))[0]);
  const pts: P2D[] = [];
  for (let x = from; x < -1e-6; x += step) pts.push([x, h(x, of(0))]);
  xs.forEach((x, i) => {
    const d = of(i), was = i ? of(i - 1) : d;
    if (Math.abs(d - was) > 0.05) pts.push([x, h(x, was)]);        // round a corner: the ground there and here
    pts.push([x, h(x, d)]);
  });
  for (let x = width + step; x <= to + 1e-6; x += step) pts.push([x, h(x, of(xs.length - 1))]);
  return straight(pts, 0.002);
}
/** A line's points less the ones within `e` of the straight line between those kept. */
function straight(pts: P2D[], e: number): P2D[] {
  if (pts.length < 3) return pts;
  const a = pts[0]!, b = pts[pts.length - 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let far = 0, at = 0;
  pts.forEach((p, i) => { const d = Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / l; if (d > far) { far = d; at = i; } });
  return far <= e ? [a, b] : [...straight(pts.slice(0, at + 1), e).slice(0, -1), ...straight(pts.slice(at), e)];
}

/** Each roof's eaves (the covering's lower edge), ridge (its highest line) and pitches, read off the built covering. */
function roofFacts(shell: Shell, tris: readonly SeenTriangle[], lines: readonly SeenLine[]): RoofFacts[] {
  return shell.roofs.flatMap((roof) => {
    const cover = roof.material || 'roof_tiles', by = new Map<number, { area: number; tris: SeenTriangle[] }>();
    let area = 0, eaves = Infinity, ridge = -Infinity;
    shell.triangles.forEach((t, i) => {
      if (shell.parts[t.part]!.src !== roof.src || t.mat !== cover) return;
      const [a, b, c] = t.p, plan = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, s = size(t);
      if (s < 1e-6 || plan / s < 0.02) return;                   // only what faces up
      const z = t.p.map((p) => p[2]), deg = Math.round(Math.acos(Math.min(1, plan / s)) * 1800 / Math.PI) / 10;
      area += plan; eaves = Math.min(eaves, ...z); ridge = Math.max(ridge, ...z);
      if (deg < 0.5) return;
      const e = by.get(deg) ?? by.set(deg, { area: 0, tris: [] }).get(deg)!;
      e.area += plan; e.tris.push(tris[i]!);
    });
    if (roof.parapet) eaves = ridge = ridge + roof.parapet.height;      // the top of the parapet (#881)
    if (area < 1) return [];
    const pitches = [...by].filter(([, e]) => e.area > area * 0.1).sort((p, q) => q[1].area - p[1].area).map(([deg, e]) => ({ deg, ...spotFor(deg, e.tris, tris, lines) }));
    return [{ name: roof.name, ...(roof.parapet ? { parapet: true as const } : {}), area, eaves, ridge, pitches }];
  }).sort((p, q) => q.area - p.area);
}

/** Where a pitch is written: on the slope where it is seen, as far from the lines as it gets; on a roof seen from its
 *  end, over the slope that rises to the right. No place: the slope is hidden from this side. */
function spotFor(deg: number, own: readonly SeenTriangle[], all: readonly SeenTriangle[], lines: readonly SeenLine[]): { at?: P2D; turn: number } {
  const clear = ([x, z]: P2D) => lines.reduce((m, { a, b }) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.min(m, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z));
  }, Infinity);
  const best = (spots: [P2D, number][], seen: (p: P2D, d: number) => boolean) => spots.map(([p, d]) => ({ p, d, c: clear(p) })).sort((u, v) => v.c - u.c).slice(0, 40).find((s) => seen(s.p, s.d));
  const depth = (t: SeenTriangle, x: number, z: number): number | null => {
    const [a, b, c] = t.p, k = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(k) < 1e-9) return null;
    const u = ((x - a[0]) * (c[1] - a[1]) - (z - a[1]) * (c[0] - a[0])) / k, v = ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0])) / k;
    return u < 0 || v < 0 || u + v > 1 ? null : a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
  };
  const on: [P2D, number][] = [], along: [P2D, number][] = [], turn = deg * Math.PI / 180;
  for (const { p: [a, b, c] } of own) {
    const face = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    if (face > 0.01) { for (let u = 1; u < 12; u++) for (let v = 1; v < 12 - u; v++) on.push([[a[0] + ((b[0] - a[0]) * u + (c[0] - a[0]) * v) / 12, a[1] + ((b[1] - a[1]) * u + (c[1] - a[1]) * v) / 12], a[2] + ((b[2] - a[2]) * u + (c[2] - a[2]) * v) / 12]); continue; }
    const [l, , r] = [a, b, c].sort((p, q) => p[0] - q[0]);
    if (r![1] > l![1] + 0.01) for (let f = 0.15; f < 0.9; f += 0.05) along.push([[l![0] + (r![0] - l![0]) * f - Math.sin(turn) * 0.2, l![1] + (r![1] - l![1]) * f + Math.cos(turn) * 0.2], 0]);
  }
  const hit = best(on, (p, d) => !all.some((t) => { const e = depth(t, ...p); return e !== null && e < d - 0.01; }));
  if (hit && hit.c > 0.12) return { at: hit.p, turn: 0 };
  const edge = best(along, () => true);
  return edge ? { at: [edge.p[0] + Math.sin(turn) * 0.2, edge.p[1] - Math.cos(turn) * 0.2], turn: deg } : { turn: 0 };
}

const degText = (d: number, words: SheetWords) => `${words.lang === 'sv' ? String(d).replace('.', ',') : d}°`;
/** The drawing's lines on paper, mm: what stands against the sky, what stands out, the rest, and what is behind a glass railing. */
export const FACADE_LW: Record<LineKind | 'ground', number> = { ground: .7, outline: .4, edge: .25, detail: .13, through: .09 };

export function facadeSvg(house: House, want: FacadeSide, opts: FacadeOptions = {}): FacadeDrawing {
  house = forOthers(house, opts.planned);   // a planned part (#843) is not drawn for others unless asked for
  const building = opts.building || null, words = sheetWords(opts, house.language), { say } = words;
  checkBuilding(house, building);
  const side = sideOfFacade(house, want, building), v = look(shellOf(house, building, opts.models, opts.loose), side), { shell, ends, length } = v;
  const name = nameOf(house, building, side, words);
  const title = opts.title ?? (house.name || say('House')), units = opts.units ?? 'mm', sheet = opts.sheet ?? 'A3';

  // --- the levels ---
  const levels: FacadeLevel[] = [];
  // a cellar's floor is under the ground: not to be seen here, and a mark for it would push the house up the sheet
  const lowGround = Math.min(...v.ground.map((p) => p[1]));
  for (const f of shell.floors) if (f.walls.length && f.z > lowGround - 0.5) levels.push({ kind: 'floor', label: `${floorTitle(f)} ${levelText(f.z)}`, z: f.z });
  // the roofs that matter: a porch's small one would only crowd the marks
  const big = v.roofs.filter((r, i) => i === 0 || r.area > 0.3 * v.roofs[0]!.area);
  big.forEach((r, i) => {
    const of = i ? `${r.name}, ` : '';
    const add = (kind: FacadeLevel['kind'], text: string, z: number) => { if (!levels.some((l) => l.kind === kind && Math.abs(l.z - z) < 0.01)) levels.push({ kind, label: of + say(text, { z: levelText(z) }), z }); };
    if (r.ridge - r.eaves < 0.02) add('roof', r.parapet ? 'top of parapet {z}' : 'top of roof {z}', r.ridge);
    else { add('eaves', 'eaves {z}', r.eaves); add('ridge', 'ridge {z}', r.ridge); }
  });
  levels.sort((p, q) => p.z - q.z);
  const pitches = [...new Set(big.flatMap((r) => r.pitches.map((p) => p.deg)))];

  // --- the sheet ---
  const top = Math.max(ends.z1, ...levels.map((l) => l.z)) + 0.1, bottom = Math.min(ends.z0, ...levels.map((l) => l.z)) - 0.15, x0 = ends.x0, x1 = ends.x1;
  const R = { n: 5, e: 44, s: 14, w: 24 };
  const P = opts.bare ? placeBare(x1 - x0, top - bottom, R, opts.scale) : place(x1 - x0, top - bottom, R, { sheet, scale: opts.scale, orientation: opts.orientation, units }, name);
  const K = P.k, dw = (x1 - x0) * K, dh = (top - bottom) * K;
  const ox = P.x0 + R.w + ((P.x1 - P.x0) - R.w - R.e - dw) / 2, oy = P.y0 + R.n + ((P.y1 - P.y0) - R.n - R.s - dh) / 2;
  const X = (x: number) => ox + (x - x0) * K, Y = (z: number) => oy + (top - z) * K, toSheet = (x: number, z: number): Pt => [X(x), Y(z)];
  const S = new Ink('fa');

  // lines nearer each other than the pen is wide are one line on paper
  const drawn = byThing(v.lines.filter((l) => l.of || Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) * K > 0.12), (l) => joined(l, Math.max(0.0012, 0.08 / K)));
  for (const thing of [undefined, ...new Set(drawn.flatMap((l) => l.of ?? []))]) for (const kind of ['through', 'detail', 'edge', 'outline'] as const) {
    const of = drawn.filter((l) => l.kind === kind && l.of === thing);
    if (of.length) S.push(`<path data-lines="${kind}"${thing ? ` data-of="${thing}"` : ''} d="${pathOf(of, toSheet)}" fill="none" stroke="${kind === 'through' ? THIN : INK}" stroke-width="${FACADE_LW[kind]}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  S.poly(v.ground.map(([x, z]) => toSheet(x, z)), { stroke: INK, w: FACADE_LW.ground, closed: false, data: 'data-ground=""' });

  // --- marks: levels on the right, the ground at both ends, the pitch on the roof ---
  const rx = ox + dw + 3;
  let lastY = Infinity;
  S.push('<g data-levels="">');
  for (const l of levels) {
    const y = Y(l.z), ty = Math.min(y, lastY - 3.2);
    S.line([X(length) + 1, y], [rx + 3, y], LW.ext, THIN, ' stroke-dasharray="1 .6"');
    S.poly([[rx + 1.6, y], [rx + 3.2, y - 1.6], [rx, y - 1.6]], { fill: INK });
    S.text([rx + 4.5, ty + .8], l.label, 2.2, { anchor: 'start', data: `data-level="${f2(l.z)}" data-level-kind="${l.kind}"` });
    lastY = ty;
  }
  S.push('</g>');
  const foot = (x: number) => heightOn(v.ground, x);
  for (const [x, a] of [[0, 'end'], [length, 'start']] as const) S.text([X(x) + (a === 'end' ? -1 : 1), Y(foot(x)) + 3.2], levelText(foot(x)), 2, { anchor: a, fill: THIN, halo: true, data: 'data-ground-level=""' });
  for (const r of big) for (const p of r.pitches) if (p.at) {
    const a = p.turn * Math.PI / 180, [px, py] = toSheet(p.at[0], p.at[1]);
    S.text(p.turn ? [px - Math.sin(a) * 1.6, py - Math.cos(a) * 1.6] : [px, py], degText(p.deg, words), 2.6, { halo: true, ...(p.turn ? { rot: -p.turn } : {}), data: `data-pitch="${p.deg}"` });
  }

  // --- dimensions: the width under the drawing, ground to eaves and ridge on the left ---
  S.hChain([X(0), X(length)], oy + dh + 8, K, units, { from: oy + dh, key: 'overall' });
  const main = big[0], base = Math.min(foot(0), foot(length));
  const heights = main ? [base, ...(main.ridge - main.eaves < 0.02 ? [] : [main.eaves]), main.ridge] : [];
  if (main) S.vChain(heights.map(Y), ox - 8, K, units, { from: ox, key: 'heights' });

  const left = [...new Set([...shell.left, ...v.left])].map((w) => say(w));
  const notes = [...(compassWord(house, [0, 1]) ? [] : [say('sides as on the plan')]), ...(left.length ? [say('not drawn: {what}', { what: left.join(', ') })] : []),
    ...(shell.boxes.length ? [say('drawn as a box: {what}', { what: shell.boxes.slice(0, 3).join(', ') + (shell.boxes.length > 3 ? ' …' : '') })] : [])];
  if (!opts.bare) frame(S, P, { sheet, title, subject: name, note: [...notes, opts.note ?? ''].filter(Boolean).join(' · '), words, check: checkLine(opts, words.lang), date: opts.date, units });
  const svg = svgDoc(P, sheet, `${title} · ${name} · 1:${P.scale}`, S.parts, ` data-facade="${want}"${building ? ` data-building="${esc(building)}"` : ''}`, !!opts.bare);
  const fileName = [slug(title) || 'house', ...(building ? [slug(building) || 'building'] : []), 'facade', want, '1', String(P.scale), sheet.toLowerCase()].join('-');
  return { svg, width: P.W, height: P.H, sheet, orientation: P.orientation, scale: P.scale, title, name, fileName, building, side,
    length: r3(length), lines: v.lines, ground: v.ground.map(([x, z]) => [r3(x), r3(z)]), levels: levels.map((l) => ({ ...l, z: r3(l.z) })), pitches, notes, heights: heights.map(r3), toSheet };
}

function heightOn(line: readonly P2D[], x: number): number {
  for (let i = 1; i < line.length; i++) { const [a, b] = [line[i - 1]!, line[i]!]; if (x >= a[0] && x <= b[0] && b[0] > a[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); }
  return line[line.length - 1]![1];
}

/** Lines as one path, end joined to end where they meet, in hundredths of a millimetre. */
function pathOf(lines: readonly SeenLine[], to: (x: number, z: number) => Pt): string {
  const key = (p: Pt) => `${f2(p[0])} ${f2(p[1])}`;
  const segs = lines.map((l) => [key(to(...l.a)), key(to(...l.b))] as const).filter(([a, b]) => a !== b);
  const at = new Map<string, number[]>();
  segs.forEach((s, i) => { for (const k of s) { const c = at.get(k); if (c) c.push(i); else at.set(k, [i]); } });
  const used = new Set<number>(), out: string[] = [];
  segs.forEach((s, i) => {
    if (used.has(i)) return;
    used.add(i);
    let d = `M${s[0]}L${s[1]}`, end = s[1];
    for (;;) {
      const n = at.get(end)!.find((j) => !used.has(j));
      if (n === undefined) break;
      used.add(n);
      end = segs[n]![0] === end ? segs[n]![1] : segs[n]![0];
      d += ` ${end}`;
    }
    out.push(d);
  });
  return out.join('');
}
