// home-studio pack <house.yaml|folder> [--out x.hstudio]   and   unpack <x.hstudio> [--out DIR] [--force]  (N1, #304)
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { ARCHIVE_EXT, ArchiveError, packArchive, unpackArchive } from '../io/archive.ts';
import { dependencyPaths, isCredentialPath } from '../io/project-deps.ts';

const HELP = `usage:
  home-studio pack   <house.yaml | folder> [--out project.hstudio] [--private]
  home-studio unpack <project.hstudio> [--out DIR] [--force]
A .hstudio archive is a zip of the project folder (house file, models, textures, palettes/, references/, views/) and a
hstudio.json manifest. Credentials and dot-folders are never packed. Private sidecar folders (<house>.measure/: guided-measurement photos, #390) are
left out unless --private. Unpacking checks everything before it writes.`;

/** Every file of the folder as relative paths, minus dot-folders, archives and credentials. */
function walk(dir: string, rel = '', out: string[] = [], priv = false): string[] {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!e.name.startsWith('.') && e.name !== 'node_modules' && (priv || !e.name.endsWith('.measure'))) walk(dir, r, out, priv); }
    else if (e.isFile() && !e.name.endsWith(ARCHIVE_EXT) && !isCredentialPath(r)) out.push(r);
  }
  return out;
}

export async function runArchive(cmd: 'pack' | 'unpack', argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--force') opt.force = '1';
    else if (argv[i] === '--private') opt.private = '1';
    else if (argv[i] === '--out') opt.out = argv[++i] ?? '';
    else if (argv[i] === '--help') { console.log(HELP); return 0; }
    else pos.push(argv[i]);
  }
  if (!pos[0]) { console.error(HELP); return 1; }
  try {
    return cmd === 'pack' ? await pack(resolve(pos[0]), opt.out, !!opt.private) : await unpack(resolve(pos[0]), opt.out, !!opt.force);
  } catch (e) {
    console.error(`${cmd}: ${e instanceof Error ? e.message : e}`);
    return 2;
  }
}

async function pack(src: string, out?: string, priv = false): Promise<number> {
  const st = statSync(src);
  let dir = src, house: string;
  if (st.isDirectory()) {
    house = existsSync(join(src, 'house.yaml')) ? 'house.yaml' : (readdirSync(src).find((n) => /\.ya?ml$/i.test(n)) ?? '');
    if (!house) throw new ArchiveError(`no .yaml house file in ${src}`);
  } else { dir = dirname(src); house = basename(src); }
  const files = new Map<string, Uint8Array>();
  for (const p of walk(dir, '', [], priv)) files.set(p, new Uint8Array(readFileSync(join(dir, p))));
  const missing = dependencyPaths(parse(readFileSync(join(dir, house), 'utf8'))).filter((p) => !files.has(p));
  const { bytes, manifest, skipped } = await packArchive({ house, files });
  const to = resolve(out || join(dirname(dir === src ? src : src), `${basename(dir)}${ARCHIVE_EXT}`));
  writeFileSync(to, bytes);
  console.log(`packed ${manifest.files.length} files (${bytes.length} bytes) -> ${to}`);
  for (const p of skipped) console.warn(`skipped (credentials): ${p}`);
  for (const p of missing) console.warn(`warning: referenced file not found, not packed: ${p}`);
  return 0;
}

async function unpack(src: string, out: string | undefined, force: boolean): Promise<number> {
  const { manifest, files } = await unpackArchive(new Uint8Array(readFileSync(src)));   // all checks pass before any write
  const to = resolve(out || basename(src).replace(/\.hstudio$/i, '') || 'project');
  if (existsSync(to) && !force && readdirSync(to).length) throw new ArchiveError(`${to} is not empty (use --force)`);
  const tmp = `${to}.unpack-${process.pid}`;
  try {
    for (const [p, data] of files) {
      const f = join(tmp, p);
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, data);
    }
    if (existsSync(to)) rmSync(to, { recursive: true });
    renameSync(tmp, to);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  console.log(`unpacked ${files.size - 1} files (${manifest.house}) -> ${to}`);
  return 0;
}
