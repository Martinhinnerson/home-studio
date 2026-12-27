import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { assertCertainty } from '../core/certainty.ts';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import { readForHand } from '../io/batch-files.ts';
import { readHeights, type HeightFile } from '../io/heights-file.ts';
import { MAX_CONTROLS } from '../io/heights-place.ts';
import { placeHeights, placeHeightsByHand, type PlaceOptions } from '../io/terrain-load.ts';
import { readLimited } from './batch-files.ts';
import { commitHouse, CommitConflict } from './commit.ts';

const help = `home-studio terrain import <house.yaml> <survey.asc|survey.tif|contours.geojson> [--units m|mm|cm|ft] [--crs EPSG:3006]
  [--interval 0.25] [--field elev] [--datum H | --zero H] [--exclude '[[x,y],...]'] [--keep-clear NAME] [--dry | --write] [--replace]
Places the file by the house's survey points (site.registration, see register): position, rotation, units and height.
A file in another coordinate system than the survey points is converted when both systems are known: the points' from
register --crs, the file's from itself (GeoTIFF, GeoJSON) or --crs. Else both must be the same. Heights are never converted.
--datum H is the height above the sea of the GARDEN'S level (site.grade), not of the house's zero. --zero H is the height
above the sea of the house's zero (z = 0); give one of them (both must agree: garden = zero + site.grade). Needed only when
neither the survey points nor site.datum say it. A height given is kept in site.datum, unless the survey points have one
(they win).
The heights are clipped to the plot and thinned to at most ${MAX_CONTROLS} lines and spots (--interval chooses the distance).
--replace takes the heights of an earlier file away; what was made by hand always stays.
The heights keep two grid steps clear of what stays: controls made by hand, flat pads, pools, retaining walls and ramps
(their width). --exclude '[[x,y],[x,y],[x,y],...]' (an outline on the plan, JSON; repeat it, or give a list of
outlines) and --keep-clear NAME (a garden feature, by name or id; repeat it) keep them out of more, with the same margin.
Both are kept in site.terrain.import, so a later import and geo fetch-heights keep out too; --exclude '[]' and
--keep-clear '' take them away.

Without survey points, or to place the file by hand:
home-studio terrain import <house.yaml> <file> --origin E,N [--rotate DEG] [--interval 0.25] [--field elev]
  [--datum H | --zero H] [--exclude ...] [--keep-clear NAME] [--dry | --write] [--replace]
Imports local metric coordinates with no reprojection. --datum is the height in the file that becomes the garden's
level. Without --datum or --zero, site.datum says it; else the grid height or closest GeoJSON feature at the house origin.

In a batch of edit operations: terrain.import {file, datum, ...} (edit --help terrain.import), with datum = the house's zero.

Dry run (alias --preview) is the default: prints counts, extent and registration fit, writes nothing.`;

const num = (x: unknown, name: string) => {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`${name} must be a finite number`);
  return x;
};
const argNum = (x: string, name: string) => num(x.trim() ? Number(x) : NaN, name);

/** --exclude, each an outline or a list of outlines in JSON, and --keep-clear, each a feature ('' alone: none), as
 *  the import takes them; undefined when not given. */
export function keptOutArgs(exclude: string[] | undefined, keep: string[] | undefined): { exclude?: [number, number][][]; keepClear?: string[] } {
  const out: { exclude?: [number, number][][]; keepClear?: string[] } = {};
  if (exclude?.length) {
    out.exclude = exclude.flatMap((text) => {
      let v: unknown;
      try { v = JSON.parse(text); } catch { throw new Error(`--exclude ${text}: an outline in JSON, [[x,y],[x,y],[x,y],...], or a list of them`); }
      if (!Array.isArray(v)) throw new Error('--exclude: an outline in JSON, [[x,y],[x,y],[x,y],...], or a list of them');
      return (v.length && Array.isArray(v[0]) && !Array.isArray(v[0][0]) ? [v] : v) as [number, number][][];
    });
  }
  if (keep?.length) out.keepClear = keep.filter((k) => k.trim());
  return out;
}

/** The form without --origin: placed by site.registration, with the same code as the editor (#385). */
async function byRegistration(housePath: string, surveyPath: string, o: { units?: string; crs?: string; datum?: string; zero?: string; interval?: string; field?: string; rotate?: string; replace?: boolean; write?: boolean; exclude?: string[]; 'keep-clear'?: string[] }) {
  if (o.rotate) throw new Error('--rotate goes with --origin; the survey points give the rotation');
  const interval = o.interval === undefined ? undefined : argNum(o.interval, 'interval');
  const garden = o.datum === undefined ? undefined : argNum(o.datum, 'datum');
  const zero = o.zero === undefined ? undefined : argNum(o.zero, 'zero');
  const source = await readFile(housePath);
  const file = await readHeights(surveyPath, await readLimited(surveyPath), o.field);
  const { doc, result } = importHeights(source.toString('utf8'), file, { units: o.units, crs: o.crs, garden, zero, interval, replace: o.replace, write: o.write, ...keptOutArgs(o.exclude, o['keep-clear']) });
  if (o.write) await commitHouse(housePath, source, doc.toString());
  console.log(JSON.stringify(result));
}

export interface HeightsImportOptions extends Omit<PlaceOptions, 'who'> { write?: boolean }

/** A height file into the house's site.terrain through its survey points (or `o.reg`), for `terrain import` and
 *  `geo fetch-heights` (#727): the function the op terrain.import uses too. The house is not written: the caller commits
 *  `doc`. */
export function importHeights(text: string, file: HeightFile, o: HeightsImportOptions): { doc: HouseDocument; result: Record<string, unknown> } {
  const doc = HouseDocument.parse(text), before = doc.raw();
  const { result, plan, warnings, houseWarnings } = placeHeights(doc, file, o);
  assertCertainty(before, doc.raw());
  return { doc, result: { version: 1, dryRun: !o.write, ...result, warnings: [...warnings, ...houseWarnings], ...(o.write ? {} : { points: plan.points, lines: plan.lines }) } };
}

export async function runTerrainImport(args: string[]) {
  if (args.includes('--help')) return console.log(help);
  try {
    // parseArgs treats separate negative numbers as short options.
    const normalizedArgs: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i], next = args[i + 1];
      if (['--origin', '--rotate', '--interval', '--datum', '--zero', '--exclude'].includes(arg) && /^-[.\d]/.test(next ?? '')) {
        normalizedArgs.push(`${arg}=${next}`);
        i++;
      } else normalizedArgs.push(arg);
    }
    const { values, positionals } = parseArgs({
      args: normalizedArgs, allowPositionals: true, options: {
        origin: { type: 'string' }, units: { type: 'string' }, crs: { type: 'string' }, rotate: { type: 'string' }, datum: { type: 'string' }, zero: { type: 'string' }, interval: { type: 'string' }, field: { type: 'string' },
        preview: { type: 'boolean' }, dry: { type: 'boolean' }, write: { type: 'boolean' }, replace: { type: 'boolean' },
        exclude: { type: 'string', multiple: true }, 'keep-clear': { type: 'string', multiple: true },
      },
    });
    const [command, housePath, surveyPath] = positionals;
    if (command !== 'import' || positionals.length !== 3) throw new Error('expected a house and a survey file. See terrain --help');
    if ((values.preview || values.dry) && values.write) throw new Error('choose either --dry or --write');
    if (!values.origin) return await byRegistration(housePath, surveyPath, values);
    if (values.units) throw new Error('--units goes with the survey points, not with --origin');
    if (values.crs) throw new Error('--crs goes with the survey points, not with --origin');
    const parts = values.origin.split(',');
    if (parts.length !== 2) throw new Error('origin must be E,N');
    const origin: [number, number] = [argNum(parts[0]!, 'origin east'), argNum(parts[1]!, 'origin north')];
    const rotate = argNum(values.rotate ?? '0', 'rotation');
    const source = await readFile(housePath);
    const doc = HouseDocument.parse(source.toString('utf8')), before = doc.raw();
    const file = await readForHand(surveyPath, await readLimited(surveyPath), values.field);
    const { result, operations, changes, warnings } = placeHeightsByHand(doc, file, {
      origin, rotate, replace: values.replace, ...keptOutArgs(values.exclude, values['keep-clear']),
      garden: values.datum === undefined ? undefined : argNum(values.datum, 'datum'),
      zero: values.zero === undefined ? undefined : argNum(values.zero, 'zero'),
      interval: values.interval === undefined ? undefined : argNum(values.interval, 'interval'),
    });
    assertCertainty(before, doc.raw());
    const house: string[] = [];
    normalize(doc.raw(), { warnings: house });
    if (values.write) await commitHouse(housePath, source, doc.toString());
    const { summary, ...rest } = result;
    console.log(JSON.stringify({ version: 1, dryRun: !values.write, ...rest, ...(values.write ? {} : { summary }), changes, warnings: [...warnings, ...house], ...(values.write ? {} : { operations }) }));
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = e instanceof CommitConflict ? 3 : 2;
  }
}
