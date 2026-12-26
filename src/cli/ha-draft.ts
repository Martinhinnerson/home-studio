// home-studio ha draft <project|house.yaml> status|pull|push [--force] [--dry-run] [--json]   (K11 slice 1, #288)
// Keeps a desktop project and Home Assistant's Studio draft (the integration's home_studio/studio/draft and save) in
// step. The last sync is kept beside the house (private/ha-draft.json, or <house>.ha-draft.json for a loose house):
// the HA address, the draft revision and the hash of the text at that moment; never the token, never packed. A pull
// writes through commitHouse after an automatic snapshot; a push saves over the last-synced revision, so a draft saved
// elsewhere meanwhile is refused. Nothing here publishes: the dashboard keeps its published build.
// The neighbours' file that site.context names (#761) travels too: push sends it when HA's differs or is missing
// (the integration keeps it under its own fixed name, admins only), pull brings HA's back when it is missing here (or
// with the house it came with), status says when HA lacks it. A path outside the house's folder is never sent.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { diffElements } from '../core/alternatives.ts';
import { HaError } from '../ha/client.ts';
import { openProject, ProjectError } from '../io/project.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import { HaTarget, isHaTarget, parseTarget, type HaContextInfo, type HaDraftInfo } from '../io/publish-target.ts';
import { autoSnapshot } from '../io/snapshots.ts';
import { commitHouse, CommitConflict } from './commit.ts';

export const haDraftHelp = `usage: home-studio ha draft <project|house.yaml> status|pull|push [--force] [--dry-run] [--json]
Keeps the project and Home Assistant's Home Studio draft (the house its sidebar panel edits) in step, over the Home
Assistant saved in the editor's settings (or HA_URL and HA_TOKEN).
  status  in sync, local changed, HA changed, both changed (a conflict) or never synced; and what HA holds (its saved
          draft, the published house, or nothing)
  pull    writes HA's draft into the project (a snapshot is made first). Refused when the local house changed since
          the last sync, unless --force; prints what it changes (floors, rooms, items, changed elements)
  push    saves the local house as HA's draft over the last-synced revision. Refused when HA's draft changed since,
          unless --force. It never publishes: the dashboard keeps showing the published house until you publish
The neighbours' file that the house's site.context names goes with it: push sends it when Home Assistant lacks it or
has another, pull writes Home Assistant's beside the house when it is missing here (or replaces it when the house is
pulled, or with --force), status says which. Home Assistant keeps it for administrators only; a site.context path
outside the house's folder is never sent.
--dry-run says what pull or push would do and changes nothing. The last sync is kept in private/ha-draft.json (a
loose house: <house>.ha-draft.json): the HA address and revision, never the token; pack leaves it out.
Exit 0 done or nothing to do, 1 cannot read or reach, 2 refused (a conflict, a stale revision, bad input).`;

export interface DraftSync { url: string; revision: number; hash: string; at: string }
export type DraftState = 'in-sync' | 'local-changed' | 'ha-changed' | 'conflict' | 'never-synced';
export interface DraftDiff {
  from: { floors: number; rooms: number; items: number }; to: { floors: number; rooms: number; items: number };
  added: string[]; changed: string[]; removed: string[];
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
  house: string; syncFile: string; url: string; state: DraftState;
  source: HaDraftInfo['source']; haRevision: number; lastSync: DraftSync | null;
  localChanged: boolean; haChanged: boolean; same: boolean;
  /** the sync file names another Home Assistant: treated as never synced with this one */
  otherInstance?: string;
  /** when the house names a neighbours' file (site.context) */
  context?: ContextStatus;
}
export interface DraftResult extends DraftStatus {
  action: 'pull' | 'push'; done: 'written' | 'saved' | 'recorded' | 'nothing' | 'dry-run' | 'refused';
  refused?: string; diff?: DraftDiff; revision?: number; snapshot?: string; warnings: string[];
  /** what happened to the neighbours' file: sent to HA, restored from HA, or what a dry run would do */
  contextDone?: 'sent' | 'restored' | 'would-send' | 'would-restore';
}

export class DraftError extends Error { constructor(message: string, readonly status: 1 | 2) { super(message); } }

const sha = (t: string | Uint8Array) => createHash('sha256').update(t).digest('hex');

export function syncPath(houseOrProject: string): { house: string; syncFile: string } {
  const p = openProject(resolve(houseOrProject));
  return { house: resolve(p.housePath), syncFile: resolve(p.paths.haDraft) };
}

export async function readSync(file: string): Promise<DraftSync | null> {
  let v: any;
  try { v = JSON.parse(await readFile(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new DraftError(`cannot read ${file}: ${(e as Error).message}`, 1);
  }
  if (typeof v?.url !== 'string' || !Number.isInteger(v?.revision) || typeof v?.hash !== 'string') throw new DraftError(`${file} is not a Home Studio draft sync file; remove it to start over`, 2);
  return { url: v.url, revision: v.revision, hash: v.hash, at: String(v.at ?? '') };
}

/** Only these four fields are ever written: the token is not among them. */
async function writeSync(file: string, s: DraftSync) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify({ url: s.url, revision: s.revision, hash: s.hash, at: s.at }, null, 2) + '\n', { mode: 0o600 });
  await rename(tmp, file);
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
  const of = (op: string) => ch.filter((c) => c.op === op).map((c) => c.key);
  return { from: a.n, to: b.n, added: of('add'), changed: of('change'), removed: of('remove') };
}

function isHouseText(text: string): boolean {
  try { const v = parse(text); return !!v && typeof v === 'object' && !Array.isArray(v); } catch { return false; }
}

interface Ctx { status: DraftStatus; local: Buffer; draft: HaDraftInfo; target: HaTarget; haContext: HaContextInfo | 'unsupported' | null }

/** site.context of a house text, when it names one. */
export function contextPathOf(text: string | null): string | null {
  try { const c = text === null ? null : parse(text)?.site?.context; return typeof c === 'string' && c.trim() ? c : null; } catch { return null; }
}

/** HA's neighbours' file; 'unsupported' when the integration is older than it. Asked only when a house names one. */
async function haContextOf(t: HaTarget): Promise<HaContextInfo | 'unsupported'> {
  try { return await t.context(); } catch (e) {
    if (e instanceof HaError && (e.haCode === 'unknown_command' || e.haCode === 'unknown_error')) return 'unsupported';
    throw new DraftError(`cannot read Home Assistant's neighbours file at ${t.url}: ${(e as Error).message}`, 1);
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

async function look(houseOrProject: string, target?: HaTarget): Promise<Ctx> {
  let paths;
  try { paths = syncPath(houseOrProject); } catch (e) { throw new DraftError(e instanceof ProjectError ? e.message : `cannot open ${houseOrProject}: ${(e as Error).message}`, 2); }
  let t = target;
  if (!t) {
    try { const x = parseTarget('ha'); if (!isHaTarget(x)) throw new Error('not Home Assistant'); t = x; } catch (e) { throw new DraftError((e as Error).message, 2); }
  }
  const local = await readFile(paths.house).catch((e) => { throw new DraftError(`cannot read ${paths.house}: ${e.message}`, 1); });
  let saved = await readSync(paths.syncFile), otherInstance: string | undefined;
  if (saved && saved.url !== t.url) { otherInstance = saved.url; saved = null; }
  let draft: HaDraftInfo;
  try { draft = await t.draft(); } catch (e) {
    if (e instanceof HaError && e.haCode === 'unknown_command') throw new DraftError(`the Home Studio integration at ${t.url} has no Studio draft (not set up, or older than its Studio)`, 1);
    throw new DraftError(`cannot read Home Assistant's draft at ${t.url}: ${(e as Error).message}`, 1);
  }
  const text = local.toString('utf8'), same = draft.text === text;
  const ctxPath = contextPathOf(text) ?? contextPathOf(draft.text);
  const haContext = ctxPath ? await haContextOf(t) : null;
  const context = ctxPath && haContext ? (await contextStatus(paths.house, ctxPath, haContext)).status : undefined;
  const localChanged = !saved || sha(text) !== saved.hash;
  const haChanged = !saved || draft.revision !== saved.revision;
  const state: DraftState = !saved ? 'never-synced' : localChanged && haChanged ? 'conflict' : localChanged ? 'local-changed' : haChanged ? 'ha-changed' : 'in-sync';
  return {
    local, draft, target: t, haContext,
    status: { house: paths.house, syncFile: paths.syncFile, url: t.url, state, source: draft.source, haRevision: draft.revision, lastSync: saved, localChanged, haChanged, same, ...(otherInstance ? { otherInstance } : {}), ...(context ? { context } : {}) },
  };
}

export async function draftStatus(houseOrProject: string, o: { target?: HaTarget } = {}): Promise<DraftStatus> {
  return (await look(houseOrProject, o.target)).status;
}

type SyncOpts = { target?: HaTarget; force?: boolean; dryRun?: boolean; now?: Date };

export async function draftPull(houseOrProject: string, o: SyncOpts = {}): Promise<DraftResult> {
  const c = await look(houseOrProject, o.target);
  const r = await pullHouse(c, o);
  await pullContext(c, r, o);
  return r;
}

export async function draftPush(houseOrProject: string, o: SyncOpts = {}): Promise<DraftResult> {
  const c = await look(houseOrProject, o.target);
  const r = await pushHouse(c, o);
  await pushContext(c, r, o);
  return r;
}

const OLD_INTEGRATION = 'this Home Assistant\'s Home Studio integration is older than the neighbours file: the panel and the dashboards show no neighbouring buildings until it is updated';

/** After a pull: HA's neighbours' file beside the house when it is missing here, or replaces a different one when the
 *  house itself was taken from HA (or with --force). */
async function pullContext(c: Ctx, r: DraftResult, o: SyncOpts): Promise<void> {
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
    throw new DraftError(`cannot save the neighbours file to Home Assistant at ${c.target.url}: ${(e as Error).message}`, 1);
  }
  r.contextDone = 'sent';
  r.context = { ...status, ha: 'same', haSource: 'draft' };
}

async function pullHouse(c: Ctx, o: SyncOpts): Promise<DraftResult> {
  const { status, local, draft } = c;
  const at = (o.now ?? new Date()).toISOString(), text = local.toString('utf8');
  const r: DraftResult = { ...status, action: 'pull', done: 'nothing', warnings: [] };
  if (draft.text === null) return { ...r, done: 'refused', refused: 'Home Assistant has no draft and no published house to take' };
  const record = () => writeSync(status.syncFile, { url: status.url, revision: draft.revision, hash: sha(draft.text!), at });
  if (status.same) {
    if (status.state === 'in-sync') return r;
    if (!o.dryRun) await record();
    return { ...r, done: o.dryRun ? 'dry-run' : 'recorded' };
  }
  r.diff = draftDiff(text, draft.text);
  if (status.localChanged && !o.force) {
    const why = status.state === 'never-synced' ? 'this project was never synced with this Home Assistant and its house differs from HA\'s'
      : 'the local house changed since the last sync';
    return { ...r, done: 'refused', refused: `${why}; pull --force replaces it with HA's ${draft.source === 'draft' ? 'draft' : 'published house'} (a snapshot is made first), or push it instead` };
  }
  if (!isHouseText(draft.text)) return { ...r, done: 'refused', refused: 'Home Assistant\'s draft is not a house (not a YAML mapping); nothing was written' };
  if (o.dryRun) return { ...r, done: 'dry-run' };
  const snap = autoSnapshot(status.house, 'before-ha-pull', { minutes: 0 });
  if (snap.error) r.warnings.push(`snapshot before pull failed: ${snap.error}`);
  try { await commitHouse(status.house, local, draft.text); } catch (e) {
    if (e instanceof CommitConflict) throw new DraftError(`not written: ${e.message}`, 2);
    throw new DraftError(`cannot write ${status.house}: ${(e as Error).message}`, 1);
  }
  await record();
  return { ...r, done: 'written', revision: draft.revision, ...(snap.entry ? { snapshot: snap.entry.id } : {}) };
}

async function pushHouse(c: Ctx, o: SyncOpts): Promise<DraftResult> {
  const { status, local, draft, target } = c;
  const at = (o.now ?? new Date()).toISOString(), text = local.toString('utf8');
  const r: DraftResult = { ...status, action: 'push', done: 'nothing', warnings: [] };
  if (status.same) {
    if (status.state === 'in-sync') return r;
    if (!o.dryRun) await writeSync(status.syncFile, { url: status.url, revision: draft.revision, hash: sha(text), at });
    return { ...r, done: o.dryRun ? 'dry-run' : 'recorded' };
  }
  if (!isHouseText(text)) return { ...r, done: 'refused', refused: 'the local house is not a YAML mapping; nothing was sent' };
  r.diff = draftDiff(draft.text, text);
  // never synced: only HA's own saved draft can be lost; a published house or nothing is not a draft to keep
  const haAtRisk = status.state === 'never-synced' ? draft.source === 'draft' : status.haChanged;
  if (haAtRisk && !o.force) {
    const why = status.state === 'never-synced' ? 'this project was never synced with this Home Assistant and HA has a saved draft that differs'
      : `HA's draft changed since the last sync (revision ${status.lastSync!.revision} -> ${draft.revision})`;
    return { ...r, done: 'refused', refused: `${why}; pull it first, or push --force to save over it` };
  }
  if (o.dryRun) return { ...r, done: 'dry-run' };
  const expected = o.force || !status.lastSync ? draft.revision : status.lastSync.revision;
  let saved;
  try { saved = await target.saveDraft(text, expected); } catch (e) {
    if (e instanceof HaError && e.haCode === 'stale') return { ...r, done: 'refused', refused: `HA's draft was saved elsewhere meanwhile (${e.message}); run status again` };
    throw new DraftError(`cannot save Home Assistant's draft at ${target.url}: ${(e as Error).message}`, 1);
  }
  await writeSync(status.syncFile, { url: status.url, revision: saved.revision, hash: sha(text), at });
  return { ...r, done: 'saved', revision: saved.revision };
}

const STATE_TEXT: Record<DraftState, string> = {
  'in-sync': 'in sync', 'local-changed': 'local house changed since the last sync (push to save it as HA\'s draft)',
  'ha-changed': 'HA\'s draft changed since the last sync (pull to take it)', conflict: 'both changed since the last sync: a conflict (pull --force or push --force; one side is replaced)',
  'never-synced': 'never synced with this Home Assistant',
};
const SOURCE_TEXT = { draft: 'a saved draft', published: 'no saved draft; the published house', none: 'nothing (no draft, nothing published)' };

function diffText(d: DraftDiff): string[] {
  const n = (x: DraftDiff['from']) => `${x.floors} floors, ${x.rooms} rooms, ${x.items} items`;
  const L = [`  ${n(d.from)} -> ${n(d.to)}`];
  const list = (label: string, keys: string[]) => keys.length && L.push(`  ${label} ${keys.length}: ${keys.slice(0, 12).join(', ')}${keys.length > 12 ? ', ...' : ''}`);
  list('added', d.added); list('changed', d.changed); list('removed', d.removed);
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
  const L = [`${s.house} <-> ${s.url}: ${STATE_TEXT[s.state]}${s.state === 'never-synced' && s.same ? ' (the texts are the same)' : ''}`];
  if (s.otherInstance) L.push(`  the last sync was with another Home Assistant (${s.otherInstance})`);
  L.push(`  HA holds ${SOURCE_TEXT[s.source]}, revision ${s.haRevision}${s.lastSync ? `; last sync revision ${s.lastSync.revision} at ${s.lastSync.at}` : ''}`);
  if (s.context) L.push(`  neighbours file ${s.context.path}: ${contextText(s.context)}`);
  return L.join('\n');
}

export function resultText(r: DraftResult): string {
  const L: string[] = [];
  const what = r.action === 'pull' ? 'pull' : 'push';
  if (r.done === 'refused') L.push(`${what} refused: ${r.refused}`);
  else if (r.done === 'nothing') L.push(`${what}: nothing to do, in sync (revision ${r.haRevision})`);
  else if (r.done === 'recorded') L.push(`${what}: the texts are the same; recorded as in sync at revision ${r.haRevision}`);
  else if (r.done === 'dry-run') L.push(`${what} --dry-run: would ${r.same ? 'record the sync (the texts are the same)' : r.action === 'pull' ? `write HA's revision ${r.haRevision} into ${r.house}` : `save ${r.house} as HA's draft over revision ${r.lastSync?.revision ?? r.haRevision}`}; nothing changed`);
  else if (r.done === 'written') L.push(`pulled HA's draft revision ${r.revision} into ${r.house}${r.snapshot ? ` (snapshot ${r.snapshot} before)` : ''}`);
  else L.push(`pushed ${r.house} as HA's draft, now revision ${r.revision}`);
  if (r.diff && r.done !== 'nothing') L.push(...diffText(r.diff));
  if (r.contextDone) L.push(`  neighbours file ${r.context!.path}: ${{ sent: 'sent to Home Assistant', restored: 'written from Home Assistant', 'would-send': 'would be sent to Home Assistant', 'would-restore': 'would be written from Home Assistant' }[r.contextDone]}`);
  if (r.action === 'push' && r.done !== 'refused' && (r.done !== 'nothing' || r.contextDone === 'sent')) L.push('  not published: the dashboard keeps the published house until you publish');
  for (const w of r.warnings) L.push(`warning: ${w}`);
  return L.join('\n');
}

export async function runHaDraft(argv: string[], o: { target?: HaTarget; log?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const log = o.log ?? console.log, err = o.err ?? console.error;
  if (argv.includes('--help') || argv.includes('-h')) { log(haDraftHelp); return 0; }
  const flags = new Set(argv.filter((a) => a.startsWith('--'))), pos = argv.filter((a) => !a.startsWith('--'));
  const bad = [...flags].find((f) => !['--force', '--dry-run', '--json'].includes(f));
  if (bad || pos.length !== 2 || !['status', 'pull', 'push'].includes(pos[1])) { err(bad ? `ha draft: unknown option ${bad}\n${haDraftHelp}` : haDraftHelp); return 2; }
  const [house, cmd] = pos, json = flags.has('--json');
  if (cmd === 'status' && (flags.has('--force') || flags.has('--dry-run'))) { err('ha draft status takes only --json'); return 2; }
  try {
    if (cmd === 'status') {
      const s = await draftStatus(house, o);
      log(json ? JSON.stringify(s, null, 2) : statusText(s));
      return s.state === 'conflict' ? 2 : 0;
    }
    const r = await (cmd === 'pull' ? draftPull : draftPush)(house, { ...o, force: flags.has('--force'), dryRun: flags.has('--dry-run') });
    if (json) log(JSON.stringify(r, null, 2));
    else (r.done === 'refused' ? err : log)(resultText(r));
    return r.done === 'refused' ? 2 : 0;
  } catch (e) {
    err(`ha draft ${cmd}: ${(e as Error).message}`);
    return e instanceof DraftError ? e.status : 1;
  }
}
