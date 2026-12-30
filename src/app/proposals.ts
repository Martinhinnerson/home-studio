// Agent proposals (D4, #236): groups of ordinary edit operations bound to one revision of the house, reviewed against it
// and accepted whole or in part. Pure: text and a proposal go in, plain data comes out. Files, locks and the clock are in
// src/cli/proposal-store.ts; the CLI, an MCP adapter and an editor view share both.
//
// Groups. A group's operations refer to the house as it is after the groups it `requires`, never after an independent
// one. Each group is staged with only what it requires, and the entry every reference reached there is pinned. When
// groups are combined, or the proposal is re-checked on a newer revision, a reference follows its pinned entry (its id,
// or its unchanged content) to where it is now; if that entry is gone, changed or ambiguous the operation fails.
import { HouseDocument, HouseError } from '../core/index.ts';
import * as ops from '../core/edit-ops.ts';
import type { Path } from '../core/document.ts';
import type { HealthIssue, HealthReport } from '../core/health.ts';
import { CommandError, stageCommands, type EditCommand } from './commands.ts';
import { findPinned, firstTree, floorOf, itemUid, nameOf, nextTree, pathKey, pinOf, srcName, type TargetPin, type TrackedNode, type Tree } from './house-track.ts';

export const PROPOSAL_FORMAT = 'home-studio/proposal';
export const PROPOSAL_VERSION = 1;
export const MAX_GROUPS = 20, MAX_OPS = 100;

export type ProposalStatus = 'open' | 'accepting' | 'accepted' | 'rejected' | 'undone';
export interface ProposalGroup { id: string; title: string; requires: string[]; ops: EditCommand[] }
/** Per operation: the entries its reference fields reached, and the entries it changed. */
export interface OpPin { refs: Record<string, string>; touched: string[] }
export interface ProposalDecision {
  at: string; note?: string;
  /** accepted: the groups applied, and the house revisions before and after */
  groups?: string[]; before?: string; after?: string; undone?: string;
}
export interface Proposal {
  format: typeof PROPOSAL_FORMAT; version: typeof PROPOSAL_VERSION;
  id: string; title: string; reason: string; by?: string; created: string;
  /** the house file's name (the proposal lives in that file's folder) and the revision it is bound to */
  house: string; revision: string;
  /** earlier revisions it was bound to, oldest first */
  rebased?: string[];
  status: ProposalStatus;
  groups: ProposalGroup[];
  pins: Record<string, OpPin[]>;
  targets: Record<string, TargetPin>;
  decision?: ProposalDecision;
}
export interface ProposalInput { title: string; reason: string; by?: string; groups: ProposalGroup[] }

export type ProposalErrorCode = 'invalid_input' | 'missing_dependency' | 'drop_refs_required' | 'stale_revision' | 'not_found' | 'ambiguous' | 'impossible' | 'not_open' | 'io_failed';
/** Exit codes, as `edit` and `do` have them. */
export const PROPOSAL_EXIT: Record<ProposalErrorCode, number> = { io_failed: 1, invalid_input: 2, missing_dependency: 2, drop_refs_required: 2, stale_revision: 3, not_found: 4, ambiguous: 5, impossible: 6, not_open: 6 };
export class ProposalError extends Error {
  constructor(readonly code: ProposalErrorCode, message: string, readonly details: Record<string, unknown> = {}) { super(message); }
}
const bad = (message: string, details = {}): never => { throw new ProposalError('invalid_input', message, details); };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
const GROUP = /^[A-Za-z][\w-]{0,40}$/;

// ---- the input and the file ---------------------------------------------------------------------

function line(v: unknown, field: string, max: number, optional = false): string {
  if (v === undefined && optional) return '';
  if (typeof v !== 'string' || !v.trim()) return bad(`give a ${field}`, { field });
  if (v.length > max) return bad(`${field} is longer than ${max} characters`, { field });
  return v.trim();
}
function parseGroups(v: unknown): ProposalGroup[] {
  if (!Array.isArray(v) || !v.length || v.length > MAX_GROUPS) return bad(`groups is a list of 1 to ${MAX_GROUPS} groups`, { field: 'groups' });
  const groups = v.map((g): ProposalGroup => {
    if (!isObj(g)) return bad('a group is {id, title, requires?, ops}', { field: 'groups' });
    for (const k of Object.keys(g)) if (!['id', 'title', 'requires', 'ops'].includes(k)) bad(`a group has no field '${k}'`, { field: k });
    if (typeof g.id !== 'string' || !GROUP.test(g.id)) return bad('a group id is a short name: a letter, then letters, digits, _ or -', { field: 'id' });
    if (!Array.isArray(g.ops) || !g.ops.length || !g.ops.every(isObj)) return bad(`group ${g.id}: ops is a list of edit operations`, { group: g.id, field: 'ops' });
    const requires = g.requires ?? [];
    if (!Array.isArray(requires) || !requires.every((r) => typeof r === 'string')) return bad(`group ${g.id}: requires is a list of group ids`, { group: g.id, field: 'requires' });
    return { id: g.id, title: line(g.title ?? g.id, 'group title', 120), requires: [...new Set(requires as string[])], ops: g.ops as EditCommand[] };
  });
  const ids = new Set(groups.map((g) => g.id));
  if (ids.size !== groups.length) bad('two groups have the same id', { field: 'groups' });
  for (const g of groups) for (const r of g.requires) if (!ids.has(r)) bad(`group ${g.id} requires '${r}', which is not a group`, { group: g.id, field: 'requires' });
  if (groups.reduce((n, g) => n + g.ops.length, 0) > MAX_OPS) bad(`a proposal has at most ${MAX_OPS} operations`, { field: 'groups' });
  return inOrder(groups);
}
/** What `create` reads: {title, reason, by?, groups: [{id, title?, requires?, ops}]}, or `ops` for a single group. */
export function parseProposalInput(v: unknown): ProposalInput {
  if (!isObj(v)) return bad('expected {"title", "reason", "groups": [{"id", "title", "requires", "ops"}]}');
  for (const k of Object.keys(v)) if (!['title', 'reason', 'by', 'groups', 'ops'].includes(k)) bad(`a proposal has no field '${k}'`, { field: k });
  if ((v.groups === undefined) === (v.ops === undefined)) bad('give groups, or ops for a single group', { field: 'groups' });
  const by = line(v.by, 'by', 80, true);
  return { title: line(v.title, 'title', 120), reason: line(v.reason, 'reason', 1000), ...(by ? { by } : {}), groups: parseGroups(v.groups ?? [{ id: 'main', title: v.title, ops: v.ops }]) };
}
/** Checks a proposal read from disk. */
export function parseProposal(v: unknown): Proposal {
  if (!isObj(v) || v.format !== PROPOSAL_FORMAT) return bad(`not a ${PROPOSAL_FORMAT} file`);
  if (v.version !== PROPOSAL_VERSION) return bad(`proposal format version ${v.version} is not supported (this one reads ${PROPOSAL_VERSION})`);
  if (typeof v.id !== 'string' || !ID.test(v.id) || typeof v.revision !== 'string' || typeof v.house !== 'string' || !['open', 'accepting', 'accepted', 'rejected', 'undone'].includes(v.status)) return bad('damaged proposal file');
  const groups = parseGroups(v.groups);
  if (!isObj(v.pins) || !isObj(v.targets) || groups.some((g) => !Array.isArray(v.pins[g.id]) || v.pins[g.id].length !== g.ops.length || !v.pins[g.id].every((p: any) => isObj(p) && isObj(p.refs) && Array.isArray(p.touched)))) return bad('the proposal file was edited by hand: its references are not recorded. Create it again');
  return { ...(v as Proposal), groups };
}

/** Required groups first, else the order given. */
function inOrder(groups: ProposalGroup[]): ProposalGroup[] {
  const out: ProposalGroup[] = [], open = new Set<string>();
  const add = (g: ProposalGroup) => {
    if (out.includes(g)) return;
    if (open.has(g.id)) bad(`groups require each other in a circle: ${[...open, g.id].join(' -> ')}`, { group: g.id, field: 'requires' });
    open.add(g.id);
    for (const r of g.requires) add(groups.find((x) => x.id === r)!);
    open.delete(g.id);
    out.push(g);
  };
  groups.forEach(add);
  return out;
}
/** A group with everything it requires, in order. */
function closure(groups: ProposalGroup[], id: string): ProposalGroup[] {
  const want = new Set<string>();
  const add = (x: string) => { if (!want.has(x)) { want.add(x); groups.find((g) => g.id === x)!.requires.forEach(add); } };
  add(id);
  return groups.filter((g) => want.has(g.id));
}
/** The chosen groups in order (all without a choice). A missing requirement is an error, never added silently. */
export function selectGroups(p: Pick<Proposal, 'groups'>, chosen?: readonly string[]): ProposalGroup[] {
  if (!chosen) return p.groups;
  if (!chosen.length) bad('choose at least one group', { field: 'groups' });
  for (const c of chosen) if (!p.groups.some((g) => g.id === c)) throw new ProposalError('not_found', `there is no group '${c}'`, { groups: p.groups.map((g) => g.id) });
  const need = new Set(chosen.flatMap((c) => closure(p.groups, c).map((g) => g.id)));
  const missing = [...need].filter((g) => !chosen.includes(g));
  if (missing.length) {
    const all = p.groups.map((g) => g.id).filter((g) => need.has(g));
    throw new ProposalError('missing_dependency', `the chosen groups also need ${missing.join(', ')}: choose ${all.join(',')}`, { missing, groups: all });
  }
  return p.groups.filter((g) => need.has(g.id));
}

// ---- references of an operation -----------------------------------------------------------------

const REF_FIELDS = ['id', 'wall', 'opening', 'room', 'sensor', 'stair', 'roof', 'dormer', 'window', 'solar', 'balcony', 'block', 'chimney', 'feature', 'gate', 'building', 'ramp', 'point', 'line'] as const;
/** The fields of an op that name an existing entry (not an alias, not the id of a new thing). */
function refFields(c: Record<string, any>): string[] {
  if (c.op === 'paint') return [];             // names things of any kind (#1004): it must have changed the same ones as before
  const op = String(c.op), makes = op.endsWith('.add') || op.startsWith('material.') || op === 'house.init';
  // `line` and `point` are also coordinates in some ops, so only text counts
  return REF_FIELDS.filter((f) => typeof c[f] === 'string' && !c[f].startsWith('@') && !(makes && (f === 'id' || f === 'building')));
}
/** Where a reference points in the document now; null when only the op itself can tell. */
function refPath(doc: HouseDocument, tree: Tree, c: Record<string, any>, field: string): Path | null {
  const s = c[field] as string, raw = tree.raw;
  const attempt = (fn: () => Path): Path | null => { try { const p = fn(); return tree.byPath.has(pathKey(p)) ? p : null; } catch { return null; } };
  if (field === 'room') return attempt(() => { const t = ops.findRoom(raw, s, typeof c.floor === 'string' ? c.floor : undefined); return ['floors', t.fi, 'rooms', t.ri]; });
  if (field === 'wall') return attempt(() => { const t = ops.parseWallRef(raw, s); return ['floors', t.fi, 'walls', t.wi]; });
  if (field === 'opening') return attempt(() => { const t = ops.parseOpeningRef(raw, s); return ['floors', t.fi, 'walls', t.wi, 'openings', t.j]; });
  for (const [path, uid] of [...tree.byPath.values()].map((n) => [n.path, itemUid(tree, n)] as const)) if (uid === s) return path;
  return /\[\d+\]$/.test(s) ? attempt(() => doc.pathOf(s)) : null;
}

/** In a pin's `touched`: an entry that is not in this revision, with the reason. */
const LOST = '!';
/** A pin of an older revision in this one's tokens. A reference whose entry cannot be found is an error at once; a
 *  changed neighbour only matters to an operation that nothing else identifies (see `after` below). */
function carryPin(base: Tree, targets: Record<string, TargetPin>, pin: OpPin, at: { group: string; index: number }, changed: Set<string>): OpPin {
  const refs = Object.entries(pin.refs).map(([field, token]) => {
    if (!token.startsWith('b:')) return [field, token];
    const hit = findPinned(base, targets, token);
    if ('error' in hit) throw new ProposalError(hit.error === 'ambiguous' ? 'ambiguous' : 'impossible', hit.message, { ...at, field });
    if (hit.changed) changed.add(nameOf(base, hit.node));
    return [field, hit.node.token];
  });
  const touched = pin.touched.map((token) => {
    if (!token.startsWith('b:')) return token;
    const hit = findPinned(base, targets, token);
    return 'error' in hit ? LOST + hit.message : hit.node.token;
  });
  return { refs: Object.fromEntries(refs), touched };
}

// ---- staging ------------------------------------------------------------------------------------

interface Step { group: string; index: number; op: EditCommand; pin?: OpPin }
interface Followed { group: string; op: number; field: string; from: string; to: string }
interface Run { document: HouseDocument; changes: Record<string, unknown>[]; warnings: string[]; base: Tree; final: Tree; ops: EditCommand[]; pins: OpPin[]; followed: Followed[]; touchedBy: Map<string, Set<string>> }

/** Stages the steps as one batch. A step with a pin (in this revision's tokens) must reach its pinned entries. */
function run(text: string, steps: Step[]): Run {
  let base: Tree | undefined, tree!: Tree;
  const pins: OpPin[] = [], outOps: EditCommand[] = [], followed: Followed[] = [], touchedBy = new Map<string, Set<string>>();
  let failure: ProposalErrorCode | undefined;
  const fail = (code: 'missing' | 'ambiguous', message: string): never => { failure = code === 'ambiguous' ? 'ambiguous' : 'impossible'; throw new Error(message); };
  try {
    const staged = stageCommands(text, steps.map((s) => s.op), false, {
      before(i, command, doc) {
        if (!base) base = tree = firstTree(doc.raw());
        const { pin, group, index } = steps[i];
        let c: Record<string, any> = command;
        const refs: Record<string, string> = {};
        for (const field of refFields(command)) {
          const path = refPath(doc, tree, c, field), here = path && tree.byPath.get(pathKey(path))!;
          const want = pin?.refs[field];
          if (want === undefined) { if (here) refs[field] = here.token; continue; }
          const token = want, node = tree.byToken.get(token);
          if (!node) return fail('missing', `${c[field]} no longer exists here: an earlier operation removed it`);
          refs[field] = token;
          if (here?.token === token) continue;
          const to = field === 'room' ? String(node.own.key) : nameOf(tree, node);
          c = { ...c, [field]: to, ...(field === 'room' ? { floor: floorOf(tree, node) } : {}) };
          const again = refPath(doc, tree, c, field);
          if (!again || tree.byPath.get(pathKey(again))!.token !== token) return fail('ambiguous', `${command[field]} cannot be named without doubt here`);
          followed.push({ group, op: index, field, from: String(command[field]), to });
        }
        pins[i] = { refs, touched: [] };
        outOps[i] = c as EditCommand;
        return c;
      },
      after(i, doc) {
        const { pin, group, index, op } = steps[i];
        const next = nextTree(tree, doc.raw(), `${group}#${index}`);
        // a reference only the op understands (a roof by its name): it must have changed the same entries as before
        const fields = refFields(op as Record<string, any>), blind = fields.some((f) => !(f in pins[i].refs)) || (!fields.length && !op.op.endsWith('.add'));
        if (pin && blind) {
          const lost = pin.touched.find((t) => t.startsWith(LOST));
          if (lost) fail('missing', lost.slice(LOST.length));
          const want = [...pin.touched].sort();
          if (want.join() !== next.touched.join()) fail('missing', `${op.op} would now change ${next.touched.map((t) => nameOf(tree, tree.byToken.get(t)!)).join(', ') || 'nothing'}, not what it was proposed for`);
        }
        pins[i].touched = next.touched;
        const made = [...next.tree.byToken.keys()].filter((t) => !tree.byToken.has(t));
        const set = touchedBy.get(group) ?? new Set<string>();
        for (const t of [...next.touched, ...made]) set.add(t);
        touchedBy.set(group, set);
        tree = next.tree;
      },
    });
    return { ...staged, base: base!, final: tree, ops: outOps, pins, followed, touchedBy };
  } catch (e) {
    if (e instanceof HouseError) throw new ProposalError('invalid_input', e.message);
    if (!(e instanceof CommandError)) throw e;
    const s = steps[Math.max(0, e.index)];
    throw new ProposalError(failure ?? 'invalid_input', e.message, { group: s.group, index: s.index, target: e.target.slice(0, 128), ...(e.field ? { field: e.field } : {}) });
  }
}

const stepsOf = (groups: ProposalGroup[], pins: Record<string, OpPin[]>): Step[] => groups.flatMap((g) => g.ops.map((op, index) => ({ group: g.id, index, op, pin: pins[g.id]?.[index] })));

/** Stages each group with only what it requires and pins its references; then all together. With `prior` (another
 *  revision's pins) the references are followed and the operations rewritten where a position moved. */
function bind(text: string, groups: ProposalGroup[], prior?: Pick<Proposal, 'pins' | 'targets'>) {
  const pins: Record<string, OpPin[]> = {}, targets: Record<string, TargetPin> = {}, out: ProposalGroup[] = [];
  const results: GroupCheck[] = [], base = firstTree(HouseDocument.parse(text).raw());
  const need = (tree: Tree, token: string) => {
    for (let n: TrackedNode | undefined = tree.byToken.get(token); n && n.token !== 'b:' && !targets[n.token]; n = n.parent) targets[n.token] = pinOf(tree, n);
  };
  for (const g of groups) {
    try {
      const blocked = g.requires.find((r) => !pins[r]);
      if (blocked) throw new ProposalError('impossible', `it requires ${blocked}, which does not apply`, { group: g.id });
      const lead = stepsOf(closure(groups, g.id).filter((x) => x.id !== g.id).map((x) => out.find((o) => o.id === x.id)!), pins);
      const changed = new Set<string>();
      const r = run(text, [...lead, ...g.ops.map((op, index): Step => ({ group: g.id, index, op,
        pin: prior && carryPin(base, prior.targets, prior.pins[g.id][index], { group: g.id, index }, changed) }))]);
      pins[g.id] = r.pins.slice(lead.length);
      out.push({ ...g, ops: r.ops.slice(lead.length) });
      for (const p of pins[g.id]) for (const t of [...Object.values(p.refs), ...p.touched]) if (t.startsWith('b:')) need(r.base, t);
      const moved = r.followed.filter((f) => f.group === g.id).map(({ group: _g, ...f }) => f);
      results.push({ id: g.id, ok: true, ...(moved.length ? { followed: moved } : {}), ...(changed.size ? { changed_since: [...changed] } : {}) });
    } catch (e) {
      if (!(e instanceof ProposalError)) throw e;
      if (!prior) throw e;
      results.push({ id: g.id, ok: false, error: { code: e.code, message: e.message, ...e.details } });
    }
  }
  return { pins, targets, groups: out, results };
}
export interface GroupCheck {
  id: string; ok: boolean;
  /** references that now have another name or position */
  followed?: { op: number; field: string; from: string; to: string }[];
  /** targets still found by their id or key, whose content is different now */
  changed_since?: string[];
  error?: { code: ProposalErrorCode; message: string } & Record<string, unknown>;
}

/** Binds an input to the house text of `revision`. Every group must apply with only what it requires, and all together. */
export function createProposal(text: string, revision: string, input: ProposalInput, meta: { id: string; house: string; created: string }): Proposal {
  const groups = parseGroups(input.groups);
  const { pins, targets } = bind(text, groups);
  try { run(text, stepsOf(groups, pins)); } catch (e) {
    if (e instanceof ProposalError) throw new ProposalError(e.code, `the groups do not apply together: ${e.message}. Let one require the other, or make two proposals`, e.details);
    throw e;
  }
  return { format: PROPOSAL_FORMAT, version: PROPOSAL_VERSION, ...meta, title: input.title, reason: input.reason, ...(input.by ? { by: input.by } : {}), revision, status: 'open', groups, pins, targets };
}

export interface RecheckResult { ok: boolean; stale: boolean; groups: GroupCheck[]; error?: { code: ProposalErrorCode; message: string }; proposal?: Proposal }
/** Tries a proposal on another revision. Every reference follows its own entry or fails; nothing is retargeted. When all
 *  groups apply, `proposal` is the same proposal bound to that revision (the caller stores it, or not). */
export function recheckProposal(text: string, revision: string, p: Proposal): RecheckResult {
  const stale = revision !== p.revision;
  const { pins, targets, groups, results } = bind(text, p.groups, p);
  if (!results.every((g) => g.ok)) return { ok: false, stale, groups: results };
  try { run(text, stepsOf(groups, pins)); } catch (e) {
    if (!(e instanceof ProposalError)) throw e;
    return { ok: false, stale, groups: results, error: { code: e.code, message: `the groups no longer apply together: ${e.message}` } };
  }
  return { ok: true, stale, groups: results, proposal: stale ? { ...p, revision, rebased: [...(p.rebased ?? []), p.revision], groups, pins, targets } : p };
}

// ---- review -------------------------------------------------------------------------------------

export interface BindingRef { ref: string; at: string; to?: string }
export interface ObjectChange { id: string; change: 'added' | 'changed' | 'removed'; kind: string; floor?: string; groups: string[]; fields?: Record<string, [unknown, unknown]>; entry?: Record<string, unknown> }
export interface ProposalReview {
  objects: ObjectChange[];
  refs: {
    /** remaining entries whose position or derived uid is another one afterwards (those with their own id keep it) */
    renamed: { from: string; to: string }[];
    /** Home Assistant bindings: `lost` are gone from the house (`to`: replaced by), `kept` are on changed objects */
    lost: BindingRef[]; added: BindingRef[]; kept: BindingRef[];
  };
  warnings: string[];
  health?: { new: HealthIssue[]; resolved: HealthIssue[]; before: HealthReport['counts']; after: HealthReport['counts'] };
}
export interface StagedProposal { groups: string[]; ops: EditCommand[]; document: HouseDocument; text: string; changes: Record<string, unknown>[]; review: ProposalReview; before: Tree; after: Tree }

const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/, FILE = /\.(glb|gltf|png|jpe?g|webp|svg|pdf|ya?ml|json)$/;
const NOT_BINDINGS = new Set(['name', 'label', 'model', 'image', 'file', 'title']);
/** Every Home Assistant reference in an entry's own content: slot -> entity id (or "area:<id>" for a room's area). */
function bindings(n: TrackedNode): Map<string, string> {
  const out = new Map<string, string>();
  const scan = (v: unknown, at: string) => {
    if (typeof v === 'string') { if (ENTITY.test(v) && !FILE.test(v)) out.set(at, v); }
    else if (Array.isArray(v)) v.forEach((x, i) => scan(x, `${at}[${i}]`));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) { if (NOT_BINDINGS.has(k)) continue; if (ENTITY.test(k)) out.set(`${at}.${k}`, k); scan(x, `${at}.${k}`); }
  };
  for (const [k, v] of Object.entries(n.own)) {
    if (k === 'id' || NOT_BINDINGS.has(k.split('.').at(-1)!)) continue;
    if (k === 'area' && n.list === 'rooms') { if (typeof v === 'string' && v) out.set(k, `area:${v}`); } else scan(v, k);
  }
  return out;
}

function review(r: Run): ProposalReview {
  const { base, final } = r;
  const by = (t: string) => [...r.touchedBy].filter(([, set]) => set.has(t)).map(([g]) => g);
  const objects: ObjectChange[] = [], renamed: { from: string; to: string }[] = [];
  const lost: BindingRef[] = [], added: BindingRef[] = [], kept: BindingRef[] = [];
  const count = (t: Tree) => { const m = new Map<string, number>(); for (const n of t.byToken.values()) for (const ref of bindings(n).values()) m.set(ref, (m.get(ref) ?? 0) + 1); return m; };
  const had = count(base), has = count(final);
  const at = (t: Tree, n: TrackedNode, slot: string) => `${nameOf(t, n)}.${slot}`;
  const of = (t: Tree, n: TrackedNode) => ({ kind: n.list || 'house', ...(floorOf(t, n) ? { floor: floorOf(t, n) } : {}) });
  for (const [token, a] of base.byToken) {
    const b = final.byToken.get(token), was = bindings(a), now = b ? bindings(b) : new Map<string, string>();
    for (const [slot, ref] of was) if ((has.get(ref) ?? 0) < had.get(ref)! && now.get(slot) !== ref) lost.push({ ref, at: at(base, a, slot), ...(now.has(slot) ? { to: now.get(slot) } : {}) });
    if (!b) { objects.push({ id: nameOf(base, a), change: 'removed', ...of(base, a), groups: by(token) }); continue; }
    const fields: Record<string, [unknown, unknown]> = {};
    for (const k of new Set([...Object.keys(a.own), ...Object.keys(b.own)])) {
      if (k === 'id' && a.own.id === undefined) continue;   // the id an edit gives what it changes (D5)
      if (JSON.stringify(a.own[k]) !== JSON.stringify(b.own[k])) fields[k] = [a.own[k] ?? null, b.own[k] ?? null];
    }
    if (Object.keys(fields).length) {
      objects.push({ id: nameOf(base, a), change: 'changed', ...of(final, b), groups: by(token), fields });
      for (const [slot, ref] of now) if (was.get(slot) === ref) kept.push({ ref, at: at(final, b, slot) });
    }
    const from = itemUid(base, a) ?? srcName(base, a), to = itemUid(final, b) ?? srcName(final, b);
    const durable = a.id !== undefined && a.id === b.id;
    if (from !== to && !durable && token !== 'b:') renamed.push({ from, to });
  }
  for (const [token, n] of final.byToken) {
    if (!base.byToken.has(token)) {
      const { id: _id, ...entry } = n.own;
      objects.push({ id: nameOf(final, n), change: 'added', ...of(final, n), groups: by(token), entry });
    }
    const was = base.byToken.get(token), old = was ? bindings(was) : undefined;
    for (const [slot, ref] of bindings(n)) if ((had.get(ref) ?? 0) < has.get(ref)! && old?.get(slot) !== ref) added.push({ ref, at: at(final, n, slot) });
  }
  return { objects, refs: { renamed, lost, added, kept }, warnings: r.warnings };
}

/** Stages the chosen groups (all by default) of a proposal on the revision it is bound to. Nothing is written. */
export function stageProposal(text: string, revision: string, p: Proposal, chosen?: readonly string[]): StagedProposal {
  if (revision !== p.revision) throw new ProposalError('stale_revision', `the house changed since this proposal was made. Run check ${p.id} to try it on the current revision, then check ${p.id} --rebase to bind it there`, { revision, bound: p.revision });
  const groups = selectGroups(p, chosen);
  const { pins } = bind(text, groups);   // taken again from the text: the stored ones serve another revision
  const r = run(text, stepsOf(groups, pins));
  return { groups: groups.map((g) => g.id), ops: r.ops, document: r.document, text: r.document.toString(), changes: r.changes, review: review(r), before: r.base, after: r.final };
}

/** The changed things by the name each side of a before/after picture knows them by: a batch may renumber walls. */
export function changeMarks({ before, after }: Pick<StagedProposal, 'before' | 'after'>): { before: string[]; after: string[]; count: number } {
  const label = (t: Tree, n: TrackedNode) => (n.list === 'rooms' ? String(n.own.key) : itemUid(t, n) ?? srcName(t, n));
  const own = (n: TrackedNode) => { const { id: _id, ...rest } = n.own; return JSON.stringify(rest); };
  const gone = [...before.byToken.values()].filter((n) => n.token !== 'b:' && (!after.byToken.has(n.token) || own(after.byToken.get(n.token)!) !== own(n)));
  const now = [...after.byToken.values()].filter((n) => n.token !== 'b:' && (!before.byToken.has(n.token) || own(before.byToken.get(n.token)!) !== own(n)));
  return { before: gone.map((n) => label(before, n)), after: now.map((n) => label(after, n)), count: new Set([...gone, ...now].map((n) => n.token)).size };
}

/** The bindings accepting would lose without a replacement: these need an explicit yes, as `drop_refs` in an edit. */
export const droppedRefs = (r: ProposalReview) => r.refs.lost.filter((x) => !x.to);

/** New and resolved issues between two health reports of a staged proposal. Ids are compared by entry, so a wall that
 *  only moved up in its list is not a new problem. */
export function healthChange(staged: Pick<StagedProposal, 'before' | 'after'>, before: HealthReport, after: HealthReport): NonNullable<ProposalReview['health']> {
  const names = (t: Tree) => {
    const m = new Map<string, string>();
    for (const n of t.byToken.values()) for (const name of [srcName(t, n), nameOf(t, n), ...(n.list === 'openings' && n.parent?.id ? [`${n.parent.id}.openings[${n.path.at(-1)}]`] : [])]) if (!m.has(name)) m.set(name, n.token);
    return m;
  };
  const keys = (r: HealthReport, t: Tree) => { const m = names(t); return new Map(r.issues.map((i) => [i.ids.length ? `${i.code}:${i.ids.map((x) => m.get(x) ?? x).sort().join()}` : i.id, i])); };
  const a = keys(before, staged.before), b = keys(after, staged.after);
  return { new: [...b].filter(([k]) => !a.has(k)).map(([, i]) => i), resolved: [...a].filter(([k]) => !b.has(k)).map(([, i]) => i), before: before.counts, after: after.counts };
}
