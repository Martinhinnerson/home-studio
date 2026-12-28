// home-studio ha draft <project|house.yaml> merge   (#811)
// The house here and Home Assistant's draft, both changed since the last sync, combined thing by thing (core/combine.ts)
// from the text both started with. The result goes into the house here, on its own text; sending it is a separate push.
import { parse } from 'yaml';
import { changeGroups, changeList, changesAt, changeLine, type ChangeList } from '../app/change-list.ts';
import { applyUnlocks, certaintyCheck, findMarked, parseUnlock, QUANTITIES, type CertaintyResult, type Unlock } from '../core/certainty.ts';
import { elements } from '../core/alternatives.ts';
import { combineInto, type Pick as Choice } from '../core/combine.ts';
import { HouseDocument } from '../core/document.ts';
import type { HaTarget } from '../io/publish-target.ts';
import { autoSnapshot } from '../io/snapshots.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { DraftError, haDraftHelp, look, pullContext, writeSync, type DraftResult, type DraftStatus, type Expected } from './ha-draft.ts';

export interface MergeOpts {
  target?: HaTarget; now?: Date; expect?: Expected;
  /** false: only what it would do */
  write?: boolean;
  /** for everything both changed; `mine` and `theirs` name single things and go first */
  take?: Choice; mine?: string[]; theirs?: string[];
  /** "<id>:<quantity>", said by a person who may change a confirmed measurement */
  unlock?: string[];
  /** a confirmed measurement here that their change would alter stays, and the rest is combined, instead of a refusal */
  keepConfirmed?: boolean;
  /** give the combined text too, for a list in the person's own words */
  text?: boolean;
}
/** What both sides changed: the merge's name for it, and what each side did. */
export interface MergeQuestion { key: string; mine: string[]; theirs: string[] }
export interface MergeOutcome extends DraftStatus {
  action: 'merge';
  /** `pull`, `push`: only one side changed, nothing to combine */
  done: 'written' | 'dry-run' | 'nothing' | 'refused';
  refused?: string; next?: 'pull' | 'push';
  /** both changed these and nobody chose: nothing is written */
  questions: MergeQuestion[];
  settled: { key: string; took: Choice }[];
  /** what comes into the house here, and what of it Home Assistant does not have yet */
  incoming?: ChangeList; outgoing?: ChangeList;
  /** "<id>:<quantity>" of the confirmed measurements that need --unlock */
  locked?: string[];
  /** with `keepConfirmed`: "<id>:<quantity>" of those that stay as they are here, though Home Assistant changed them */
  kept?: string[];
  /** with `text`: the house as it would be, or is, written here */
  text?: string;
  /** refused because of that: no version could be kept first */
  noVersion?: true;
  snapshot?: string; warnings: string[]; contextDone?: DraftResult['contextDone'];
}

/** The words of an --unlock, one per quantity. A measurement keeps its confirmed mark when `from`, where the new value was
 *  written, holds it as confirmed. */
function unlocks(given: string[], from: any): Unlock[] {
  return given.flatMap((s) => {
    const u = parseUnlock(s), el = findMarked(from, u.id);
    return (u.quantity === 'all' && el ? [...QUANTITIES[el.kind]] : [u.quantity]).map((quantity) => ({ ...u, quantity, reconfirm: !!el?.confirmed.has(quantity) }));
  });
}
type Hit = CertaintyResult['violations'][number];
const at = (v: { id: string; quantity: string }) => `${v.id}:${v.quantity}`;
const hitText = (v: Hit) => `${at(v)} ${v.why === 'changed' ? `${v.from} → ${v.to}` : 'is no longer confirmed'}`;

export async function draftMerge(houseOrProject: string, o: MergeOpts = {}): Promise<MergeOutcome> {
  const c = await look(houseOrProject, o.target, o.expect), { status, draft } = c, mine = c.local.toString('utf8'), theirs = draft.text;
  const r: MergeOutcome = { ...status, action: 'merge', done: 'nothing', questions: [], settled: [], warnings: [] };
  const no = (refused: string): MergeOutcome => ({ ...r, done: 'refused', refused });
  if (theirs === null) return no('Home Assistant has no draft and no published house to combine with; push sends this one');
  if (status.same) return r;
  if (status.state === 'never-synced') return no(`this house was never synced with this Home Assistant${status.otherInstance ? ` (the last sync was with ${status.otherInstance})` : ''}, so what each side changed is not known; choose one with pull --force or push --force`);
  if (!status.haChanged) return { ...r, next: 'push' };
  if (!status.localChanged) return { ...r, next: 'pull' };
  if (c.base === null) return no('the text of the last sync is not kept (it was made before this program kept it), so what each side changed is not known and nothing is guessed; choose one with pull --force or push --force. The next sync keeps it');

  const pick = (key: string): Choice | undefined => (o.mine?.includes(key) ? 'mine' : o.theirs?.includes(key) ? 'theirs' : o.take);
  const twice = o.mine?.find((k) => o.theirs?.includes(k));
  if (twice) return no(`${twice} is given to both --mine and --theirs`);
  const asked = new Set<string>();
  let m = combineInto(c.base, mine, theirs, (k) => { asked.add(k); return pick(k); });
  if (m.kind === 'failed') return no(m.why === 'unreadable' ? 'one of the two is not a house that can be read, so they cannot be combined' : 'the two do not make a house that can be read; nothing was changed');
  const wrong = [...(o.mine ?? []), ...(o.theirs ?? [])].find((k) => !asked.has(k));
  if (wrong !== undefined) return no(`${wrong} is not a thing that both changed${asked.size ? `; these are: ${[...asked].join(', ')}` : ''}`);
  if (m.kind === 'conflict') {
    const [ours, other] = [changeList(c.base, mine), changeList(c.base, theirs)];
    const did = (l: ChangeList, key: string, now: unknown) => { const x = changesAt(l, key).map(changeLine); return x.length ? x : [now === undefined ? 'Removed' : 'Changed']; };
    return { ...no(''), refused: `both changed ${m.conflicts.length === 1 ? 'the same thing' : `the same ${m.conflicts.length} things`}; choose for each`, questions: m.conflicts.map((x) => ({ key: x.key, mine: did(ours, x.key, x.current), theirs: did(other, x.key, x.alternative) })) };
  }

  // what a person measured, here or there, is not changed by the other side's edit without a word
  const [B, M, T] = [c.base, mine, theirs].map((x) => parse(x));
  let given: { here: Unlock[]; there: Unlock[] };
  try { given = { here: unlocks(o.unlock ?? [], T), there: unlocks(o.unlock ?? [], M) }; } catch (e) { return no((e as Error).message); }
  const checks = (text: string) => { const R = parse(text); return [certaintyCheck(M, R, given.here), certaintyCheck(T, R, given.there)] as const; };
  let [here, there] = checks(m.text);
  if (o.keepConfirmed) {
    const held = [...here.violations.map(at), ...here.deleted.flatMap((d) => d.confirmed.map((quantity) => at({ id: d.id, quantity }))).filter((x) => !o.unlock?.includes(x))];
    const places = new Map([...elements(M, B)].map(([key, e]) => [JSON.stringify(e.path), key]));
    const leave = new Set(held.flatMap((x) => { const el = findMarked(M, x.slice(0, x.lastIndexOf(':'))), key = el && places.get(JSON.stringify(el.path)); return key ? [key] : []; }));
    const less = leave.size ? combineInto(c.base, mine, theirs, pick, leave) : m;
    if (leave.size && less.kind === 'ok') { m = less; [here, there] = checks(m.text); r.kept = held; }
  }
  r.settled = m.settled.map((s) => ({ key: s.conflict.key, took: s.pick }));
  const done = new Set(certaintyCheck(B, M).violations.map(at));                 // changed here on purpose, unlocked then
  const hits = [...here.violations, ...there.violations.filter((v) => !done.has(at(v)) && !here.violations.some((w) => at(w) === at(v)) && !r.kept?.includes(at(v)))];
  if (hits.length) return { ...no(`confirmed measurements would change: ${hits.map(hitText).join('; ')}. A person measured these: change them only when the owner says so, with --unlock ${hits.map(at).join(',')}`), locked: hits.map(at) };
  for (const d of here.deleted) if (d.confirmed.length) r.warnings.push(`${d.id} goes away, with confirmed ${d.confirmed.join(', ')}`);
  let text = m.text;
  if (here.unlocked.length || there.unlocked.length) { const doc = HouseDocument.parse(text); applyUnlocks(doc, here); applyUnlocks(doc, there); text = doc.toString(); }

  if (o.text) r.text = text;
  r.incoming = changeList(mine, text); r.outgoing = changeList(theirs, text);
  if (!o.write) return { ...r, done: 'dry-run' };
  const snap = autoSnapshot(status.house, 'before-ha-pull', { minutes: 0, ...(o.now ? { now: o.now } : {}) });
  if (!snap.entry) return { ...no(`no version could be kept first (${snap.error ?? snap.skipped}); nothing was written`), noVersion: true };
  try { await commitHouse(status.house, c.local, text); } catch (e) {
    if (e instanceof CommitConflict) throw new DraftError(`not written: ${e.message}`, 2, { code: 'changed' });
    throw new DraftError(`cannot write ${status.house}: ${(e as Error).message}`, 1);
  }
  // both sides now start from Home Assistant's draft: what the result has besides is a change made here, for push to send
  r.warnings.push(...await writeSync(status, { url: status.url, revision: draft.revision, at: (o.now ?? new Date()).toISOString() }, theirs));
  const ctx = { done: 'recorded' as const, same: false, house: r.house, warnings: r.warnings, contextDone: r.contextDone, ...(r.context ? { context: r.context } : {}) };
  await pullContext({ ...c, local: Buffer.from(text) }, ctx, {});                // the neighbours' file, when it is missing here
  return { ...r, done: 'written', snapshot: snap.entry.id, contextDone: ctx.contextDone, ...(ctx.context ? { context: ctx.context } : {}) };
}

const quoted = (s: string) => (/^[\w./:@#+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
function listText(title: string, l: ChangeList): string[] {
  const n = l.changes.length;
  return [`${title}: ${n ? `${n} thing${n === 1 ? '' : 's'}` : l.ids ? 'only ids' : 'nothing'}`,
    ...changeGroups(l).flatMap((g) => [`  ${g.title}`, ...g.lines.map((x) => `    ${x}`)])];
}

export function mergeText(r: MergeOutcome): string {
  const L: string[] = [];
  if (r.done === 'refused') {
    L.push(`merge: nothing written: ${r.refused}`);
    for (const q of r.questions) L.push(`  ${q.key}`, ...q.mine.map((x, i) => `    ${i ? '      ' : 'mine  '}  ${x}`), ...q.theirs.map((x, i) => `    ${i ? '      ' : 'theirs'}  ${x}`));
    if (r.questions.length) L.push(`Choose with --mine or --theirs for each, for example --mine ${quoted(r.questions[0]!.key)}, or for all with --take mine or --take theirs.`);
  } else if (r.done === 'nothing') {
    L.push(r.next ? `merge: nothing to combine: only ${r.next === 'pull' ? 'Home Assistant' : 'the house here'} changed since the last sync (${r.next} it)` : 'merge: nothing to combine: both are the same house');
  } else {
    L.push(r.done === 'written' ? `merged into ${r.house} (version ${r.snapshot} kept before)` : 'merge: would combine both; nothing changed yet');
    if (r.incoming) L.push(...listText('Into the house here', r.incoming));
    if (r.outgoing) L.push(...listText('To send to Home Assistant afterwards', r.outgoing));
    for (const s of r.settled) L.push(`  both changed ${s.key}: ${s.took === 'mine' ? 'yours is kept' : 'Home Assistant\'s is taken'}`);
    if (r.contextDone === 'restored') L.push(`  neighbours file ${r.context!.path}: written from Home Assistant`);
    L.push(r.done === 'written' ? 'Not sent: send it with ha draft push.' : 'Add --write to do it.');
  }
  for (const w of r.warnings) L.push(`warning: ${w}`);
  return L.join('\n');
}

export async function runHaMerge(argv: string[], o: { target?: HaTarget; log?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const log = o.log ?? console.log, err = o.err ?? console.error;
  const bad = (why: string) => { err(`ha draft merge: ${why}\n${haDraftHelp}`); return 2; };
  const pos: string[] = [], m: MergeOpts = { ...(o.target ? { target: o.target } : {}), mine: [], theirs: [], unlock: [] };
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (a === '--write') m.write = true;
    else if (a === '--dry-run') { /* what it does without --write */ }
    else if (['--take', '--mine', '--theirs', '--unlock'].includes(a)) {
      const v = argv[++i];
      if (!v || v.startsWith('--')) return bad(`${a} needs a value`);
      if (a === '--take') { if (v !== 'mine' && v !== 'theirs') return bad('--take is mine or theirs'); m.take = v; }
      else if (a === '--mine') m.mine!.push(v);
      else if (a === '--theirs') m.theirs!.push(v);
      else m.unlock!.push(...v.split(',').filter(Boolean));
    } else if (a.startsWith('--')) return bad(`unknown option ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 2) return bad('give one house');
  if (m.write && argv.includes('--dry-run')) return bad('--write or --dry-run, not both');
  try {
    const r = await draftMerge(pos[0]!, m);
    if (json) log(JSON.stringify(r, null, 2)); else (r.done === 'refused' ? err : log)(mergeText(r));
    return r.done === 'refused' ? 2 : 0;
  } catch (e) {
    err(`ha draft merge: ${(e as Error).message}`);
    return e instanceof DraftError ? e.status : 1;
  }
}
