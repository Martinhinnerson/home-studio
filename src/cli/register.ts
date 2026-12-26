// `register` and `import-parcel` (#255, F10): survey registration and parcel layer import. Dry run by default.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import type { P2 } from '../core/spec.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { assertCertainty } from '../core/certainty.ts';
import { inUse, systemId, systemName, systemOf } from '../io/crs.ts';
import { readCsvPoints } from '../io/outline-csv.ts';
import { outlineSystem, parcelHint, placeProblem, writeImportedParcel } from '../io/parcel-import.ts';
import { boundsOf, conversion, fromSpec, importParcel, inSurvey, isUnits, parseControlCsv, parsePoints, previewImport, register, registrationToData, residualsOf, UNIT_FACTOR, type ControlPoint, type Registration, type Units } from '../io/registration.ts';

const help = `home-studio register <house.yaml> [--control "x,y[,z]=E,N[,h]" ...] [--units m|mm|cm|ft] [--crs EPSG:3011] [--rigid] [--datum H]
  [--controls file.csv] [--points file.csv|.geojson] [--max-residual 0.25] [--dry | --write]
home-studio import-parcel <house.yaml> <outline.csv|.geojson> [--units U] [--crs EPSG:3006] [--default-setback M] [--replace] [--dry | --write]
register fits project-local <- survey coordinates from >=2 control points (least squares: rotation, translation, scale),
  prints per-point residuals and RMS and, with --points, the detected units, raw and transformed bounds and warnings.
  --datum sets the vertical offset (project z = survey height - H); else it is fitted from controls with both heights.
  --controls reads control points from a CSV: name,x,y,east,north[,z,h] (header optional; , ; or tab; decimal comma with ; or tab).
  --crs is the coordinate system of the control points (EPSG:3006 is SWEREF 99 TM, 3007-3018 its local zones; also names
  such as sweref991800 or utm33n). It is stored with them; without --control it is added to the stored points.
  Without --control the stored site.registration is used. --write stores it (control points only) as site.registration.
import-parcel converts the outline when its system and that of the survey points are both known and differ. A GeoJSON file
  names its own; --crs says it for one that does not (EPSG:4326: latitude and longitude). Else both must be the same.
import-parcel replaces site.parcel.outline through the registration and keeps existing setbacks and per-edge overrides
  and hand-moved corners (vs the stored site.parcel.imported copy); --replace overwrites them.
Both are dry runs unless --write is given.`;

const nums = (s: string, n: number[], what: string): number[] => {
  const v = s.split(',').map(x => (x.trim() === '' ? NaN : Number(x)));
  if (!n.includes(v.length) || v.some(x => !Number.isFinite(x))) throw new Error(`${what}: expected ${n.join(' or ')} numbers, got "${s}"`);
  return v;
};
function parseControl(s: string, i: number): ControlPoint {
  const [l, e, ...rest] = s.split('=');
  if (e === undefined || rest.length) throw new Error(`--control "${s}": expected "x,y=E,N" (optionally "x,y,z=E,N,h")`);
  const a = nums(l, [2, 3], `--control ${i + 1} local`), b = nums(e, [2, 3], `--control ${i + 1} survey`);
  return { name: `C${i + 1}`, local: [a[0], a[1]], survey: [b[0], b[1]], ...(a.length === 3 && b.length === 3 ? { localZ: a[2], surveyZ: b[2] } : {}) };
}

export async function runRegister(argv: string[], cmd: 'register' | 'import-parcel' = 'register'): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      control: { type: 'string', multiple: true }, units: { type: 'string' }, rigid: { type: 'boolean' }, datum: { type: 'string' }, points: { type: 'string' }, controls: { type: 'string' }, replace: { type: 'boolean' },
      crs: { type: 'string' }, 'max-residual': { type: 'string' }, 'default-setback': { type: 'string' }, dry: { type: 'boolean' }, write: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help || !positionals.length) { console.log(help); return values.help ? 0 : 1; }
    if (values.dry && values.write) throw new Error('choose either --dry or --write');
    if (values.units !== undefined && !isUnits(values.units)) throw new Error(`unknown units "${values.units}" (m, mm, cm, ft)`);
    const given = values.crs === undefined ? undefined : systemOf(systemId(values.crs))?.id;
    if (values.crs !== undefined && !given) throw new Error(`unknown --crs ${values.crs} (EPSG:3006 to 3018, sweref99tm, sweref991800, utm28n to utm38n${cmd === 'register' ? '' : ', EPSG:4326'})`);
    const housePath = positionals[0];
    const source = await readFile(housePath);
    const doc = HouseDocument.parse(source.toString('utf8'));
    const house = normalize(doc.raw());
    const warnings: string[] = [];
    const num = (k: 'datum' | 'max-residual' | 'default-setback') => { const x = values[k]; if (x === undefined) return undefined; const n = Number(x); if (!x.trim() || !Number.isFinite(n)) throw new Error(`--${k} must be a number`); return n; };

    let reg: Registration | null = null, stored = false;
    const controls = [...(values.controls ? parseControlCsv((await readFile(values.controls)).toString('utf8')) : []), ...(values.control ?? []).map(parseControl)];
    if (controls.length) {
      reg = register(controls, { units: values.units as Units | undefined, rigid: values.rigid, datum: num('datum'), ...(cmd === 'register' ? { crs: given } : {}) });
      if (cmd === 'register' && !given && house.site.registration?.crs) warnings.push(`the stored points are in ${house.site.registration.crs}: --crs is not given, so the new ones are stored without a system`);
    } else if (house.site.registration) { reg = fromSpec({ ...house.site.registration, ...(cmd === 'register' && given ? { crs: given } : {}) }); stored = true; }
    else if (cmd === 'register') throw new Error('no control points: pass --control "x,y=E,N" twice or more');
    else warnings.push('no registration: outline coordinates are used as project-local after unit conversion');

    let out: any;
    if (cmd === 'register') {
      if (given && !systemOf(given)!.tm) throw new Error('--crs: the survey points need a system in metres, not latitude and longitude');
      const text = values.points ? (await readFile(values.points)).toString('utf8') : '', raw = values.points ? parsePoints(text, values.points) : [];
      const pts = inSurvey(raw, reg, outlineSystem(text, raw)), system = systemOf(reg!.crs), f = UNIT_FACTOR[reg!.units];
      if (system && reg!.controls.some(c => !inUse(system, [c.survey[0] * f, c.survey[1] * f]))) warnings.push(`the control points are not where ${system.name} is used: check --crs, --units and that east comes first`);
      const preview = previewImport(pts, reg, { units: values.units, plot: house.site.plot, maxResidual: num('max-residual') });
      if (!values.points) preview.warnings = preview.warnings.filter(w => !w.startsWith('no registration'));
      if (reg && !stored && values.write) doc.set(['site', 'registration'], registrationToData(reg));
      const added = stored && !!given && given !== house.site.registration!.crs;
      if (added && values.write) doc.set(['site', 'registration', 'crs'], given);
      preview.warnings.unshift(...warnings);
      out = { version: 1, command: 'register', dryRun: !values.write, stored: !!values.write && (!stored || added), units: reg!.units, ...(reg!.crs ? { crs: reg!.crs } : {}), unitFactor: UNIT_FACTOR[reg!.units], transform: reg!.transform, datum: reg!.datum, rms: reg!.rms, residuals: reg!.controls.map((c, i) => ({ name: c.name, residual: residualsOf(reg!)[i] })), ...(values.points ? { points: preview } : { warnings: preview.warnings }) };
    } else {
      if (positionals.length !== 2) throw new Error('expected a house and an outline file. See import-parcel --help');
      const file = positionals[1];
      const text = (await readFile(file)).toString('utf8'), raw = parsePoints(text, file);
      const read = /\.(geo)?json$/i.test(file) || text.trim().startsWith('{') ? undefined : readCsvPoints(text).read;
      if (read && (read.east !== 1 || read.north !== 2)) warnings.push(`east read from column ${read.east}, north from column ${read.north}${read.by === 'order' ? ' (assumed: no header row)' : ''}`);
      const named = outlineSystem(text, raw), from = given ?? named ?? null, change = conversion(reg, from);
      if (given && !change && !systemOf(reg?.crs)) throw new Error(controls.length || !reg ? '--crs converts to the system of the stored survey points: store them first with register --crs' : 'the survey points do not say which system they are in: register <house.yaml> --crs EPSG:n --write');
      if (change && values.units && values.units !== 'm') throw new Error('a file that is converted is in metres: leave --units out');
      const pts = inSurvey(raw, reg, from);
      if (change && placeProblem(pts, reg)) {
        const hint = parcelHint(raw, reg!, from, named);
        warnings.push(`converted from ${systemName(change.from)} to ${systemName(change.to)} the outline lands far from the house: ${!hint ? 'check both systems and that east comes first' : hint.kind === 'swapped' ? 'east and north are probably the wrong way round in the file' : `it fits if the ${hint.kind === 'file' ? 'file is' : 'survey points are'} in ${systemName(hint.system)} (${hint.system})`}`);
      } else if (reg && named && !change && !systemOf(reg.crs)) warnings.push(`the file says ${named} and the survey points do not say their system: both must be the same, nothing is converted (register --crs)`);
      else if (reg?.crs && named && !systemOf(named)) warnings.push(`the file says ${named}, which cannot be converted: it is taken to be in ${systemName(reg.crs)}`);
      const preview = previewImport(pts, reg, { units: values.units, plot: house.site.plot, maxResidual: num('max-residual') });
      const r = importParcel(house.site.parcel, pts, reg, { defaultSetback: num('default-setback'), units: values.units, replace: values.replace });
      const before = doc.raw();
      writeImportedParcel(doc, house.site.parcel, r.parcel);
      assertCertainty(before, doc.raw());   // confirmed corners and lengths stay (#384)
      out = { version: 1, command: 'import-parcel', dryRun: !values.write, mode: r.mode, corners: r.parcel.outline.length, ...(change ? { converted: change } : {}), keptCorners: r.kept, updatedCorners: r.updated, outline: r.parcel.outline, setbacks: r.parcel.setbacks, preview: change ? { ...preview, rawBounds: boundsOf(raw) } : preview, warnings: [...warnings, ...r.warnings] };
    }
    if (values.write) await commitHouse(housePath, source, doc.toString());
    console.log(JSON.stringify(out));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return e instanceof CommitConflict ? 3 : 2;
  }
}
