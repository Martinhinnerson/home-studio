// home-studio ha draft <project|house.yaml> status|pull|push|merge [--force] [--dry-run] [--json]   (K11 slice 1, #288)
// Keeps a desktop project and Home Assistant's Studio draft (the integration's home_studio/studio/draft and save) in
// step. The last sync is kept beside the house (private/ha-draft.json, or <house>.ha-draft.json for a loose house):
// the HA address and id (#817), the draft revision and the hash of the text at that moment; never the token, never packed. A pull
// writes through commitHouse after an automatic snapshot; a push saves over the last-synced revision, so a draft saved
// elsewhere meanwhile is refused. Nothing here publishes: the dashboard keeps its published build.
// The neighbours' file that site.context names (#761) travels too: push sends it when HA's differs or is missing
// (the integration keeps it under its own fixed name, admins only), pull brings HA's back when it is missing here (or
// with the house it came with), status says when HA lacks it. A path outside the house's folder is never sent.
// The house's own files (pictures, models, a heights file; #813) travel with it: ha-files.ts.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { diffElements } from '../core/alternatives.ts';
import { countFiles, cleanFileList, sides, sizeWords, type FileEntry, type FileList, type FileCounts, type HouseFile } from '../core/ha-files.ts';
import { cleanInstanceId, cleanInstanceName, otherThan, otherWords, type OtherInstance } from '../core/ha-instance.ts';
import { HaError } from '../ha/client.ts';
import { openProject, ProjectError } from '../io/project.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import { HaTarget, isHaTarget, parseTarget, type HaContextInfo, type HaDraftInfo } from '../io/publish-target.ts';
import { certaintyCheck } from '../core/certainty.ts';
import { autoSnapshot, readObject } from '../io/snapshots.ts';
import { withoutViewPhotos, withViewPhotos } from '../core/view-photo-text.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { DraftError } from './draft-error.ts';
import { bringFiles, compared, listToSend, lookAtFiles, mayNotWrite, namesFor, upload, type FilesLook } from './ha-files.ts';

export { DraftError } from './draft-error.ts';

export const haDraftHelp = `usage: home-studio ha draft <project|house.yaml> status|pull|push [--force] [--this-instance] [--dry-run] [--json]
       home-studio ha draft <project|house.yaml> pull [--replace-files]
       home-studio ha draft <project|house.yaml> merge [--take mine|theirs] [--mine <thing>] [--theirs <thing>]
                                                       [--unlock <id>:<quantity>] [--this-instance] [--write] [--json]
       home-studio ha draft <project|house.yaml> changes [--out batch.json|batch.yaml] [--partial] [--json]
Keeps the project and Home Assistant's Home Studio draft (the house its sidebar panel edits) in step, over the Home
Assistant saved in the editor's settings (or HA_URL and HA_TOKEN).
  status  in sync, local changed, HA changed, both changed (a conflict) or never synced; and what HA holds (its saved
          draft, the published house, or nothing)
  pull    writes HA's draft into the project (a snapshot is made first). Refused when the local house changed since
          the last sync, unless --force; prints what it changes (floors, rooms, items, changed elements)
  push    saves the local house as HA's draft over the last-synced revision. Refused when HA's draft changed since,
          unless --force. It never publishes: the dashboard keeps showing the published house until you publish
  merge   combines both when both changed since the last sync, thing by thing: into the house here, whose text and
          comments stay. It only says what it would do until --write, which keeps a version first. What both changed is
          never guessed: it is listed (exit 2) until you choose, for one thing (--mine or --theirs with its name, as
          often as needed) or for all of them (--take mine|theirs). A confirmed measurement is changed only with
          --unlock. Sending the result is a separate push. It needs the text of the last sync, which pull and push keep;
          after a sync from before that, choose one side with --force
  changes what changed in Home Assistant's draft since the last sync, as a batch for home-studio edit: for a house that
          is made by replaying batches, which would lose an edit made in the panel. Reads only. The batch is replayed on
          the text of the last sync and held against Home Assistant's house before it is given. Where something has no
          operation, that is named, exit 5, and nothing is written unless --partial, which marks the file as partial
The neighbours' file that the house's site.context names goes with it: push sends it when Home Assistant lacks it or
has another, pull writes Home Assistant's beside the house when it is missing here (or replaces it when the house is
pulled, or with --force), status says which. Home Assistant keeps it for administrators only; a site.context path
outside the house's folder is never sent.
The pictures, models and heights file that the house names go with it too: push sends those Home Assistant lacks or has
otherwise, pull adds those that are missing here. A file that is different here is listed and stays, unless you give
--replace-files; it is then kept in History first. No file is ever deleted here. In a merge, a file that one side changed
follows that side, and one that both changed is asked like any other thing: --mine or --theirs file:<path>. At most 60 MB
a file, 300 MB and 300 files in all; only administrators of Home Assistant can read them. It needs a Home Studio
integration that keeps files: with an older one the house goes alone, and status says so.
A house remembers which Home Assistant it was last in step with, also when that one gets another address. With another one,
or when it cannot be told (a new address, and an older integration), pull, push and merge stop, whatever --force says.
--this-instance says that the one set up now is meant; the house then counts as never synced with it. Ask the owner first.
--dry-run says what pull or push would do and changes nothing. The last sync is kept in private/ha-draft.json (a
loose house: <house>.ha-draft.json): the HA address, id and revision, never the token; the house text of that sync is kept
beside it (ha-draft.base.txt). pack leaves both out.
Exit 0 done or nothing to do, 1 cannot read or reach, 2 refused (a conflict, a stale revision, bad input),
5 changes: not everything can be written as operations.`;

export interface DraftSync { url: string;
  /** that Home Assistant's id and name (#817); absent: a sync from before them, or an integration that gives none */
  instance?: string; name?: string;
  revision: number; hash: string; at: string;
  /** a house was sent to this Home Assistant from here, not only fetched (#816): sending by itself waits for the first one */
  sent?: true;
  /** the house's files that were the same on both sides then (#813); absent: none, or a sync from before them */
  files?: FileList }
export type DraftState = 'in-sync' | 'local-changed' | 'ha-changed' | 'conflict' | 'never-synced';
export interface DraftDiff {
  from: { floors: number; rooms: number; items: number }; to: { floors: number; rooms: number; items: number };
  added: string[]; changed: string[]; removed: string[];
  /** things that only got an id: nothing of them changed (#808) */
  ids: string[];
}
/** The neighbours' file (site.context, #761): here and in Home Assistant. */
export interface ContextStatus {
  /** site.context as the house names it; `file` where it is beside the house (absent: the path is not inside the folder) */
  path: string; file?: string;
  local: 'present' | 'missing' | 'unsafe';
  /** unsupported: the integration is older than the neighbours' file */
  ha: 'same' | 'differs' | 'missing' | 'unsupported';
  haSource?: HaContextInfo['source'];
}
export interface DraftStatus {
  house: string; syncFile: string; baseFile: string; url: string; state: DraftState;
  source: HaDraftInfo['source']; haRevision: number; lastSync: DraftSync | null;
  localChanged: boolean; haChanged: boolean; same: boolean;
  /** sha256 of the house here, as read */
  localHash: string;
  /** the text of the last sync is kept: `merge` can combine both sides */
  canCombine: boolean;
  /** the sync file names another Home Assistant, or one that cannot be told to be this one: treated as never synced with
   *  this one. Its address, and what is known */
  otherInstance?: string; other?: OtherInstance;
  /** what the Home Assistant asked is called, when it says so */
  haName?: string;
  /** when the house names a neighbours' file (site.context) */
  context?: ContextStatus;
  /** when the house names files of its own (#813): how many are where, and each of them */
  fileCounts?: FileCounts; files?: HouseFile[];
}
export interface DraftResult extends DraftStatus {
  action: 'pull' | 'push'; done: 'written' | 'saved' | 'recorded' | 'nothing' | 'dry-run' | 'refused';
  refused?: string; diff?: DraftDiff; revision?: number; snapshot?: string; warnings: string[];
  /** Home Assistant refused the save: its draft was saved elsewhere since it was read */
  stale?: true;
  /** what happened to the neighbours' file: sent to HA, restored from HA, or what a dry run would do */
  contextDone?: 'sent' | 'restored' | 'would-send' | 'would-restore';
  /** the house's files that were sent, added here or replaced here, or, in a dry run, would be */
  filesDone?: FilesDone;
}
export interface FilesDone { sent: string[]; fetched: string[]; replaced: string[] }

export const sha = (t: string | Uint8Array) => createHash('sha256').update(t).digest('hex');

/** Where the house, its last sync and the text of that sync are. Throws DraftError when it is no house or project. */
export function syncPath(houseOrProject: string): { house: string; syncFile: string; baseFile: string } {
  try {
    const p = openProject(resolve(houseOrProject));
    return { house: resolve(p.housePath), syncFile: resolve(p.paths.haDraft), baseFile: resolve(p.paths.haDraftBase) };
  } catch (e) { throw new DraftError(e instanceof ProjectError ? e.message : `cannot open ${houseOrProject}: ${(e as Error).message}`, 2); }
}
export const readHouse = (house: string): Promise<Buffer> => readFile(house).catch((e) => { throw new DraftError(`cannot read ${house}: ${e.message}`, 1); });

/** The text of the last sync, or null when it is not kept (a sync from before #811): the kept file, else a version in
 *  History with exactly that text. Any other text is never used. */
export async function readBase(paths: { house: string; baseFile: string }, s: Pick<DraftSync, 'hash'>): Promise<string | null> {
  const text = await readFile(paths.baseFile, 'utf8').catch(() => null);
  if (text !== null && sha(text) === s.hash) return text;
  try { const old = readObject(paths.house, s.hash).toString('utf8'); return sha(old) === s.hash ? old : null; } catch { return null; }
}

export async function readSync(file: string): Promise<DraftSync | null> {
  let v: any;
  try { v = JSON.parse(await readFile(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new DraftError(`cannot read ${file}: ${(e as Error).message}`, 1);
  }
  if (typeof v?.url !== 'string' || !Number.isInteger(v?.revision) || typeof v?.hash !== 'string') throw new DraftError(`${file} is not a Home Studio draft sync file; remove it to start over`, 2);
  const files = cleanFileList(v.files);
  const instance = cleanInstanceId(v.instance), name = cleanInstanceName(v.name);
  return { url: v.url, ...(instance ? { instance } : {}), ...(name ? { name } : {}), revision: v.revision, hash: v.hash, at: String(v.at ?? ''), ...(v.sent === true ? { sent: true as const } : {}), ...(Object.keys(files).length ? { files } : {}) };
}

let written = 0;
async function writePrivate(file: string, text: string) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}${String(++written).padStart(6, '0')}.tmp`;        // two at once in one program never share it
  try { await writeFile(tmp, text, { mode: 0o600 }); await rename(tmp, file); } catch (e) { await rm(tmp, { force: true }); throw e; }
}

/** Remembers `text` as what both sides hold: the text first, then the sync (only these fields: the token is not among
 *  them). Stopped between the two, the text's hash is not the sync's and it is not used. Says when the text was not kept. */
export async function writeSync(files: { syncFile: string; baseFile: string }, s: Omit<DraftSync, 'hash'>, text: string): Promise<string[]> {
  let warn: string[] = [];
  try { await writePrivate(files.baseFile, text); } catch (e) { warn = [`the text of this sync could not be kept (${(e as Error).message}): if both sides change, they cannot be combined`]; }
  await writePrivate(files.syncFile, syncText({ ...s, hash: sha(text) }));
  return warn;
}
const syncText = (s: DraftSync) => JSON.stringify({ url: s.url, ...(s.instance ? { instance: s.instance } : {}), ...(s.name ? { name: s.name } : {}), revision: s.revision, hash: s.hash, at: s.at, ...(s.sent ? { sent: true } : {}), ...(Object.keys(s.files ?? {}).length ? { files: s.files } : {}) }, null, 2) + '\n';

/** Whom a sync is with: this Home Assistant, by its address and the id it gave, or the one known of it before. */
export const syncedWith = (c: Pick<Ctx, 'status' | 'draft'>): Pick<DraftSync, 'url' | 'instance' | 'name' | 'sent'> => {
  const i = c.draft.instance, was = c.status.lastSync;
  return { url: c.status.url, ...(i ? { instance: i.id, name: i.name } : { instance: was?.instance, name: was?.name }), ...(was?.sent ? { sent: true } : {}) };
};
/** A last sync from before the id (#817) that is with this very address gets it, and nothing else of it changes. Only over the
 *  sync that was read; when it cannot be written it waits for the next time. */
export async function noteInstance(syncFile: string, saved: DraftSync | null, url: string, draft: Pick<HaDraftInfo, 'instance'>): Promise<void> {
  const i = draft.instance;
  if (!saved || saved.instance || !i || saved.url !== url) return;
  try {
    if (JSON.stringify(await readSync(syncFile)) === JSON.stringify(saved)) await writePrivate(syncFile, syncText({ ...saved, instance: i.id, name: i.name }));
  } catch { /* the next time */ }
}
/** Whether a house may be published to this Home Assistant without a question: undefined, or the other one it was last in step
 *  with. A house without a last sync has nothing to compare with. */
export async function otherInstanceOf(houseOrProject: string, t: HaTarget): Promise<{ other: OtherInstance; words: string } | undefined> {
  const saved = await readSync(syncPath(houseOrProject).syncFile);
  if (!saved) return undefined;
  const draft = await t.draft().catch((e): Pick<HaDraftInfo, 'instance'> => {
    if (e instanceof HaError && e.haCode === 'unknown_command') return {};         // older than its draft: the address is all there is
    throw new DraftError(`cannot ask which Home Assistant answers at ${t.url}: ${(e as Error).message}`, 1, { cause: e });
  });
  const other = otherThan(saved, { url: t.url, instance: draft.instance?.id });
  return other && { other, words: otherWords(other, { url: t.url, name: draft.instance?.name }) };
}

function counts(text: string | null) {
  let raw: any = null;
  try { raw = text === null ? null : parse(text); } catch { /* counted as empty */ }
  const floors = Array.isArray(raw?.floors) ? raw.floors : [];
  const len = (k: string) => floors.reduce((n: number, f: any) => n + (Array.isArray(f?.[k]) ? f[k].length : 0), 0);
  return { raw, n: { floors: floors.length, rooms: len('rooms'), items: len('furniture') } };
}

/** What replacing `from` with `to` changes: counts and changed element keys (the alternatives' element diff). */
export function draftDiff(from: string | null, to: string | null): DraftDiff {
  const a = counts(from), b = counts(to), ch = diffElements(a.raw, b.raw);
  const of = (op: string) => ch.filter((c) => c.op === op && !c.ids).map((c) => c.key);
  return { from: a.n, to: b.n, added: of('add'), changed: of('change'), removed: of('remove'), ids: ch.filter((c) => c.ids).map((c) => c.key) };
}

function isHouseText(text: string): boolean {
  try { const v = parse(text); return !!v && typeof v === 'object' && !Array.isArray(v); } catch { return false; }
}

export interface Ctx { status: DraftStatus;
  /** the house here as it is sent and compared: without its views' photos (#934), which stay on this computer */ local: Buffer;
  /** the house file, as read */ file: Buffer; draft: HaDraftInfo; target: HaTarget; haContext: HaContextInfo | 'unsupported' | null; /** the text of the last sync, when it is kept */ base: string | null; files: FilesLook }

/** site.context of a house text, when it names one. */
export function contextPathOf(text: string | null): string | null {
  try { const c = text === null ? null : parse(text)?.site?.context; return typeof c === 'string' && c.trim() ? c : null; } catch { return null; }
}

/** HA's neighbours' file; 'unsupported' when the integration is older than it. Asked only when a house names one. */
async function haContextOf(t: HaTarget): Promise<HaContextInfo | 'unsupported'> {
  try { return await t.context(); } catch (e) {
    if (e instanceof HaError && (e.haCode === 'unknown_command' || e.haCode === 'unknown_error')) return 'unsupported';
    throw new DraftError(`cannot read Home Assistant's neighbours file at ${t.url}: ${(e as Error).message}`, 1, { cause: e });
  }
}

async function contextStatus(house: string, path: string, ha: HaContextInfo | 'unsupported'): Promise<{ status: ContextStatus; bytes: Buffer | null }> {
  const haPart = ha === 'unsupported' ? { ha: 'unsupported' as const } : { haSource: ha.source };
  if (!safeRelativePath(path.replace(/^\.\//, ''))) return { status: { path, local: 'unsafe', ...(ha === 'unsupported' ? haPart : { ...haPart, ha: ha.text === null ? 'missing' : 'differs' }) } as ContextStatus, bytes: null };
  const file = join(dirname(house), path);
  const bytes = await readFile(file).catch((e) => { if (e.code === 'ENOENT') return null; throw new DraftError(`cannot read ${file}: ${e.message}`, 1); });
  const local = bytes ? 'present' as const : 'missing' as const;
  const haState = ha === 'unsupported' ? 'unsupported' as const : ha.text === null ? 'missing' as const : bytes && ha.sha256 === sha(bytes) ? 'same' as const : 'differs' as const;
  return { status: { path, file, local, ...haPart, ha: haState }, bytes };
}

async function writeAtomic(file: string, text: string) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}

/** Its own bytes when no view has a photo. */
export function withoutPhotos(file: Buffer): Buffer {
  const text = file.toString('utf8'), out = withoutViewPhotos(text);
  return out === text ? file : Buffer.from(out);
}

export async function look(houseOrProject: string, target?: HaTarget, expect?: Expected): Promise<Ctx> {
  const paths = syncPath(houseOrProject);
  let t = target;
  if (!t) {
    try { const x = parseTarget('ha'); if (!isHaTarget(x)) throw new Error('not Home Assistant'); t = x; } catch (e) { throw new DraftError((e as Error).message, 2); }
  }
  const file = await readHouse(paths.house), local = withoutPhotos(file);
  let saved = await readSync(paths.syncFile);
  let draft: HaDraftInfo;
  try { draft = await t.draft(); } catch (e) {
    if (e instanceof HaError && e.haCode === 'unknown_command') throw new DraftError(`the Home Studio integration at ${t.url} has no Studio draft (not set up, or older than its Studio)`, 1, { cause: e });
    throw new DraftError(`cannot read Home Assistant's draft at ${t.url}: ${(e as Error).message}`, 1, { cause: e });
  }
  const other = otherThan(saved, { url: t.url, instance: draft.instance?.id }), haName = draft.instance?.name;
  if (other) saved = null;
  const text = local.toString('utf8'), same = draft.text === text;
  if (expect && (expect.localHash !== sha(text) || expect.haRevision !== draft.revision)) {
    throw new DraftError(`${expect.localHash !== sha(text) ? 'the house here' : 'Home Assistant\'s draft'} changed since it was shown; nothing was changed. Look again`, 2, { code: 'changed' });
  }
  const ctxPath = contextPathOf(text) ?? contextPathOf(draft.text);
  const haContext = ctxPath ? await haContextOf(t) : null;
  const context = ctxPath && haContext ? (await contextStatus(paths.house, ctxPath, haContext)).status : undefined;
  const localChanged = !saved || sha(text) !== saved.hash;
  // by its text: a draft saved again as it was has another revision and is no change
  const haChanged = !saved || draft.text === null || sha(draft.text) !== saved.hash;
  const base = saved && await readBase(paths, saved);
  const files = await lookAtFiles(paths.house, text, draft, saved?.files, t).catch((e) => { throw e instanceof DraftError ? e : new DraftError(`cannot ask Home Assistant about the files of the house: ${(e as Error).message}`, 1, { cause: e }); });
  const changed = { same, here: localChanged, there: haChanged }, listed = compared(files, namesFor(files, changed)), fileCounts = countFiles(listed, files.supported);
  // the text and its files together: the same text with another picture is not in sync
  const by = sides(changed, fileCounts), side = by.here || by.there || !same ? by : { here: localChanged, there: haChanged };
  const state: DraftState = !saved ? 'never-synced' : side.here && side.there ? 'conflict' : side.here ? 'local-changed' : side.there ? 'ha-changed' : 'in-sync';
  return {
    local, file, draft, target: t, haContext, base, files,
    status: { ...paths, localHash: sha(text), url: t.url, state, source: draft.source, haRevision: draft.revision, lastSync: saved, localChanged, haChanged, same, canCombine: base !== null, ...(other ? { otherInstance: other.url, other } : {}), ...(haName ? { haName } : {}), ...(context ? { context } : {}), ...(listed.length ? { fileCounts, files: listed } : {}) },
  };
}

export async function draftStatus(houseOrProject: string, o: { target?: HaTarget } = {}): Promise<DraftStatus> {
  const c = await look(houseOrProject, o.target);
  await noteInstance(c.status.syncFile, c.status.lastSync, c.status.url, c.draft);
  return c.status;
}

/** What a person was shown (a status or a dry run) and said yes to: anything else is refused, with nothing changed. */
export interface Expected { localHash: string; haRevision: number }
type SyncOpts = { target?: HaTarget; force?: boolean;
  /** the person means this Home Assistant, though the last sync was with another, or it cannot be told (#817) */ thisInstance?: boolean; dryRun?: boolean; now?: Date; expect?: Expected; /** a pull that cannot keep a version first writes nothing */ needVersion?: boolean;
  /** pull: the files that are different here and that Home Assistant's replace: all, or these */ replaceFiles?: true | readonly string[] };

/** Why nothing goes to or comes from this Home Assistant before a person says that it is the one they mean. */
export const notThisOne = (c: Ctx, o: { thisInstance?: boolean }): string | undefined =>
  (c.status.other && !o.thisInstance ? `${otherWords(c.status.other, { url: c.status.url, name: c.status.haName })}. Nothing was changed. If this is the one that is meant, add --this-instance` : undefined);

export async function draftPull(houseOrProject: string, o: SyncOpts = {}): Promise<DraftResult> {
  const c = await look(houseOrProject, o.target, o.expect), stop = notThisOne(c, o);
  if (stop) return { ...c.status, action: 'pull', done: 'refused', refused: stop, warnings: [] };
  if (!o.dryRun) await noteInstance(c.status.syncFile, c.status.lastSync, c.status.url, c.draft);
  const r = await pullHouse(c, o);
  await pullContext(c, r, o);
  return r;
}

export async function draftPush(houseOrProject: string, o: SyncOpts = {}): Promise<DraftResult> {
  const c = await look(houseOrProject, o.target, o.expect), stop = notThisOne(c, o);
  if (stop) return { ...c.status, action: 'push', done: 'refused', refused: stop, warnings: [] };
  if (!o.dryRun) await noteInstance(c.status.syncFile, c.status.lastSync, c.status.url, c.draft);
  const r = await pushHouse(c, o);
  await pushContext(c, r, o);
  return r;
}

export const OLD_FILES = 'Home Assistant needs a newer Home Studio integration to keep the pictures and models of a house: they stay on this computer, and the house goes without them';
/** What both sides hold after a sync: `now` for the files that are the same, and what was known for the others, so that it
 *  still shows who changed them. */
export function filesAfter(c: Ctx, now: FileList): FileList {
  const out: FileList = {};
  for (const p of c.files.all) { const e = now[p] ?? c.files.base?.[p]; if (e) out[p] = e; }
  return out;
}
const sameList = (a: FileList = {}, b: FileList = {}) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((p) => a[p]!.sha256 === b[p]?.sha256); };
/** What is not as it should be about the files of the house that is sent or taken, in words. */
export function fileWarnings(files: readonly HouseFile[], supported: boolean): string[] {
  const out: string[] = [], names = (s: HouseFile['state']) => files.filter((f) => f.state === s).map((f) => f.path).join(', ');
  if (!files.length) return out;
  if (!supported) out.push(`${OLD_FILES}: ${files.map((f) => f.path).join(', ')}`);
  if (names('missing')) out.push(`the house names files that neither this folder nor Home Assistant has: ${names('missing')}`);
  if (names('not-allowed')) out.push(`not sent, because they are private, a link out of the house's folder or cannot be read: ${names('not-allowed')}`);
  if (supported && names('too-large')) out.push(`too large (at most 60 MB a file, 300 MB and 300 files in all), so they stay where they are: ${names('too-large')}`);
  return out;
}

const OLD_INTEGRATION = 'this Home Assistant\'s Home Studio integration is older than the neighbours file: the panel and the dashboards show no neighbouring buildings until it is updated';

/** After a pull: HA's neighbours' file beside the house when it is missing here, or replaces a different one when the
 *  house itself was taken from HA (or with --force). */
export async function pullContext(c: Ctx, r: Pick<DraftResult, 'done' | 'same' | 'house' | 'context' | 'warnings' | 'contextDone'>, o: SyncOpts): Promise<void> {
  if (r.done === 'refused' || !c.haContext) return;
  const taken = r.done === 'written' || (r.done === 'dry-run' && !r.same);
  const path = contextPathOf(taken ? c.draft.text : c.local.toString('utf8'));
  if (!path) { delete r.context; return; }
  if (c.haContext === 'unsupported') { r.warnings.push(OLD_INTEGRATION); return; }
  const ha = c.haContext, { status } = await contextStatus(r.house, path, ha);
  r.context = status;
  if (status.local === 'unsafe') { r.warnings.push(`site.context ${path} is not a path inside the house's folder; the neighbours file was not written`); return; }
  if (ha.text === null) { if (status.local === 'missing') r.warnings.push(`site.context names ${path}, but neither this folder nor Home Assistant has it`); return; }
  if (status.ha === 'same') return;
  if (status.local === 'present' && !taken && !o.force) {
    r.warnings.push(`${path} differs from Home Assistant's neighbours file; kept yours (push sends it, pull --force takes HA's)`);
    return;
  }
  if (o.dryRun) { r.contextDone = 'would-restore'; return; }
  await writeAtomic(status.file!, ha.text).catch((e) => { throw new DraftError(`cannot write ${status.file}: ${e.message}`, 1); });
  r.contextDone = 'restored';
  r.context = { ...status, local: 'present', ha: 'same' };
}

/** After a push (not a refused one): the local neighbours' file to HA when HA lacks it or has another. */
async function pushContext(c: Ctx, r: DraftResult, o: SyncOpts): Promise<void> {
  if (r.done === 'refused' || !c.haContext || !r.context) return;
  if (c.haContext === 'unsupported') { r.warnings.push(OLD_INTEGRATION); return; }
  const path = contextPathOf(c.local.toString('utf8'));
  if (!path) return;
  const { status, bytes } = await contextStatus(r.house, path, c.haContext);
  r.context = status;
  if (status.local === 'unsafe') { r.warnings.push(`site.context ${path} is not a path inside the house's folder; the neighbours file was not sent`); return; }
  if (status.local === 'missing') {
    r.warnings.push(`site.context names ${path}, but it is not beside the house${status.ha === 'missing' ? '' : '; Home Assistant keeps its own (pull brings it back)'}`);
    return;
  }
  if (status.ha === 'same') return;
  if (o.dryRun) { r.contextDone = 'would-send'; return; }
  try { await c.target.saveContext(bytes!.toString('utf8')); } catch (e) {
    if (e instanceof HaError && (e.haCode === 'invalid' || e.haCode === 'too_large')) { r.warnings.push(`Home Assistant refused ${path}: ${e.message}`); return; }
    throw new DraftError(`cannot save the neighbours file to Home Assistant at ${c.target.url}: ${(e as Error).message}`, 1, { cause: e });
  }
  r.contextDone = 'sent';
  r.context = { ...status, ha: 'same', haSource: 'draft' };
}

/** The confirmed measurements that taking `to` changes, in words: a pull is a choice for the whole house, but not a silent one. */
function confirmedChanged(from: string, to: string): string[] {
  try {
    const r = certaintyCheck(parse(from), parse(to));
    return [...r.violations.map((v) => `confirmed here, different in Home Assistant: ${v.id} ${v.quantity} ${v.why === 'changed' ? `${v.from} → ${v.to}` : 'is no longer confirmed'}`),
      ...r.deleted.filter((d) => d.confirmed.length).map((d) => `not in Home Assistant's house: ${d.id}, with confirmed ${d.confirmed.join(', ')}`)];
  } catch { return []; }
}

/** Without a last sync that counts here: never claimed when a new address leaves it unknown (#817). */
export const neverWith = (s: DraftStatus): string => (s.other?.match === 'unknown' ? 'it is not known if this project was synced with this Home Assistant before' : 'this project was never synced with this Home Assistant');

async function pullHouse(c: Ctx, o: SyncOpts): Promise<DraftResult> {
  const { status, local, draft } = c;
  const at = (o.now ?? new Date()).toISOString(), text = local.toString('utf8');
  const r: DraftResult = { ...status, action: 'pull', done: 'nothing', warnings: [] };
  if (draft.text === null) return { ...r, done: 'refused', refused: 'Home Assistant has no draft and no published house to take' };
  if (!status.same) {
    r.diff = draftDiff(text, draft.text);
    if (status.localChanged && !o.force) {
      const why = !status.lastSync ? `${neverWith(status)} and its house differs from HA's`
        : 'the local house changed since the last sync';
      return { ...r, done: 'refused', refused: `${why}${status.state === 'conflict' && status.haChanged && status.canCombine ? ', and so did HA\'s draft; merge combines both' : ''}; pull --force replaces it with HA's ${draft.source === 'draft' ? 'draft' : 'published house'} (a snapshot is made first), or push it instead` };
    }
    if (!isHouseText(draft.text)) return { ...r, done: 'refused', refused: 'Home Assistant\'s draft is not a house (not a YAML mapping); nothing was written' };
    r.warnings.push(...confirmedChanged(text, draft.text));
  }
  // the files of the house that will stand here
  const files = compared(c.files, c.files.theirs), done: FilesDone = { sent: [], fetched: [], replaced: [] };
  if (files.length) { r.files = files; r.fileCounts = countFiles(files, c.files.supported); }
  r.warnings.push(...fileWarnings(files, c.files.supported));
  if (c.files.supported) for (const f of files) {
    const wanted = f.state === 'differs' && (o.replaceFiles === true || o.replaceFiles?.includes(f.path));
    if (f.state !== 'not-here' && f.state !== 'differs') continue;
    if (f.state === 'differs' && !wanted) { if (f.side !== 'here') r.warnings.push(`${f.path} is another file in Home Assistant; yours is kept (pull --replace-files takes theirs, and keeps yours in History)`); continue; }
    const why = mayNotWrite(r.house, f.path);
    if (why) r.warnings.push(`${f.path} is not fetched: ${why}`); else (wanted ? done.replaced : done.fetched).push(f.path);
  }
  const moved = done.fetched.length + done.replaced.length > 0;
  if (moved) r.filesDone = done;
  const inSync = !status.localChanged && !status.haChanged, now: FileList = {};
  for (const f of files) if (f.state === 'same' || done.fetched.includes(f.path) || done.replaced.includes(f.path)) now[f.path] = c.files.there[f.path]!;
  const after = c.files.supported ? filesAfter(c, now) : c.files.base ?? {};
  if (o.dryRun) return { ...r, done: !status.same || moved || !inSync ? 'dry-run' : 'nothing' };
  let snapshot: string | undefined;
  const keep = (old: Map<string, Uint8Array>) => {
    if (status.same && !old.size) return;                       // files that are only added take nothing away
    const snap = autoSnapshot(status.house, 'before-ha-pull', { minutes: 0, files: old });
    if ((o.needVersion || old.size) && !snap.entry) throw new DraftError(`no version could be kept first (${snap.error ?? snap.skipped}); nothing was written`, 1, { code: 'version' });
    if (snap.error) r.warnings.push(`snapshot before pull failed: ${snap.error}`);
    snapshot = snap.entry?.id;
  };
  await bringFiles(r.house, c.target, c.files, [...done.fetched, ...done.replaced], done.replaced, keep, async () => { if (!status.same) await writeHouse(status.house, c.file, draft.text!); });
  if (!inSync || !status.canCombine || elsewhere(status) || !sameList(after, c.files.base)) r.warnings.push(...await writeSync(status, { ...syncedWith(c), revision: draft.revision, at, files: after }, draft.text));
  if (!status.same) return { ...r, done: 'written', revision: draft.revision, ...(snapshot ? { snapshot } : {}) };
  return { ...r, done: inSync && !moved ? 'nothing' : 'recorded', ...(snapshot ? { snapshot } : {}) };
}
/** The same Home Assistant under another address than at the last sync. */
const elsewhere = (s: DraftStatus) => !!s.lastSync && s.lastSync.url !== s.url;
/** The house file, written over the text that was read and nothing else. The photos of the views it had stay (#934). */
export async function writeHouse(house: string, was: Buffer, text: string): Promise<void> {
  try { await commitHouse(house, was, withViewPhotos(text, was.toString('utf8'))); } catch (e) {
    if (e instanceof CommitConflict) throw new DraftError(`not written: ${e.message}`, 2, { code: 'changed' });
    throw new DraftError(`cannot write ${house}: ${(e as Error).message}`, 1);
  }
}

async function pushHouse(c: Ctx, o: SyncOpts): Promise<DraftResult> {
  const { status, local, draft, target } = c;
  const at = (o.now ?? new Date()).toISOString(), text = local.toString('utf8');
  const r: DraftResult = { ...status, action: 'push', done: 'nothing', warnings: [] };
  const files = compared(c.files, c.files.mine), { list, sent } = c.files.supported ? listToSend(c.files, files) : { list: undefined, sent: [] as string[] };
  if (files.length) { r.files = files; r.fileCounts = countFiles(files, c.files.supported); }
  if (!status.same) {
    if (!isHouseText(text)) return { ...r, done: 'refused', refused: 'the local house is not a YAML mapping; nothing was sent' };
    r.diff = draftDiff(draft.text, text);
  }
  // never synced: only HA's own saved draft can be lost; a published house or nothing is not a draft to keep
  const never = !status.lastSync, keeps = never ? draft.source === 'draft' : true;
  if (!o.force && !status.same && draft.text !== null && keeps && (never || status.haChanged)) {
    const why = never ? `${neverWith(status)} and HA has a saved draft that differs`
      : `HA's draft changed since the last sync (revision ${status.lastSync!.revision} -> ${draft.revision})`;
    return { ...r, done: 'refused', refused: `${why}; ${status.localChanged && status.haChanged && !never && status.canCombine ? 'merge combines both' : 'pull it first'}, or push --force to save over it` };
  }
  const lost = c.files.supported && keeps ? files.filter((f) => f.state === 'differs' && f.side !== 'here').map((f) => f.path) : [];
  if (!o.force && lost.length) return { ...r, done: 'refused', refused: `Home Assistant has another ${lost.join(', ')}, not changed here since the last sync or not known to be; merge chooses for each, pull --replace-files takes them, or push --force to send yours` };
  r.warnings.push(...fileWarnings(files, c.files.supported));
  if (sent.length) r.filesDone = { sent, fetched: [], replaced: [] };
  const inSync = !status.localChanged && !status.haChanged;
  if (o.dryRun) return { ...r, done: !status.same || sent.length || !inSync ? 'dry-run' : 'nothing' };
  const now: FileList = {};
  for (const f of files) if (f.state === 'same' || sent.includes(f.path)) now[f.path] = c.files.here[f.path] as FileEntry;
  const after = list ? filesAfter(c, now) : c.files.base ?? {};
  const record = async (revision: number) => { r.warnings.push(...await writeSync(status, { ...syncedWith(c), sent: true, revision, at, files: after }, text)); };
  if (status.same && !sent.length) {
    if (!inSync || !status.canCombine || elsewhere(status) || !sameList(after, c.files.base)) await record(draft.revision);
    return { ...r, done: inSync ? 'nothing' : 'recorded' };
  }
  if (list) await upload(r.house, target, list, sent);
  // over the draft that was read and compared just now: one saved since then is refused by Home Assistant
  let saved;
  try { saved = await target.saveDraft(text, draft.revision, list); } catch (e) {
    if (e instanceof HaError && e.haCode === 'stale') return { ...r, filesDone: undefined, done: 'refused', stale: true, refused: `HA's draft was saved elsewhere meanwhile (${e.message}); run status again` };
    throw new DraftError(`cannot save Home Assistant's draft at ${target.url}: ${(e as Error).message}`, 1, { cause: e });
  }
  await record(saved.revision);
  return { ...r, done: 'saved', revision: saved.revision };
}

const STATE_TEXT: Record<DraftState, string> = {
  'in-sync': 'in sync', 'local-changed': 'local house changed since the last sync (push to save it as HA\'s draft)',
  'ha-changed': 'HA\'s draft changed since the last sync (pull to take it)', conflict: 'both changed since the last sync: a conflict',
  'never-synced': 'never synced with this Home Assistant',
};
const SOURCE_TEXT = { draft: 'a saved draft', published: 'no saved draft; the published house', none: 'nothing (no draft, nothing published)' };

function diffText(d: DraftDiff): string[] {
  const n = (x: DraftDiff['from']) => `${x.floors} floors, ${x.rooms} rooms, ${x.items} items`;
  const L = [`  ${n(d.from)} -> ${n(d.to)}`];
  const list = (label: string, keys: string[]) => keys.length && L.push(`  ${label} ${keys.length}: ${keys.slice(0, 12).join(', ')}${keys.length > 12 ? ', ...' : ''}`);
  list('added', d.added); list('changed', d.changed); list('removed', d.removed);
  if (d.ids.length) L.push(`  ${d.ids.length} thing${d.ids.length === 1 ? '' : 's'} only got an id`);
  return L;
}

export function contextText(c: ContextStatus): string {
  if (c.ha === 'unsupported') return 'Home Assistant\'s integration is too old to keep it (no neighbours in the panel or on the dashboards)';
  if (c.local === 'unsafe') return 'not a path inside the house\'s folder; never sent';
  if (c.local === 'missing') return c.ha === 'missing' ? 'missing here and in Home Assistant' : 'not beside the house; Home Assistant has one (pull brings it back)';
  if (c.ha === 'missing') return 'Home Assistant lacks it (push sends it): the panel and the dashboards show no neighbours';
  return c.ha === 'same' ? 'the same in Home Assistant' : 'differs from Home Assistant\'s (push sends yours, pull --force takes HA\'s)';
}

export function statusText(s: DraftStatus): string {
  const L = [`${s.house} <-> ${s.url}: ${s.other?.match === 'unknown' ? 'not known if this is the Home Assistant of the last sync' : STATE_TEXT[s.state]}${s.state === 'never-synced' && s.same ? ' (the texts are the same)' : ''}`];
  if (s.state === 'conflict' && s.same) L[0] = `${s.house} <-> ${s.url}: both changed since the last sync, to the same house (push or pull records it)`;
  else if (s.state === 'conflict') L[0] += s.canCombine ? ' (merge combines them)' : ' (the text of the last sync is not kept: pull --force or push --force, one side is replaced)';
  if (s.other) L.push(`  ${otherWords(s.other, { url: s.url, name: s.haName })}; pull, push and merge need --this-instance`);
  if (elsewhere(s)) L.push(`  the same Home Assistant as at the last sync, then at ${s.lastSync!.url}`);
  if (s.state === 'conflict' && s.same && s.fileCounts && unsettled(s)) L[0] = `${s.house} <-> ${s.url}: the texts are the same, but not the files (merge combines them)`;
  L.push(`  HA holds ${SOURCE_TEXT[s.source]}, revision ${s.haRevision}${s.lastSync ? `; last sync revision ${s.lastSync.revision} at ${s.lastSync.at}` : ''}`);
  if (s.context) L.push(`  neighbours file ${s.context.path}: ${contextText(s.context)}`);
  if (s.files && s.fileCounts) L.push(...filesText(s.files, s.fileCounts));
  return L.join('\n');
}
const unsettled = (s: DraftStatus) => { const c = s.fileCounts; return !!c?.supported && c.notThere + c.notHere + c.changedHere + c.changedThere + c.ask > 0; };

const FILE_TEXT: Record<HouseFile['state'], string> = {
  same: 'the same', 'not-there': 'Home Assistant lacks it (push sends it)', 'not-here': 'missing here (pull fetches it)', differs: 'different',
  missing: 'missing here and in Home Assistant', 'too-large': 'too large to send', 'not-allowed': 'private, a link out of the folder or not readable; never sent',
};
const SIDE_TEXT = { here: 'changed here (push sends it)', there: 'changed in Home Assistant (pull --replace-files takes it)', both: 'different, changed on both sides (merge asks)' };
/** One line for the files that are the same, and one for each that is not. */
export function filesText(files: readonly HouseFile[], c: FileCounts): string[] {
  if (!c.supported) return [`  files: ${c.total} beside the house. ${OLD_FILES}`];
  const L = [`  files: ${c.total === c.same ? `${c.total}, the same in Home Assistant` : `${c.same} of ${c.total} the same in Home Assistant`}`];
  for (const f of files) if (f.state !== 'same') L.push(`    ${f.path}${f.here ?? f.there ? ` (${sizeWords((f.here ?? f.there)!)})` : ''}: ${f.state === 'differs' && f.side ? SIDE_TEXT[f.side] : f.state === 'differs' ? 'different; not known who changed it (merge asks)' : FILE_TEXT[f.state]}`);
  return L;
}
export function filesDoneText(d: FilesDone | undefined, files: readonly HouseFile[] | undefined, would: boolean): string[] {
  const at = new Map(files?.map((f) => [f.path, f])), line = (paths: string[], what: string, side: 'here' | 'there') => (paths.length ? [`  ${would ? 'would be ' : ''}${what}: ${paths.map((p) => `${p} (${sizeWords(at.get(p)?.[side] ?? 0)})`).join(', ')}`] : []);
  return d ? [...line(d.sent, 'sent to Home Assistant', 'here'), ...line(d.fetched, 'fetched from Home Assistant', 'there'), ...line(d.replaced, `replaced by Home Assistant's${would ? '' : ', yours is in History'}`, 'there')] : [];
}

export function resultText(r: DraftResult): string {
  const L: string[] = [];
  const what = r.action === 'pull' ? 'pull' : 'push';
  if (r.done === 'refused') L.push(`${what} refused: ${r.refused}`);
  else if (r.done === 'nothing') L.push(`${what}: nothing to do, in sync (revision ${r.haRevision})`);
  else if (r.done === 'recorded') L.push(`${what}: the texts are the same; recorded as in sync at revision ${r.haRevision}`);
  else if (r.done === 'dry-run') L.push(`${what} --dry-run: would ${r.same ? r.filesDone ? 'bring the files in step (the texts are the same)' : 'record the sync (the texts are the same)' : r.action === 'pull' ? `write HA's revision ${r.haRevision} into ${r.house}` : `save ${r.house} as HA's draft over revision ${r.haRevision}`}; nothing changed`);
  else if (r.done === 'written') L.push(`pulled HA's draft revision ${r.revision} into ${r.house}${r.snapshot ? ` (snapshot ${r.snapshot} before)` : ''}`);
  else L.push(`pushed ${r.house} as HA's draft, now revision ${r.revision}`);
  if (r.diff && r.done !== 'nothing') L.push(...diffText(r.diff));
  if (r.done !== 'refused' && elsewhere(r)) L.push(`  the same Home Assistant as at the last sync, then at ${r.lastSync!.url}`);
  if (r.contextDone) L.push(`  neighbours file ${r.context!.path}: ${{ sent: 'sent to Home Assistant', restored: 'written from Home Assistant', 'would-send': 'would be sent to Home Assistant', 'would-restore': 'would be written from Home Assistant' }[r.contextDone]}`);
  L.push(...filesDoneText(r.filesDone, r.files, r.done === 'dry-run'));
  if (r.action === 'push' && r.done !== 'refused' && (r.done !== 'nothing' || r.contextDone === 'sent')) L.push('  not published: the dashboard keeps the published house until you publish');
  for (const w of r.warnings) L.push(`warning: ${w}`);
  return L.join('\n');
}

export async function runHaDraft(argv: string[], o: { target?: HaTarget; log?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const log = o.log ?? console.log, err = o.err ?? console.error;
  if (argv.includes('--help') || argv.includes('-h')) { log(haDraftHelp); return 0; }
  if (argv.filter((a) => !a.startsWith('--'))[1] === 'merge') return (await import('./ha-merge.ts')).runHaMerge(argv, o);
  if (argv.filter((a) => !a.startsWith('--'))[1] === 'changes') return (await import('./ha-changes.ts')).runHaChanges(argv, o);   // #815
  const flags = new Set(argv.filter((a) => a.startsWith('--'))), pos = argv.filter((a) => !a.startsWith('--'));
  const bad = [...flags].find((f) => !['--force', '--this-instance', '--dry-run', '--json', ...(pos[1] === 'pull' ? ['--replace-files'] : [])].includes(f));
  if (bad || pos.length !== 2 || !['status', 'pull', 'push'].includes(pos[1])) { err(bad ? `ha draft: unknown option ${bad}\n${haDraftHelp}` : haDraftHelp); return 2; }
  const [house, cmd] = pos, json = flags.has('--json');
  if (cmd === 'status' && (flags.has('--force') || flags.has('--this-instance') || flags.has('--dry-run'))) { err('ha draft status takes only --json'); return 2; }
  try {
    if (cmd === 'status') {
      const s = await draftStatus(house, o);
      log(json ? JSON.stringify(s, null, 2) : statusText(s));
      return s.state === 'conflict' && (!s.same || unsettled(s)) ? 2 : 0;
    }
    const r = await (cmd === 'pull' ? draftPull : draftPush)(house, { ...o, force: flags.has('--force'), thisInstance: flags.has('--this-instance'), dryRun: flags.has('--dry-run'), ...(flags.has('--replace-files') ? { replaceFiles: true as const } : {}) });
    if (json) log(JSON.stringify(r, null, 2));
    else (r.done === 'refused' ? err : log)(resultText(r));
    return r.done === 'refused' ? 2 : 0;
  } catch (e) {
    err(`ha draft ${cmd}: ${(e as Error).message}`);
    return e instanceof DraftError ? e.status : 1;
  }
}
