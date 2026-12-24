import { open, readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import { stageCommands, type EditCommand } from '../app/commands.ts';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import type { P2, Rect } from '../core/spec.ts';
import { gridFeatures, readAsciiGrid, type SurveyFeature } from './terrain-grid.ts';
import { readGeoTiff } from './terrain-tiff.ts';
import { boundsOf, fromSpec, residualsOf } from '../io/registration.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const help = `home-studio terrain import <house.yaml> <survey.asc|survey.tif|contours.geojson> --origin E,N
  [--rotate DEG] [--interval 0.25] [--field elev] [--datum H] [--dry | --write] [--replace]
Imports local metric coordinates with no reprojection. Dry run (alias --preview) is the default: prints counts, extent and registration fit, writes nothing.
Without --datum the grid height or closest GeoJSON feature at the house origin sets the datum.`;

const num = (x: unknown, name: string) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`${name} must be a finite number`);
  return x;
};
const argNum = (x: string, name: string) => num(x.trim() ? Number(x) : NaN, name);
const distance = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function readGeoJson(text: string, field: string, transform: (x: number, y: number) => P2): SurveyFeature[] {
  const data = JSON.parse(text);
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('expected a GeoJSON FeatureCollection');
  return data.features.map((feature: any, i: number) => {
    const label = `feature ${i + 1}`;
    const geometry = feature?.geometry;
    if (feature?.type !== 'Feature' || !['Point', 'LineString'].includes(geometry?.type)) {
      throw new Error(`${label} must be a Point or LineString Feature`);
    }
    const coords = geometry.type === 'Point' ? [geometry.coordinates] : geometry.coordinates;
    if (!Array.isArray(coords) || coords.length < (geometry.type === 'Point' ? 1 : 2)) {
      throw new Error(`${label} has missing coordinates`);
    }
    const points = coords.map((p: unknown) => {
      if (!Array.isArray(p) || p.length < 2) throw new Error(`${label} needs east and north coordinates`);
      return transform(num(p[0], label), num(p[1], label));
    });
    return { points, height: num(Object.hasOwn(feature.properties ?? {}, field) ? feature.properties[field] : undefined, `${label} property ${field}`) };
  });
}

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

function clip(a: P2, b: P2, bounds: Rect): [P2, P2] | undefined {
  let enter = 0, leave = 1;
  for (const axis of [0, 1] as const) {
    const delta = b[axis] - a[axis];
    const lo = bounds[axis], hi = bounds[axis + 2];
    if (!delta) {
      if (a[axis] < lo || a[axis] > hi) return;
      continue;
    }
    const from = (lo - a[axis]) / delta, to = (hi - a[axis]) / delta;
    enter = Math.max(enter, Math.min(from, to));
    leave = Math.min(leave, Math.max(from, to));
    if (enter > leave) return;
  }
  const at = (t: number): P2 => [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  return [at(enter), at(leave)];
}

function round([x, y]: P2, [left, bottom, right, top]: Rect): P2 {
  const mm = (v: number, lo: number, hi: number) =>
    Math.min(Math.floor(hi * 1000 + 1e-8), Math.max(Math.ceil(lo * 1000 - 1e-8), Math.round(v * 1000))) / 1000;
  return [mm(x, left, right), mm(y, bottom, top)];
}

function clippedLines(points: P2[], bounds: Rect): P2[][] {
  const lines: P2[][] = [];
  let active: P2[] | undefined;
  let previous: P2 | undefined;
  for (let i = 1; i < points.length; i++) {
    const segment = clip(points[i - 1], points[i], bounds);
    if (!segment) { active = undefined; continue; }
    const [a, b] = segment.map(p => round(p, bounds));
    if (!active || !previous || distance(previous, a) > 0) {
      active = [a];
      lines.push(active);
    }
    previous = b;
    // Keep vertices at least 1 cm apart after rounding to the YAML precision.
    if (distance(active[active.length - 1], b) >= 0.0100000001) active.push(b);
  }
  return lines.filter(line => line.length > 1);
}

async function readSurvey(path: string) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    const limit = 16 * 1024 * 1024;
    if (!stat.isFile() || stat.size > limit) throw new Error('survey must be a regular file of at most 16 MiB');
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
        origin: { type: 'string' }, rotate: { type: 'string' }, datum: { type: 'string' }, interval: { type: 'string' }, field: { type: 'string' },
        preview: { type: 'boolean' }, dry: { type: 'boolean' }, write: { type: 'boolean' }, replace: { type: 'boolean' },
      },
    });
    const [command, housePath, surveyPath] = positionals;
    if (command !== 'import' || positionals.length !== 3 || !values.origin) throw new Error('expected a house, a survey file and --origin E,N. See terrain --help');
    if ((values.preview || values.dry) && values.write) throw new Error('choose either --dry or --write');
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
      features = readGeoJson(data.toString('utf8'), values.field ?? 'elev', transform);
      datum = explicitDatum ?? heightNearOrigin(features);
    } else if (['.asc', '.tif', '.tiff'].includes(extension)) {
      const interval = argNum(values.interval ?? '0.25', 'interval');
      if (interval < 0.001) throw new Error('interval must be at least 0.001 m');
      const toSurvey = ([x, y]: P2): P2 => [east + c * x - s * y, north + s * x + c * y];
      const grid = extension === '.asc' ? readAsciiGrid(data.toString('utf8')) : readGeoTiff(data);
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
        if (clip(at, at, plot)) additions.push({ op: 'terrain.point.add', at: round(at, plot), h, source: 'import' });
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
