// The Home Assistant part of the desktop editor, on the local server (#812; docs/ha-connection.md, "Keep a house in step").
// It answers for the houses this server writes (house-save-api.ts), about the Home Assistant saved in the settings:
//   POST /api/house-ha/status   {house, place, more?, auto?}            → where the three copies stand; `more`: how many things differ;
//                                                                         `auto`: why a house that is newer here is not sent by itself
//   POST /api/house-ha/preview  {house, place, base, what, ...choices}  → what `what` would do, with nothing done, and `shown`
//   POST /api/house-ha/send     {house, place, base, shown, replace?, thisOne?}         the house here becomes the draft. Never publishes
//   POST /api/house-ha/fetch    {house, place, base, shown, replace?, unlock?, files?, thisOne?}         the draft becomes the house here
//   POST /api/house-ha/combine  {house, place, base, shown, mine?, theirs?, unlock?}   both into the house here
//   POST /api/house-ha/publish  {house, place, base, shown, plan, thisOne?}             what the household sees. Only the plan of that hash
//   POST /api/house-ha/after-save {house, place, base}                  → {done}: the house here becomes the draft if that needs no question (#816)
// What keeps it safe. The checks, the token and the list of houses are house-save-api.ts's own (`asked`, `opened`). A field
// that is not listed above is refused, so no request names a Home Assistant, an address or a file. `base` is the
// fingerprint of the text the page holds: a page with another text than the file's gets nothing done. `shown` is the
// fingerprint of everything a preview was made from: the Home Assistant, both texts, the revision, the choices and the
// result, and the files of the house on both sides (#813). What differs from it is refused, with nothing changed. `files`
// names those that are different here and may be replaced: only ones the preview listed, each kept in History first. The token stays in HaTarget; answers carry codes, the
// two house texts and the host of the address, never a message from below, which could name a path.
// `thisOne`: the person was asked and means this Home Assistant, though the last sync was with another one or it cannot be told
// (#817; the preview says so in `other`). Its id never goes to the page: only names and hosts do, for the question.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import { DraftError, contextPathOf, draftPull, draftPush, look, noteInstance, readSync, syncPath, type Ctx, type DraftStatus } from '../cli/ha-draft.ts';
import { compared, fetchFile, listToSend, mayNotWrite, upload } from '../cli/ha-files.ts';
import { draftMerge } from '../cli/ha-merge.ts';
import { haStatus, whyOf } from '../cli/ha-status.ts';
import { makeDraft } from '../cli/publish.ts';
import { certaintyCheck } from '../core/certainty.ts';
import { readable } from '../core/combine.ts';
import { sides, type HouseFile } from '../core/ha-files.ts';
import type { HaStatus, Unreachable } from '../core/ha-status.ts';
import { planHash, type PublishPlan } from '../core/publish-plan.ts';
import type { OtherInstance } from '../core/ha-instance.ts';
import { HaError } from '../ha/client.ts';
import { isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import { isPrivatePath, openProject } from '../io/project.ts';
import { builtBy } from '../io/built-by.ts';
import { PublishError, applyPlan, makePlan, planNothing } from '../io/publish-flow.ts';
import { HaTargetError, isHaTarget, parseTarget, type HaTarget } from '../io/publish-target.ts';
import { autoSnapshot, createSnapshot, readObject } from '../io/snapshots.ts';
import { changeList } from './change-list.ts';
import { fingerprint, isLink, no, Refusal, reply, textOf, turns, type House, type HouseSave } from './house-save-api.ts';

// `/after-save` runs in the background, with nobody looking: `waits` decides, on what is read here and now, and it has no way to
// say yes to anything. It never waits in the queue of the saves, and files go before the draft's own turn is taken.
export const HA_PART = '/api/house-ha';
const WHAT = ['differs', 'send', 'fetch', 'combine', 'publish'] as const;
type What = (typeof WHAT)[number];
const CHOICES: Record<What, readonly string[]> = { differs: [], send: ['replace', 'thisOne'], fetch: ['replace', 'unlock', 'files', 'thisOne'], combine: ['mine', 'theirs', 'unlock'], publish: ['thisOne'] };
const FIELDS: Record<string, readonly string[]> = {
  '/status': ['more', 'auto'], '/after-save': ['base'], '/preview': ['base', 'what', 'replace', 'unlock', 'mine', 'theirs'],
  '/send': ['base', 'shown', ...CHOICES.send], '/fetch': ['base', 'shown', ...CHOICES.fetch], '/combine': ['base', 'shown', ...CHOICES.combine], '/publish': ['base', 'shown', 'plan', ...CHOICES.publish],
};
const MAX_BODY = 256 * 1024, SECONDS = 180;
const HASH = /^[0-9a-f]{64}$/;

/** The Home Assistant of the settings (`now`) is another than the one of the last sync (`was`), or it cannot be told (`unknown`). */
export interface HaOther { match: 'other' | 'unknown'; was: HaNamed; now: HaNamed }
export interface HaNamed { host: string; name?: string }
/** How many things differ: here and in the draft since they were last the same, between the two, and in what is published. */
export interface HaCounts { here: number | null; draft: number | null; between: number | null; published: number | null }
/** Why a saved house is not sent by itself (#816): another Home Assistant, never sent by hand, changed there, a confirmed
 *  measurement would change, a file there would be replaced, or it does not read as a house. */
export type HaWaits = 'instance' | 'first' | 'there' | 'confirmed' | 'files' | 'unread';
export interface HaSentAfter { done: 'sent' | 'nothing' | 'waits'; why?: HaWaits }
export interface HaPartStatus extends Omit<HaStatus, 'unreachable' | 'lastSync' | 'url' | 'other'> { other?: HaOther;
  /** the same Home Assistant as at the last sync, which was at this other host then */
  movedFrom?: string;
  folder: string; host: string | null; lastSync: string | null; unreachable?: Unreachable; counts?: HaCounts;
  /** asked with `auto`: why the house is not sent by itself when it is newer here; `first` is said before that too */
  waits?: HaWaits;
  /** the Home Studio that runs inside Home Assistant (#814), when it says so */
  editor?: { version: string; commit: string } }
/** What stays on this computer whatever is sent. */
export interface HaStays { designs: number; history: boolean; records: boolean }
/** The neighbours' file: `sent` or `fetched` with it, `same`, `missing` here, or `unsupported` by that integration. */
export interface HaAlong { name: string; how: 'sent' | 'fetched' | 'same' | 'missing' | 'unsupported' | 'kept' }
export interface HaPreview {
  what: What; shown: string;
  /** the house texts, for a list in the person's own words and units; null: none, or not known here */
  here: string; draft: string | null; base: string | null; published: string | null;
  source: 'draft' | 'published' | 'none'; publishedAt: string | null;
  /** another Home Assistant than at the last sync, or not known to be the same: the request must say `thisOne` */
  other?: HaOther;
  /** nothing would change */
  nothing?: boolean;
  /** changes on the other side would be lost, so the request must say `replace` */
  replaces?: boolean;
  /** "<id>:<quantity>": confirmed measurements that would change, which `unlock` must name */
  locked?: string[];
  stays?: HaStays; along?: HaAlong;
  /** the house's own files (#813), and whether this Home Assistant keeps them; `refused`: fetching may not write them here */
  files?: { supported: boolean; list: HouseFile[]; refused: string[] };
  /** combine: what both changed and nobody has settled; the combined house; what stays because it is confirmed here */
  questions?: string[]; result?: string; kept?: string[]; settled?: { key: string; took: 'mine' | 'theirs' }[];
  plan?: HaPlan;
}
export interface HaPlan {
  hash: string; first: boolean; nothing: boolean; blocked: boolean;
  entities: number; missing: string[]; unavailable: string[]; linked: string[]; unlinked: string[];
  removes: { version: string; at: string | null }[] | null; lacking: string[]; kB: number;
}

const sha = (v: unknown) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
const host = (url: string | null) => { try { return url === null ? null : new URL(url).host; } catch { return null; } };
const named = (url: string, name?: string): HaNamed => ({ host: host(url) ?? '', ...(name ? { name } : {}) });
const otherOf = (o: OtherInstance | undefined, url: string | null, name?: string): HaOther | undefined => (o && url ? { match: o.match, was: named(o.url, o.name), now: named(url, name) } : undefined);
const inside = (root: string, p: string) => p === root || p.startsWith(root + sep);

/** Home Assistant's own words, a path or an address never go on: a code does. */
function said(e: unknown): never {
  if (e instanceof Refusal) throw e;
  if (e instanceof DraftError && e.code) switch (e.code) {
    case 'changed': return changed();
    case 'version': return no(500, 'history', 'no version could be kept first, so nothing was written');
    case 'denied': return no(403, 'denied', 'the folder may not be written');
    case 'full': return no(507, 'full', 'there is no room left on this computer');
    case 'bytes': return no(502, 'bytes', 'a file came with other contents than Home Assistant says');
    case 'path': return no(422, 'path', 'a file there has a name that is not written here');
  }
  if (e instanceof PublishError) return e.code === 'changed' ? changed() : no(502, 'publish', 'Home Assistant did not publish it as it was sent');
  const at = e instanceof DraftError ? e.cause : e;
  if (at instanceof HaTargetError) {
    if (at.reason === 'different_house') return no(409, 'different', 'Home Assistant holds a very different house');
    if (at.status === 409) return changed();
    return no(502, 'ha', 'Home Assistant did not take it', { why: at.reason === 'not_admin' ? 'not-admin' : at.reason === 'no_room' ? 'no-room' : at.reason === 'no_file' ? 'no-file' : at.status === 401 ? 'token-refused' : at.status === 404 ? 'no-integration' : at.status === undefined ? 'connect' : 'error' });
  }
  if (at instanceof HaError) return no(502, 'ha', 'Home Assistant did not answer as it should', { why: whyOf(at) });
  throw e;
}
const changed = (): never => no(409, 'changed', 'something changed since it was shown; nothing was done');

/** The Home Assistant of the settings. Its draft is read once for a request, so what is compared is what is written. */
function connected(): HaTarget {
  let t: HaTarget | null = null;
  try { const x = parseTarget('ha'); if (isHaTarget(x)) t = x; } catch { /* none is set up */ }
  if (!t) return no(409, 'ha', 'no Home Assistant is set up', { why: 'not-set-up' });
  const ask = t.draft.bind(t);
  let draft: ReturnType<HaTarget['draft']> | null = null;
  t.draft = () => (draft ??= ask());
  const can = t.info.bind(t);
  let info: ReturnType<HaTarget['info']> | null = null;
  t.info = () => (info ??= can());
  return t;
}

/** Not through a link: what is written beside the house stays beside it. */
function noLinks(house: House): void {
  const { paths } = openProject(house.file), folder = dirname(resolve(paths.haDraft));
  if ([paths.history, join(paths.history, 'objects'), join(paths.history, 'index.json'), folder, paths.haDraft, paths.haDraftBase].some((p) => resolve(p) !== resolve(house.dir) && isLink(p))
    || (existsSync(folder) && !inside(realpathSync(house.dir), realpathSync(folder)))) no(403, 'link', 'a folder beside the house is a link, which is not written through');
}

/** A neighbours' file that a fetched house names is written beside the house: only as such a file, in the house's folder. */
function contextMay(house: House, text: string): void {
  const path = contextPathOf(text)?.replace(/^\.\//, '');
  if (!path || !safeRelativePath(path)) return;                  // outside the folder: never written (ha-draft.ts)
  const at = join(house.dir, path);
  const other = () => { try { return JSON.parse(readFileSync(at, 'utf8'))?.type !== 'FeatureCollection'; } catch { return existsSync(at); } };      // never over a file of another kind
  if (!/\.(geo)?json$/i.test(path) || isCredentialPath(path) || isPrivateName(path) || isPrivatePath(openProject(house.dir), at) || other()) no(422, 'context', 'the house there names a file that is not written here');
}

function stays(house: House): HaStays {
  const { paths } = openProject(house.file);
  const designs = existsSync(paths.alts) ? readdirSync(paths.alts).filter((n) => /\.ya?ml$/i.test(n)).length : 0;
  return { designs, history: existsSync(paths.history), records: existsSync(paths.records) };
}

/** The confirmed measurements of `from` that `to` does not have as they were. */
export function confirmedLost(from: string, to: string): string[] {
  const r = certaintyCheck(parse(from), parse(to));
  return [...new Set([...r.violations.map((v) => `${v.id}:${v.quantity}`), ...r.deleted.flatMap((d) => d.confirmed.map((q) => `${d.id}:${q}`))])];
}

/** The house file of what is published: Home Assistant gives only its fingerprint, so a text kept here that has it. */
async function published(t: HaTarget, house: House, c: Ctx): Promise<{ text: string | null; at: string | null }> {
  const v = await t.versions(), a = v.active ? v.versions.find((x) => x.version === v.active) : undefined, hash = a?.files['house.yaml']?.sha256;
  if (!hash) return { text: null, at: a?.at ?? null };
  let text = [c.local.toString('utf8'), c.draft.text, c.base].find((x) => x !== null && sha(x) === hash) ?? null;
  if (text === null && HASH.test(hash)) try { const old = readObject(house.file, hash).toString('utf8'); if (sha(old) === hash) text = old; } catch { /* not kept here */ }
  return { text, at: a!.at };
}

const list = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) && v.length <= 2000 && v.every((x) => typeof x === 'string' && x.length <= 400) ? v as string[] : no(400, 'bad', 'a list of names is wanted'));
interface Choice { replace: boolean; unlock: string[]; mine: string[]; theirs: string[]; files: string[]; thisOne: boolean }

export function createHouseHa(saves: Pick<HouseSave, 'asked' | 'opened' | 'inTurn'>) {
  /** What writes the draft or the last sync of a house, one at a time. Saving the house does not wait for it. */
  const inTurn = turns(), background = turns();

  /** The three as they are now, for a page that holds the file's own text. */
  async function read(house: House, v: Record<string, unknown>, t: HaTarget): Promise<Ctx> {
    if (typeof v.base !== 'string' || !HASH.test(v.base)) no(400, 'bad', 'base is the fingerprint of the text the page holds');
    const c = await look(house.file, t);
    if (fingerprint(textOf(c.local)) !== v.base) no(409, 'file', 'the page does not hold the text of the file');
    return c;
  }

  async function preview(house: House, what: What, c: Ctx, t: HaTarget, o: Choice): Promise<HaPreview> {
    const here = c.local.toString('utf8'), draft = c.draft.text, s = c.status, pub = await published(t, house, c);
    const expect = { localHash: s.localHash, haRevision: s.haRevision }, common = { target: t, expect, thisInstance: true };      // what it would do; whether it may is `other`, for act()
    const p: HaPreview = { what, shown: '', here, draft, base: c.base, published: pub.text, source: c.draft.source, publishedAt: pub.at };
    const other = otherOf(s.other, s.url, s.haName);
    if (other) p.other = other;
    const files = (r: Pick<DraftStatus, 'files' | 'fileCounts'>, writes = false) => { if (r.files?.length) p.files = { supported: !!r.fileCounts?.supported, list: r.files, refused: writes ? r.files.filter((f) => (f.state === 'not-here' || f.state === 'differs') && mayNotWrite(house.file, f.path)).map((f) => f.path) : [] }; };
    const along = (path: string | undefined, how: HaAlong['how'] | undefined) => { if (path && how) p.along = { name: basename(path), how }; };
    if (what === 'send') {
      let r = await draftPush(house.file, { ...common, dryRun: true });
      if (r.done === 'refused') { p.replaces = true; r = await draftPush(house.file, { ...common, dryRun: true, force: true }); }
      if (r.done === 'refused') no(422, 'unread', 'the house here does not read as a house');
      p.nothing = s.same && !r.contextDone && !r.filesDone;
      p.stays = stays(house);
      files(r);
      const x = r.context;
      if (x && x.local !== 'unsafe') along(x.path, x.ha === 'unsupported' ? 'unsupported' : r.contextDone ? 'sent' : x.local === 'missing' ? 'missing' : 'same');
    } else if (what === 'fetch') {
      if (draft === null) return no(409, 'empty', 'Home Assistant holds no house');
      if (!readable(draft)) no(422, 'unread', 'what Home Assistant holds does not read as a house');
      contextMay(house, draft);
      let r = await draftPull(house.file, { ...common, dryRun: true });
      if (r.done === 'refused') { p.replaces = true; r = await draftPull(house.file, { ...common, dryRun: true, force: true }); }
      files(r, true);
      p.nothing = s.same && !r.contextDone && !r.filesDone && !p.files?.list.some((f) => f.state === 'differs');
      p.locked = confirmedLost(here, draft);
      const x = r.context;
      if (x && x.local !== 'unsafe') along(x.path, x.ha === 'unsupported' ? 'unsupported' : r.contextDone ? 'fetched' : x.ha === 'missing' && x.local === 'missing' ? 'missing' : x.ha === 'differs' ? 'kept' : 'same');
    } else if (what === 'combine') {
      if (s.state !== 'conflict' || (s.same && !(s.fileCounts && sides({ same: true, here: false, there: false }, s.fileCounts).there)) || draft === null) return no(409, 'changed', 'there is nothing to combine any more');
      if (!s.canCombine && !s.same && s.localChanged && s.haChanged) no(409, 'no-base', 'the text of the last sync is not kept');
      const r = await draftMerge(house.file, { ...common, mine: o.mine, theirs: o.theirs, unlock: o.unlock, keepConfirmed: true, text: true });
      files(r, true);
      if (r.questions.length) p.questions = r.questions.map((q) => q.key);
      else if (r.locked) p.locked = r.locked;
      else if (r.done !== 'dry-run') no(422, 'unread', 'the two do not make a house that can be read');
      else {
        contextMay(house, r.text!);
        Object.assign(p, { result: r.text, kept: r.kept ?? [], settled: r.settled });
      }
    } else if (what === 'publish') {
      if (!s.same || (s.fileCounts && Object.values(sides({ same: true, here: false, there: false }, s.fileCounts)).some(Boolean))) no(409, 'draft-differs', 'the draft in Home Assistant is not the house here');
      const { plan, lacking } = await planOf(house, c, t);
      p.plan = { hash: planHash(plan), first: !plan.deployed, blocked: plan.blocked, kB: Math.round(plan.bytes.upload / 1024),
        nothing: planNothing(plan),
        entities: plan.live?.checked ?? 0, missing: plan.live?.missing ?? [], unavailable: plan.live?.unavailable ?? [], linked: plan.bindings.added, unlinked: plan.bindings.removed,
        removes: plan.removes?.known ? plan.removes.versions.map(({ version, at }) => ({ version, at })) : null, lacking };
      p.stays = stays(house);
      files(s);
    }
    // everything it was made from, and what was shown of it
    p.shown = sha([what, t.url, c.draft.instance?.id ?? null, p.other ?? null, s.localHash, s.haRevision, draft === null ? null : sha(draft), c.base === null ? null : sha(c.base), c.haContext === 'unsupported' ? c.haContext : c.haContext?.sha256 ?? null,
      p.replaces ?? false, p.locked ?? [], p.along ?? null, p.questions ?? [], p.result === undefined ? null : sha(p.result), p.kept ?? [], p.plan?.hash ?? null,
      p.files ?? null, c.files.all.map((x) => [x, c.files.here[x], c.files.there[x] ?? null, c.files.base?.[x] ?? null])]);
    return p;
  }

  async function planOf(house: House, c: Ctx, t: HaTarget): Promise<{ plan: PublishPlan; draft: Awaited<ReturnType<typeof makeDraft>>; lacking: string[] }> {
    const draft = await makeDraft(house.file).catch((e) => { console.warn('house-ha:', e); return no(422, 'build', 'the house could not be built'); });
    if (draft.houseText !== c.local.toString('utf8')) changed();
    return { plan: await makePlan(t, draft), draft, lacking: (draft.manifest.missing ?? []).filter(safeRelativePath) };
  }

  /** Does what a preview showed, when a preview made now shows the same. */
  async function act(house: House, what: Exclude<What, 'differs'>, v: Record<string, unknown>, o: Choice): Promise<object> {
    if (typeof v.shown !== 'string' || !HASH.test(v.shown)) no(400, 'bad', 'shown is the fingerprint of the preview');
    if (what === 'publish' && (typeof v.plan !== 'string' || !/^[0-9a-f]{16}$/.test(v.plan))) no(400, 'plan', 'publishing needs the hash of the plan that was shown');
    noLinks(house);
    const t = connected(), c = await read(house, v, t), p = await preview(house, what, c, t, o);
    if (p.shown !== v.shown || p.questions) changed();
    if (p.other && !o.thisOne) no(409, 'instance', 'this is not known to be the Home Assistant of the last sync');
    if (p.replaces && !o.replace) no(409, 'replace', 'changes on the other side would be lost');
    const common = { target: t, expect: { localHash: c.status.localHash, haRevision: c.status.haRevision }, thisInstance: o.thisOne };
    if (p.locked?.some((x) => !o.unlock.includes(x))) no(409, 'locked', 'confirmed measurements would change', { locked: p.locked });
    if (what === 'send') {
      // Home Assistant keeps no earlier drafts: one with changes made there is kept here before it is replaced
      const lost = p.replaces && p.files?.supported ? p.files.list.filter((f) => f.state === 'differs' && f.side !== 'here') : [], theirs = new Map<string, Uint8Array>();
      for (const { path } of lost) theirs.set(path, await fetchFile(t, c.files.there[path]!));
      if (p.replaces) try { createSnapshot(house.file, { reason: 'replaced-ha-draft', text: p.draft!, files: theirs, allow: (f) => !isPrivatePath(openProject(house.dir), f) }); } catch (e) {
        console.warn('house-ha: no version was kept:', e);
        no(500, 'history', 'no version could be kept first, so nothing was sent');
      }
      const r = await draftPush(house.file, { ...common, force: !!p.replaces });
      return r.stale || r.done === 'refused' ? changed() : { ok: true };
    }
    if (what === 'fetch') {
      if (o.files.some((x) => !p.files?.list.some((f) => f.path === x && f.state === 'differs') || p.files.refused.includes(x))) changed();
      const r = await draftPull(house.file, { ...common, force: !!p.replaces, needVersion: true, replaceFiles: o.files });
      if (r.done === 'refused') changed();
      return { ok: true, base: fingerprint(textOf(readFileSync(house.file))) };
    }
    if (what === 'combine') {
      const r = await draftMerge(house.file, { ...common, mine: o.mine, theirs: o.theirs, unlock: o.unlock, keepConfirmed: true, write: true });
      if (r.done !== 'written') changed();
      return { ok: true, base: fingerprint(textOf(readFileSync(house.file))) };
    }
    if (p.plan!.hash !== v.plan) changed();
    if (p.plan!.blocked) no(409, 'blocked', 'the viewer in Home Assistant is too old for this house');
    if (p.plan!.nothing) no(409, 'nothing', 'the dashboards show this house already');
    const { draft } = await planOf(house, c, t);
    autoSnapshot(house.file, 'before-publish', { minutes: 0 });      // always: the list of the next publish starts from this text
    await applyPlan(t, draft, v.plan as string, { builtBy: builtBy('desktop') });
    return { ok: true };
  }

  /** Why this house is not sent without a person, or null. The same comparison as a send by hand makes, without its force. */
  async function waits(house: House, c: Ctx, t: HaTarget): Promise<HaWaits | null> {
    const s = c.status;
    if (s.other) return 'instance';
    if (!s.lastSync?.sent) return 'first';
    const r = await draftPush(house.file, { target: t, expect: { localHash: s.localHash, haRevision: s.haRevision }, dryRun: true });
    if (s.haChanged && (!s.same || r.filesDone || r.contextDone)) return 'there';
    const here = c.local.toString('utf8');
    if (!readable(here)) return 'unread';
    if (r.done === 'refused' || (r.context?.local === 'present' && r.context.ha === 'differs')) return 'files';      // nobody knows who changed the neighbours' file
    return !s.same && c.draft.text !== null && confirmedLost(c.draft.text, here).length ? 'confirmed' : null;
  }

  /** After a Save, with nobody asked (#816). Everything is read anew in its turn, and the draft is saved only over the revision that was read. */
  async function afterSave(house: House, v: Record<string, unknown>): Promise<HaSentAfter> {
    noLinks(house);
    for (let ahead = false; ; ahead = true) {
      let files: (() => Promise<void>) | undefined;
      const done = await inTurn(house.place, async (): Promise<HaSentAfter | null> => {
        const t = connected(), c = await read(house, v, t), why = await waits(house, c, t);
        if (why) return { done: 'waits', why };
        if (!ahead && c.files.supported) {
          const { list, sent } = listToSend(c.files, compared(c.files, c.files.mine));
          if (sent.length) { files = () => upload(house.file, t, list, sent); return null; }
        }
        const r = await draftPush(house.file, { target: t, expect: { localHash: c.status.localHash, haRevision: c.status.haRevision } });
        if (r.done === 'refused') return { done: 'waits', why: 'there' };
        return { done: r.done === 'saved' || r.contextDone === 'sent' ? 'sent' : 'nothing' };
      });
      if (done) return done;
      await files!();                      // nothing refers to them yet; a send by hand need not wait for them
    }
  }

  /** A last sync that does not know its Home Assistant's id yet gets it (#817), in turn with what writes it too. */
  async function note(house: House, t: HaTarget): Promise<void> {
    const { syncFile } = syncPath(house.file), unknown = async () => { const v = await readSync(syncFile); return v && !v.instance && v.url === t.url ? v : null; };
    try {
      const draft = await t.draft();
      if (!draft.instance || !await unknown()) return;
      noLinks(house);
      await inTurn(house.place, async () => noteInstance(syncFile, await unknown(), t.url, draft));
    } catch { /* the next time */ }
  }

  async function status(house: House, more: boolean, auto: boolean): Promise<HaPartStatus> {
    let t: HaTarget | undefined;
    try { t = connected(); } catch { /* haStatus says that none is set up */ }
    const { house: _, unreachable, lastSync, url, other: another, ...s } = await haStatus(house.file, t ? { target: t } : {});
    const out: HaPartStatus = { ...s, folder: basename(resolve(house.dir)), host: host(url), lastSync: lastSync?.at ?? null, ...(unreachable ? { unreachable: unreachable.why } : {}) };
    const other = otherOf(another, url, s.name);
    if (other) out.other = other;
    else if (!unreachable && lastSync && url && lastSync.url !== url) out.movedFrom = host(lastSync.url) ?? '';
    if (t && !unreachable) await note(house, t);
    if (auto && t && s.state === 'computer-newer') { const why = await waits(house, await look(house.file, t), t); if (why) out.waits = why; }
    // in step, and only fetched until now: said before anyone counts on it
    else if (auto && s.draft?.sameAsComputer && !another && !(await readSync(syncPath(house.file).syncFile))?.sent) out.waits = 'first';
    if (!more || !t || unreachable) return out;
    const editor = (await t.info().catch(() => null))?.editor;
    if (editor) out.editor = { version: editor.version, commit: editor.commit };
    const c = await look(house.file, t), here = c.local.toString('utf8'), pub = (await published(t, house, c)).text;
    const n = (a: string | null, b: string | null) => { try { return a === null || b === null ? null : a === b ? 0 : changeList(a, b).changes.length; } catch { return null; } };
    const newest = s.state === 'ha-newer' ? c.draft.text : here;
    return { ...out, counts: { here: n(c.base, here), draft: n(c.base, c.draft.text), between: n(c.draft.text, here), published: n(pub, newest) } };
  }

  async function answer(req: Request, srv: Parameters<HouseSave['asked']>[1]): Promise<object> {
    const { what, v } = await saves.asked(req, srv, HA_PART, Object.keys(FIELDS), { max: () => MAX_BODY });
    const known = ['house', 'place', ...FIELDS[what]!];
    if (Object.keys(v).some((k) => !known.includes(k))) no(400, 'bad', `only ${known.join(', ')} are taken`);
    for (const k of ['replace', 'more', 'auto', 'thisOne']) if (v[k] !== undefined && typeof v[k] !== 'boolean') no(400, 'bad', `${k} is true or false`);
    const o: Choice = { replace: v.replace === true, unlock: list(v.unlock), mine: list(v.mine), theirs: list(v.theirs), files: list(v.files), thisOne: v.thisOne === true };
    const house = saves.opened(v);
    // building the house can take longer than Bun's ten seconds, and pictures and models take what the network needs: each has its own limit (HaTarget)
    srv?.timeout?.(req, what === '/status' || what === '/preview' ? SECONDS : 0);
    if (what === '/status') return status(house, v.more === true, v.auto === true);
    if (what === '/after-save') return background(house.place, () => afterSave(house, v));
    if (what !== '/preview') return inTurn(house.place, () => saves.inTurn(house, () => act(house, what.slice(1) as Exclude<What, 'differs'>, v, o)));
    const kind = v.what as What;
    if (!WHAT.includes(kind)) no(400, 'bad', `what is ${WHAT.join(', ')}`);
    const t = connected();
    return preview(house, kind, await read(house, v, t), t, o);
  }

  return { handle: (req: Request, srv: Parameters<HouseSave['asked']>[1]): Promise<Response> => reply('house-ha', () => answer(req, srv).catch(said)) };
}
