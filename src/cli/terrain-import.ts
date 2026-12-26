import { open, readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import { stageCommands, type EditCommand } from '../app/commands.ts';
import { assertCertainty } from '../core/certainty.ts';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import type { P2 } from '../core/spec.ts';
import { MAX_FILE, readContours, readHeights, summaryOf, type HeightFile } from '../io/heights-file.ts';
import { clip, clippedLines, cutHeights, groundNow, groundRound, heightsHint, heightsProblem, MAX_CONTROLS, placeOf, planHeights, roundIn, unitsOfFile, writeHeights, zeroOf } from '../io/heights-place.ts';
import { systemId, systemName, systemOf } from '../io/crs.ts';
import { boundsOf, conversion, fromSpec, isUnits, MAX_RESIDUAL, residualsOf, type Registration, type Units } from '../io/registration.ts';
import { gridFeatures, readAsciiGrid, type SurveyFeature } from '../io/terrain-grid.ts';
import { readGeoTiff } from '../io/terrain-tiff.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const help = `home-studio terrain import <house.yaml> <survey.asc|survey.tif|contours.geojson> [--units m|mm|cm|ft] [--crs EPSG:3006]
  [--interval 0.25] [--field elev] [--datum H] [--dry | --write] [--replace]
Places the file by the house's survey points (site.registration, see register): position, rotation, units and height.
A file in another coordinate system than the survey points is converted when both systems are known: the points' from
register --crs, the file's from itself (GeoTIFF, GeoJSON) or --crs. Else both must be the same. Heights are never converted.
--datum H is the height above the sea of the garden's level (site.grade), needed when the survey points have no heights.
The heights are clipped to the plot and thinned to at most ${MAX_CONTROLS} lines and spots (--interval chooses the distance).
--replace takes the heights of an earlier file away; what was made by hand always stays.

Without survey points, or to place the file by hand:
home-studio terrain import <house.yaml> <file> --origin E,N [--rotate DEG] [--interval 0.25] [--field elev] [--datum H]
  [--dry | --write] [--replace]
Imports local metric coordinates with no reprojection. Without --datum the grid height or closest GeoJSON feature at
the house origin sets the datum.

Dry run (alias --preview) is the default: prints counts, extent and registration fit, writes nothing.`;

const num = (x: unknown, name: string) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`${name} must be a finite number`);
  return x;
};
const argNum = (x: string, name: string) => num(x.trim() ? Number(x) : NaN, name);
const distance = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function heightNearOrigin(features: SurveyFeature[]): number {
  let nearest = Infinity, height = NaN;
  for (const feature of features) {
    for (let i = 0; i < feature.points.length; i++) {
      const [x, y] = feature.points[i];
      const next = feature.points[i + 1] ?? [x, y];
      const dx = next[0] - x, dy = next[1] - y;
      const length2 = dx * dx + dy * dy;
      const t = length2 ? Math.max(0, Math.min(1, -(x * dx + y * dy) / length2)) : 0;
      const d = Math.hypot(x + t * dx, y + t * dy);
      if (d < nearest) { nearest = d; height = feature.height; }
    }
  }
  return num(height, 'datum');
}

async function readSurvey(path: string) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('survey must be a regular file of at most 64 MiB');
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('survey changed while reading');
    return data.subarray(0, offset);
  } finally { await file.close(); }
}

/** The form without --origin: placed by site.registration, with the same code as the editor (#385). */
async function byRegistration(housePath: string, surveyPath: string, o: { units?: string; crs?: string; datum?: string; interval?: string; field?: string; rotate?: string; replace?: boolean; write?: boolean }) {
  if (o.rotate) throw new Error('--rotate goes with --origin; the survey points give the rotation');
  const interval = o.interval === undefined ? undefined : argNum(o.interval, 'interval');
  const datum = o.datum === undefined ? undefined : argNum(o.datum, 'datum');
  const source = await readFile(housePath);
  const file = await readHeights(surveyPath, await readSurvey(surveyPath), o.field);
  const { doc, result } = importHeights(source.toString('utf8'), file, { units: o.units, crs: o.crs, datum, interval, replace: o.replace, write: o.write });
  if (o.write) await commitHouse(housePath, source, doc.toString());
  console.log(JSON.stringify(result));
}

export interface HeightsImportOptions {
  units?: string; crs?: string; datum?: number; interval?: number; replace?: boolean; write?: boolean;
  /** placement instead of site.registration (geo fetch-heights: from site.geo) */
  reg?: Registration;
  /** without --datum or survey heights: the ground at the house goes at the garden's level */
  guessLevel?: boolean;
}

/** A height file into the house's site.terrain through its survey points (or `o.reg`): the checked op that `terrain
 *  import` and `geo fetch-heights` (#727) share. The house is not written: the caller commits `doc`. */
export function importHeights(text: string, file: HeightFile, o: HeightsImportOptions): { doc: HouseDocument; result: Record<string, unknown> } {
  if (o.units !== undefined && !isUnits(o.units)) throw new Error(`unknown units "${o.units}" (m, mm, cm, ft)`);
  const given = o.crs === undefined ? undefined : systemOf(systemId(o.crs))?.id;
  if (o.crs !== undefined && !given) throw new Error(`unknown --crs ${o.crs} (EPSG:3006 to 3018, sweref99tm, sweref991800, utm28n to utm38n, EPSG:4326)`);
  const interval = o.interval;
  if (interval !== undefined && interval < 0.001) throw new Error('interval must be at least 0.001 m');
  const doc = HouseDocument.parse(text), before = doc.raw(), house = normalize(before);
  const { site } = house;
  if (!o.reg && !site.registration) throw new Error('the house has no survey points (see register): give --origin E,N, where the house origin lies in the file');
  const reg = o.reg ?? fromSpec(site.registration!);
  const zero = zeroOf(reg);
  if (o.datum === undefined && zero === null && !o.guessLevel) throw new Error('the survey points have no heights: give --datum H, the height above the sea of the garden\'s level (site.grade)');
  const summary = summaryOf(file);
  if (summary.metres && o.units && o.units !== 'm') throw new Error('the file says that it is in metres');
  if (given && !systemOf(reg.crs)) throw new Error('the survey points do not say which system they are in: register <house.yaml> --crs EPSG:n --write');
  const from = given ?? summary.crs ?? null, change = conversion(reg, from);
  if (change && o.units && o.units !== 'm') throw new Error('a file that is converted is in metres: leave --units out');
  const units = change ? 'm' : (o.units as Units | undefined) ?? unitsOfFile(summary, reg, site.plot), place = placeOf(reg, units, from);
  const hint = () => {
    const h = heightsHint(summary, reg, units, from, site.plot);
    return !h ? '' : h.kind === 'swapped' ? '; it fits with east and north the other way round' : `; it fits if the ${h.kind === 'file' ? 'file is' : 'survey points are'} in ${systemName(h.system)} (${h.system})`;
  };
  const problem = heightsProblem(summary, place, site.plot);
  if (problem) throw new Error({ degrees: 'the file is in latitude and longitude: expected projected coordinates in the system of the survey points',
    unregistered: '', misfit: 'the file lands far from the plot: it is probably in another coordinate system or unit than the survey points, or has north before east' + (problem === 'misfit' ? hint() : ''),
    beside: 'the file does not reach the plot' }[problem]);
  const cut = cutHeights(file, place, site.plot, site.footprint, site.terrain?.step);
  const guessed = o.datum === undefined && zero === null;
  const level = o.datum !== undefined ? o.datum : !guessed ? zero! + site.grade : cut.house?.mid ?? (cut.lo + cut.hi) / 2;
  const { hand, imported } = groundNow(before);
  if (imported && !o.replace) throw new Error(`the house already has ${imported} imported heights; add --replace to take them away`);
  const plan = planHeights(cut, house, before, { level, interval });
  writeHeights(doc, plan);
  assertCertainty(before, doc.raw());
  const warnings: string[] = summary.crs && !systemOf(reg.crs) ? [`the file says ${summary.crs} and the survey points do not say their system: both must be the same, nothing is converted (register --crs)`]
    : summary.crs && !given && !systemOf(summary.crs) ? [`the file says ${summary.crs}, which cannot be converted: it is taken to be in ${systemName(reg.crs!)}`] : [];
  const after = normalize(doc.raw(), { warnings });
  const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0, round = groundRound(after), residuals = residualsOf(reg), worst = Math.max(...residuals);
  if (guessed) warnings.unshift(`the height of the house's zero above the sea is not known: the ground at the house is put at the garden's level (site.grade), ${r3(level)} m in the file. Give --datum H for the real one`);
  if (worst > MAX_RESIDUAL) warnings.unshift(`the survey points do not agree: the heights may lie ${worst} m wrong or more`);
  if (cut.covered < 0.98) warnings.unshift(`the file has heights for ${Math.round(cut.covered * 100)} % of the plot`);
  const result = {
    version: 1, dryRun: !o.write, datum: r3(level), ...(guessed ? { datumGuessed: true } : {}), units, ...(summary.epsg ? { epsg: summary.epsg } : {}), ...(change ? { converted: change } : {}),
    summary: {
      points: plan.points.length, lines: plan.lines.length, vertices: plan.vertices, interval: plan.interval, replaced: imported, kept: hand,
      extent: boundsOf([...plan.points.map((p) => p.at), ...plan.lines.flatMap((l) => l.points)]), covered: r3(cut.covered),
      lowest: r3(cut.lo), highest: r3(cut.hi), ...(round ? { groundAtHouse: { lowest: r3(round.lo), highest: r3(round.hi), grade: site.grade } } : {}),
      registration: { rms: reg.rms, residuals },
    },
    warnings, ...(o.write ? {} : { points: plan.points, lines: plan.lines }),
  };
  return { doc, result };
}

export async function runTerrainImport(args: string[]) {
  if (args.includes('--help')) return console.log(help);
  try {
    // parseArgs treats separate negative numbers as short options.
    const normalizedArgs: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i], next = args[i + 1];
      if (['--origin', '--rotate', '--interval', '--datum'].includes(arg) && /^-[.\d]/.test(next ?? '')) {
        normalizedArgs.push(`${arg}=${next}`);
        i++;
      } else normalizedArgs.push(arg);
    }
    const { values, positionals } = parseArgs({
      args: normalizedArgs, allowPositionals: true, options: {
        origin: { type: 'string' }, units: { type: 'string' }, crs: { type: 'string' }, rotate: { type: 'string' }, datum: { type: 'string' }, interval: { type: 'string' }, field: { type: 'string' },
        preview: { type: 'boolean' }, dry: { type: 'boolean' }, write: { type: 'boolean' }, replace: { type: 'boolean' },
      },
    });
    const [command, housePath, surveyPath] = positionals;
    if (command !== 'import' || positionals.length !== 3) throw new Error('expected a house and a survey file. See terrain --help');
    if ((values.preview || values.dry) && values.write) throw new Error('choose either --dry or --write');
    if (!values.origin) return await byRegistration(housePath, surveyPath, values);
    if (values.units) throw new Error('--units goes with the survey points, not with --origin');
    if (values.crs) throw new Error('--crs goes with the survey points, not with --origin');
    const origin = values.origin.split(',');
    if (origin.length !== 2) throw new Error('origin must be E,N');
    const east = argNum(origin[0], 'origin east'), north = argNum(origin[1], 'origin north');
    const angle = argNum(values.rotate ?? '0', 'rotation') % 360 * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle);
    const transform = (e: number, n: number): P2 => {
      const dx = e - east, dy = n - north;
      return [num(c * dx + s * dy, 'local x'), num(c * dy - s * dx, 'local y')];
    };
    const source = await readFile(housePath);
    const raw = HouseDocument.parse(source.toString('utf8')).raw();
    const { plot } = normalize(raw).site;
    const extension = extname(surveyPath).toLowerCase();
    const data = await readSurvey(surveyPath);
    const explicitDatum = values.datum === undefined ? undefined : argNum(values.datum, 'datum');
    let features: SurveyFeature[], datum: number;
    if (extension === '.geojson' || extension === '.json') {
      features = readContours(data.toString('utf8'), values.field ?? 'elev', true).map((f) => ({ ...f, points: f.points.map((p) => transform(p[0], p[1])) }));
      datum = explicitDatum ?? heightNearOrigin(features);
    } else if (['.asc', '.tif', '.tiff'].includes(extension)) {
      const interval = argNum(values.interval ?? '0.25', 'interval');
      if (interval < 0.001) throw new Error('interval must be at least 0.001 m');
      const toSurvey = ([x, y]: P2): P2 => [east + c * x - s * y, north + s * x + c * y];
      const grid = extension === '.asc' ? readAsciiGrid(data.toString('utf8')) : await readGeoTiff(data);
      ({ features, datum } = gridFeatures(grid, plot, [east, north], interval, transform, toSurvey, explicitDatum));
    } else {
      throw new Error('expected ESRI ASCII grid (.asc), GeoTIFF (.tif or .tiff), or contour GeoJSON (.geojson or .json)');
    }
    const additions: EditCommand[] = [];
    let vertexCount = 0;
    for (const { points, height } of features) {
      const h = height - datum;
      if (points.length === 1) {
        const [at] = points;
        if (clip(at, at, plot)) additions.push({ op: 'terrain.point.add', at: roundIn(at, plot), h, source: 'import' });
      } else {
        for (const line of clippedLines(points, plot)) {
          vertexCount += line.length;
          if (vertexCount > 4096) throw new Error('import exceeds the 4096 contour vertex limit');
          const closed = distance(line[0], line[line.length - 1]) === 0;
          if (closed && line.length < 4) continue;
          additions.push({ op: 'terrain.line.add', points: closed ? line.slice(0, -1) : line, h, closed, source: 'import' });
        }
      }
      if (additions.length > 100) throw new Error('import exceeds the 100-operation limit');
    }
    if (!additions.length) throw new Error('survey has no usable controls inside the plot');
    const batch: EditCommand[] = [];
    if (values.replace) {
      for (const list of ['points', 'lines'] as const) {
        const controls = raw.site?.terrain?.[list] ?? [];
        const kind = list === 'points' ? 'point' : 'line';
        for (let i = controls.length - 1; i >= 0; i--) {
          if (controls[i].source === 'import') batch.push({ op: `terrain.${kind}.delete`, [kind]: `site.terrain.${list}[${i}]` });
        }
      }
    }
    batch.push(...additions);
    const { document, changes, warnings } = stageCommands(source.toString('utf8'), batch);
    if (values.write) await commitHouse(housePath, source, document.toString());
    let summary: object | undefined;
    if (!values.write) {
      const pts = additions.flatMap(a => a.op === 'terrain.point.add' ? [a.at as P2] : a.op === 'terrain.line.add' ? (a.points as P2[]) : []);
      const reg = normalize(raw).site.registration;
      summary = {
        points: additions.filter(a => a.op === 'terrain.point.add').length, lines: additions.filter(a => a.op === 'terrain.line.add').length, vertices: pts.length,
        replaced: batch.length - additions.length, extent: boundsOf(pts),
        ...(reg ? { registration: { rms: fromSpec(reg).rms, residuals: residualsOf(fromSpec(reg)) } } : {}),
      };
    }
    console.log(JSON.stringify({ version: 1, dryRun: !values.write, datum, ...(summary ? { summary } : {}), changes, warnings, ...(values.write ? {} : { operations: batch }) }));
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = e instanceof CommitConflict ? 3 : 2;
  }
}
