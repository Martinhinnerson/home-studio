// Survey registration (#255, F10): fit a 2D similarity from control point pairs (project-local <-> survey/world
// coordinates such as SWEREF 99 TM), a vertical datum offset, unit detection, an import preview and parcel reimport.
// Pure: no file access. Survey coordinates are converted to metres first (`unitFactor`), then mapped to project-local.
import type { P2, Parcel, Rect, SiteRegistration } from '../core/spec.ts';
import { outlineProblem } from '../geom/setbacks.ts';
import { converter, sameSystem, scaleAt, SYSTEMS, systemOf } from './crs.ts';

export type Units = 'm' | 'mm' | 'cm' | 'ft';
export const UNIT_FACTOR: Record<Units, number> = { m: 1, mm: 0.001, cm: 0.01, ft: 0.3048 };
export const isUnits = (u: unknown): u is Units => typeof u === 'string' && u in UNIT_FACTOR;

/** survey metres -> local: p' = scale * R(rotation) * p + translate. */
export interface Transform { scale: number; rotation: number /* degrees, counter-clockwise */; translate: P2 }
export interface ControlPoint { name?: string; local: P2; survey: P2; /** project z */ localZ?: number; /** survey height */ surveyZ?: number }
export interface Registration {
  units: Units;
  /** the coordinate system of the control points, `EPSG:3011`; absent: not known, and nothing is converted (#674) */
  crs?: string;
  rigid?: boolean;
  controls: ControlPoint[];
  transform: Transform;
  /** z_local = z_survey_metres - datum */
  datum: number;
  rms: number;
}
export interface Fit { transform: Transform; residuals: number[]; rms: number; max: number }

const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
/** Scale and rotation work on whole survey coordinates (6 500 000 m): a scale rounded to 1e-6 moved everything by metres (#655). */
const r12 = (v: number) => Math.round(v * 1e12) / 1e12 + 0;
/** A control point this far (m) from where the fit puts it is worth a warning. */
export const MAX_RESIDUAL = 0.25;

export function applyTransform(t: Transform, p: P2): P2 {
  const a = t.rotation * Math.PI / 180, c = Math.cos(a) * t.scale, s = Math.sin(a) * t.scale;
  return [c * p[0] - s * p[1] + t.translate[0], s * p[0] + c * p[1] + t.translate[1]];
}
export function invertTransform(t: Transform): Transform {
  const a = -t.rotation * Math.PI / 180, k = 1 / t.scale, c = Math.cos(a) * k, s = Math.sin(a) * k;
  return { scale: k, rotation: -t.rotation, translate: [-(c * t.translate[0] - s * t.translate[1]), -(s * t.translate[0] + c * t.translate[1])] };
}

/** Least-squares similarity (rotation, translation and, unless `rigid`, uniform scale; `scale` is the one a rigid fit keeps, 1) mapping `survey` (metres) onto `local`.
 *  Needs at least 2 distinct survey points. Residuals are the local distance between each fitted and given point. */
export function fitSimilarity(pairs: { local: P2; survey: P2 }[], opts: { rigid?: boolean; scale?: number } = {}): Fit {
  if (pairs.length < 2) throw new Error('registration needs at least 2 control points');
  const n = pairs.length;
  const mean = (f: (p: { local: P2; survey: P2 }) => P2): P2 => [pairs.reduce((s, p) => s + f(p)[0], 0) / n, pairs.reduce((s, p) => s + f(p)[1], 0) / n];
  const ms = mean(p => p.survey), ml = mean(p => p.local);
  // Complex least squares: local - ml = a * (survey - ms), a = scale * e^(i rotation).
  let re = 0, im = 0, den = 0;
  for (const p of pairs) {
    const sx = p.survey[0] - ms[0], sy = p.survey[1] - ms[1], lx = p.local[0] - ml[0], ly = p.local[1] - ml[1];
    re += sx * lx + sy * ly; im += sx * ly - sy * lx; den += sx * sx + sy * sy;
  }
  if (den < 1e-12) throw new Error('control points coincide in survey coordinates');
  let ar = re / den, ai = im / den;
  const mag = Math.hypot(ar, ai);
  if (mag < 1e-12) throw new Error('control points do not determine a rotation (local points coincide or are unrelated)');
  const fixed = opts.scale ?? 1;
  if (opts.rigid) { ar *= fixed / mag; ai *= fixed / mag; }
  const rot = Math.atan2(ai, ar), scale = opts.rigid ? fixed : mag;
  const c = Math.cos(rot) * scale, s = Math.sin(rot) * scale;
  const transform: Transform = { scale: r12(scale), rotation: r12(rot * 180 / Math.PI), translate: [r6(ml[0] - (c * ms[0] - s * ms[1])), r6(ml[1] - (s * ms[0] + c * ms[1]))] };
  const residuals = pairs.map(p => { const q = applyTransform({ scale, rotation: rot * 180 / Math.PI, translate: [ml[0] - (c * ms[0] - s * ms[1]), ml[1] - (s * ms[0] + c * ms[1])] }, p.survey); return r6(Math.hypot(q[0] - p.local[0], q[1] - p.local[1])); });
  return { transform, residuals, rms: r6(Math.sqrt(residuals.reduce((a, b) => a + b * b, 0) / n)), max: Math.max(...residuals) };
}

export function boundsOf(pts: P2[]): Rect | null {
  if (!pts.length) return null;
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))].map(r3) as Rect;
}

/** Units from a hint, else from the magnitude of the extent (span, not absolute position): a span over 2000 is millimetres
 *  (nothing a house modeller imports is 2 km wide in metres). Feet cannot be told from metres by size: give the hint. */
export function detectUnits(pts: P2[], hint?: string): { units: Units; source: 'hint' | 'magnitude'; warning?: string } {
  if (hint !== undefined) {
    if (!isUnits(hint)) throw new Error(`unknown units "${hint}" (m, mm, cm, ft)`);
    return { units: hint, source: 'hint' };
  }
  const b = boundsOf(pts);
  const span = b ? Math.max(b[2] - b[0], b[3] - b[1]) : 0;
  if (span > 2000) return { units: 'mm', source: 'magnitude', warning: `extent ${r3(span)} looks like millimetres; pass --units to override` };
  return { units: 'm', source: 'magnitude' };
}

/** Vertical datum: z_local = z_survey - datum. Mean offset of the controls that have both heights, else 0. */
export function fitDatum(controls: ControlPoint[], factor = 1): number {
  const d = controls.filter(c => c.localZ !== undefined && c.surveyZ !== undefined).map(c => c.surveyZ! * factor - c.localZ!);
  return d.length ? r6(d.reduce((a, b) => a + b, 0) / d.length) : 0;
}

/** Fits a registration from control points whose survey coordinates are in `units`. A rigid fit keeps the survey's
 *  lengths; when the system is known, the lengths on the ground, which a projection such as SWEREF 99 TM shortens. */
export function register(controls: ControlPoint[], opts: { units?: Units; crs?: string; rigid?: boolean; datum?: number } = {}): Registration {
  const units = opts.units ?? 'm', f = UNIT_FACTOR[units], system = systemOf(opts.crs), n = controls.length;
  const middle = (i: 0 | 1) => controls.reduce((s, c) => s + c.survey[i] * f, 0) / n;
  const scale = opts.rigid && system && n ? 1 / scaleAt(system, [middle(0), middle(1)]) : undefined;
  const fit = fitSimilarity(controls.map(c => ({ local: c.local, survey: [c.survey[0] * f, c.survey[1] * f] as P2 })), { rigid: opts.rigid, scale });
  return { units, ...(opts.crs ? { crs: opts.crs } : {}), ...(opts.rigid ? { rigid: true } : {}), controls, transform: fit.transform, datum: opts.datum ?? fitDatum(controls, f), rms: fit.rms };
}
export function residualsOf(reg: Registration): number[] {
  return reg.controls.map(c => { const q = toLocal(reg, c.survey); return r6(Math.hypot(q[0] - c.local[0], q[1] - c.local[1])); });
}
export const toLocal = (reg: Registration, p: P2): P2 => applyTransform(reg.transform, [p[0] * UNIT_FACTOR[reg.units], p[1] * UNIT_FACTOR[reg.units]]);
export const toSurvey = (reg: Registration, p: P2): P2 => { const q = applyTransform(invertTransform(reg.transform), p); return [q[0] / UNIT_FACTOR[reg.units], q[1] / UNIT_FACTOR[reg.units]]; };
export const heightToLocal = (reg: Registration, h: number): number => r6(h * UNIT_FACTOR[reg.units] - reg.datum);

// ---- a file in another coordinate system (#674) --------------------------------------------------------------------

/** The systems a file is converted between, or null when nothing is: one of them is not known, or they are the same. */
export function conversion(reg: Registration | null, from: string | null | undefined): { from: string; to: string } | null {
  const a = systemOf(from), b = systemOf(reg?.crs);
  return a && b && !sameSystem(a, b) ? { from: a.id, to: b.id } : null;
}
/** A file's points as the survey points give theirs: in their system and unit. Untouched when nothing is converted. */
export function inSurvey(points: P2[], reg: Registration | null, from: string | null | undefined): P2[] {
  const c = conversion(reg, from);
  if (!c) return points;
  const run = converter(systemOf(c.from)!, systemOf(c.to)!), f = UNIT_FACTOR[reg!.units];
  return points.map((p) => { const q = run(p); return [q[0] / f, q[1] / f]; });
}

/** What would bring a file that lands far away near the plot. */
export type SystemHint = { kind: 'swapped' } | { kind: 'file' | 'points'; system: string };
/** Looks for it, to be said and never done. `named`: the system the file itself gives. `near` tells whether the file
 *  lands near the plot with these survey points, read as `from`, with its two coordinates the other way round or not. */
export function systemHint(reg: Registration, from: string | null, named: string | undefined, near: (reg: Registration, from: string | null, swap: boolean) => boolean): SystemHint | null {
  const file = from ?? reg.crs ?? null;
  if (near(reg, file, true)) return { kind: 'swapped' };
  const said = systemOf(named);
  // the points' system is right, and the file was read as another than it says
  if (said && systemOf(reg.crs) && near(reg, said.id, false)) return { kind: 'file', system: said.id };
  const points = (as: string) => SYSTEMS.find((s) => s.tm && near({ ...reg, crs: s.id }, as, false));
  const other = said ? points(said.id) : undefined;
  if (other) return { kind: 'points', system: other.id };
  const own = systemOf(reg.crs) && SYSTEMS.find((s) => near(reg, s.id, false));
  return own ? { kind: 'file', system: own.id } : null;
}

// ---- reading points / outlines ------------------------------------------------------------------------------------

/** CSV (x,y per line, `,` `;` tab or space separated, optional header, `#` comments) or GeoJSON (Polygon outer ring,
 *  LineString, Point or a Feature/FeatureCollection of them; the first polygon wins for a parcel). */
export function parsePoints(text: string, name = ''): P2[] {
  const t = text.trim();
  if (t.startsWith('{') || name.toLowerCase().endsWith('.geojson') || name.toLowerCase().endsWith('.json')) return geoJsonPoints(JSON.parse(t));
  const out: P2[] = [];
  for (const [i, line] of t.split(/\r?\n/).entries()) {
    const l = line.trim();
    if (!l || l.startsWith('#')) continue;
    // with `;` or tab between the columns a comma is the decimal comma ("674001,25;6580002,50"), as in parseControlCsv
    const cells = /[;\t]/.test(l) ? l.split(/[;\t]/).map(c => c.trim().replace(/^(-?\d+),(\d+)$/, '$1.$2')) : [];
    const columns = cells.length > 1 && cells.slice(0, 2).every(c => c !== '' && Number.isFinite(Number(c)));
    const parts = columns ? [Number(cells[0]), Number(cells[1])] : l.split(/[,;\t ]+/).filter(Boolean).map(Number);
    if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
      if (out.length === 0) continue;   // header
      throw new Error(`line ${i + 1}: expected "x,y"`);
    }
    out.push([parts[0], parts[1]]);
  }
  return out;
}
/** One ring of a file that may hold several parcels; `name` is what the file calls it (shown, never stored). */
export interface FileOutline { name?: string; points: P2[] }
const NAME_KEYS = ['name', 'designation', 'beteckning', 'fastighetsbeteckning', 'fastighet', 'label', 'id'];
/** Every outline of a file for `parsePoints`: each GeoJSON polygon (outer ring), line or point list; a CSV is one. */
export function parseOutlines(text: string, name = ''): FileOutline[] {
  const t = text.replace(/^\uFEFF/, '').trim();
  if (!(t.startsWith('{') || /\.(geo)?json$/i.test(name))) return [{ points: parsePoints(t, name) }];
  const out: FileOutline[] = [];
  const walk = (g: any, label: string | undefined, top: boolean) => {
    if (g?.type === 'FeatureCollection') { for (const f of g.features ?? []) walk(f, label, false); return; }
    if (g?.type === 'Feature') {
      const props = g.properties ?? {}, key = NAME_KEYS.find(k => typeof props[k] === 'string' && props[k].trim());
      if (g.geometry) walk(g.geometry, key ? String(props[key]).trim().slice(0, 80) : label, false);
      return;
    }
    if (g?.type === 'MultiPolygon') { for (const c of g.coordinates ?? []) walk({ type: 'Polygon', coordinates: c }, label, false); return; }
    if (!top && !['Polygon', 'LineString', 'MultiPoint'].includes(g?.type)) return;
    const points = geoJsonPoints(g);
    if (points.length >= 3) out.push({ ...(label ? { name: label } : {}), points });
  };
  walk(JSON.parse(t), undefined, true);
  return out;
}
function geoJsonPoints(g: any): P2[] {
  const pt = (p: any): P2 => { if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw new Error('bad GeoJSON coordinate'); return [p[0], p[1]]; };
  if (g?.type === 'FeatureCollection') { for (const f of g.features ?? []) { const r = geoJsonPoints(f); if (r.length) return r; } return []; }
  if (g?.type === 'Feature') return geoJsonPoints(g.geometry);
  if (g?.type === 'Polygon') return (g.coordinates?.[0] ?? []).map(pt);
  if (g?.type === 'MultiPolygon') return (g.coordinates?.[0]?.[0] ?? []).map(pt);
  if (g?.type === 'LineString') return g.coordinates.map(pt);
  if (g?.type === 'MultiPoint') return g.coordinates.map(pt);
  if (g?.type === 'Point') return [pt(g.coordinates)];
  throw new Error('expected GeoJSON Polygon, LineString, Point or a Feature/FeatureCollection of them');
}
/** Control points from a CSV: columns name,x,y,east,north (optional z, h). A header row (any order; x/y are project-local,
 *  east/north survey, z/h heights) is detected; without one the order is [name,]x,y,east,north[,z,h]. Separator `;`, tab or `,`;
 *  with `;`/tab a decimal comma is accepted. Errors name the line. */
export function parseControlCsv(text: string): ControlPoint[] {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l, i) => ({ l: l.trim(), n: i + 1 })).filter(r => r.l && !r.l.startsWith('#'));
  if (!rows.length) throw new Error('control file is empty');
  const cells = (l: string): string[] => {
    const sep = l.includes(';') ? ';' : l.includes('\t') ? '\t' : ',';
    return l.split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
  };
  const numOf = (c: string | undefined) => (c === undefined || c === '' ? NaN : Number(c.replace(',', '.')));
  const first = cells(rows[0].l);
  const alias: Record<string, string> = { name: 'name', id: 'name', x: 'x', y: 'y', z: 'z', local_x: 'x', local_y: 'y', local_z: 'z', east: 'e', e: 'e', easting: 'e', north: 'n', n: 'n', northing: 'n', h: 'h', height: 'h', survey_z: 'h' };
  const named = first.map(c => alias[c.toLowerCase()]);
  const hasHeader = named.filter(Boolean).length >= 3 && first.some(c => Number.isNaN(numOf(c)));
  let cols: (string | undefined)[], data = rows;
  if (hasHeader) {
    cols = named; data = rows.slice(1);
    for (const k of ['x', 'y', 'e', 'n']) if (!cols.includes(k)) throw new Error(`line ${rows[0].n}: header lacks column "${k === 'e' ? 'east' : k === 'n' ? 'north' : k}" (expected name,x,y,east,north)`);
  } else {
    const w = first.length, named1 = Number.isNaN(numOf(first[0]));
    const base = named1 ? ['name', 'x', 'y', 'e', 'n', 'z', 'h'] : ['x', 'y', 'e', 'n', 'z', 'h'];
    if (w < base.indexOf('n') + 1) throw new Error(`line ${rows[0].n}: expected ${named1 ? 'name,' : ''}x,y,east,north, got ${w} column(s)`);
    cols = base;
  }
  const out: ControlPoint[] = [];
  for (const { l, n } of data) {
    const c = cells(l), g = (k: string) => { const i = cols.indexOf(k); return i < 0 ? undefined : c[i]; };
    const v = (k: string, label: string) => { const x = numOf(g(k)); if (!Number.isFinite(x)) throw new Error(`line ${n}: ${label} "${g(k) ?? ''}" is not a number`); return x; };
    const z = g('z'), h = g('h');
    const cp: ControlPoint = { name: g('name') || `C${out.length + 1}`, local: [v('x', 'x'), v('y', 'y')], survey: [v('e', 'east'), v('n', 'north')] };
    if (z !== undefined && z !== '' && h !== undefined && h !== '') { cp.localZ = v('z', 'z'); cp.surveyZ = v('h', 'height'); }
    out.push(cp);
  }
  if (out.length < 2) throw new Error('control file needs at least 2 control points');
  return out;
}
/** An outline without a repeated closing point. */
export const openRing = (p: P2[]): P2[] => (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1] ? p.slice(0, -1) : p);

// ---- preview ------------------------------------------------------------------------------------------------------

export interface Preview {
  units: Units; unitsSource: 'hint' | 'magnitude'; count: number;
  rawBounds: Rect | null; transformedBounds: Rect | null;
  controls: { name?: string; residual: number }[]; rms: number; maxResidual: number;
  warnings: string[];
}
/** Reports what an import would do, writing nothing. `plot` (project-local) is checked against the transformed bounds. */
export function previewImport(points: P2[], reg: Registration | null, opts: { units?: string; plot?: Rect; maxResidual?: number } = {}): Preview {
  const warnings: string[] = [];
  const det = detectUnits(points, opts.units ?? undefined);
  if (det.warning) warnings.push(det.warning);
  if (reg && opts.units === undefined && reg.units !== det.units) warnings.push(`detected ${det.units} but the registration was fitted in ${reg.units}; using ${reg.units}`);
  const units = reg ? reg.units : det.units;
  const raw = boundsOf(points);
  const eff: Registration | null = reg ?? null;
  const local = points.map(p => eff ? toLocal(eff, p) : [p[0] * UNIT_FACTOR[units], p[1] * UNIT_FACTOR[units]] as P2);
  const tb = boundsOf(local);
  const res = reg ? residualsOf(reg) : [];
  const tol = opts.maxResidual ?? MAX_RESIDUAL;
  if (!reg) warnings.push('no registration: coordinates are used as project-local after unit conversion');
  res.forEach((r, i) => { if (r > tol) warnings.push(`control point ${reg!.controls[i].name ?? i + 1} residual ${r} m exceeds ${tol} m`); });
  if (reg && reg.controls.length === 2) warnings.push('only 2 control points: the fit is exact and cannot reveal a bad point; add a third');
  if (tb && opts.plot) {
    const [a, b, c, d] = opts.plot, w = c - a, h = d - b, m = Math.max(w, h);
    if (tb[0] > c + m || tb[2] < a - m || tb[1] > d + m || tb[3] < b - m) warnings.push(`transformed bounds [${tb}] are far outside the plot [${opts.plot}] (check units, registration or control points)`);
    else if (tb[0] < a - m || tb[2] > c + m || tb[1] < b - m || tb[3] > d + m) warnings.push(`transformed bounds [${tb}] extend well beyond the plot [${opts.plot}]`);
  }
  return { units, unitsSource: reg ? 'hint' : det.source, count: points.length, rawBounds: raw, transformedBounds: tb, controls: (reg?.controls ?? []).map((c, i) => ({ name: c.name, residual: res[i] })), rms: reg?.rms ?? 0, maxResidual: res.length ? Math.max(...res) : 0, warnings };
}

// ---- parcel reimport ----------------------------------------------------------------------------------------------

/** Imports a parcel outline (survey coordinates) through the registration.
 *  Reimport rule: only `outline` is replaced. An existing `setbacks` (default and per-edge overrides) is kept as is,
 *  so manual edits survive. Edge overrides whose number no longer exists in the new outline are dropped with a warning;
 *  when the corner count changes a warning says edge numbers may now refer to different edges. First import: setbacks
 *  `defaultSetback` (default 0). */
export function importParcel(existing: Parcel | undefined, survey: P2[], reg: Registration | null, opts: { defaultSetback?: number; units?: string; replace?: boolean } = {}): { parcel: Parcel; warnings: string[]; mode: 'create' | 'reimport'; kept: number[]; updated: number } {
  const warnings: string[] = [];
  const units = reg ? reg.units : detectUnits(survey, opts.units).units;
  const f = UNIT_FACTOR[units];
  const pts = openRing(survey).map(p => (reg ? toLocal(reg, p) : [p[0] * f, p[1] * f]) as P2).map(p => [r3(p[0]), r3(p[1])] as P2);
  const why = outlineProblem(pts);
  if (why) throw new Error(`parcel outline ${why}`);
  let setbacks: Parcel['setbacks'] = { default: opts.defaultSetback ?? 0, edges: {} };
  if (existing) {
    const edges: Record<number, number> = {};
    for (const [k, v] of Object.entries(existing.setbacks.edges)) {
      if (Number(k) < pts.length) edges[Number(k)] = v;
      else warnings.push(`setback override for edge ${k} dropped: the new outline has only ${pts.length} edges`);
    }
    if (existing.outline.length !== pts.length && Object.keys(existing.setbacks.edges).length) warnings.push(`corner count changed ${existing.outline.length} -> ${pts.length}: check that the per-edge setbacks still match the right edges`);
    setbacks = { default: existing.setbacks.default, edges, ...(existing.setbacks.count_eaves ? { count_eaves: true } : {}) };
  }
  // Hand-edited corners: those that differ from the copy stored at the last import are kept (same corner count only).
  const imported = pts.map(p => [...p] as P2);
  const kept: number[] = [];
  let outline = pts;
  if (existing && !opts.replace) {
    const prev = existing.imported;
    if (!prev) warnings.push('no last-imported copy stored: hand edits cannot be told apart, the whole outline is replaced (reimport once to start tracking)');
    else if (existing.outline.length !== pts.length) warnings.push(`corner count changed ${existing.outline.length} -> ${pts.length}: the whole outline is replaced`);
    else {
      outline = pts.map((p, i) => {
        const e = existing.outline[i];
        if (Math.hypot(e[0] - prev[i][0], e[1] - prev[i][1]) > 0.0005) { kept.push(i); return e; }
        return p;
      });
      if (kept.length) warnings.push(`kept ${kept.length} hand-edited corner(s): ${kept.join(', ')} (--replace overwrites them)`);
    }
  }
  const updated = existing ? outline.filter((p, i) => !existing.outline[i] || p[0] !== existing.outline[i][0] || p[1] !== existing.outline[i][1]).length : outline.length;
  return { parcel: { outline, setbacks, imported }, warnings, mode: existing ? 'reimport' : 'create', kept, updated };
}

/** YAML form of site.registration. Only the inputs are stored (the file rounds numbers to mm, which would blur a scale of
 *  1.00002); the transform and RMS are refitted from the controls whenever it is loaded (`fromSpec`). */
export function registrationToData(r: Registration): SiteRegistration {
  return {
    units: r.units,
    ...(r.crs ? { crs: r.crs } : {}),
    ...(r.rigid ? { rigid: true } : {}),
    datum: r.datum,
    controls: r.controls.map(c => ({ ...(c.name ? { name: c.name } : {}), local: c.local, survey: c.survey, ...(c.localZ !== undefined ? { local_z: c.localZ } : {}), ...(c.surveyZ !== undefined ? { survey_z: c.surveyZ } : {}) })),
  };
}
/** Refits a stored site.registration (deterministic). */
export function fromSpec(s: SiteRegistration): Registration {
  const controls: ControlPoint[] = s.controls.map(c => ({ ...(c.name ? { name: c.name } : {}), local: c.local, survey: c.survey, ...(c.local_z !== undefined ? { localZ: c.local_z } : {}), ...(c.survey_z !== undefined ? { surveyZ: c.survey_z } : {}) }));
  return register(controls, { units: s.units, crs: s.crs, rigid: s.rigid, datum: s.datum });
}
