// Project resolver (#398, docs/design/project-folder.md §3): where every file of a house lives. A project is either a
// folder `Name.hstudio/` with project.yaml (house.yaml, alts/, assets/, private/, history/) or a loose house file with
// its sidecars beside it (`<stem>.records.yaml`, `<stem>.alts/` ...). No caller derives a sidecar path itself.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { PRIVATE_DIR, PRIVATE_FILE } from './project-deps.ts';
import {
  MANIFEST, parseManifest, PROJECT_FORMAT, privatePrefixes as pathPrefixes, ProjectError, projectName,
  projectFiles, type NewProject, type ProjectKind, type ProjectManifest, type ProjectWriter, writeProjectFiles,
} from './project-format.ts';

export { GITIGNORE, MANIFEST, manifestText, newHouseText, parseManifest, PROJECT_EXT, PROJECT_FORMAT, PROJECT_VERSION, ProjectError, projectFiles, relinkAssets } from './project-format.ts';
export type { NewProject, ProjectErrorCode, ProjectFile, ProjectKind, ProjectManifest, ProjectWriter } from './project-format.ts';
export interface ProjectPaths {
  records: string; alts: string; measure: string; measureDir: string; photos: string; links: string; annotations: string;
  capture: string; attachments: string; history: string; assets: string; palettes: string;
  /** Automation drafts (#286): private, they name the owner's devices. */
  automations: string;
  /** Where `ha draft` (#288) keeps the last sync with Home Assistant's Studio draft: private (it names the HA address), never packed. */
  haDraft: string;
  /** The house text of that last sync, what both sides started from (#811): a house file, so as private, and never packed. */
  haDraftBase: string;
  /** The saved radio map (#968, core/mesh.ts): private, it holds device addresses and names. */
  mesh: string;
  /** The garden journal (#1016, core/garden-journal.ts): private. */
  garden: string;
  /** The private folder of a folder project; null for a loose house (its private sidecars are listed one by one). */
  private: string | null;
  proposals: string; out: string; tasks: string | null;
}
export interface Project { kind: ProjectKind; root: string; housePath: string; manifest: ProjectManifest | null; paths: ProjectPaths; warnings: string[] }

/** A loose house's sidecar stem: the house path minus `.yaml`/`.yml`. */
export const stemPath = (house: string) => house.replace(/\.(ya?ml)$/i, '');

/** Loose sidecars, byte for byte as the old derivations made them (string concat for stems, join for dirs). */
export function loosePaths(house: string): ProjectPaths {
  const s = stemPath(house), dir = dirname(house);
  return {
    records: s + '.records.yaml', alts: s + '.alts', measure: s + '.measure.yaml', measureDir: s + '.measure',
    photos: join(s + '.measure', 'photos'), links: s + '.links.json', annotations: s + '.annotations.json',
    capture: s + '.capture', attachments: s + '.attachments', history: s + '.history', automations: s + '.automations', haDraft: s + '.ha-draft.json', haDraftBase: s + '.ha-draft.base.txt', mesh: s + '.mesh.json', garden: s + '.garden.yaml',
    assets: dir, palettes: join(dir, 'palettes'), private: null,
    proposals: join(dirname(resolve(house)), '.home-studio', 'proposals'), out: join(dir, 'out'), tasks: null,
  };
}

export function folderPaths(root: string): ProjectPaths {
  const p = (...a: string[]) => join(root, ...a);
  return {
    records: p('private', 'records.yaml'), alts: p('alts'), measure: p('private', 'measure.yaml'), measureDir: p('private', 'measure'),
    photos: p('private', 'measure', 'photos'), links: p('private', 'links.json'), annotations: p('private', 'annotations.json'),
    capture: p('private', 'capture'), attachments: p('private', 'attachments'), history: p('history'), automations: p('private', 'automations'), haDraft: p('private', 'ha-draft.json'), haDraftBase: p('private', 'ha-draft.base.txt'), mesh: p('private', 'mesh.json'), garden: p('private', 'garden.yaml'),
    assets: p('assets'), palettes: p('assets', 'palettes'), private: p('private'),
    proposals: join(resolve(root), '.home-studio', 'proposals'), out: p('out'), tasks: p('private', 'tasks'),
  };
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

/** A directory holding a project.yaml whose format is home-studio-project. */
export function isProjectFolder(dir: string): boolean {
  const f = join(dir, MANIFEST);
  if (!isDir(dir) || !existsSync(f)) return false;
  try { const v = parse(readFileSync(f, 'utf8')); return isObj(v) && v.format === PROJECT_FORMAT; } catch { return false; }
}

/** The project folder a file sits in: walk up at most three directories, stopping after one with `.git`. */
function findRoot(file: string): string | null {
  let d = dirname(resolve(file));
  for (let i = 0; i < 3; i++) {
    if (isProjectFolder(d)) return d;
    const up = dirname(d);
    if (up === d || existsSync(join(d, '.git'))) return null;
    d = up;
  }
  return null;
}

function folderProject(root: string, house?: string): Project {
  const name = projectName(root);
  let text: string;
  try { text = readFileSync(join(root, MANIFEST), 'utf8'); } catch (e) { throw new ProjectError(`cannot read ${join(root, MANIFEST)}: ${e instanceof Error ? e.message : e}`); }
  const { manifest, warnings } = parseManifest(text, name);
  return { kind: 'folder', root, housePath: house ?? join(root, manifest.house), manifest, paths: folderPaths(root), warnings };
}

const looseProject = (house: string): Project => ({ kind: 'loose', root: dirname(house), housePath: house, manifest: null, paths: loosePaths(house), warnings: [] });

/**
 * Open a project from a project folder, a file inside one, a loose house file, or a folder with a house file but no
 * project.yaml (house.yaml, else the first .yaml). Loose paths keep the caller's form (relative stays relative);
 * folder paths are absolute. Throws ProjectError on a bad manifest or a folder with no house.
 */
export function openProject(pathOrFolder: string): Project {
  if (isDir(pathOrFolder)) {
    const dir = resolve(pathOrFolder);
    if (isProjectFolder(dir)) return folderProject(dir);
    const house = existsSync(join(pathOrFolder, 'house.yaml')) ? 'house.yaml' : readdirSync(pathOrFolder).sort().find((n) => /\.ya?ml$/i.test(n) && !PRIVATE_FILE.test(n.toLowerCase()));
    if (!house) throw new ProjectError(`no project.yaml or .yaml house file in ${pathOrFolder}`);
    return looseProject(join(pathOrFolder, house));
  }
  const root = findRoot(pathOrFolder);
  return root ? folderProject(root, resolve(pathOrFolder)) : looseProject(pathOrFolder);
}

/** The house file a CLI argument names: a project folder gives its manifest house; anything else is returned as is. */
export function houseArg(arg: string): string {
  return isDir(arg) && isProjectFolder(arg) ? openProject(arg).housePath : arg;
}

/** CLI arguments with each project folder replaced by its house file, except the value of --out/--to/--dir/--shots. */
export const houseArgs = (argv: string[]): string[] => argv.map((a, i) => (i > 0 && /^--(out|to|dir|shots)$/.test(argv[i - 1]) ? a : houseArg(a)));

// Private sidecar names wherever they appear (loose houses keep several beside each other in one folder): PRIVATE_FILE/DIR.

/** Relative paths (`/`, directories end in `/`) an export, archive or file route must leave out. */
export function privatePrefixes(p: Project): string[] {
  return pathPrefixes(p.kind, relative(resolve(p.root), resolve(p.housePath)).split('\\').join('/'));
}

/** The real path, resolving symlinks of the deepest part that exists (the rest is appended as written). */
function realish(abs: string): string {
  let head = abs, tail = '';
  for (;;) {
    try { return join(realpathSync.native(head), tail); } catch { /* not there yet */ }
    const up = dirname(head);
    if (up === head) return abs;
    tail = tail ? join(head.slice(up.length + 1), tail) : head.slice(up.length + 1);
    head = up;
  }
}
const within = (base: string, f: string): string | null => {
  const r = relative(base.toLowerCase(), f.toLowerCase()).split('\\').join('/');
  return r === '' || (r !== '..' && !r.startsWith('../') && !isAbsolute(r)) ? r : null;
};

/**
 * What makes `path` private, or null: the private prefix it falls under, `outside` when it (or a symlink on the way)
 * leads out of the project root. Checks both the written and the real path, case-insensitively (macOS).
 */
export function privateMatch(project: Project | string, path: string): string | null {
  const p = typeof project === 'string' ? openProject(project) : project;
  const root = resolve(p.root), abs = resolve(root, path);
  const lexical = within(root, abs), real = within(realish(root), realish(abs));
  if (lexical === null || real === null) return 'outside';
  const pre = privatePrefixes(p).map((s) => s.toLowerCase());
  for (const r of [lexical, real]) {
    for (const x of pre) if (x.endsWith('/') ? (r + '/').startsWith(x) : r === x) return x;
    const segs = r.split('/');
    for (let i = 0; i < segs.length; i++) {
      if (i < segs.length - 1 && PRIVATE_DIR.test(segs[i])) return segs.slice(0, i + 1).join('/') + '/';
      if (i === segs.length - 1 && PRIVATE_FILE.test(segs[i])) return r;
    }
  }
  return null;
}

/**
 * A file reader for exports (build, GLB, twin, publish) that refuses private files and links leaving the project
 * (#398 §4). `library:` paths pass through to `read`.
 */
export function exportReader(house: string, read: (p: string) => Promise<Uint8Array>): (p: string) => Promise<Uint8Array> {
  const project = openProject(house), base = dirname(resolve(house));
  return (p) => {
    if (!p.startsWith('library:')) {
      const why = privateMatch(project, resolve(base, p));
      if (why) return Promise.reject(new ProjectError(why !== 'outside' ? `${p} is private (${why}); exports never read it`
        : `${p} ${within(resolve(project.root), resolve(base, p)) === null ? 'is' : 'is a link to a file'} outside the project folder; move it into ${project.kind === 'folder' ? 'assets/' : 'the house\'s folder'}`));
    }
    return read(p);
  };
}

/** The project's confirmed-links file when it exists (private/links.json, or a loose house's `<stem>.links.json`), else undefined. */
export function defaultLinksFile(houseOrFolder: string): string | undefined {
  try { const l = openProject(houseOrFolder).paths.links; return existsSync(l) ? l : undefined; } catch { return undefined; }
}

/** True when `path` (relative to the project root, or absolute) must never be exported, packed or served. */
export const isPrivatePath = (project: Project | string, path: string): boolean => privateMatch(project, path) !== null;

/** A ProjectWriter onto a folder with node:fs (parents made as needed). */
export function nodeWriter(root: string): ProjectWriter {
  return {
    dir: (p) => { mkdirSync(join(root, p), { recursive: true }); },
    file: (p, bytes) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), bytes); },
  };
}

/**
 * Make a project folder `folder` (#398 step 3) from projectFiles, the same files the editor's Save as project writes.
 * Refuses a folder that exists and is not empty. Written beside it first and renamed into place, so a failure
 * leaves nothing behind.
 */
export async function createProject(folder: string, opts: NewProject): Promise<Project> {
  const to = resolve(folder);
  if (existsSync(to) && (!isDir(to) || readdirSync(to).length)) throw new ProjectError(`${folder} already exists and is not empty`, 'exists', folder);
  const files = projectFiles(opts);
  const tmp = `${to}.new-${process.pid}`;
  try {
    rmSync(tmp, { recursive: true, force: true });
    await writeProjectFiles(files, nodeWriter(tmp));
    if (existsSync(to)) rmSync(to, { recursive: true });
    renameSync(tmp, to);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return openProject(to);
}
