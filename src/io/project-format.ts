// The project folder format, pure (#398, docs/design/project-folder.md §2, §4): no node imports, so the editor can
// make and read a `Name.hstudio/` folder through a FileSystemDirectoryHandle exactly as the CLI does with node:fs.
// src/io/project.ts adds the fs parts (openProject, the realpath side of isPrivatePath, createProject).
import { parse, parseDocument, stringify, isMap, isScalar } from 'yaml';
import { applyRelink, assetRefs, type RelinkChange } from './asset-inventory.ts';
import { isCredentialPath, safeRelativePath } from './project-deps.ts';
import { parseSource, sourceProblem } from '../core/underlay.ts';

export { isPrivateName, PRIVATE_DIR, PRIVATE_FILE } from './project-deps.ts';

export const MANIFEST = 'project.yaml';
export const PROJECT_FORMAT = 'home-studio-project';
export const PROJECT_VERSION = 1;
export const PROJECT_EXT = '.hstudio';
/**
 * Stable error codes, so the editor can translate without matching English text. `field` names the project.yaml key
 * (or the path) concerned; `value` is the offending value where one helps (`newer`: the file's version).
 */
export type ProjectErrorCode =
  | 'not-yaml' | 'not-mapping' | 'bad-format' | 'bad-version' | 'newer' | 'no-id' | 'bad-house' | 'bad-field'
  | 'unsafe-path' | 'credential' | 'relink' | 'exists' | 'other';
export class ProjectError extends Error {
  constructor(message: string, readonly code: ProjectErrorCode = 'other', readonly field?: string, readonly value?: unknown) {
    super(message);
    this.name = 'ProjectError';
  }
}

export interface ProjectManifest {
  format: typeof PROJECT_FORMAT; version: number; id: string; name: string; house: string;
  units: 'metric' | 'imperial'; settings: Record<string, unknown>; created?: string;
  [key: string]: unknown;
}
export type ProjectKind = 'folder' | 'loose';

const KNOWN = ['format', 'version', 'id', 'name', 'house', 'units', 'settings', 'created'];
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A relative path that stays inside the folder: no `..`, not absolute, `/` separators. */
const safeRel = (p: string) => !!p && !p.startsWith('/') && !/^[a-z]:/i.test(p) && !p.includes('\\') && !p.split('/').some((s) => s === '..' || s === '');

/** Read and check project.yaml (v1). Unknown keys are kept with a warning; a newer version is refused. */
export function parseManifest(text: string, defaultName = 'project'): { manifest: ProjectManifest; warnings: string[] } {
  let v: unknown;
  try { v = parse(text); } catch (e) { throw new ProjectError(`project.yaml is not YAML: ${e instanceof Error ? e.message : e}`, 'not-yaml'); }
  if (!isObj(v)) throw new ProjectError('project.yaml is not a mapping', 'not-mapping');
  if (v.format !== PROJECT_FORMAT) throw new ProjectError(`project.yaml: format must be "${PROJECT_FORMAT}"`, 'bad-format', 'format', v.format);
  if (!Number.isInteger(v.version) || v.version < 1) throw new ProjectError('project.yaml: version must be a positive integer', 'bad-version', 'version', v.version);
  if (v.version > PROJECT_VERSION) throw new ProjectError(`project.yaml is version ${v.version}; this Home Studio reads up to ${PROJECT_VERSION} (update it)`, 'newer', 'version', v.version);
  if (typeof v.id !== 'string' || !v.id.trim()) throw new ProjectError('project.yaml: id is required', 'no-id', 'id');
  const house = v.house ?? 'house.yaml';
  if (typeof house !== 'string' || !safeRel(house) || !/\.ya?ml$/i.test(house)) throw new ProjectError(`project.yaml: house must be a .yaml path inside the folder, got ${JSON.stringify(house)}`, 'bad-house', 'house', house);
  if (v.name !== undefined && typeof v.name !== 'string') throw new ProjectError('project.yaml: name must be text', 'bad-field', 'name', v.name);
  if (v.units !== undefined && v.units !== 'metric' && v.units !== 'imperial') throw new ProjectError('project.yaml: units must be metric or imperial', 'bad-field', 'units', v.units);
  if (v.settings !== undefined && !isObj(v.settings)) throw new ProjectError('project.yaml: settings must be a mapping', 'bad-field', 'settings');
  if (v.created !== undefined && typeof v.created !== 'string' && !(v.created instanceof Date)) throw new ProjectError('project.yaml: created must be a time', 'bad-field', 'created', v.created);
  const warnings: string[] = [];
  for (const k of Object.keys(v)) if (!KNOWN.includes(k)) warnings.push(k === 'location' || k === 'north'
    ? `project.yaml: "${k}" is ignored; the site location lives in house.yaml`
    : `project.yaml: unknown key "${k}" kept`);
  const created = v.created instanceof Date ? v.created.toISOString() : v.created;
  return { manifest: { ...v, format: PROJECT_FORMAT, version: v.version, id: v.id, name: v.name ?? defaultName, house, units: v.units ?? 'metric', settings: v.settings ?? {}, ...(created ? { created } : {}) }, warnings };
}

/** project.yaml text: a comment header and the keys in the documented order (unknown keys after). */
export function manifestText(m: ProjectManifest, comment?: string): string {
  const ordered: Record<string, unknown> = {};
  for (const k of KNOWN) if (m[k] !== undefined) ordered[k] = m[k];
  for (const k of Object.keys(m)) if (!KNOWN.includes(k)) ordered[k] = m[k];
  return '# Home Studio project. Paths are relative to this folder.\n' + (comment ? `# ${comment}\n` : '') + stringify(ordered);
}

/** A new manifest: random id, created now. */
export function newManifest(name: string, now = new Date()): ProjectManifest {
  return { format: PROJECT_FORMAT, version: PROJECT_VERSION, id: crypto.randomUUID(), name, house: 'house.yaml', units: 'metric', settings: {}, created: now.toISOString().replace(/\.\d{3}Z$/, 'Z') };
}

/** The folder's display name: the last path part without `.hstudio`. */
export const projectName = (folder: string) => folder.replace(/[/\\]+$/, '').split(/[/\\]/).pop()!.replace(/\.hstudio$/i, '') || 'project';

/** The generated .gitignore (§4): personal and machine-local files stay on this computer. */
export const GITIGNORE = `# Home Studio: personal and machine-local files stay on this computer
private/
history/
.home-studio/
out/
*.home-studio.lock
*.tmp
`;

/** Folders every new project has. */
export const PROJECT_FOLDERS = ['alts', 'assets', 'private', 'history'] as const;

/** A new house: an empty lot (the editor's New house, untranslated). */
export const newHouseText = (name = 'New house') => `# A new house. Metres; x east, y north, origin at the south-west corner.
house: ${JSON.stringify(name)}
defaults: {outer_wall: 0.3, wall: 0.12}
site: {ground: grass, grade: -0.3, plot: [-12, -10, 12, 10]}
floors:
  - id: ground
    name: Ground floor
    z: 0
`;

/**
 * Relative paths (`/`, directories end in `/`) that an export, archive or file route must leave out. A folder has
 * private/ and history/; a loose house the private sidecars of its file name (`houseName`, relative to its folder).
 */
export function privatePrefixes(kind: ProjectKind, houseName = 'house.yaml'): string[] {
  if (kind === 'folder') return ['private/', 'history/'];
  const s = houseName.replace(/\.(ya?ml)$/i, '');
  // private/ and history/ here too, as isPrivateName says everywhere else (#644)
  return ['private/', 'history/', 'register.json', `${s}.records.yaml`, `${s}.measure.yaml`, `${s}.links.json`, `${s}.annotations.json`, `${s}.mesh.json`, `${s}.garden.yaml`, `${s}.ha-draft.json`, `${s}.ha-draft.base.txt`, `${s}.measure/`, `${s}.capture/`, `${s}.attachments/`, `${s}.history/`, `${s}.automations/`];
}

/** House references to project files, moved into or out of `assets/`. */
export interface AssetRelink { text: string; changes: RelinkChange[]; error?: string }

/** Underlay `source` values naming a PDF kept beside the house: not asset references (they end in #page=N). */
export function pdfSources(raw: unknown): { at: string; path: (string | number)[]; value: string }[] {
  const floors = (raw as any)?.floors;
  if (!Array.isArray(floors)) return [];
  return floors.flatMap((f: any, i: number) => {
    const value = f?.underlay?.source;
    return !sourceProblem(value) && parseSource(value).stored ? [{ at: `floors.${i}.underlay.source`, path: ['floors', i, 'underlay', 'source'], value: value as string }] : [];
  });
}

/**
 * Rewrite a house text's file references for the folder layout: `models/x.glb` → `assets/models/x.glb` (`'in'`), or
 * back (`'out'`). `include(path)` picks which references move (default: every safe one); library, URL, unsafe and
 * private references are never touched. Comments and layout stay (applyRelink). Pure; all or nothing.
 */
export function relinkAssets(text: string, dir: 'in' | 'out', include: (path: string) => boolean = () => true): AssetRelink {
  let raw: unknown;
  try { raw = parse(text); } catch (e) { return { text, changes: [], error: e instanceof Error ? e.message : String(e) }; }
  const changes: RelinkChange[] = [];
  for (const r of assetRefs(raw)) {
    if (r.file === null || !safeRelativePath(r.file) || isCredentialPath(r.file)) continue;
    const inAssets = r.file.startsWith('assets/');
    if (dir === 'in' ? inAssets || /^(private|history)\//.test(r.file) : !inAssets) continue;
    if (!include(r.file)) continue;
    changes.push({ at: r.at, path: r.path, from: r.value, to: dir === 'in' ? `assets/${r.file}` : r.file.slice('assets/'.length) });
  }
  // the PDF an underlay's picture came from (#477) moves with the references folder
  for (const r of pdfSources(raw)) {
    const { file } = parseSource(r.value);
    if (!safeRelativePath(file) || isCredentialPath(file) || /^(private|history)\//.test(file)) continue;
    const inAssets = file.startsWith('assets/');
    if ((dir === 'in' ? inAssets : !inAssets) || !include(file)) continue;
    changes.push({ at: r.at, path: r.path, from: r.value, to: dir === 'in' ? `assets/${r.value}` : r.value.slice('assets/'.length) });
  }
  if (!changes.length) return { text, changes };
  const out = applyRelink(text, { changes, warnings: [] });
  return { text: out.text, changes: out.error ? [] : changes, ...(out.error ? { error: out.error } : {}) };
}

/** One entry of a project: a file, or (path ending in `/`, no bytes) a folder to create. */
export interface ProjectFile { path: string; bytes: Uint8Array }
export interface NewProject {
  /** Display name, stored in project.yaml. */
  name: string;
  /** house.yaml text; default an empty lot. Its references to files given in `assets` are rewritten to `assets/...`. */
  houseText?: string;
  /** Files the house uses, by their path relative to the house (`models/x.glb`); stored under `assets/`. */
  assets?: Map<string, Uint8Array>;
  /** A manifest to use instead of a new one (id kept, e.g. by migrate). */
  manifest?: ProjectManifest;
  /** A comment line for project.yaml (migrate records the original house name). */
  comment?: string;
}

const te = new TextEncoder();
const assetPath = (p: string) => (p.startsWith('assets/') ? p : `assets/${p}`);

/**
 * Every file of a new project folder, in write order (folders first, the house last): project.yaml (a new uuid),
 * .gitignore, alts/ assets/ private/ history/, the assets under assets/, house.yaml with its references relinked.
 * Throws ProjectError on an unsafe asset path, a credential file or a house that cannot be relinked.
 */
export function projectFiles(opts: NewProject): ProjectFile[] {
  const assets = opts.assets ?? new Map<string, Uint8Array>();
  for (const p of assets.keys()) {
    if (!safeRelativePath(p)) throw new ProjectError(`${p}: not a path inside the project`, 'unsafe-path', p);
    if (isCredentialPath(p)) throw new ProjectError(`${p}: credentials are never copied into a project`, 'credential', p);
  }
  const given = new Set([...assets.keys()].map(assetPath));
  const r = relinkAssets(opts.houseText ?? newHouseText(opts.name), 'in', (p) => given.has(assetPath(p)));
  if (r.error) throw new ProjectError(`house.yaml: references could not be moved to assets/: ${r.error}`, 'relink', 'house.yaml');
  const manifest = opts.manifest ?? newManifest(opts.name);
  return [
    ...PROJECT_FOLDERS.map((d) => ({ path: `${d}/`, bytes: new Uint8Array() })),
    { path: MANIFEST, bytes: te.encode(manifestText({ ...manifest, name: opts.name }, opts.comment)) },
    { path: '.gitignore', bytes: te.encode(GITIGNORE) },
    ...[...assets].sort(([a], [b]) => a.localeCompare(b)).map(([p, bytes]) => ({ path: assetPath(p), bytes })),
    { path: manifest.house, bytes: te.encode(r.text) },
  ];
}

/** Where projectFiles are written: node:fs in the CLI, a FileSystemDirectoryHandle in the editor. */
export interface ProjectWriter { dir(path: string): void | Promise<void>; file(path: string, bytes: Uint8Array): void | Promise<void> }

/** Write a project's files in order through `w` (folders end in `/`). */
export async function writeProjectFiles(files: ProjectFile[], w: ProjectWriter): Promise<void> {
  for (const f of files) {
    if (f.path.endsWith('/')) await w.dir(f.path.slice(0, -1));
    else await w.file(f.path, f.bytes);
  }
}

/** Keys of `site` that say where on the earth the house is. */
const LOCATION_KEYS = ['geo', 'latitude', 'longitude', 'registration', 'datum', 'context'] as const;

/**
 * Exact coordinates identify a home (#411): leaves `site.geo` (lat, lon, anchor; the loader needs lat/lon, so north_deg
 * goes with it), `site.latitude`/`longitude`, `site.registration` (its control points are survey coordinates, #384),
 * `site.datum` (the height above the sea, #765) and `site.context` out of a house file's text. YAML comments elsewhere and the
 * formatting stay; a removed key takes its own comments with it (they may name an address). `removed` lists the dotted
 * keys taken out, `site.within` too (#917: the outline of an apartment house can be found on a map) unless nothing says
 * where the house is; `placed` says that something else does. `contextFile` is the exact site.context path, so callers leave out that file and no other.
 */
export function stripLocation(text: string, placed = false): { text: string; removed: string[]; contextFile?: string } {
  const doc = parseDocument(text);
  const site = doc.get('site', true);
  const removed: string[] = [];
  let contextFile: string | undefined;
  if (isMap(site)) {
    const known = placed || LOCATION_KEYS.some((k) => site.has(k));
    for (const key of [...LOCATION_KEYS, ...(known ? ['within'] : [])]) {
      if (!site.has(key)) continue;
      if (key === 'context') { const c = site.get('context'); if (typeof c === 'string') contextFile = c; }
      if (site.items[0] && isScalar(site.items[0].key) && site.items[0].key.value === key) site.commentBefore = undefined;   // a note above the first key lands on the map
      site.delete(key);
      removed.push(`site.${key}`);
    }
    // a comment line that was only a note on the last removed key can be left in the map's own comment: drop that too
    if (removed.length && (isScalar(site) || site.comment)) site.comment = undefined;
  }
  if (!removed.length) return { text, removed };
  return { text: String(doc), removed, ...(contextFile ? { contextFile } : {}) };
}

/** Whether a house's text (or its parsed data) says where on the earth it is. */
export function hasLocation(house: unknown): boolean {
  let v = house;
  if (typeof v === 'string') try { v = parse(v); } catch { return false; }
  const site = (v as { site?: Record<string, unknown> } | null)?.site;
  return !!site && typeof site === 'object' && LOCATION_KEYS.some((k) => site[k] !== undefined && site[k] !== null);
}

/** Keys of a house file that are the owner's own and never leave in an archive for others (#641):
 *  `buildings[].source` names the owner's other house files and folders. */
export const PRIVATE_HOUSE_KEYS = ['buildings[].source'] as const;

/** A house file's text without its buildings' links to other files (`buildings[].source`, #641); `links` the files
 *  they named. Comments and formatting elsewhere stay. */
export function stripLinks(text: string): { text: string; links: string[] } {
  const doc = parseDocument(text);
  const links: string[] = [];
  const list = doc.get('buildings', true);
  if (list && Array.isArray((list as any).items)) for (const e of (list as any).items) {
    if (!isMap(e) || !e.has('source')) continue;
    const s = e.get('source', true);
    const file = isMap(s) ? s.get('file') : undefined;
    links.push(typeof file === 'string' ? file : '?');
    e.delete('source');
  }
  return links.length ? { text: String(doc), links } : { text, links };
}

/** Any YAML text in a project: the links out of a house, or out of every house text in an alternative and the `file`
 *  of its building.import ops. Throws on text that is not YAML. Pack and the editor's archive export call it. */
export function stripAnyLinks(text: string): { text: string; links: string[] } {
  const v = parse(text);
  if (isAltFile(text)) {
    const a = v as { base: { text: string }; text?: string; ops?: unknown[] };
    const links = new Set<string>();
    const one = (t: string) => { const s = stripLinks(t); s.links.forEach((l) => links.add(l)); return s.text; };
    a.base.text = one(a.base.text);
    if (typeof a.text === 'string') a.text = one(a.text);
    for (const op of a.ops ?? []) {
      const o = op as Record<string, unknown> | null;
      if (o && typeof o === 'object' && o.op === 'building.import' && typeof o.file === 'string') { links.add(o.file); delete o.file; }
    }
    return links.size ? { text: stringify(a, { lineWidth: 0 }), links: [...links] } : { text, links: [] };
  }
  if (v && typeof v === 'object' && !Array.isArray(v) && 'floors' in v) return stripLinks(text);
  return { text, links: [] };
}

/** The message for links left out of an archive. */
export const linkLeftOut = (file: string) => `left out: the link to ${file} (a path on this computer)`;

/** An alternative's file (#260) wraps house texts (base.text, text) and edit ops; it is told apart by those keys. */
export function isAltFile(text: string): boolean {
  try { const a = parse(text); return !!a && typeof a === 'object' && typeof a.base?.text === 'string' && typeof a.name === 'string'; } catch { return false; }
}

/** The position out of every house text in an alternative, and out of its site ops. The base revision then no longer
 *  matches; adopting such an alternative rebases it, as after any other change to the house. */
export function stripAltLocation(text: string): { text: string; removed: string[]; contextFile?: string } {
  const a = parse(text) as { base: { text: string }; text?: string; ops?: unknown[] };
  const removed = new Set<string>();
  let contextFile: string | undefined;
  const placed = [a.base.text, a.text].some((t) => typeof t === 'string' && hasLocation(t)) || JSON.stringify(a.ops ?? []).includes('"geo"');
  const one = (t: string) => { const s = stripLocation(t, placed); s.removed.forEach((r) => removed.add(r)); contextFile ??= s.contextFile; return s.text; };
  a.base.text = one(a.base.text);
  if (typeof a.text === 'string') a.text = one(a.text);
  const LOC = [...LOCATION_KEYS, ...(placed ? ['within'] : [])];
  const scrub = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(scrub); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    for (const k of LOC) if (k in o && (k !== 'context' || typeof o[k] === 'string')) { delete o[k]; removed.add(`ops: site.${k}`); }
    Object.values(o).forEach(scrub);
  };
  for (const op of a.ops ?? []) if (op && typeof op === 'object' && /^site/.test(String((op as { op?: unknown }).op ?? ''))) scrub(op);
  return { text: removed.size ? stringify(a, { lineWidth: 0 }) : text, removed: [...removed], ...(contextFile ? { contextFile } : {}) };
}

/** Any YAML text in a project, as a house, an alternative or neither: the position out of it (#411). Both the CLI's
 *  pack and the editor's archive export call this once per file. Throws on text that is not YAML. */
export function stripAnyLocation(text: string): { kind: 'house' | 'alt' | 'other'; text: string; removed: string[]; contextFile?: string } {
  const v = parse(text);
  if (isAltFile(text)) return { kind: 'alt', ...stripAltLocation(text) };
  if (v && typeof v === 'object' && !Array.isArray(v) && ('floors' in v || 'site' in v || 'house' in v)) return { kind: 'house', ...stripLocation(text) };
  return { kind: 'other', text, removed: [] };
}
