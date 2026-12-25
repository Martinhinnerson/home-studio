// The survey points a person enters in the editor (#655): `home-studio register`'s control points (site.registration),
// with the same fit and the same form in the file. What looks wrong about them, and writing them so that the names,
// heights and comments of points added elsewhere stay. Pure: no file access, nothing leaves the computer.
import type { HouseDocument } from '../core/document.ts';
import type { P2, SiteRegistration } from '../core/spec.ts';
import { inUse, systemOf } from './crs.ts';
import { fitDatum, fromSpec, MAX_RESIDUAL, register, registrationToData, residualsOf, UNIT_FACTOR, type Registration, type Units } from './registration.ts';

/** The same spot on the plan (m) and in the survey (in `units`). `from`: its place in the stored registration. */
export interface SurveyPoint { local: P2; survey: P2; from?: number }

export type Trouble =
  /** Latitude and longitude, not survey coordinates. */
  | { kind: 'degrees' }
  /** All points on one spot: nothing can be fitted. */
  | { kind: 'same' }
  /** East and north the wrong way round, by their size (northern Europe). */
  | { kind: 'swapped'; points: number[] }
  /** They fit when every point is mirrored, as when east and north are swapped or the plan is mirrored. */
  | { kind: 'mirrored' }
  /** They fit when read in this unit. */
  | { kind: 'units'; units: Units }
  /** The points lie as they should but for their distances: the longest, on the plan and in the survey (m). */
  | { kind: 'size'; plan: number; survey: number }
  /** The others agree without this one. */
  | { kind: 'odd'; point: number }
  | { kind: 'disagree' }
  /** Not where this coordinate system is used: they are probably in another. */
  | { kind: 'outside'; system: string }
  /** So near each other (m) that a small error turns the whole plot. */
  | { kind: 'close'; spread: number };
/** What cannot be fitted, and so not stored. */
export const blocks = (x: Trouble): boolean => x.kind === 'same' || x.kind === 'degrees';

export interface PointsCheck { reg: Registration | null; residuals: number[]; max: number; troubles: Trouble[] }

/** Points nearer each other than this turn a small error into a large one across the plot. */
const CLOSE = 3, SAME = 0.1;
const apart = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function longest(p: P2[]): [number, number, number] {
  let best: [number, number, number] = [0, 0, 0];
  p.forEach((a, i) => p.forEach((b, j) => { if (j > i && apart(a, b) > best[2]) best = [i, j, apart(a, b)]; }));
  return best;
}
/** Swedish, Norwegian and Finnish northings, where an easting should be. No system there has such eastings. */
const looksSwapped = ([e, n]: P2) => e > 6_000_000 && e < 7_800_000 && Math.abs(n) < 2_000_000;

/** How well the points agree, in the house's metres, and what is probably wrong with them. */
export function checkPoints(points: readonly SurveyPoint[], units: Units, rigid: boolean, crs?: string): PointsCheck {
  const none = (troubles: Trouble[]): PointsCheck => ({ reg: null, residuals: [], max: 0, troubles });
  if (points.length < 2) return none([]);
  const f = UNIT_FACTOR[units];
  const metres = points.map((p) => [p.survey[0] * f, p.survey[1] * f] as P2);
  const plan = longest(points.map((p) => p.local)), survey = longest(metres);
  if (survey[2] < SAME && plan[2] > 1 && points.every((p) => Math.abs(p.survey[0]) <= 180 && Math.abs(p.survey[1]) <= 180)) return none([{ kind: 'degrees' }]);
  if (survey[2] < SAME || plan[2] < SAME) return none([{ kind: 'same' }]);

  const fit = (ps: readonly SurveyPoint[], u = units, r = rigid) => {
    try { const reg = register([...ps], { units: u, rigid: r, crs }), residuals = residualsOf(reg); return { reg, residuals, max: Math.max(...residuals) }; } catch { return null; }
  };
  const now = fit(points);
  if (!now) return none([{ kind: 'disagree' }]);
  const troubles: Trouble[] = [], good = (x: ReturnType<typeof fit>) => !!x && x.max <= MAX_RESIDUAL;
  const swapped = metres.flatMap((p, i) => (looksSwapped(p) ? [i] : []));
  const sized = Math.abs(now.reg.transform.scale - 1) <= 0.01;
  if (swapped.length) troubles.push({ kind: 'swapped', points: swapped });
  else if (!good(now) || !sized) {
    const other = (['m', 'mm', 'cm', 'ft'] as const).find((u) => u !== units && good(fit(points, u, true)));
    const odd = points.map((_, i) => i).filter((i) => points.length > 2 && good(fit(points.filter((_, k) => k !== i), units, true)));
    if (points.length > 2 && good(fit(points.map((p) => ({ ...p, survey: [p.survey[1], p.survey[0]] as P2 })), units, true))) troubles.push({ kind: 'mirrored' });
    else if (other) troubles.push({ kind: 'units', units: other });
    else if (odd.length === 1) troubles.push({ kind: 'odd', point: odd[0]! });
    else if (good(fit(points, units, false))) {
      const [i, j, d] = plan;
      troubles.push({ kind: 'size', plan: d, survey: apart(metres[i]!, metres[j]!) });
    } else troubles.push({ kind: 'disagree' });
  }
  const system = systemOf(crs);
  if (system && !swapped.length && !troubles.some((x) => x.kind === 'units') && metres.some((p) => !inUse(system, p))) troubles.push({ kind: 'outside', system: system.id });
  const spread = Math.min(plan[2], survey[2]);
  if (spread < CLOSE) troubles.push({ kind: 'close', spread });
  return { reg: now.reg, residuals: now.residuals, max: now.max, troubles };
}

/** The points as site.registration, fitted as `register` does. Names and heights follow each point; a datum that came
 *  from the heights is fitted again while there are any, one given by hand stays. */
export function registrationFrom(points: readonly SurveyPoint[], units: Units, rigid: boolean, stored?: SiteRegistration, crs: string | null | undefined = stored?.crs): SiteRegistration {
  const old = stored && fromSpec(stored);
  const controls = points.map((p) => ({ ...(p.from !== undefined ? old?.controls[p.from] : {}), local: p.local, survey: p.survey }));
  const heights = controls.some((c) => c.localZ !== undefined && c.surveyZ !== undefined);
  const fitted = !old || Math.abs(fitDatum(old.controls, UNIT_FACTOR[old.units]) - old.datum) < 0.0015;
  return registrationToData(register(controls, { units, crs: crs ?? undefined, rigid, datum: old && !(heights && fitted) ? old.datum : undefined }));
}

const AT = ['site', 'registration'];
/** Writes the points; none takes the registration out. `crs`: their coordinate system, null for not known. Only what changed is written, so comments stay. */
export function writeSurveyPoints(doc: HouseDocument, points: readonly SurveyPoint[], units: Units, rigid: boolean, stored?: SiteRegistration, crs: string | null | undefined = stored?.crs): void {
  if (!points.length) { if (stored) doc.remove(AT); return; }
  const next = registrationFrom(points, units, rigid, stored, crs);
  if (!stored) return doc.set(AT, next);
  if (next.units !== stored.units) doc.set([...AT, 'units'], next.units);
  if (next.crs !== stored.crs) { if (next.crs) doc.set([...AT, 'crs'], next.crs); else doc.remove([...AT, 'crs']); }
  if (next.datum !== stored.datum) doc.set([...AT, 'datum'], next.datum);
  if (!!next.rigid !== !!stored.rigid) { if (next.rigid) doc.set([...AT, 'rigid'], true); else doc.remove([...AT, 'rigid']); }
  points.forEach((p, i) => {
    if (p.from === undefined) return;
    for (const key of ['local', 'survey'] as const) {
      const a = stored.controls[p.from]![key], b = next.controls[i]![key];
      if (a[0] !== b[0] || a[1] !== b[1]) doc.set([...AT, 'controls', p.from, key], b);
    }
  });
  const kept = new Set(points.map((p) => p.from));
  // new ones first, then the removed from the end: the list is never empty on the way
  points.forEach((p, i) => { if (p.from === undefined) doc.insert([...AT, 'controls'], Infinity, next.controls[i]); });
  for (let i = stored.controls.length - 1; i >= 0; i--) if (!kept.has(i)) doc.remove([...AT, 'controls', i]);
}
