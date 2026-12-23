// home-studio pack <house.yaml|folder> [--out x.hstudio]   and   unpack <x.hstudio> [--out DIR] [--force]  (N1, #304)
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { ARCHIVE_EXT, ArchiveError, packArchive, unpackArchive } from '../io/archive.ts';
import { dependencyPaths, isCredentialPath } from '../io/project-deps.ts';
import { MANIFEST as PROJECT_MANIFEST, parseManifest, PROJECT_FOLDERS, projectName, stripAnyLocation } from '../io/project-format.ts';
import { openProject, privateMatch } from '../io/project.ts';

const HELP = `usage:
  home-studio pack   <house.yaml | folder> [--out Name-YYYY-MM-DD.hstudio] [--private] [--history] [--location]
  home-studio unpack <Name.hstudio> [--out DIR] [--force]
A .hstudio archive is a zip of the project (a Name.hstudio/ project folder, or a loose house with its models,
textures, palettes/, references/, views/) and a hstudio.json manifest. Credentials, dot-folders, out/, locks and *.tmp
are never packed. Private files (a project folder's private/; a loose house's records, measuring log and photos,
links, annotations) are left out unless --private, history unless --history; pack lists what it left out.
Exact coordinates identify a home: site.geo, site.latitude/longitude and site.context (and its file) are left out
unless --location (the house and every alternative lose their position). Alternatives are packed. The archive is named Name-<date>.hstudio beside the source unless --out.
Unpacking checks everything before it writes; a project archive becomes Name.hstudio/ (its project name), and unpack
never writes over the archive itself.`;

/** Every file of the folder as relative paths, minus dot-folders, archives and credentials. */
function walk(dir: string, rel = '', out: string[] = []): string[] {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== 'node_modules' && r !== 'out') walk(dir, r, out); }
    else if (e.isFile() && !e.name.endsWith(ARCHIVE_EXT) && !isCredentialPath(r) && !/(\.tmp|\.home-studio\.lock)$/.test(e.name)) out.push(r);
  }
  return out;
}

export async function runArchive(cmd: 'pack' | 'unpack', argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--force') opt.force = '1';
    else if (argv[i] === '--private') opt.private = '1';
    else if (argv[i] === '--history') opt.history = '1';
    else if (argv[i] === '--location') opt.location = '1';
    else if (argv[i] === '--out') opt.out = argv[++i] ?? '';
    else if (argv[i] === '--help') { console.log(HELP); return 0; }
    else pos.push(argv[i]);
  }
  if (!pos[0]) { console.error(HELP); return 1; }
  try {
    return cmd === 'pack' ? await pack(resolve(pos[0]), opt.out, !!opt.private, !!opt.history, !!opt.location) : await unpack(resolve(pos[0]), opt.out, !!opt.force);
  } catch (e) {
    console.error(`${cmd}: ${e instanceof Error ? e.message : e}`);
    return 2;
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const isHistory = (why: string) => /(^|\.)history\/$/.test(why);

async function pack(src: string, out?: string, priv = false, history = false, location = false): Promise<number> {
  let project;
  try { project = openProject(src); } catch (e) { throw new ArchiveError(e instanceof Error ? e.message : String(e)); }
  const dir = resolve(project.root), house = relative(dir, resolve(project.housePath)).split('\\').join('/');
  const files = new Map<string, Uint8Array>(), left = new Map<string, number>();
  for (const p of walk(dir)) {
    const why = privateMatch(project, p);
    if (why && !(isHistory(why) ? history : priv)) { left.set(why, (left.get(why) ?? 0) + 1); continue; }
    files.set(p, new Uint8Array(readFileSync(join(dir, p))));
  }
  // every house file in the archive (the house and its alternatives) loses its position; one that cannot be read is left out
  const stripped: string[] = [];
  if (!location) {
    for (const p of [...files.keys()]) {
      if (p === PROJECT_MANIFEST || !/\.ya?ml$/i.test(p)) continue;
      const raw = new TextDecoder().decode(files.get(p)!);
      let s;
      try { s = stripAnyLocation(raw); } catch { if (p !== house) { files.delete(p); stripped.push(`${p} (unreadable)`); } continue; }
      if (!s.removed.length) continue;
      stripped.push(p === house ? s.removed.join(', ') : `${p}: ${s.removed.join(', ')}`);
      files.set(p, new TextEncoder().encode(s.text));
      if (s.contextFile) { const f = s.contextFile.split('/').filter((x) => x && x !== '.'); const k = [...dirname(p).split('/').filter((x) => x && x !== '.'), ...f].join('/'); if (files.delete(k)) stripped.push(k); }
    }
  }
  const missing = dependencyPaths(parse(new TextDecoder().decode(files.get(house)!))).filter((p) => !files.has(p));
  const folder = project.kind === 'folder';
  const { bytes, manifest, skipped } = await packArchive({ house, files, ...(folder ? { project: PROJECT_MANIFEST } : {}), private: priv, history });
  // a folder Villa.hstudio/ and an archive Villa.hstudio cannot share a directory: the archive carries the date (Q1)
  const to = resolve(out || join(dirname(dir), `${projectName(dir)}-${today()}${ARCHIVE_EXT}`));
  if (to === dir) throw new ArchiveError(`${to} is the project folder itself; choose another --out`);
  writeFileSync(to, bytes);
  console.log(`packed ${manifest.files.length} files (${bytes.length} bytes) -> ${to}`);
  for (const p of skipped) console.warn(`skipped (credentials): ${p}`);
  for (const [p, n] of left) console.log(`left out (${isHistory(p) ? 'history, --history' : 'private, --private'} packs it): ${p}${p.endsWith('/') ? ` (${n} file${n === 1 ? '' : 's'})` : ''}`);
  if (stripped.length) console.log(`left out (location, --location packs it): ${stripped.join(', ')}`);
  for (const p of missing) console.warn(`warning: referenced file not found, not packed: ${p}`);
  return 0;
}

async function unpack(src: string, out: string | undefined, force: boolean): Promise<number> {
  const { manifest, files } = await unpackArchive(new Uint8Array(readFileSync(src)));   // all checks pass before any write
  let name = basename(src).replace(/\.hstudio$/i, '').replace(/-\d{4}-\d{2}-\d{2}$/, '') || 'project';
  const pf = manifest.project !== undefined ? files.get(manifest.project) : undefined;
  if (pf) { try { name = parseManifest(new TextDecoder().decode(pf), name).manifest.name.replace(/[/\\:]/g, '-') || name; } catch { /* keep the file name */ } }
  const to = resolve(out || (pf ? `${name}${ARCHIVE_EXT}` : name));
  if (to === src) throw new ArchiveError(`${to} is the archive itself; unpack into another place with --out DIR`);
  if (existsSync(to) && !statSync(to).isDirectory()) throw new ArchiveError(`${to} exists and is a file; use --out DIR`);
  if (existsSync(to) && !force && readdirSync(to).length) throw new ArchiveError(`${to} is not empty (use --out DIR, or --force to replace it)`);
  if (manifest.private) console.warn('note: this archive carries private files (packed with --private)');
  if (manifest.history) console.warn('note: this archive carries history snapshots (packed with --history)');
  const tmp = `${to}.unpack-${process.pid}`;
  try {
    for (const [p, data] of files) {
      const f = join(tmp, p);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, data);
    }
    if (pf) for (const d of PROJECT_FOLDERS) mkdirSync(join(tmp, d), { recursive: true });   // the folder layout, empty parts too
    if (existsSync(to)) rmSync(to, { recursive: true });
    renameSync(tmp, to);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log(`unpacked ${files.size - 1} files (${manifest.house}) -> ${to}`);
  return 0;
}

