// Project resolver (#398, docs/design/project-folder.md §3): where every file of a house lives. A project is either a
// folder `Name.hstudio/` with project.yaml (house.yaml, alts/, assets/, private/, history/) or a loose house file with
// its sidecars beside it (`<stem>.records.yaml`, `<stem>.alts/` ...). No caller derives a sidecar path itself.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { PRIVATE_DIR, PRIVATE_FILE } from './project-deps.ts';

export const MANIFEST = 'project.yaml';
export const PROJECT_FORMAT = 'home-studio-project';
export const PROJECT_VERSION = 1;
export class ProjectError extends Error {}

export interface ProjectManifest {
  format: typeof PROJECT_FORMAT; version: number; id: string; name: string; house: string;
  units: 'metric' | 'imperial'; settings: Record<string, unknown>; created?: string;
  [key: string]: unknown;
}
export interface ProjectPaths {
  records: string; alts: string; measure: string; measureDir: string; photos: string; links: string; annotations: string;
  capture: string; attachments: string; history: string; assets: string; palettes: string;
  /** The private folder of a folder project; null for a loose house (its private sidecars are listed one by one). */
  private: string | null;
  proposals: string; out: string; tasks: string | null;
}
export type ProjectKind = 'folder' | 'loose';
export interface Project { kind: ProjectKind; root: string; housePath: string; manifest: ProjectManifest | null; paths: ProjectPaths; warnings: string[] }

/** A loose house's sidecar stem: the house path minus `.yaml`/`.yml`. */
export const stemPath = (house: string) => house.replace(/\.(ya?ml)$/i, '');

/** Loose sidecars, byte for byte as the old derivations made them (string concat for stems, join for dirs). */
export function loosePaths(house: string): ProjectPaths {
  const s = stemPath(house), dir = dirname(house);
  return {
    records: s + '.records.yaml', alts: s + '.alts', measure: s + '.measure.yaml', measureDir: s + '.measure',
    photos: join(s + '.measure', 'photos'), links: s + '.links.json', annotations: s + '.annotations.json',
    capture: s + '.capture', attachments: s + '.attachments', history: s + '.history',
    assets: dir, palettes: join(dir, 'palettes'), private: null,
    proposals: join(dirname(resolve(house)), '.home-studio', 'proposals'), out: join(dir, 'out'), tasks: null,
  };
}

export function folderPaths(root: string): ProjectPaths {
  const p = (...a: string[]) => join(root, ...a);
  return {
    records: p('private', 'records.yaml'), alts: p('alts'), measure: p('private', 'measure.yaml'), measureDir: p('private', 'measure'),
    photos: p('private', 'measure', 'photos'), links: p('private', 'links.json'), annotations: p('private', 'annotations.json'),
    capture: p('private', 'capture'), attachments: p('private', 'attachments'), history: p('history'),
    assets: p('assets'), palettes: p('assets', 'palettes'), private: p('private'),
    proposals: join(resolve(root), '.home-studio', 'proposals'), out: p('out'), tasks: p('private', 'tasks'),
  };
}

const KNOWN = ['format', 'version', 'id', 'name', 'house', 'units', 'settings', 'created'];
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A relative path that stays inside the folder: no `..`, not absolute, `/` separators. */
const safeRel = (p: string) => !!p && !isAbsolute(p) && !p.includes('\\') && !p.split('/').some((s) => s === '..' || s === '');

/** Read and check project.yaml (v1). Unknown keys are kept with a warning; a newer version is refused. Pure. */
export function parseManifest(text: string, defaultName = 'project'): { manifest: ProjectManifest; warnings: string[] } {
  let v: unknown;
  try { v = parse(text); } catch (e) { throw new ProjectError(`project.yaml is not YAML: ${e instanceof Error ? e.message : e}`); }
  if (!isObj(v)) throw new ProjectError('project.yaml is not a mapping');
  if (v.format !== PROJECT_FORMAT) throw new ProjectError(`project.yaml: format must be "${PROJECT_FORMAT}"`);
  if (!Number.isInteger(v.version) || v.version < 1) throw new ProjectError('project.yaml: version must be a positive integer');
  if (v.version > PROJECT_VERSION) throw new ProjectError(`project.yaml is version ${v.version}; this Home Studio reads up to ${PROJECT_VERSION} (update it)`);
  if (typeof v.id !== 'string' || !v.id.trim()) throw new ProjectError('project.yaml: id is required');
  const house = v.house ?? 'house.yaml';
  if (typeof house !== 'string' || !safeRel(house) || !/\.ya?ml$/i.test(house)) throw new ProjectError(`project.yaml: house must be a .yaml path inside the folder, got ${JSON.stringify(house)}`);
  if (v.name !== undefined && typeof v.name !== 'string') throw new ProjectError('project.yaml: name must be text');
  if (v.units !== undefined && v.units !== 'metric' && v.units !== 'imperial') throw new ProjectError('project.yaml: units must be metric or imperial');
  if (v.settings !== undefined && !isObj(v.settings)) throw new ProjectError('project.yaml: settings must be a mapping');
  if (v.created !== undefined && typeof v.created !== 'string' && !(v.created instanceof Date)) throw new ProjectError('project.yaml: created must be a time');
  const warnings: string[] = [];
  for (const k of Object.keys(v)) if (!KNOWN.includes(k)) warnings.push(k === 'location' || k === 'north'
    ? `project.yaml: "${k}" is ignored; the site location lives in house.yaml`
    : `project.yaml: unknown key "${k}" kept`);
  const created = v.created instanceof Date ? v.created.toISOString() : v.created;
  return { manifest: { ...v, format: PROJECT_FORMAT, version: v.version, id: v.id, name: v.name ?? defaultName, house, units: v.units ?? 'metric', settings: v.settings ?? {}, ...(created ? { created } : {}) }, warnings };
}

/** project.yaml text: a comment header and the keys in the documented order (unknown keys after). */
export function manifestText(m: ProjectManifest): string {
  const ordered: Record<string, unknown> = {};
  for (const k of KNOWN) if (m[k] !== undefined) ordered[k] = m[k];
  for (const k of Object.keys(m)) if (!KNOWN.includes(k)) ordered[k] = m[k];
  return '# Home Studio project. Paths are relative to this folder.\n' + stringify(ordered);
}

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
  const name = root.replace(/[/\\]+$/, '').split(/[/\\]/).pop()!.replace(/\.hstudio$/i, '');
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
    const house = existsSync(join(pathOrFolder, 'house.yaml')) ? 'house.yaml' : readdirSync(pathOrFolder).sort().find((n) => /\.ya?ml$/i.test(n));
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

/** CLI arguments with each project folder replaced by its house file, except the value of --out/--to/--dir. */
export const houseArgs = (argv: string[]): string[] => argv.map((a, i) => (i > 0 && /^--(out|to|dir)$/.test(argv[i - 1]) ? a : houseArg(a)));

// Private sidecar names wherever they appear (loose houses keep several beside each other in one folder): PRIVATE_FILE/DIR.

/** Relative paths (`/`, directories end in `/`) an export, archive or file route must leave out. */
export function privatePrefixes(p: Project): string[] {
  if (p.kind === 'folder') return ['private/', 'history/'];
  const rel = (f: string) => relative(resolve(p.root), resolve(f)).split('\\').join('/');
  const { records, measure, links, annotations, measureDir, capture, attachments, history } = p.paths;
  return [records, measure, links, annotations].map(rel).concat([measureDir, capture, attachments, history].map((d) => rel(d) + '/'));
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
      if (why) return Promise.reject(new ProjectError(why === 'outside' ? `${p} leads outside the project folder; exports do not read it` : `${p} is private (${why}); exports never read it`));
    }
    return read(p);
  };
}

/** True when `path` (relative to the project root, or absolute) must never be exported, packed or served. */
export const isPrivatePath = (project: Project | string, path: string): boolean => privateMatch(project, path) !== null;
