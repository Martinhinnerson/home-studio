// `home-studio building import` (#602): a detached building from a template or another house file, as the edit op
// building.import (src/core/ops/building-import.ts). The house file is written through editHouse (commitHouse);
// model files and pictures the source names by a relative path are copied next to the house when they are not there.
// A building from a file keeps a link to it (#641): `building source` shows it, `building refresh` brings the file's
// changes in (building.refresh, src/core/ops/building-refresh.ts).
import { readFile, copyFile, mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, normalize as normPath, relative, resolve, sep } from 'node:path';
import { editHouse } from './edit.ts';
import { CliFailure } from './failure.ts';
import { houseArg } from '../io/project.ts';
import { HouseDocument } from '../core/document.ts';
import { textHash } from '../core/ops/building-import.ts';
import { sourceOfBuilding } from '../core/ops/building-refresh.ts';
import { isCredentialPath, isPrivateName } from '../io/project-deps.ts';

const help = `home-studio building import <house.yaml> <other.yaml | --template ID> --name NAME [--at x,y] [--rot deg]
                           [--keep-entities] [--id-prefix p] [--building B] [--dry-run] [--expect REV] [--<param> v ...]
Adds a detached building NAME: the other house's floors and roofs (its main house, or with --building one of its
detached buildings) and the materials, components and models they use, or a template's (--template cottage, with its
parameters as in \`new\`: --width 6 --depth 5). --at x,y is the middle of its footprint on the site (default: beside
the house on free ground); --rot turns it (deg, counter-clockwise). Its floors sit on the ground under it. Ids that
clash with this house's are renamed (--id-prefix gives every new id the prefix). The other file's site, map position
and Home Assistant entities (--keep-entities keeps those) stay behind: "dropped" says what. Model files it names by a
relative path are copied next to the house when they are not there yet ("copied", "missing").
Writes the house (one undo step) unless --dry-run; --expect REV refuses when the house changed since inspect.
JSON as edit's, with the op's change in changes[0]. A building from another file keeps a link to it, the file's
path relative to the house (buildings: [{name, source}]).

home-studio building source <house.yaml> <building>
Where the building came from: {building, file, state}, state "current" (the file is as it was when placed or last
refreshed), "changed" or "missing".

home-studio building refresh <house.yaml> <building> [--dry-run] [--expect REV]
Reads the building's file again and brings its changes in (building.refresh): where it stands, its name and ids stay;
changes[0] lists added, removed and changed elements, conflicts (confirmed measurements here, kept) and
overwritten (edits made here that the file replaces; "warning" when the file changed too, so they cannot be told).`;

const FLAGS = new Set(['name', 'at', 'rot', 'id-prefix', 'building', 'expect', 'template']);

export async function runBuilding(args: string[]): Promise<number> {
  if (!args.length || args[0] === '--help' || args[0] === '-h' || (['import', 'source', 'refresh'].includes(args[0]!) && (args.includes('--help') || args.includes('-h')))) { console.log(help); return args.length ? 0 : 2; }
  const fail = (status: number, message: string) => { console.log(JSON.stringify(new CliFailure(status, { code: status === 2 ? 'invalid_input' : 'io_failed', message }).body)); return status; };
  if (args[0] === 'source' || args[0] === 'refresh') return linked(args[0], args.slice(1), fail);
  if (args[0] !== 'import') return fail(2, `building ${args[0]}: expected import, source or refresh. See building --help`);
  const pos: string[] = [], opt: Record<string, string> = {}, params: Record<string, string> = {};
  let dry = false, keep = false;
  const rest = args.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--dry-run') dry = true;
    else if (a === '--keep-entities') keep = true;
    else if (a === '--json') continue;
    else if (a.startsWith('--')) {
      const k = a.slice(2), v = rest[i + 1];
      if (v === undefined || (v.startsWith('--') && !/^--?\d/.test(v))) return fail(2, `${a} needs a value. See building --help`);
      i++;
      if (FLAGS.has(k)) { if (k in opt) return fail(2, `${a} given twice`); opt[k] = v; } else params[k.replace(/-/g, '_')] = v;
    } else pos.push(a);
  }
  const [house, source, extra] = pos;
  if (!house) return fail(2, 'expected building import <house.yaml> <other.yaml | --template ID>. See building --help');
  if (extra !== undefined) return fail(2, `unexpected argument ${extra}`);
  if ((source === undefined) === (opt.template === undefined)) return fail(2, 'give the other house file or --template ID, one of them');
  if (Object.keys(params).length && !opt.template) return fail(2, `--${Object.keys(params)[0]!.replace(/_/g, '-')}: unknown flag (template parameters go with --template)`);
  if (!opt.name) return fail(2, '--name NAME is the new building\'s name');
  const num = (k: string) => { const n = Number(opt[k]); if (!Number.isFinite(n)) throw new Error(`--${k} is a number`); return n; };
  const file = resolve(houseArg(house));
  let op: Record<string, unknown>, srcFile: string | undefined;
  try {
    op = { op: 'building.import', name: opt.name };
    if (opt.template) { op.template = opt.template; if (Object.keys(params).length) op.params = params; }
    else {
      srcFile = resolve(houseArg(source!)); op.text = await readFile(srcFile, 'utf8');
      op.file = relative(dirname(file), srcFile).split(sep).join('/');   // the link to it (#641), relative to the house
    }
    if (opt.at !== undefined) {
      const p = opt.at.split(',').map((x) => Number(x.trim()));
      if (p.length !== 2 || !p.every(Number.isFinite)) throw new Error('--at is x,y (metres)');
      op.at = p;
    }
    if (opt.rot !== undefined) op.rot = num('rot');
    if (keep) op.keep_entities = true;
    if (opt['id-prefix'] !== undefined) op.id_prefix = opt['id-prefix'];
    if (opt.building !== undefined) op.building = opt.building;
  } catch (e) { return fail(srcFile && !(e as Error).message.startsWith('--') ? 1 : 2, String((e as Error).message)); }
  let out: any;
  try {
    const expected = opt.expect ?? (dry ? undefined : await readFile(file).then((b) => createHash('sha256').update(b).digest('base64url'), () => undefined));
    out = await editHouse({ file, expected, write: !dry, batch: async () => [op] });
  } catch (e) {
    if (e instanceof CliFailure) { console.log(JSON.stringify(e.body)); return e.status; }
    return fail(1, String((e as Error).message));
  }
  await copyNeeds(out, file, srcFile, dry);
  console.log(JSON.stringify(out));
  return 0;
}

/** The files the change names, next to the house (never over one that is there, never outside the house's folder). */
async function copyNeeds(out: any, file: string, srcFile: string | undefined, dry: boolean): Promise<void> {
  const needs: string[] = out.changes?.[0]?.needs ?? [];
  if (!needs.length) return;
  const copied: string[] = [], missing: string[] = [];
  for (const n of needs) {
    const rel = normPath(n);
    if (isAbsolute(rel) || rel.startsWith('..')) { missing.push(n); continue; }
    const to = join(dirname(file), rel);
    if (await stat(to).then(() => true, () => false)) continue;
    if (!srcFile) { missing.push(n); continue; }
    const from = join(dirname(srcFile), rel);
    if (!(await stat(from).then((s) => s.isFile(), () => false))) { missing.push(n); continue; }
    if (!dry) { await mkdir(dirname(to), { recursive: true }); await copyFile(from, to, 1 /* COPYFILE_EXCL */); }
    copied.push(n);
  }
  if (copied.length) out[dry ? 'would_copy' : 'copied'] = copied;
  if (missing.length) out.missing = missing;
}

/** `building source` and `building refresh` (#641). */
async function linked(sub: 'source' | 'refresh', rest: string[], fail: (status: number, message: string) => number): Promise<number> {
  const pos: string[] = [];
  let dry = false, expect: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--dry-run' && sub === 'refresh') dry = true;
    else if (a === '--json') continue;
    else if (a === '--expect' && sub === 'refresh') { expect = rest[++i]; if (!expect) return fail(2, '--expect needs a value'); }
    else if (a.startsWith('--')) return fail(2, `${a}: unknown flag. See building --help`);
    else pos.push(a);
  }
  const [house, name, extra] = pos;
  if (!house || !name) return fail(2, `expected building ${sub} <house.yaml> <building>. See building --help`);
  if (extra !== undefined) return fail(2, `unexpected argument ${extra}`);
  const file = resolve(houseArg(house));
  let raw: any;
  try { raw = HouseDocument.parse(await readFile(file, 'utf8')).raw(); } catch (e) { return fail(1, String((e as Error).message)); }
  if (!(raw?.floors ?? []).some((f: any) => f?.building === name)) return fail(2, `there is no detached building '${name}'`);
  const link = sourceOfBuilding(raw, name);
  if (!link) return fail(2, `${name} was not placed from a file (it has no source in buildings:)`);
  const rel = link.file;
  // only a house file, and never a private or secret one, whatever the house file says
  const bad = isAbsolute(rel) || rel.startsWith('~') || !/\.ya?ml$/i.test(rel) || isCredentialPath(rel) || isPrivateName(rel);
  const srcFile = resolve(dirname(file), rel);
  const text = bad ? undefined : await readFile(srcFile, 'utf8').catch(() => undefined);
  const state = text === undefined ? 'missing' : textHash(text) === link.hash ? 'current' : 'changed';
  if (sub === 'source') {
    console.log(JSON.stringify({ building: name, file: rel, ...(link.building ? { from_building: link.building } : {}), state, ...(bad ? { refused: 'not a house file this command reads' } : {}) }));
    return 0;
  }
  if (text === undefined) return fail(1, bad ? `${rel}: not a house file this command reads` : `${rel} (relative to ${dirname(file)}) is missing`);
  let out: any;
  try {
    const expected = expect ?? (dry ? undefined : await readFile(file).then((b) => createHash('sha256').update(b).digest('base64url'), () => undefined));
    out = await editHouse({ file, expected, write: !dry, batch: async () => [{ op: 'building.refresh', building: name, text }] });
  } catch (e) {
    if (e instanceof CliFailure) { console.log(JSON.stringify(e.body)); return e.status; }
    return fail(1, String((e as Error).message));
  }
  await copyNeeds(out, file, srcFile, dry);
  console.log(JSON.stringify(out));
  return 0;
}
