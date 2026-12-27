// A height file into a house's site.terrain (#385, #765): the one function behind `terrain import`, `geo fetch-heights`
// and the edit op terrain.import, so the three give the same ground. It changes the document it is given; the caller
// checks certainty and writes. Pure: no file access (the files come decoded, src/io/batch-files.ts).
//
// Two heights must not be mixed up: the house's zero (z = 0; site.datum, or the survey points' `datum`) and the
// garden's level (site.grade, the zero of site.terrain's h). garden = zero + site.grade.
import type { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import { modelToLatLon, type SiteGeo } from '../core/geo.ts';
import { terrainCommand, type TerrainCommand } from '../core/ops/terrain.ts';
import { importOf, TERRAIN_DEFAULTS } from '../core/terrain.ts';
import type { House, P2, Rect } from '../core/spec.ts';
import { converter, systemId, systemName, systemOf, type System } from './crs.ts';
import { summaryOf, type HeightFile } from './heights-file.ts';
import { clip, clippedLines, cutHeights, groundNow, inKeptOut, keptOut, linesOutside, groundRound, heightsHint, heightsProblem, houseZero, placeOf, planHeights, roundIn, unitsOfFile, writeHeights } from './heights-place.ts';
import { boundsOf, conversion, fromSpec, isUnits, MAX_RESIDUAL, register, residualsOf, type Registration, type Units } from './registration.ts';
import { gridFeatures, type SurveyFeature, type SurveyGrid } from './terrain-grid.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const metres = (v: number) => `${v.toFixed(2)} m`;

/** How the caller names its settings in a refusal: the commands' flags, or the op's fields. */
type Speaker = 'command' | 'op';
const names = (who: Speaker) => who === 'command'
  ? { zero: '--zero H', garden: '--datum H', replace: '--replace', origin: '--origin E,N', crs: '--crs', units: '--units', exclude: '--exclude', keepClear: '--keep-clear' }
  : { zero: 'datum', garden: 'garden_height', replace: 'replace: true', origin: 'origin: [E, N]', crs: 'crs', units: 'units', exclude: 'exclude', keepClear: 'keep_clear' };

export interface HeightSettings {
  /** the height above the sea of the house's zero (z = 0) */
  zero?: number;
  /** the height above the sea of the garden's level (site.grade); in a file with local heights, the height that is h = 0 */
  garden?: number;
  interval?: number;
  replace?: boolean;
  who?: Speaker;
  /** outlines on the plan where no heights from the file go (#798); kept in site.terrain.import.exclude, [] removes them */
  exclude?: P2[][];
  /** garden features (names or ids) the heights keep clear of; kept in site.terrain.import.keep_clear, [] removes them */
  keepClear?: string[];
}

/** Keeps where the heights must not come (site.terrain.import, #798), so that the next file keeps out of it too. */
function keepOut(doc: HouseDocument, o: HeightSettings): void {
  if (o.exclude === undefined && o.keepClear === undefined) return;
  const n = names(o.who ?? 'command'), raw = doc.raw(), had = raw?.site?.terrain?.import;
  const next: Record<string, unknown> = had && typeof had === 'object' && !Array.isArray(had) ? { ...had } : {};
  if (o.exclude !== undefined) {
    if (!Array.isArray(o.exclude) || !o.exclude.every((a) => Array.isArray(a) && a.length >= 3 && a.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v))))) {
      throw new Error(`${n.exclude}: a list of outlines, each three or more [x, y] on the plan`);
    }
    if (o.exclude.length) next.exclude = o.exclude.map((a) => a.map(([x, y]) => [r3(x), r3(y)])); else delete next.exclude;
  }
  if (o.keepClear !== undefined) {
    if (!Array.isArray(o.keepClear) || !o.keepClear.every((k) => typeof k === 'string' && k.trim())) throw new Error(`${n.keepClear}: a list of garden features, by name or id`);
    if (o.keepClear.length) next.keep_clear = o.keepClear.map((k) => k.trim()); else delete next.keep_clear;
  }
  try { importOf(next, (m) => { throw new Error(m); }); } catch (e) { throw new Error((e as Error).message.replace('site.terrain.import.exclude', n.exclude).replace('site.terrain.import.keep_clear', n.keepClear)); }
  const t = raw?.site?.terrain;
  if (!Object.keys(next).length) { if (had !== undefined) doc.remove(['site', 'terrain', 'import']); return; }
  if (t === undefined || t === null) doc.set(['site', 'terrain'], {});
  doc.set(['site', 'terrain', 'import'], next);
}

/** The garden's level as given, and what to say when the two ways of giving it disagree. */
function given(o: HeightSettings, grade: number): number | undefined {
  if (o.zero !== undefined && o.garden !== undefined && Math.abs(o.garden - o.zero - grade) > 5e-4) {
    const n = names(o.who ?? 'command');
    throw new Error(`${n.garden.split(' ')[0]} and ${n.zero.split(' ')[0]} disagree: the garden's level (site.grade) is ${metres(grade)} from the house's zero, so a zero of ${metres(o.zero)} puts the garden at ${metres(r3(o.zero + grade))}, not ${metres(o.garden)}. Give one of them`);
  }
  return o.garden ?? (o.zero === undefined ? undefined : o.zero + grade);
}

/** Keeps a height that was given: in site.datum, unless the survey points give one (they win). Says what to know. */
function keepZero(doc: HouseDocument, site: House['site'], garden: number): { stored: boolean; warnings: string[] } {
  const zero = r3(garden - site.grade), known = houseZero(site);
  if (known?.from === 'survey points') {
    return { stored: false, warnings: Math.abs(known.zero - zero) <= 0.005 ? []
      : [`the survey points put the house's zero ${metres(known.zero)} above the sea, this import ${metres(zero)}: the ground is placed by the height given, and the survey points keep theirs (register --datum changes it)`] };
  }
  if (site.datum !== undefined && Math.abs(site.datum - zero) <= 5e-4) return { stored: false, warnings: [] };
  doc.set(['site', 'datum'], zero);
  return { stored: true, warnings: site.datum === undefined ? [] : [`site.datum, the height above the sea of the house's zero, was ${metres(site.datum)} and is now ${metres(zero)}`] };
}

/** The survey points that site.geo stands for, in a projected system: the plot's corners, known both ways. */
export function geoPlacement(geo: SiteGeo, plot: Rect, system: System): Registration {
  const [x0, y0, x1, y1] = plot, wgs = systemOf('EPSG:4326')!, to = converter(wgs, system);
  return register(([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map((local) => {
    const [lat, lon] = modelToLatLon(geo, local);
    return { local, survey: to([lon, lat]) };
  }), { units: 'm', crs: system.id });
}

export interface PlaceOptions extends HeightSettings {
  units?: string; crs?: string;
  /** placement instead of site.registration (geo fetch-heights: from site.geo) */
  reg?: Registration;
  /** place the file by site.geo; it must say which coordinate system it is in, or `crs` */
  byGeo?: boolean;
  /** without a known height: the ground at the house goes at the garden's level */
  guessLevel?: boolean;
}

/** Places a file by the house's survey points (or `o.reg`, or site.geo) and writes it to site.terrain. */
export function placeHeights(doc: HouseDocument, file: HeightFile, o: PlaceOptions) {
  const who = o.who ?? 'command', n = names(who);
  if (o.units !== undefined && !isUnits(o.units)) throw new Error(`unknown units "${o.units}" (m, mm, cm, ft)`);
  const crs = o.crs === undefined ? undefined : systemOf(systemId(o.crs))?.id;
  if (o.crs !== undefined && !crs) throw new Error(`unknown ${n.crs} ${o.crs} (EPSG:3006 to 3018, sweref99tm, sweref991800, utm28n to utm38n, EPSG:4326)`);
  const interval = o.interval;
  if (interval !== undefined && !(interval >= 0.001)) throw new Error('interval must be at least 0.001 m');
  keepOut(doc, o);
  const before = doc.raw(), house = normalize(before);
  const { site } = house;
  const summary = summaryOf(file);
  let reg = o.reg;
  if (!reg && o.byGeo) {
    if (!site.geo) throw new Error('the house is not placed on the map (site.geo): place it first, or use survey points');
    const system = systemOf(crs ?? summary.crs);
    if (!system?.tm) throw new Error(`to place a file by site.geo it must say which projected coordinate system it is in (a GeoTIFF does): give ${n.crs}`);
    reg = geoPlacement(site.geo, site.plot, system);
  }
  if (!reg && !site.registration) throw new Error(`the house has no survey points (see register): give ${n.origin}, where the house origin lies in the file${who === 'op' ? ', or by: "geo" to place it by site.geo' : ''}`);
  reg ??= fromSpec(site.registration!);
  const known = houseZero(site), asked = given(o, site.grade);
  if (asked === undefined && !known && !o.guessLevel) {
    throw new Error(`${site.registration ? 'the survey points have no heights' : 'the height above the sea is not known'}: give ${n.garden}, the height above the sea of the garden's level (site.grade), or ${n.zero}, that of the house's zero`);
  }
  if (summary.metres && o.units && o.units !== 'm') throw new Error('the file says that it is in metres');
  if (crs && !systemOf(reg.crs)) throw new Error('the survey points do not say which system they are in: register <house.yaml> --crs EPSG:n --write');
  const from = crs ?? summary.crs ?? null, change = conversion(reg, from);
  if (change && o.units && o.units !== 'm') throw new Error(`a file that is converted is in metres: leave ${n.units} out`);
  const units = change ? 'm' : (o.units as Units | undefined) ?? unitsOfFile(summary, reg, site.plot), place = placeOf(reg, units, from);
  const hint = () => {
    const h = heightsHint(summary, reg!, units, from, site.plot);
    return !h ? '' : h.kind === 'swapped' ? '; it fits with east and north the other way round' : `; it fits if the ${h.kind === 'file' ? 'file is' : 'survey points are'} in ${systemName(h.system)} (${h.system})`;
  };
  const problem = heightsProblem(summary, place, site.plot);
  if (problem) throw new Error({ degrees: 'the file is in latitude and longitude: expected projected coordinates in the system of the survey points',
    unregistered: '', misfit: 'the file lands far from the plot: it is probably in another coordinate system or unit than the survey points, or has north before east' + (problem === 'misfit' ? hint() : ''),
    beside: 'the file does not reach the plot' }[problem]);
  const cut = cutHeights(file, place, site.plot, site.footprint, site.terrain?.step);
  const guessed = asked === undefined && !known;
  const level = asked ?? (known ? known.zero + site.grade : cut.house?.mid ?? (cut.lo + cut.hi) / 2);
  const { hand, imported } = groundNow(before);
  if (imported && !o.replace) throw new Error(`the house already has ${imported} imported heights; ${who === 'op' ? 'give' : 'add'} ${n.replace} to take them away`);
  const plan = planHeights(cut, house, before, { level, interval });
  writeHeights(doc, plan);
  const kept = asked === undefined ? { stored: false, warnings: [] } : keepZero(doc, site, asked);
  /** warnings of the import itself, apart from those of reading the house */
  const own: string[] = summary.crs && !systemOf(reg.crs) ? [`the file says ${summary.crs} and the survey points do not say their system: both must be the same, nothing is converted (register --crs)`]
    : summary.crs && !crs && !systemOf(summary.crs) ? [`the file says ${summary.crs}, which cannot be converted: it is taken to be in ${systemName(reg.crs!)}`] : [];
  const ofHouse: string[] = [];
  const after = normalize(doc.raw(), { warnings: ofHouse });
  const round = groundRound(after), residuals = residualsOf(reg), worst = Math.max(...residuals);
  if (guessed) own.unshift(`the height of the house's zero above the sea is not known: the ground at the house is put at the garden's level (site.grade), ${r3(level)} m in the file. Give ${n.garden} or ${n.zero} for the real one`);
  if (worst > MAX_RESIDUAL) own.unshift(`the survey points do not agree: the heights may lie ${worst} m wrong or more`);
  if (cut.covered < 0.98) own.unshift(`the file has heights for ${Math.round(cut.covered * 100)} % of the plot`);
  own.push(...kept.warnings);
  const result = {
    datum: r3(level), ...(guessed ? { datumGuessed: true } : {}), zero: r3(level - site.grade),
    zeroFrom: asked !== undefined ? 'given' : known?.from ?? 'guessed', ...(kept.stored ? { datumStored: true } : {}),
    units, ...(summary.epsg ? { epsg: summary.epsg } : {}), ...(change ? { converted: change } : {}),
    summary: {
      points: plan.points.length, lines: plan.lines.length, vertices: plan.vertices, interval: plan.interval, replaced: imported, kept: hand,
      extent: boundsOf([...plan.points.map((p) => p.at), ...plan.lines.flatMap((l) => l.points)]), covered: r3(cut.covered),
      lowest: r3(cut.lo), highest: r3(cut.hi), ...(round ? { groundAtHouse: { lowest: r3(round.lo), highest: r3(round.hi), grade: site.grade } } : {}),
      registration: { rms: reg.rms, residuals },
    },
  };
  return { result, plan, warnings: own, houseWarnings: ofHouse };
}

// ---- by hand: the file's own local metres, with the house origin at `origin` -------------------------------------

/** A file read for placing by hand: contour lines and spots, or a grid. */
export type HandFile = { features: SurveyFeature[] } | { grid: SurveyGrid };
export interface HandOptions extends HeightSettings {
  /** where the house origin lies in the file */
  origin: [number, number];
  rotate?: number;
}

const distance = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const finite = (x: number, name: string) => {
  if (!Number.isFinite(x)) throw new Error(`${name} must be a finite number`);
  return x;
};
function heightNearOrigin(features: SurveyFeature[]): number {
  let nearest = Infinity, height = NaN;
  for (const feature of features) {
    for (let i = 0; i < feature.points.length; i++) {
      const [x, y] = feature.points[i]!;
      const next = feature.points[i + 1] ?? [x, y];
      const dx = next[0] - x, dy = next[1] - y;
      const length2 = dx * dx + dy * dy;
      const t = length2 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / length2)) : 0;
      const d = Math.hypot(x + t * dx, y + t * dy);
      if (d < nearest) { nearest = d; height = feature.height; }
    }
  }
  return finite(height, 'datum');
}

/** Places a file without survey points and writes it to site.terrain, as ordinary contour and spot operations. */
export function placeHeightsByHand(doc: HouseDocument, file: HandFile, o: HandOptions) {
  const n = names(o.who ?? 'command');
  const [east, north] = o.origin;
  const angle = (o.rotate ?? 0) % 360 * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  const transform = (e: number, northing: number): P2 => {
    const dx = e - east, dy = northing - north;
    return [finite(c * dx + s * dy, 'local x'), finite(c * dy - s * dx, 'local y')];
  };
  keepOut(doc, o);
  const raw = doc.raw(), house = normalize(raw), { site } = house, { plot } = site;
  // where the house keeps heights from a file out (#798), with the margin the other import has
  const blocked = inKeptOut(keptOut(house, { ramps: false }), 2 * (site.terrain?.step ?? TERRAIN_DEFAULTS.step));
  // a height given now, else the one the house itself says (site.datum): old houses have neither
  const known = site.datum === undefined ? null : houseZero(site);
  const asked = given(o, site.grade);
  const explicit = asked ?? (known ? known.zero + site.grade : undefined);
  let features: SurveyFeature[], datum: number;
  if ('features' in file) {
    features = file.features.map((f) => ({ ...f, points: f.points.map((p) => transform(p[0], p[1])) }));
    datum = explicit ?? heightNearOrigin(features);
  } else {
    const interval = o.interval ?? 0.25;
    if (!(interval >= 0.001)) throw new Error('interval must be at least 0.001 m');
    const toSurvey = ([x, y]: P2): P2 => [east + c * x - s * y, north + s * x + c * y];
    ({ features, datum } = gridFeatures(file.grid, plot, [east, north], interval, transform, toSurvey, explicit));
  }
  const additions: TerrainCommand[] = [];
  let vertexCount = 0, lo = Infinity, hi = -Infinity;
  const took = (h: number) => { lo = Math.min(lo, h); hi = Math.max(hi, h); };
  for (const { points, height } of features) {
    const h = height - datum;
    if (points.length === 1) {
      const at = points[0]!;
      if (clip(at, at, plot) && !blocked(at)) { additions.push({ op: 'terrain.point.add', at: roundIn(at, plot), h, source: 'import' }); took(height); }
    } else {
      for (const line of clippedLines(points, plot).flatMap((l) => linesOutside(l, blocked, (site.terrain?.step ?? TERRAIN_DEFAULTS.step) / 2))) {
        vertexCount += line.length;
        if (vertexCount > 4096) throw new Error('import exceeds the 4096 contour vertex limit');
        const closed = distance(line[0]!, line[line.length - 1]!) === 0;
        if (closed && line.length < 4) continue;
        additions.push({ op: 'terrain.line.add', points: closed ? line.slice(0, -1) : line, h, closed, source: 'import' });
        took(height);
      }
    }
    if (additions.length > 100) throw new Error('import exceeds the 100-operation limit');
  }
  if (!additions.length) throw new Error('survey has no usable controls inside the plot');
  const batch: TerrainCommand[] = [];
  const before = groundNow(raw);
  if (o.replace) {
    for (const list of ['points', 'lines'] as const) {
      const controls = raw.site?.terrain?.[list] ?? [];
      const kind = list === 'points' ? 'point' : 'line';
      for (let i = controls.length - 1; i >= 0; i--) {
        if (controls[i].source === 'import') batch.push({ op: `terrain.${kind}.delete`, [kind]: `site.terrain.${list}[${i}]` });
      }
    }
  }
  const replaced = batch.length;
  batch.push(...additions);
  const changes = batch.map((command) => ({ op: command.op, ...terrainCommand(doc, command, new Map(), (v) => v as number).change }));
  const kept = asked === undefined ? { stored: false, warnings: [] } : keepZero(doc, site, asked);
  const warnings = [...kept.warnings];
  if (before.imported && !o.replace) warnings.push(`the ${before.imported} heights of an earlier file stay beside the new ones (${n.replace} takes them away)`);
  const at = additions.flatMap((a) => (a.op === 'terrain.point.add' ? [a.at as P2] : (a.points as P2[])));
  const result = {
    datum, zero: r3(datum - site.grade), zeroFrom: asked !== undefined ? 'given' : known ? 'site.datum' : 'guessed', ...(kept.stored ? { datumStored: true } : {}),
    summary: {
      points: additions.filter((a) => a.op === 'terrain.point.add').length, lines: additions.filter((a) => a.op === 'terrain.line.add').length,
      vertices: at.length, replaced, kept: before.hand, lowest: r3(lo), highest: r3(hi), extent: boundsOf(at),
      ...(site.registration ? { registration: { rms: fromSpec(site.registration).rms, residuals: residualsOf(fromSpec(site.registration)) } } : {}),
    },
  };
  return { result, operations: batch, changes, warnings };
}
