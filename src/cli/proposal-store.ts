// Proposals on disk (D4, #236): <house folder>/.home-studio/proposals/<id>.json, one file per proposal, beside the house
// and never in it. Dot-folders are not packed, served or counted as assets. An accepted proposal keeps the exact bytes
// it replaced in <id>.undo until it is undone. Functions return plain data and throw ProposalError or CommitConflict;
// they never print or exit, so the CLI and an MCP adapter call the same ones. The rules are in src/app/proposals.ts.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { reportOf } from './health.ts';
import { renderEditPreview, type PreviewSummary } from './edit-preview.ts';
import { openProject } from '../io/project.ts';
import {
  changeMarks, createProposal, droppedRefs, healthChange, ID, parseProposal, parseProposalInput, ProposalError, recheckProposal, selectGroups, stageProposal,
  type BindingRef, type Proposal, type ProposalReview, type ProposalStatus, type RecheckResult,
} from '../app/proposals.ts';

export const proposalDir = (house: string) => openProject(resolve(house)).paths.proposals;
const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');
const jsonPath = (house: string, id: string) => join(proposalDir(house), id + '.json');
const undoPath = (house: string, id: string) => join(proposalDir(house), id + '.undo');
const code = (e: unknown) => (e as NodeJS.ErrnoException).code;

interface HouseFile { file: string; bytes: Buffer; text: string; revision: string }
async function readHouse(house: string): Promise<HouseFile> {
  const file = resolve(house), bytes = await readFile(file), text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw new ProposalError('invalid_input', 'the house file is not valid UTF-8 text');
  return { file, bytes, text, revision: digest(bytes) };
}

/** What `status` means now: a writer that stopped halfway left "accepting", and the house's revision tells how far it got. */
export type LiveStatus = ProposalStatus | 'interrupted';
function live(p: Proposal, revision: string): LiveStatus {
  if (p.status === 'accepting') return revision === p.decision?.after ? 'accepted' : revision === p.decision?.before ? 'open' : 'interrupted';
  if (p.status === 'accepted' && p.decision?.undone && revision === p.decision.before) return 'undone';
  return p.status;
}

export async function loadProposal(house: string, id: string): Promise<Proposal> {
  if (!ID.test(id)) throw new ProposalError('invalid_input', `'${id}' is not a proposal id`);
  let text: string;
  try { text = await readFile(jsonPath(house, id), 'utf8'); } catch (e) {
    if (code(e) === 'ENOENT') throw new ProposalError('not_found', `there is no proposal '${id}' for this house. See propose list`);
    throw e;
  }
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new ProposalError('invalid_input', `proposal '${id}' is not valid JSON`); }
  const p = parseProposal(json);
  if (p.id !== id) throw new ProposalError('invalid_input', `the file of proposal '${id}' holds '${p.id}'`);
  if (p.house !== basename(house)) throw new ProposalError('invalid_input', `proposal '${id}' is for ${p.house}`);
  return p;
}
async function save(house: string, p: Proposal) {
  const path = jsonPath(house, p.id), tmp = `${path}.${randomUUID()}.tmp`;
  try { await writeFile(tmp, JSON.stringify(p, null, 1) + '\n', { mode: 0o600 }); await rename(tmp, path); } finally { await rm(tmp, { force: true }); }
}
/** One writer per proposal at a time; a lock is never stolen (as commitHouse). */
async function locked<T>(house: string, id: string, fn: (p: Proposal) => Promise<T>): Promise<T> {
  await loadProposal(house, id);
  const path = jsonPath(house, id) + '.lock';
  const lock = await open(path, 'wx', 0o600).catch((e) => {
    if (code(e) === 'EEXIST') throw new CommitConflict('proposal lock exists. Check for an active writer before removing ' + path);
    throw e;
  });
  try { await lock.writeFile(String(process.pid)); return await fn(await loadProposal(house, id)); }
  finally { try { await lock.close(); } finally { await unlink(path); } }
}
function mustBe(p: Proposal, revision: string, want: LiveStatus) {
  const now = live(p, revision);
  if (now === want) return;
  throw new ProposalError('not_open', now === 'interrupted' ? `accepting '${p.id}' was interrupted and the house has changed since; reject it, and propose again what is still missing` : `proposal '${p.id}' is ${now}, not ${want}`, { status: now });
}

export interface ProposalSummary { id: string; title: string; by?: string; status: LiveStatus; stale: boolean; revision: string; created: string; groups: { id: string; title: string; ops: number; requires?: string[] }[]; accepted?: string[] }
function summary(p: Proposal, revision: string): ProposalSummary {
  const status = live(p, revision);
  return { id: p.id, title: p.title, ...(p.by ? { by: p.by } : {}), status, stale: status === 'open' && p.revision !== revision, revision: p.revision, created: p.created,
    groups: p.groups.map((g) => ({ id: g.id, title: g.title, ops: g.ops.length, ...(g.requires.length ? { requires: g.requires } : {}) })), ...(status === 'accepted' && p.decision?.groups ? { accepted: p.decision.groups } : {}) };
}

/** Stores a new proposal (`input`: see parseProposalInput) for the house at revision `expect`. `dryRun` only checks it. */
export async function propose(house: string, input: unknown, expect: string, opt: { dryRun?: boolean; now?: Date } = {}): Promise<ProposalSummary> {
  const h = await readHouse(house);
  if (expect !== h.revision) throw new ProposalError('stale_revision', 'source changed. Inspect again before proposing', { revision: h.revision });
  const parsed = parseProposalInput(input);
  const slug = parsed.title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'proposal';
  const p = createProposal(h.text, h.revision, parsed, { id: slug, house: basename(h.file), created: (opt.now ?? new Date()).toISOString() });
  if (opt.dryRun) return summary(p, h.revision);
  recordRevision(h.file, h.text, h.revision);   // so inspect --since knows the revision it is bound to
  await mkdir(proposalDir(house), { recursive: true });
  for (let n = 1; ; n++) {
    p.id = n === 1 ? slug : `${slug}-${n}`;
    try { await writeFile(jsonPath(house, p.id), JSON.stringify(p, null, 1) + '\n', { flag: 'wx', mode: 0o600 }); return summary(p, h.revision); }
    catch (e) { if (code(e) !== 'EEXIST') throw e; }
  }
}

/** This house's proposals, newest first; files that cannot be read are named. */
export async function listProposals(house: string): Promise<{ revision: string; proposals: ProposalSummary[]; unreadable: { file: string; message: string }[] }> {
  const h = await readHouse(house), proposals: ProposalSummary[] = [], unreadable: { file: string; message: string }[] = [];
  const names = await readdir(proposalDir(house)).catch((e) => { if (code(e) === 'ENOENT') return [] as string[]; throw e; });
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    try {
      const p = parseProposal(JSON.parse(await readFile(join(proposalDir(house), name), 'utf8')));
      if (p.house === basename(h.file)) proposals.push(summary(p, h.revision));
    } catch (e) { unreadable.push({ file: name, message: (e as Error).message.slice(0, 160) }); }
  }
  proposals.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : a.id < b.id ? -1 : 1));
  return { revision: h.revision, proposals, unreadable };
}

export interface ShowOptions { groups?: string[]; snapshots?: string[]; health?: boolean; preview?: { out: string; view: 'plan' | '3d'; floor?: string } }
export interface ProposalView { proposal: Proposal; status: LiveStatus; groups: string[]; ops: unknown[]; review: ProposalReview; healthError?: string; preview?: PreviewSummary }
/** Before and after of an open proposal, staged in memory. */
export async function showProposal(house: string, id: string, opt: ShowOptions = {}): Promise<ProposalView> {
  const h = await readHouse(house), p = await loadProposal(house, id), dir = dirname(h.file);
  mustBe(p, h.revision, 'open');
  const staged = stageProposal(h.text, h.revision, p, opt.groups);
  const out: ProposalView = { proposal: p, status: 'open', groups: staged.groups, ops: staged.ops, review: staged.review };
  if (opt.health !== false) {
    try {
      const report = (text: string, revision: string) => reportOf(loadHouse(text, { dir, lenient: true }), dir, revision, opt.snapshots);
      out.review.health = healthChange(staged, await report(h.text, h.revision), await report(staged.text, digest(staged.text)));
    } catch (e) {
      if (opt.snapshots?.length) throw e;
      out.healthError = (e as Error).message.slice(0, 200);   // an empty house has no report yet
    }
  }
  if (opt.preview) out.preview = await renderEditPreview(staged.changes, staged.document, { ...opt.preview, source: h.text, dir, marks: changeMarks(staged) });
  return out;
}

/** Tries a proposal on the current revision; `rebase` binds it there when every group still applies. */
export async function checkProposal(house: string, id: string, opt: { rebase?: boolean } = {}): Promise<{ revision: string; bound: string; rebased: boolean } & Omit<RecheckResult, 'proposal'>> {
  const go = async (p: Proposal) => {
    const h = await readHouse(house);
    mustBe(p, h.revision, 'open');
    const { proposal, ...result } = recheckProposal(h.text, h.revision, p);
    const rebased = !!opt.rebase && result.stale && !!proposal;
    if (rebased) { await save(house, { ...proposal!, status: 'open', decision: undefined }); recordRevision(h.file, h.text, h.revision); }
    return { revision: h.revision, bound: p.revision, rebased, ...result };
  };
  return opt.rebase ? locked(house, id, go) : go(await loadProposal(house, id));
}

export interface AcceptOptions { groups?: string[]; dropRefs?: boolean; dryRun?: boolean; expect?: string; now?: Date }
export interface AcceptResult { dryRun: boolean; revision: string; previous: string; groups: string[]; left: string[]; review: ProposalReview; lost: BindingRef[] }
/** Applies all groups or the chosen ones as one atomic write. */
export async function acceptProposal(house: string, id: string, opt: AcceptOptions = {}): Promise<AcceptResult> {
  const go = async (p: Proposal): Promise<AcceptResult> => {
    const h = await readHouse(house);
    if (opt.expect !== undefined && opt.expect !== h.revision) throw new ProposalError('stale_revision', 'source changed. Show the proposal again before accepting', { revision: h.revision });
    mustBe(p, h.revision, 'open');
    selectGroups(p, opt.groups);
    const staged = stageProposal(h.text, h.revision, p, opt.groups), lost = droppedRefs(staged.review);
    if (lost.length && !opt.dropRefs) throw new ProposalError('drop_refs_required', `accepting would drop ${lost.slice(0, 5).map((r) => `${r.ref} (${r.at})`).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}; pass --drop-refs to drop them`, { lost: lost.slice(0, 20) });
    const after = digest(staged.text);
    const result: AcceptResult = { dryRun: !!opt.dryRun, revision: opt.dryRun ? h.revision : after, previous: h.revision, groups: staged.groups, left: p.groups.map((g) => g.id).filter((g) => !staged.groups.includes(g)), review: staged.review, lost };
    if (opt.dryRun) return result;
    // The bytes to go back to and the intent are on disk before the house changes, so an interrupted run can be told apart.
    const decision = { at: (opt.now ?? new Date()).toISOString(), groups: staged.groups, before: h.revision, after };
    await writeFile(undoPath(house, id), h.bytes, { mode: 0o600 });
    try {
      await save(house, { ...p, status: 'accepting', decision });
      await commitHouse(h.file, h.bytes, staged.text);
    } catch (e) {
      await save(house, { ...p, status: 'open', decision: undefined }).catch(() => {});
      await rm(undoPath(house, id), { force: true });
      throw e;
    }
    await save(house, { ...p, status: 'accepted', decision });
    recordRevision(h.file, h.text, h.revision);
    recordRevision(h.file, staged.text, after);
    return result;
  };
  return opt.dryRun ? go(await loadProposal(house, id)) : locked(house, id, go);
}

/** Turns a proposal down. The house is not touched and need not be at the proposal's revision. */
export async function rejectProposal(house: string, id: string, opt: { note?: string; now?: Date } = {}): Promise<{ revision: string }> {
  return locked(house, id, async (p) => {
    const h = await readHouse(house);
    if (live(p, h.revision) !== 'interrupted') mustBe(p, h.revision, 'open');
    await save(house, { ...p, status: 'rejected', decision: { at: (opt.now ?? new Date()).toISOString(), ...(opt.note ? { note: opt.note.slice(0, 1000) } : {}) } });
    return { revision: h.revision };
  });
}

/** Puts back the exact bytes an accepted proposal replaced. Once, and only while the house is as the proposal left it. */
export async function undoProposal(house: string, id: string, opt: { now?: Date } = {}): Promise<{ revision: string; previous: string; groups: string[] }> {
  return locked(house, id, async (p) => {
    const h = await readHouse(house);
    mustBe(p, h.revision, 'accepted');
    const d = p.decision!;
    if (h.revision !== d.after) throw new ProposalError('stale_revision', 'the house changed after this proposal was accepted, so undoing it would lose later edits. Nothing was changed', { revision: h.revision, accepted: d.after });
    const bytes = await readFile(undoPath(house, id));
    if (digest(bytes) !== d.before) throw new ProposalError('impossible', `the saved previous version of '${id}' is damaged; nothing was changed`);
    const decision = { ...d, undone: (opt.now ?? new Date()).toISOString() };
    await save(house, { ...p, status: 'accepted', decision });
    try { await commitHouse(h.file, h.bytes, bytes); }
    catch (e) { await save(house, { ...p, status: 'accepted', decision: d }).catch(() => {}); throw e; }
    await save(house, { ...p, status: 'undone', decision });
    await rm(undoPath(house, id), { force: true });
    recordRevision(h.file, bytes.toString('utf8'), d.before!);
    return { revision: d.before!, previous: h.revision, groups: d.groups! };
  });
}
