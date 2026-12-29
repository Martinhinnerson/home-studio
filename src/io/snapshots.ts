// N3 (#306) · Project snapshots on disk. history/ (loose house: `<house>.history/`) holds index.json, one
// `<id>.json` manifest per snapshot and objects/<sha256> for every file (house text, alternatives, assets), so a file
// that did not change is stored once. Restore always writes a NEW project folder; the current house is never touched.
// Pure parts: src/core/snapshots.ts.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { HouseDocument } from '../core/document.ts';
import {
  diffSnapshots, emptyIndex, findSnapshot, holdsText, indexText, newestFirst, parseIndex, pruneSelect, restoredName, manifestJson, newEntry, throttled,
  type SnapshotDiff, type SnapshotEntry, type SnapshotIndex, type SnapshotManifest, type SnapshotReason,
} from '../core/snapshots.ts';
import { dependencyPaths } from './project-deps.ts';
import { isPrivatePath, nodeWriter, openProject, projectFiles, ProjectError, stemPath } from "./project.ts";
import { projectName } from "./project-format.ts";

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const revisionOf = (b: Uint8Array) => createHash('sha256').update(b).digest('base64url');   // as alt.ts and inspect do
const isFile = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

/** Atomic write: temp file in the same folder, then rename. */
function put(path: string, bytes: Uint8Array | string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, path);
}

export interface SnapshotStore { dir: string; index: SnapshotIndex }
const historyDir = (house: string) => openProject(house).paths.history;
export function loadIndex(house: string): SnapshotIndex {
  const f = join(historyDir(house), 'index.json');
  return existsSync(f) ? parseIndex(readFileSync(f, 'utf8')) : emptyIndex();
}
const saveIndex = (house: string, i: SnapshotIndex) => put(join(historyDir(house), 'index.json'), indexText(i));
const objectPath = (house: string, h: string) => join(historyDir(house), 'objects', h);
function store(house: string, bytes: Uint8Array): string {
  const h = sha(bytes), p = objectPath(house, h);
  if (!existsSync(p)) put(p, bytes);   // already there: not copied twice
  return h;
}
const manifestPath = (house: string, id: string) => join(historyDir(house), `${id}.json`);
export function loadManifest(house: string, id: string): SnapshotManifest {
  return JSON.parse(readFileSync(manifestPath(house, id), 'utf8'));
}
export const readObject = (house: string, h: string): Buffer => {
  const b = readFileSync(objectPath(house, h));
  if (sha(b) !== h) throw new ProjectError(`snapshot file ${h.slice(0, 12)} is damaged (its hash no longer matches)`);
  return b;
};

export interface CreateOptions {
  name?: string; reason?: SnapshotReason; now?: Date;
  text?: string;                          // the house text to keep instead of the file's (the editor's open house, #424)
  allow?: (file: string) => boolean;      // which alternatives and referenced files may be read (the dev server)
  files?: ReadonlyMap<string, Uint8Array>;   // more files to keep, by path: they go before what the folder holds (#813)
}
/** Snapshot the house, its alternatives and the files it references. Never touches the house. */
export function createSnapshot(housePath: string, o: CreateOptions = {}): SnapshotEntry {
  const project = openProject(housePath), house = project.housePath;
  const bytes = o.text === undefined ? readFileSync(house) : Buffer.from(o.text), text = bytes.toString('utf8');
  const may = o.allow ?? (() => true);
  const base = dirname(resolve(house));
  const manifest: SnapshotManifest = { house: store(house, bytes), alts: {}, assets: {} };
  const altDir = project.paths.alts;
  if (existsSync(altDir)) for (const n of readdirSync(altDir).sort()) if (/\.ya?ml$/i.test(n) && isFile(join(altDir, n)) && may(join(altDir, n))) manifest.alts[n] = store(house, readFileSync(join(altDir, n)));
  let raw: unknown = null;
  try { raw = HouseDocument.parse(text).raw(); } catch { /* an unparsable house is still worth keeping; just no assets */ }
  for (const p of dependencyPaths(raw)) { const f = join(base, p); if (isFile(f) && may(f)) manifest.assets[p] = store(house, readFileSync(f)); }
  for (const [p, b] of o.files ?? []) manifest.assets[p] = store(house, b);
  const index = loadIndex(house), now = o.now ?? new Date(), reason = o.reason ?? 'manual';
  const entry = newEntry(index, { name: o.name, reason, now, revision: revisionOf(bytes), manifest });
  put(manifestPath(house, entry.id), manifestJson(manifest));   // manifest first: an index entry always has one
  index.snapshots.push(entry);
  saveIndex(house, index);
  return entry;
}

/**
 * The automatic snapshot before something rewrites the house (migrate, import, adopt, publish, agent batch). At most one
 * per reason per `minutes` (default 10). Never throws: a snapshot that cannot be made must not block the work; the
 * problem is returned for the caller to warn about.
 */
export function autoSnapshot(housePath: string, reason: SnapshotReason, o: { minutes?: number; now?: Date; files?: CreateOptions['files'] } = {}): { entry?: SnapshotEntry; skipped?: 'recent' | 'no-house'; error?: string } {
  try {
    const house = openProject(housePath).housePath;
    if (!isFile(house)) return { skipped: 'no-house' };
    const now = o.now ?? new Date();
    if (throttled(loadIndex(house), reason, now, o.minutes ?? 10)) return { skipped: 'recent' };
    return { entry: createSnapshot(house, { reason, now, ...(o.files ? { files: o.files } : {}) }) };
  } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
}

const isLink = (p: string) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
/** Beside the versions: the revision a command wrote last, so that its own text is told from a person's. */
const COMMANDS_FILE = 'commands.json';
/**
 * For a command about to replace the house file (#896): its present text is kept when no version holds it. Text the
 * commands wrote themselves at most once in ten minutes, so a script with many edits does not fill the folder; anybody
 * else's always. Call `written` with the new bytes after the write. Never throws: `error` is for the caller to say.
 */
export function keepReplaced(file: string, now = new Date()): { error?: string; written(bytes: Uint8Array): void } {
  const nothing = () => {};
  try {
    const project = openProject(file), dir = project.paths.history, house = project.housePath, marker = join(dir, COMMANDS_FILE);
    // another file of the project (an alternative) is not its house
    if (resolve(house) !== resolve(file) || (project.manifest && resolve(project.root, project.manifest.house) !== resolve(file))) return { written: nothing };
    if ([dir, join(dir, 'objects'), join(dir, 'index.json'), marker].some(isLink)) return { error: 'the history folder is a link, which is not written through', written: nothing };
    const written = (bytes: Uint8Array) => { try { put(marker, JSON.stringify({ revision: revisionOf(bytes) }) + '\n'); } catch { /* the next command keeps one version more */ } };
    const index = loadIndex(house), revision = revisionOf(readFileSync(house));
    if (holdsText(index, revision)) return { written };
    let own = false;
    try { own = JSON.parse(readFileSync(marker, 'utf8')).revision === revision; } catch { /* none yet */ }
    if (!own || !throttled(index, 'before-command', now, 10)) createSnapshot(house, { reason: 'before-command', now, allow: (f) => !isPrivatePath(project, f) });
    return { written };
  } catch (e) { return { error: e instanceof Error ? e.message : String(e), written: nothing }; }
}

export const listSnapshots = (housePath: string): SnapshotEntry[] => newestFirst(loadIndex(openProject(housePath).housePath));

function load(house: string, id: string) {
  const m = loadManifest(house, id);
  return { manifest: m, text: readObject(house, m.house).toString('utf8') };
}

/** What a snapshot changes against the current house (default) or another snapshot. */
export function diffSnapshot(housePath: string, key: string, against?: string): { from: string; to: string; diff: SnapshotDiff } {
  const project = openProject(housePath), house = project.housePath, index = loadIndex(house);
  const a = findSnapshot(index, key), from = load(house, a.id);
  if (against) { const b = findSnapshot(index, against); return { from: a.id, to: b.id, diff: diffSnapshots(from, load(house, b.id)) }; }
  const bytes = readFileSync(house), cur: SnapshotManifest = { house: sha(bytes), alts: {}, assets: {} };
  const ad = project.paths.alts;
  if (existsSync(ad)) for (const n of readdirSync(ad)) if (/\.ya?ml$/i.test(n)) cur.alts[n] = sha(readFileSync(join(ad, n)));
  try { for (const p of dependencyPaths(HouseDocument.parse(bytes.toString('utf8')).raw())) { const f = join(dirname(resolve(house)), p); if (isFile(f)) cur.assets[p] = sha(readFileSync(f)); } } catch { /* ignore */ }
  return { from: a.id, to: 'current', diff: diffSnapshots(from, { text: bytes.toString('utf8'), manifest: cur }) };
}

/**
 * Restore a snapshot as a COPY: a new project folder with the snapshot's house, alternatives and assets (default
 * `Name (restored <date>).hstudio` beside the project). Refuses an existing non-empty target and the project's own
 * folder; the current house, alternatives and history are never written. Built beside the target and renamed in, so an
 * interrupted restore leaves no half folder.
 */
export function restoreSnapshot(housePath: string, key: string, o: { to?: string; now?: Date } = {}): { folder: string; entry: SnapshotEntry } {
  const project = openProject(housePath), house = project.housePath, entry = findSnapshot(loadIndex(house), key);
  const m = loadManifest(house, entry.id), now = o.now ?? new Date();
  const name = project.kind === 'folder' ? (project.manifest?.name ?? projectName(project.root)) : basename(stemPath(house)) === 'house' ? basename(resolve(dirname(house))) : basename(stemPath(house));
  const parent = project.kind === 'folder' ? dirname(resolve(project.root)) : dirname(resolve(house));
  const to = resolve(o.to ?? join(parent, restoredName(name, now)));
  const mine = [...(project.kind === 'folder' ? [resolve(project.root)] : []), resolve(house), resolve(project.paths.history), resolve(project.paths.alts)];
  if (mine.some((p) => to === p || to.startsWith(p + '/'))) throw new ProjectError(`${o.to} is inside the current project; restore writes a copy elsewhere`);
  if (existsSync(to) && (!statSync(to).isDirectory() || readdirSync(to).length)) throw new ProjectError(`${to} already exists and is not empty`, 'exists', to);
  const assets = new Map<string, Uint8Array>();
  for (const [p, h] of Object.entries(m.assets)) assets.set(p, readObject(house, h));
  const text = readObject(house, m.house).toString('utf8');
  const alts = Object.entries(m.alts).map(([n, h]) => [n, readObject(house, h)] as const);   // read everything first: a damaged snapshot fails before anything is written
  const files = projectFiles({ name: `${name} (restored ${now.toISOString().slice(0, 10)})`, houseText: text, assets, comment: `restored from snapshot ${entry.id}` });
  const tmp = `${to}.restore-${process.pid}`;
  try {
    rmSync(tmp, { recursive: true, force: true });
    writeProjectFilesSync(files, tmp);
    for (const [n, b] of alts) put(join(tmp, 'alts', n), b);
    if (existsSync(to)) rmSync(to, { recursive: true });
    mkdirSync(dirname(to), { recursive: true });
    renameSync(tmp, to);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return { folder: to, entry };
}

function writeProjectFilesSync(files: ReturnType<typeof projectFiles>, root: string) {
  const w = nodeWriter(root);
  for (const f of files) { if (f.path.endsWith('/')) w.dir(f.path.slice(0, -1)); else w.file(f.path, f.bytes); }
}

/** Remove unnamed snapshots beyond the newest `keep`, then objects nothing refers to any more. */
export function pruneSnapshots(housePath: string, keep: number): { removed: string[]; objectsFreed: number } {
  const house = openProject(housePath).housePath, index = loadIndex(house);
  const drop = new Set(pruneSelect(index, keep).map((s) => s.id));
  if (!drop.size) return { removed: [], objectsFreed: 0 };
  index.snapshots = index.snapshots.filter((s) => !drop.has(s.id));
  saveIndex(house, index);   // index first: a half-done prune only leaves unreferenced files
  for (const id of drop) rmSync(manifestPath(house, id), { force: true });
  const live = new Set<string>();
  for (const s of index.snapshots) { const m = loadManifest(house, s.id); live.add(m.house); for (const h of [...Object.values(m.alts), ...Object.values(m.assets)]) live.add(h); }
  const dir = join(historyDir(house), 'objects');
  let freed = 0;
  if (existsSync(dir)) for (const h of readdirSync(dir)) if (!live.has(h) && !h.endsWith('.tmp')) { rmSync(join(dir, h), { force: true }); freed++; }
  return { removed: [...drop].sort(), objectsFreed: freed };
}
