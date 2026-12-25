// `register` and `import-parcel` (#255, F10): survey registration and parcel layer import. Dry run by default.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { HouseDocument } from '../core/document.ts';
import { normalize } from '../core/normalize.ts';
import type { P2 } from '../core/spec.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { assertCertainty } from '../core/certainty.ts';
import { fromSpec, importParcel, isUnits, parseControlCsv, parsePoints, previewImport, register, registrationToData, residualsOf, UNIT_FACTOR, type ControlPoint, type Registration, type Units } from '../io/registration.ts';

const help = `home-studio register <house.yaml> [--control "x,y[,z]=E,N[,h]" ...] [--units m|mm|cm|ft] [--rigid] [--datum H]
  [--controls file.csv] [--points file.csv|.geojson] [--max-residual 0.25] [--dry | --write]
home-studio import-parcel <house.yaml> <outline.csv|.geojson> [--units U] [--default-setback M] [--replace] [--dry | --write]
register fits project-local <- survey coordinates from >=2 control points (least squares: rotation, translation, scale),
  prints per-point residuals and RMS and, with --points, the detected units, raw and transformed bounds and warnings.
  --datum sets the vertical offset (project z = survey height - H); else it is fitted from controls with both heights.
  --controls reads control points from a CSV: name,x,y,east,north[,z,h] (header optional; , ; or tab; decimal comma with ; or tab).
  Without --control the stored site.registration is used. --write stores it (control points only) as site.registration.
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
      'max-residual': { type: 'string' }, 'default-setback': { type: 'string' }, dry: { type: 'boolean' }, write: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help || !positionals.length) { console.log(help); return values.help ? 0 : 1; }
    if (values.dry && values.write) throw new Error('choose either --dry or --write');
    if (values.units !== undefined && !isUnits(values.units)) throw new Error(`unknown units "${values.units}" (m, mm, cm, ft)`);
    const housePath = positionals[0];
    const source = await readFile(housePath);
    const doc = HouseDocument.parse(source.toString('utf8'));
    const house = normalize(doc.raw());
    const warnings: string[] = [];
    const num = (k: 'datum' | 'max-residual' | 'default-setback') => { const x = values[k]; if (x === undefined) return undefined; const n = Number(x); if (!x.trim() || !Number.isFinite(n)) throw new Error(`--${k} must be a number`); return n; };

    let reg: Registration | null = null, stored = false;
    const controls = [...(values.controls ? parseControlCsv((await readFile(values.controls)).toString('utf8')) : []), ...(values.control ?? []).map(parseControl)];
    if (controls.length) {
      reg = register(controls, { units: values.units as Units | undefined, rigid: values.rigid, datum: num('datum') });
    } else if (house.site.registration) { reg = fromSpec(house.site.registration); stored = true; }
    else if (cmd === 'register') throw new Error('no control points: pass --control "x,y=E,N" twice or more');
    else warnings.push('no registration: outline coordinates are used as project-local after unit conversion');

    let out: any;
    if (cmd === 'register') {
      const pts = values.points ? parsePoints((await readFile(values.points)).toString('utf8'), values.points) : [];
      const preview = previewImport(pts, reg, { units: values.units, plot: house.site.plot, maxResidual: num('max-residual') });
      if (!values.points) preview.warnings = preview.warnings.filter(w => !w.startsWith('no registration'));
      if (reg && !stored && values.write) doc.set(['site', 'registration'], registrationToData(reg));
      out = { version: 1, command: 'register', dryRun: !values.write, stored: !!values.write && !stored, units: reg!.units, unitFactor: UNIT_FACTOR[reg!.units], transform: reg!.transform, datum: reg!.datum, rms: reg!.rms, residuals: reg!.controls.map((c, i) => ({ name: c.name, residual: residualsOf(reg!)[i] })), ...(values.points ? { points: preview } : { warnings: preview.warnings }) };
    } else {
      if (positionals.length !== 2) throw new Error('expected a house and an outline file. See import-parcel --help');
      const file = positionals[1];
      const pts = parsePoints((await readFile(file)).toString('utf8'), file);
      const preview = previewImport(pts, reg, { units: values.units, plot: house.site.plot, maxResidual: num('max-residual') });
      const r = importParcel(house.site.parcel, pts, reg, { defaultSetback: num('default-setback'), units: values.units, replace: values.replace });
      const before = doc.raw();
      doc.set(['site', 'parcel', 'outline'], r.parcel.outline);
      doc.set(['site', 'parcel', 'imported'], r.parcel.imported);
      if (!house.site.parcel) doc.set(['site', 'parcel', 'setbacks'], r.parcel.setbacks.default);
      assertCertainty(before, doc.raw());   // confirmed corners and lengths stay (#384)
      out = { version: 1, command: 'import-parcel', dryRun: !values.write, mode: r.mode, corners: r.parcel.outline.length, keptCorners: r.kept, updatedCorners: r.updated, outline: r.parcel.outline, setbacks: r.parcel.setbacks, preview, warnings: [...warnings, ...r.warnings] };
    }
    if (values.write) await commitHouse(housePath, source, doc.toString());
    console.log(JSON.stringify(out));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return e instanceof CommitConflict ? 3 : 2;
  }
}
