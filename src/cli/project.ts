// home-studio project new|info|migrate|unmigrate (#398 steps 3-4, docs/design/project-folder.md §6).
// A project folder `Name.hstudio/` holds house.yaml, alts/, assets/, private/, history/ and project.yaml. migrate copies
// a loose house and its sidecars into one (references rewritten to assets/) and logs every file in
// .home-studio/migrate.json, so unmigrate can put the loose layout back with the same names and bytes.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { elements, parseAlt, stringifyAlt } from '../core/alternatives.ts';
import { HouseDocument } from '../core/document.ts';
import { applyRelink, assetRefs, type RelinkChange } from '../io/asset-inventory.ts';
import { viewPhotoFiles } from '../core/view-photo.ts';
import { contextFile, dependencyPaths, isCredentialPath, isPrivateName, PROJECT_DIRS } from '../io/project-deps.ts';
import { pdfSources, projectFiles, projectName, relinkAssets, type ProjectFile } from '../io/project-format.ts';
import { createProject, folderPaths, loosePaths, openProject, privateMatch, ProjectError, stemPath, type ProjectPaths } from '../io/project.ts';
import { autoSnapshot } from '../io/snapshots.ts';
import { indexText, mergeIndex, parseIndex, type SnapshotIndex } from '../core/snapshots.ts';

const HELP = `usage:
  home-studio project new <Name.hstudio> [--name NAME] [--from house.yaml]   a new project folder (an empty lot, or a copy of a loose house)
  home-studio project info <folder|house.yaml> [--json]                       kind, paths, manifest, private files, sizes, warnings
  home-studio project migrate <house.yaml> [--to Name.hstudio] [--name NAME] [--dry-run] [--move]
  home-studio project unmigrate <Name.hstudio> [--to DIR] [--dry-run]
migrate copies the house and its sidecars into a project folder: records, measuring log and photos, links and
annotations into private/, alternatives into alts/, the files the house uses (and models/ textures/ palettes/
references/ views/) into assets/, rewriting references (models/x.glb -> assets/models/x.glb, alternatives included). The GeoJSON of site.context (the
neighbours) is copied at the same path beside house.yaml; pack still leaves it out unless --location.
The loose files stay unless --move, which removes the house and its sidecars after checking every copy (shared asset
folders stay). The log in .home-studio/migrate.json lets unmigrate restore the loose layout (default: where it came
from; files already there with the same bytes are fine, different ones stop it before anything is written).`;

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('base64url');
const te = new TextEncoder();
const posix = (p: string) => p.split('\\').join('/');
const LOG = join('.home-studio', 'migrate.json');

interface LogFile { from: string; to: string; sha256: string; rewritten?: boolean }
interface MigrateLog {
  format: 'home-studio-migrate'; version: 1; at: string; source: string; house: string; moved: boolean;
  files: LogFile[]; relink: { from: string; to: string }[];
}

/** Every file under `dir` (relative, `/`), refusing symlinks; dot-folders and credentials skipped. */
function files(dir: string, rel = '', out: string[] = []): string[] {
  if (!existsSync(join(dir, rel))) return out;
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) throw new ProjectError(`${join(dir, r)} is a symbolic link; migrate copies only plain files`);
    if (e.isDirectory()) { if (!e.name.startsWith('.')) files(dir, r, out); }
    else if (e.isFile() && !isCredentialPath(r)) out.push(r);
  }
  return out;
}

const noLink = (p: string) => { if (existsSync(p) && lstatSync(p).isSymbolicLink()) throw new ProjectError(`${p} is a symbolic link; migrate copies only plain files`); };

/** Reference rewrites as a value map (`models/x.glb` -> `assets/models/x.glb`) applied to any text with those refs. */
export function remap(text: string, map: Map<string, string>): string {
  let raw: unknown;
  try { raw = parse(text); } catch { return text; }
  const changes: RelinkChange[] = [];
  for (const r of assetRefs(raw)) { const to = map.get(r.value); if (to !== undefined && r.file !== null) changes.push({ at: r.at, path: r.path, from: r.value, to }); }
  for (const r of pdfSources(raw)) { const to = map.get(r.value); if (to !== undefined) changes.push({ at: r.at, path: r.path, from: r.value, to }); }
  if (!changes.length) return text;
  const out = applyRelink(text, { changes, warnings: [] });
  if (out.error) throw new ProjectError(`could not rewrite references: ${out.error}`);
  return out.text;
}

/** Edit ops with every string that is exactly a moved file path replaced (the ops name files in model/texture fields). */
function relinkOps<T>(v: T, map?: Map<string, string>): T {
  if (!map || !map.size) return v;
  const walk = (x: unknown): unknown => typeof x === 'string' ? (map.get(x) ?? x)
    : Array.isArray(x) ? x.map(walk)
    : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)])) : x;
  return walk(v) as T;
}

/** An alternative file with its base and snapshot texts rewritten and its base revision kept in step. */
export function altText(text: string, rewrite: (t: string) => string, dir: 'in' | 'out', refs?: Map<string, string>): string {
  const a = parseAlt(text) as ReturnType<typeof parseAlt> & { migrated_from?: string };
  const base = rewrite(a.base.text);
  const out: any = { ...a, base: { ...a.base, text: base }, ...(a.text !== undefined ? { text: rewrite(a.text) } : {}) };
  if (Array.isArray(a.ops)) out.ops = relinkOps(a.ops, refs);
  if (Array.isArray(a.look)) out.look = relinkOps(a.look, refs);
  if (dir === 'in') {
    if (base !== a.base.text) { out.migrated_from = a.base.revision; if (a.base.revision === sha(a.base.text)) out.base.revision = sha(base); }
  } else if (a.migrated_from) { out.base.revision = a.migrated_from; delete out.migrated_from; }
  return stringifyAlt(out);
}

export const SIDE_FILES = ['records', 'measure', 'links', 'annotations', 'mesh', 'garden', 'haDraft', 'haDraftBase'] as const;
export const SIDE_DIRS = ['measureDir', 'capture', 'attachments', 'history', 'automations'] as const;

/** Sidecar pairs (loose absolute, folder absolute) that exist on the `from` side. */
function sidecars(from: ProjectPaths, to: ProjectPaths): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const k of SIDE_FILES) if (existsSync(from[k])) { noLink(from[k]); out.push({ from: from[k], to: to[k] }); }
  for (const k of SIDE_DIRS) for (const f of files(from[k])) out.push({ from: join(from[k], f), to: join(to[k], f) });
  return out;
}

export interface MigrationPlan {
  house: string; target: string; name: string;
  files: ProjectFile[];                         // relative to target, house.yaml last
  log: MigrateLog;
  relinked: RelinkChange[]; missing: string[]; privateFiles: number; alts: number; proposals: number;
  context?: string;                             // the site.context file (neighbours), copied at the same path beside house.yaml (#740)
}

/** What migrate would write. Refuses a house in a project already, a symlink, a house that is not YAML, a non-empty target. */
export function planMigration(houseArg: string, opts: { to?: string; name?: string } = {}): MigrationPlan {
  const house = resolve(houseArg), dir = dirname(house);
  if (!existsSync(house) || statSync(house).isDirectory()) throw new ProjectError(`${houseArg}: not a house file`);
  if (openProject(house).kind === 'folder') throw new ProjectError(`${houseArg} is in a project folder already`);
  noLink(house);
  const text = readFileSync(house, 'utf8');
  let raw: unknown;
  try { raw = HouseDocument.parse(text).raw(); } catch (e) { throw new ProjectError(`${houseArg}: ${e instanceof Error ? e.message : e}`); }
  const stem = basename(stemPath(house));
  const name = opts.name ?? (stem === 'house' ? basename(dir) : stem);
  const target = resolve(opts.to ?? join(dir, `${name}.hstudio`));
  if (existsSync(target) && (!statSync(target).isDirectory() || readdirSync(target).length)) throw new ProjectError(`${target} already exists and is not empty`);

  // assets: the files the house names and everything in the project folders, never private or credential files
  const assets = new Map<string, Uint8Array>(), missing: string[] = [];
  const loose = openProject(house);
  const take = (p: string) => {
    if (assets.has(p) || isPrivateName(p) || isCredentialPath(p) || privateMatch(loose, join(dir, p))) return;
    noLink(join(dir, p));
    assets.set(p, new Uint8Array(readFileSync(join(dir, p))));
  };
  for (const p of [...dependencyPaths(raw), ...viewPhotoFiles(raw)]) if (existsSync(join(dir, p)) && statSync(join(dir, p)).isFile()) take(p); else missing.push(p);
  for (const d of PROJECT_DIRS) for (const f of files(join(dir, d))) take(`${d}/${f}`);
  // site.context (#740): the neighbours' GeoJSON stays at its path beside the house, not under assets/
  const ctx = contextFile(raw);
  let contextPath: string | undefined, contextBytes: Uint8Array | undefined;
  if (ctx) {
    assets.delete(ctx.path);
    const at = join(dir, ctx.path);
    if (!ctx.safe) missing.push(`${ctx.path} (site.context)`);
    else if (!existsSync(at) || !statSync(at).isFile()) missing.push(`${ctx.path} (site.context)`);
    else { noLink(at); contextPath = ctx.path; contextBytes = new Uint8Array(readFileSync(at)); }
  }

  const r = relinkAssets(text, 'in', (p) => assets.has(p));
  if (r.error) throw new ProjectError(`${houseArg}: references could not be rewritten: ${r.error}`);
  const map = new Map(r.changes.map((c) => [c.from, c.to]));
  const lp = loosePaths(house), fp = folderPaths(target);
  const log: MigrateLog = { format: 'home-studio-migrate', version: 1, at: new Date().toISOString(), source: dir, house: basename(house), moved: false, files: [], relink: r.changes.map((c) => ({ from: c.from, to: c.to })) };
  const rel = (abs: string) => posix(relative(target, abs));
  const extra: ProjectFile[] = [];
  const add = (from: string, to: string, bytes: Uint8Array, rewritten = false) => {
    extra.push({ path: to, bytes });
    log.files.push({ from: posix(relative(dir, from)), to, sha256: sha(readFileSync(from)), ...(rewritten ? { rewritten } : {}) });
  };
  let privateFiles = 0, alts = 0, proposals = 0;
  for (const s of sidecars(lp, fp)) { add(s.from, rel(s.to), new Uint8Array(readFileSync(s.from))); privateFiles++; }
  for (const f of files(lp.alts)) {
    const from = join(lp.alts, f), t = readFileSync(from, 'utf8');
    let out = t;
    if (/\.ya?ml$/.test(f)) { try { out = altText(t, (x) => remap(x, map), 'in', map); } catch { /* not an alternative: copied as is */ } }
    add(from, `alts/${f}`, te.encode(out), out !== t);
    alts++;
  }
  const pdir = lp.proposals;
  if (existsSync(pdir)) for (const f of readdirSync(pdir).filter((n) => n.endsWith('.json')).sort()) {
    const from = join(pdir, f);
    let p: any;
    try { p = JSON.parse(readFileSync(from, 'utf8')); } catch { continue; }
    if (p?.house !== basename(house)) continue;
    noLink(from);
    add(from, `.home-studio/proposals/${f}`, te.encode(JSON.stringify({ ...p, house: 'house.yaml' }, null, 1) + '\n'), true);
    const undo = join(pdir, f.replace(/\.json$/, '.undo'));
    if (existsSync(undo)) add(undo, `.home-studio/proposals/${basename(undo)}`, new Uint8Array(readFileSync(undo)));
    proposals++;
  }
  const base = projectFiles({ name, houseText: text, assets, comment: `migrated from ${basename(house)}` });
  for (const p of assets.keys()) log.files.push({ from: p, to: `assets/${p}`, sha256: sha(assets.get(p)!) });
  log.files.push({ from: basename(house), to: 'house.yaml', sha256: sha(text), rewritten: r.changes.length > 0 });
  if (contextPath && contextBytes) { extra.push({ path: contextPath, bytes: contextBytes }); log.files.push({ from: contextPath, to: contextPath, sha256: sha(contextBytes) }); }
  const houseFile = base.pop()!;
  const all = [...base, ...extra, { path: LOG.split('\\').join('/'), bytes: te.encode(JSON.stringify(log, null, 1) + '\n') }, houseFile];
  return { house, target, name, files: all, log, relinked: r.changes, missing, privateFiles, alts, proposals, ...(contextPath ? { context: contextPath } : {}) };
}

/** Write `files` into `target` through a temporary sibling renamed into place. */
function writeAll(target: string, list: ProjectFile[]) {
  const tmp = `${target}.migrate-${process.pid}`;
  try {
    rmSync(tmp, { recursive: true, force: true });
    for (const f of list) {
      const p = join(tmp, f.path);
      if (f.path.endsWith('/')) { mkdirSync(p, { recursive: true }); continue; }
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.bytes);
    }
    if (existsSync(target)) rmSync(target, { recursive: true });
    renameSync(tmp, target);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** --move's check: every copied file is at the destination byte for byte, the new house parses with as many elements. */
function verify(plan: MigrationPlan): string[] {
  const bad: string[] = [];
  for (const f of plan.log.files) {
    const at = join(plan.target, f.to);
    if (!existsSync(at)) { bad.push(`${f.to} is missing`); continue; }
    if (!f.rewritten && sha(readFileSync(at)) !== f.sha256) bad.push(`${f.to} differs from ${f.from}`);
  }
  try {
    const a = elements(HouseDocument.parse(readFileSync(plan.house, 'utf8')).raw()).size;
    const b = elements(HouseDocument.parse(readFileSync(join(plan.target, 'house.yaml'), 'utf8')).raw()).size;
    if (a !== b) bad.push(`house.yaml has ${b} elements, the original ${a}`);
  } catch (e) { bad.push(`house.yaml: ${e instanceof Error ? e.message : e}`); }
  return bad;
}

function migrate(house: string, opt: Record<string, string>): number {
  const plan = planMigration(house, { to: opt.to, name: opt.name });
  const say = (s: string) => console.log(s);
  say(`${'dry-run' in opt ? 'would migrate' : 'migrating'} ${plan.house} -> ${plan.target}`);
  for (const f of plan.log.files) say(`  ${f.from} -> ${f.to}${f.rewritten ? ' (references rewritten)' : ''}`);
  for (const c of plan.relinked) say(`  relink ${c.at}: ${c.from} -> ${c.to}`);
  for (const m of plan.missing) console.warn(`  referenced file not found, left as is: ${m}`);
  say(`  ${plan.privateFiles} private file(s), ${plan.alts} alternative(s), ${plan.proposals} proposal(s)`);
  if ('dry-run' in opt) return 0;
  const snap = autoSnapshot(plan.house, 'before-migrate');
  if (snap.error) console.warn(`snapshot before migrate failed: ${snap.error}`);
  writeAll(plan.target, plan.files);
  if ('move' in opt) {
    const bad = verify(plan);
    if (bad.length) { console.error(`migrate: copied, but the check failed, so the originals stay:\n  ${bad.join('\n  ')}`); return 2; }
    const src = dirname(plan.house), assets = new Set(plan.log.files.filter((f) => f.to.startsWith('assets/')).map((f) => f.from));
    for (const f of plan.log.files) if (!assets.has(f.from)) rmSync(join(src, f.from), { force: true });
    const lp = loosePaths(plan.house);
    for (const d of [lp.alts, lp.measureDir, lp.capture, lp.attachments, lp.history, lp.automations]) if (existsSync(d) && !files(d).length) rmSync(d, { recursive: true });
    const log = { ...plan.log, moved: true };
    writeFileSync(join(plan.target, LOG), JSON.stringify(log, null, 1) + '\n');
    say(`moved: the loose house and its sidecars are removed; ${assets.size} asset file(s) stay in place (other houses may use them)`);
  }
  say(`done: ${plan.target}`);
  return 0;
}

function unmigrate(folder: string, opt: Record<string, string>): number {
  const p = openProject(folder);
  if (p.kind !== 'folder') throw new ProjectError(`${folder} is not a project folder`);
  const root = resolve(p.root), logPath = join(root, LOG);
  const log: MigrateLog | null = existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : null;
  const to = resolve(opt.to ?? log?.source ?? dirname(root));
  const houseName = log?.house ?? `${p.manifest!.name}.yaml`, house = join(to, houseName);
  const back = new Map((log?.relink ?? []).map((c) => [c.to, c.from]));
  const rewrite = (t: string) => {
    let raw: unknown;
    try { raw = parse(t); } catch { return t; }
    for (const r of assetRefs(raw)) if (r.file?.startsWith('assets/') && !back.has(r.value)) back.set(r.value, r.file.slice(7));
    for (const r of pdfSources(raw)) if (r.value.startsWith('assets/') && !back.has(r.value)) back.set(r.value, r.value.slice(7));
    return remap(t, back);
  };
  const out = new Map<string, Uint8Array>();
  out.set(house, te.encode(rewrite(readFileSync(p.housePath, 'utf8'))));
  const side = sidecars(p.paths, loosePaths(house));
  for (const s of side) out.set(s.to, new Uint8Array(readFileSync(s.from)));
  const mapped = new Set(side.map((s) => s.from));
  for (const f of files(p.paths.private!)) if (!mapped.has(join(p.paths.private!, f))) console.warn(`  stays in the project (no loose place for it): private/${f}`);
  for (const f of files(p.paths.alts)) {
    const t = readFileSync(join(p.paths.alts, f), 'utf8');
    let o = t;
    if (/\.ya?ml$/.test(f)) { try { o = altText(t, rewrite, 'out', back); } catch { /* copied as is */ } }
    out.set(join(loosePaths(house).alts, f), te.encode(o));
  }
  const ctx = contextFile(parse(readFileSync(p.housePath, 'utf8')));
  if (ctx?.safe && existsSync(join(root, ctx.path)) && statSync(join(root, ctx.path)).isFile()) out.set(join(to, ctx.path), new Uint8Array(readFileSync(join(root, ctx.path))));
  for (const f of files(p.paths.assets)) out.set(join(to, f), new Uint8Array(readFileSync(join(p.paths.assets, f))));
  const pdir = p.paths.proposals;
  if (existsSync(pdir)) for (const f of readdirSync(pdir).sort()) {
    const from = join(pdir, f);
    if (f.endsWith('.json')) {
      let j: any;
      try { j = JSON.parse(readFileSync(from, 'utf8')); } catch { continue; }
      if (j?.house === basename(p.housePath)) out.set(join(to, '.home-studio', 'proposals', f), te.encode(JSON.stringify({ ...j, house: houseName }, null, 1) + '\n'));
    } else if (f.endsWith('.undo')) out.set(join(to, '.home-studio', 'proposals', f), new Uint8Array(readFileSync(from)));
  }
  const clash: string[] = [], write: [string, Uint8Array][] = [];
  const hist = loosePaths(house).history;
  for (const [f, b] of out) {
    if (!existsSync(f)) write.push([f, b]);
    else if (f === join(hist, 'commands.json')) continue;           // only which text a command wrote last: the one there stays
    else if (f === join(hist, 'index.json')) {                      // the loose house keeps versions too (#896): the lists are joined
      let had: SnapshotIndex, both: SnapshotIndex | null;
      try { had = parseIndex(readFileSync(f, 'utf8')); both = mergeIndex(had, parseIndex(new TextDecoder().decode(b))); } catch { clash.push(f); continue; }
      if (!both) clash.push(f);
      else if (both !== had) write.push([f, te.encode(indexText(both))]);
    }
    else if (sha(readFileSync(f)) !== sha(b)) clash.push(f);
  }
  console.log(`${'dry-run' in opt ? 'would unmigrate' : 'unmigrating'} ${root} -> ${house}`);
  for (const [f] of write) console.log(`  ${posix(relative(to, f))}`);
  if (out.size > write.length + clash.length) console.log(`  ${out.size - write.length - clash.length} file(s) already there with the same bytes`);
  if (clash.length) { console.error(`unmigrate: these files exist with other contents; nothing was written (use --to DIR):\n  ${clash.join('\n  ')}`); return 2; }
  if ('dry-run' in opt) return 0;
  for (const [f, b] of write) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, b); }
  console.log(`done: ${house} (the project folder is left as is)`);
  return 0;
}

interface Info {
  kind: string; root: string; house: string; manifest: unknown; paths: Record<string, string | null>;
  files: number; bytes: number; private: { files: number; bytes: number }; warnings: string[];
}

/** A site.context file that is not there (#740): the neighbours would be missing from the model. */
export function contextWarnings(houseText: string, dir: string): string[] {
  let raw: unknown;
  try { raw = parse(houseText); } catch { return []; }
  const c = contextFile(raw);
  if (!c) return [];
  if (!c.safe) return [`site.context ${c.path} is not a path inside the house's folder; the neighbouring buildings are left out`];
  const at = join(dir, c.path);
  return existsSync(at) && statSync(at).isFile() ? [] : [`site.context file ${c.path} is missing; the neighbouring buildings are left out`];
}

export function projectInfo(arg: string): Info {
  const p = openProject(resolve(arg)), root = resolve(p.root), warnings = [...p.warnings];
  const all: string[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules' && (p.kind === 'folder' || !e.name.startsWith('.'))) walk(r); }
      else if (e.isFile() || e.isSymbolicLink()) all.push(r);
    }
  };
  walk('');
  let bytes = 0, pf = 0, pb = 0;
  for (const f of all) {
    let n = 0;
    try { n = statSync(join(root, f)).size; } catch { /* a broken link */ }
    bytes += n;
    if (privateMatch(p, f)) { pf++; pb += n; }
    if (isCredentialPath(f)) warnings.push(`${f} looks like a credential; keep secrets out of the project`);
  }
  if (p.kind === 'folder') {
    const gi = join(root, '.gitignore');
    if (!existsSync(gi)) warnings.push('.gitignore is missing: private/ could be committed (project new writes one)');
    else if (!/^\/?private\/?\s*$/m.test(readFileSync(gi, 'utf8'))) warnings.push('.gitignore does not list private/');
  }
  warnings.push(...contextWarnings(readFileSync(p.housePath, 'utf8'), dirname(resolve(p.housePath))));
  const paths = Object.fromEntries(Object.entries(p.paths).map(([k, v]) => [k, v === null ? null : posix(relative(root, resolve(v))) || '.']));
  return { kind: p.kind, root, house: posix(relative(root, resolve(p.housePath))), manifest: p.manifest, paths, files: all.length, bytes, private: { files: pf, bytes: pb }, warnings };
}

const kb = (n: number) => (n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} kB` : `${(n / (1 << 20)).toFixed(1)} MB`);

export async function runProject(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--json' || a === '--dry-run' || a === '--move' || a === '--help') opt[a.slice(2)] = '';
    else if (a.startsWith('--')) opt[a.slice(2)] = rest[++i] ?? '';
    else pos.push(a);
  }
  if (!sub || sub === '--help' || 'help' in opt) { console.log(HELP); return sub ? 0 : 1; }
  if (!pos[0]) { console.error(HELP); return 1; }
  try {
    if (sub === 'new') {
      const folder = /\.hstudio$/i.test(pos[0]) ? pos[0] : `${pos[0]}.hstudio`;
      if (opt.from) return migrate(opt.from, { to: folder, ...(opt.name ? { name: opt.name } : {}) });
      const p = await createProject(folder, { name: opt.name ?? projectName(folder) });
      console.log(`created ${p.root} (${p.manifest!.name}, id ${p.manifest!.id})`);
      return 0;
    }
    if (sub === 'info') {
      const i = projectInfo(pos[0]);
      if ('json' in opt) { console.log(JSON.stringify(i, null, 2)); return 0; }
      const m = i.manifest as { name?: string; id?: string } | null;
      console.log([`kind: ${i.kind}`, `root: ${i.root}`, `house: ${i.house}`, ...(m ? [`name: ${m.name}`, `id: ${m.id}`] : []),
        `files: ${i.files} (${kb(i.bytes)}), private: ${i.private.files} (${kb(i.private.bytes)})`,
        `paths:\n${Object.entries(i.paths).filter(([, v]) => v !== null).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`,
        ...i.warnings.map((w) => `warning: ${w}`)].join('\n'));
      return 0;
    }
    if (sub === 'migrate') return migrate(pos[0], opt);
    if (sub === 'unmigrate') return unmigrate(pos[0], opt);
    console.error(HELP);
    return 1;
  } catch (e) {
    console.error(`project ${sub}: ${e instanceof Error ? e.message : e}`);
    return 2;
  }
}
