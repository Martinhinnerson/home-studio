// "Shape along its length" (#460, the editor for #380's profile and widths): the points along a path as the graph and
// the list show them, the parts between them, and the file edits that change them. DOM-free. A change goes to the
// document entry by entry (insert, set, remove), so comments on the other entries stay.
import type { P2, SiteFeature } from '../core/spec.ts';
import { centreLine, chainageOf, pathProfile, pointAt, widthAt, type GroundFn, type Line, type PathProfileReport } from '../geom/path-profile.ts';
import type { Path } from './document.ts';

export type Mode = 'height' | 'width';
/** One point of the file's list: `k` its place in the list, `s` metres along the path, `value` its height or width. */
export interface ShapePoint { k: number; s: number; value: number }
export interface Part { from: number; to: number; slope: number; tooSteep: boolean }

/** Points may not come closer than this along the path. */
export const GAP = 0.05;
export const MIN_WIDTH = 0.1;

export const round = (v: number, step = 0.01) => Math.round(Math.round(v / step) * step * 1000) / 1000 + 0;
/** The path's length as a station can give it: never past the end. */
export const lengthIn = (length: number) => Math.floor(length * 1000 + 1e-6) / 1000;

/** The file's list for a mode: profile.stations or widths. */
export const listPath = (feature: Path, mode: Mode): Path => (mode === 'height' ? [...feature, 'profile', 'stations'] : [...feature, 'widths']);

/** The points in order along the path. */
export function pointsOf(f: SiteFeature, mode: Mode, line: Line = centreLine(f)): ShapePoint[] {
  const list: { at?: number; point?: number; z?: number; width?: number }[] = (mode === 'height' ? f.profile?.stations : f.widths) ?? [];
  return list.map((p, k) => ({
    k,
    s: p.point !== undefined ? chainageOf(line, f.points[p.point] as P2) : Math.min(p.at!, line.length),
    value: (mode === 'height' ? p.z : p.width)!,
  })).sort((a, b) => a.s - b.s);
}

/** The feature with these values in place of its points' (for a preview while dragging; the file is not touched). */
export function preview(f: SiteFeature, mode: Mode, k: number, s: number | null, value: number): SiteFeature {
  const change = (p: any) => {
    const next = { ...p, [mode === 'height' ? 'z' : 'width']: value };
    if (s !== null) { delete next.point; next.at = s; }
    return next;
  };
  if (mode === 'width') return { ...f, widths: f.widths!.map((p, i) => (i === k ? change(p) : p)) };
  return { ...f, profile: { ...f.profile!, stations: f.profile!.stations.map((p, i) => (i === k ? change(p) : p)) } };
}

/** How far along point `k` may be moved: between its neighbours. */
export function clampAt(points: ShapePoint[], k: number, s: number, length: number): number {
  const i = points.findIndex((p) => p.k === k);
  const lo = i > 0 ? points[i - 1].s + GAP : 0, hi = i < points.length - 1 ? points[i + 1].s - GAP : lengthIn(length);
  return lo > hi ? points[i].s : Math.min(hi, Math.max(lo, s));
}

/** Where a new point goes when no place is given: the middle of the longest stretch without one. */
export function freeSpot(points: ShapePoint[], length: number): number {
  const at = [0, ...points.map((p) => p.s), length];
  let best = 0, mid = length / 2;
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > best + 1e-9) { best = at[i] - at[i - 1]; mid = (at[i] + at[i - 1]) / 2; }
  return Math.min(lengthIn(length), round(mid, 0.1));
}

/** The value a new point at `s` takes, so that adding it changes nothing by itself. */
export function valueAt(f: SiteFeature, mode: Mode, s: number, ground?: GroundFn, line: Line = centreLine(f)): number {
  if (mode === 'width') return round(widthAt(f, line, s), 0.001);
  // read off the report's rows (every 0.1 m), the line the path has now
  const rows = pathProfile(f, ground, 0.1).rows;
  let k = rows.findIndex((r) => r.s >= s - 1e-9);
  if (k < 0) k = rows.length - 1;
  const b = rows[k], a = rows[Math.max(0, k - 1)];
  const u = b.s - a.s > 1e-9 ? Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s))) : 1;
  return round(a.z + (b.z - a.z) * u);
}

/** The stretches between neighbouring stations (and the path's ends), each with its slope in percent. */
export function partsOf(f: SiteFeature, report: PathProfileReport): Part[] {
  const line = centreLine(f), limit = report.maxSlope;
  const landings = (f.profile?.landings ?? []).flatMap((l) => [l.at, l.at + l.length]);
  const marks = [0, line.length, ...pointsOf(f, 'height', line).map((p) => p.s), ...landings.map((s) => Math.min(s, line.length))].sort((a, b) => a - b)
    .filter((s, i, a) => i === 0 || s - a[i - 1] > 1e-6);
  const out: Part[] = [];
  for (let i = 1; i < marks.length; i++) {
    const from = marks[i - 1], to = marks[i];
    const rows = report.rows.filter((r) => r.s > from + 1e-6 && r.s <= to + 1e-6 && r.slope !== null);
    if (!rows.length) continue;
    const a = report.rows.find((r) => Math.abs(r.s - from) < 1e-5), b = rows[rows.length - 1];
    const slope = a ? ((b.z - a.z) / (b.s - a.s)) * 100 : b.slope!;
    out.push({ from, to, slope, tooSteep: limit !== null && rows.some((r) => r.violation) });
  }
  return out;
}

/** A document, as far as these edits need one. */
export interface Doc { set(path: Path, value: unknown): void; insert(path: Path, index: number, value: unknown): void; remove(path: Path): void; get(path: Path): unknown }

const entry = (mode: Mode, at: number, value: number) => (mode === 'height' ? { at, z: value } : { at, width: value });

/** The first points: one at each end, so the path changes only as far as a straight line between them does. */
export function startShape(doc: Doc, feature: Path, mode: Mode, f: SiteFeature, ground?: GroundFn): void {
  const line = centreLine(f), L = lengthIn(line.length);
  const list = [0, L].map((s) => entry(mode, s, valueAt(f, mode, s, ground, line)));
  if (mode === 'width') doc.set([...feature, 'widths'], list);
  else if (f.profile) doc.set(listPath(feature, mode), list);
  else doc.set([...feature, 'profile'], { stations: list });
}

/** A new point at `s`, placed in the list in order along the path. Returns its place in the file's list. */
export function addPoint(doc: Doc, feature: Path, mode: Mode, f: SiteFeature, s: number, value: number): number {
  const after = pointsOf(f, mode).find((p) => p.s > s);
  const n = (mode === 'height' ? f.profile?.stations.length : f.widths?.length) ?? 0;
  const k = after ? after.k : n;
  doc.insert(listPath(feature, mode), k, entry(mode, s, value));
  return k;
}

/** Move and set point `k`: `s` null keeps where it is (a station at a `point` of the path stays there). */
export function setPoint(doc: Doc, feature: Path, mode: Mode, k: number, s: number | null, value: number | null): void {
  const path = [...listPath(feature, mode), k];
  const now = doc.get(path) as Record<string, unknown>;
  if (s !== null) {
    if (now.point !== undefined) doc.remove([...path, 'point']);
    doc.set([...path, 'at'], s);
  }
  if (value !== null) doc.set([...path, mode === 'height' ? 'z' : 'width'], value);
}

/** Remove point `k`; the last one takes the whole profile (or the widths) with it. */
export function removePoint(doc: Doc, feature: Path, mode: Mode, f: SiteFeature, k: number): void {
  const n = (mode === 'height' ? f.profile?.stations.length : f.widths?.length) ?? 0;
  if (n > 1 || (mode === 'height' && f.profile?.landings.some((l) => l.z !== undefined))) doc.remove([...listPath(feature, mode), k]);
  else doc.remove([...feature, mode === 'height' ? 'profile' : 'widths']);
}

/** What the Slope section says about the whole way: its length, the steepest stretch (percent, signed: uphill along the
 *  path is positive) and how far the highest place lies above the lowest. */
export interface Figures { length: number; steepest: number; difference: number }
export function figures(report: PathProfileReport): Figures {
  const zs = report.rows.map((r) => r.z);
  return { length: report.length, steepest: report.steepest ?? 0, difference: zs.length ? Math.max(...zs) - Math.min(...zs) : 0 };
}

// ---- landings: flat stretches (profile.landings) ----

export const landingsPath = (feature: Path): Path => [...feature, 'profile', 'landings'];
const LANDING = 1.5;   // docs/agent-guide.md's example; shorter on a short path

/** A new landing in the middle of the longest stretch without a station or a landing. */
export function newLanding(f: SiteFeature, line: Line = centreLine(f)): { at: number; length: number } {
  const length = Math.max(GAP, round(Math.min(LANDING, line.length / 3), 0.1));
  const marks = [...pointsOf(f, 'height', line).map((p) => p.s), ...(f.profile?.landings ?? []).flatMap((l) => [l.at, l.at + l.length])]
    .map((s) => ({ k: 0, s: Math.min(s, line.length), value: 0 })).sort((a, b) => a.s - b.s);
  const mid = freeSpot(marks, line.length);
  return { at: round(Math.min(Math.max(0, mid - length / 2), Math.max(0, lengthIn(line.length) - length)), 0.01), length };
}

export function addLanding(doc: Doc, feature: Path, f: SiteFeature, l: { at: number; length: number }): number {
  const n = f.profile?.landings.length ?? 0;
  if (!n) doc.set(landingsPath(feature), [l]);
  else doc.insert(landingsPath(feature), n, l);
  return n;
}

/** Set one value of landing `k`; a null height takes `z` away (the landing then takes the stations' height there). */
export function setLanding(doc: Doc, feature: Path, k: number, key: 'at' | 'length' | 'z', value: number | null): void {
  const path = [...landingsPath(feature), k, key];
  if (value !== null) doc.set(path, value);
  else if (doc.get(path) !== undefined) doc.remove(path);
}

export function removeLanding(doc: Doc, feature: Path, f: SiteFeature, k: number): void {
  const rest = (f.profile?.landings ?? []).filter((_, i) => i !== k);
  if (!f.profile?.stations.length && !rest.some((l) => l.z !== undefined)) doc.remove([...feature, 'profile']);
  else if (!rest.length) doc.remove(landingsPath(feature));
  else doc.remove([...landingsPath(feature), k]);
}

// ---- width handles on the plan ----

/** A handle on the path's edge: `k` the width station it sets (its place in the file's list), or null to add one there.
 *  `centre` is on the centre line at `s`, `normal` the unit vector to the left of the path there. */
export interface WidthHandle { k: number | null; side: 1 | -1; s: number; at: P2; centre: P2; normal: P2; width: number }

/** Two handles at each width station, and one to add a station halfway along each stretch without (left edge). */
export function widthHandles(f: SiteFeature, line: Line = centreLine(f)): WidthHandle[] {
  if (!(line.length > 0)) return [];
  const make = (k: number | null, side: 1 | -1, s: number): WidthHandle => {
    const { p, dir } = pointAt(line, s), normal: P2 = [-dir[1], dir[0]], width = widthAt(f, line, s);
    return { k, side, s, centre: p, normal, width, at: [p[0] + normal[0] * side * width / 2, p[1] + normal[1] * side * width / 2] };
  };
  const points = pointsOf(f, 'width', line), out: WidthHandle[] = [];
  for (const p of points) out.push(make(p.k, 1, p.s), make(p.k, -1, p.s));
  const marks = [0, ...points.map((p) => p.s), line.length];
  for (let i = 1; i < marks.length; i++) if (marks[i] - marks[i - 1] > 0.5) out.push(make(null, 1, round((marks[i - 1] + marks[i]) / 2, 0.01)));
  return out;
}

/** The width a handle dragged to `to` asks for: twice its distance across the path, on the grid (`step` 0: free). */
export function widthFor(h: Pick<WidthHandle, 'centre' | 'normal' | 'side'>, to: P2, step: number): number {
  const across = ((to[0] - h.centre[0]) * h.normal[0] + (to[1] - h.centre[1]) * h.normal[1]) * h.side;
  return Math.max(MIN_WIDTH, round(2 * across, step > 0 ? step : 0.001));
}

/** The feature's `widths` after handle `h` took `width` (null: a new station with the width there now), and the place in
 *  the list the change is at. A path with one width gets a station at each end first, so only the asked place differs. */
export function widthsAfter(f: SiteFeature, h: Pick<WidthHandle, 'k' | 's'>, width: number | null, line: Line = centreLine(f)): { widths: NonNullable<SiteFeature['widths']>; k: number; value: number } {
  const value = width ?? round(widthAt(f, line, h.s), 0.001);
  if (h.k !== null) return { widths: f.widths!.map((w, i) => (i === h.k ? { ...w, width: value } : w)), k: h.k, value };
  const widths = f.widths?.length ? [...f.widths] : [0, lengthIn(line.length)].map((at) => ({ at, width: round(widthAt(f, line, at), 0.001) }));
  const after = pointsOf({ ...f, widths }, 'width', line).find((p) => p.s > h.s);
  const k = after ? after.k : widths.length;
  widths.splice(k, 0, { at: h.s, width: value });
  return { widths, k, value };
}

/** Write that change into the file entry by entry, so comments on the other entries stay. */
export function writeWidth(doc: Doc, feature: Path, f: SiteFeature, h: Pick<WidthHandle, 'k' | 's'>, width: number | null): void {
  if (h.k !== null) { if (width !== null) setPoint(doc, feature, 'width', h.k, null, width); return; }
  const next = widthsAfter(f, h, width);
  if (!f.widths?.length) doc.set([...feature, 'widths'], next.widths);
  else doc.insert(listPath(feature, 'width'), next.k, next.widths[next.k]);
}
