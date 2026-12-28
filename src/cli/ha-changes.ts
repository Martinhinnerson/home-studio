// home-studio ha draft <project|house.yaml> changes [--out FILE]   (#815)
// What changed in Home Assistant's draft since the last sync, as an edit batch: for a house that is made by replaying
// batches, where an edit made in the panel is lost at the next replay. Reads only: the house here, Home Assistant and the
// record of the last sync stay as they are. core/house-batch.ts makes the batch and proves it; here it is given, or, when
// it does not hold everything, what it lacks.
import { existsSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { changeGroups, changeLine, changeList, changesAt, type ChangeList } from '../app/change-list.ts';
import { houseToBatch, unlockOps, type HouseBatch, type Locked, type Op, type Uncovered } from '../core/house-batch.ts';
import { otherWords } from '../core/ha-instance.ts';
import type { HaTarget } from '../io/publish-target.ts';
import { compared, filesOf } from './ha-files.ts';
import { contextPathOf, DraftError, haDraftHelp, look, type Ctx } from './ha-draft.ts';

/** Exit code when Home Assistant's changes cannot all be written as operations. */
export const NOT_WHOLE = 5;
/** How long to look for operations. A house with a few edits takes a second or two. */
const PATIENCE = 180_000;

export interface NotCovered extends Uncovered { /** in words: "Moved Sofa: 0.40 m · Living room" */ words: string[] }
export interface ChangesFile { path: string; state: 'only-in-home-assistant' | 'different-there' | 'here' | 'nowhere' | 'not-known' }
export interface ChangesResult {
  house: string; url: string; haName?: string;
  done: 'nothing' | 'whole' | 'partial' | 'refused';
  refused?: string;
  /** the last sync, and the draft's revision that was read */
  since?: string; haRevision: number;
  /** the texts differ, the houses do not: only comments, order of keys or spacing */
  textOnly?: true;
  /** the house here changed too since then */
  localChanged: boolean;
  changes: ChangeList['changes'];
  /** the operations, one list for each `home-studio edit`. Absent when not everything is covered, unless --partial */
  batches?: Op[][];
  notCovered: NotCovered[];
  /** confirmed measurements that change, for each batch: not unlocked, the replay asks */
  locked: Locked[][];
  deletedConfirmed: HouseBatch['deleted'];
  /** pictures, models and the like that the changes name or that changed there; not fetched */
  files: ChangesFile[];
  out: string[];
}
export interface ChangesOpts { target?: HaTarget; out?: string; partial?: boolean }

const refusal = (c: Ctx): string | undefined => {
  const s = c.status;
  if (s.other) return `${otherWords(s.other, { url: s.url, name: s.haName })}. What changed there since the last sync cannot be told. Ask the owner which one is meant; a pull or push with --this-instance starts anew with this one`;
  if (!s.lastSync) return 'this house was never in step with this Home Assistant, so there is no "since". Send it with push or take Home Assistant\'s with pull first; from then on its changes can be listed';
  if (c.draft.text === null) return 'Home Assistant holds no draft of this house: there is nothing to compare with';
  if (s.haChanged && c.base === null) return 'the text of the last sync is not kept (it was made by an older Home Studio, or the file is damaged), so what changed since then cannot be told. '
    + `${s.localChanged ? 'The house here changed too: keep a copy of it, choose one side with pull --force or push --force' : 'Take Home Assistant\'s house whole with pull'}; that sync keeps its text, and later changes can be listed`;
  return undefined;
};

function filesFor(c: Ctx): ChangesFile[] {
  const was = new Set(filesOf(c.base)), names = filesOf(c.draft.text);
  const out = compared(c.files, names).flatMap((f): ChangesFile[] => {
    const theirs = f.state === 'not-here' || (f.state === 'differs' && f.side !== 'here');
    if (was.has(f.path) && !theirs) return [];
    return [{ path: f.path, state: f.state === 'not-here' ? 'only-in-home-assistant' : f.state === 'differs' ? 'different-there' : f.state === 'missing' ? 'nowhere' : f.state === 'same' || f.state === 'not-there' ? 'here' : 'not-known' }];
  });
  const context = contextPathOf(c.draft.text);
  if (context && context !== contextPathOf(c.base)) out.push({ path: context, state: 'not-known' });
  return out;
}

export async function haChanges(houseOrProject: string, o: ChangesOpts = {}): Promise<ChangesResult> {
  if (o.out && !['.json', '.yaml', '.yml'].includes(extname(o.out).toLowerCase())) throw new DraftError('--out takes a .json or .yaml file', 2);
  const c = await look(houseOrProject, o.target), s = c.status, refused = refusal(c);
  const base: ChangesResult = {
    house: s.house, url: s.url, ...(s.haName ? { haName: s.haName } : {}), done: 'nothing', ...(s.lastSync ? { since: s.lastSync.at } : {}), haRevision: s.haRevision,
    localChanged: s.localChanged, changes: [], notCovered: [], locked: [], deletedConfirmed: [], files: [], out: [],
  };
  if (refused) return { ...base, done: 'refused', refused };
  if (c.base !== null) base.files = filesFor(c);
  if (!s.haChanged || c.base === null || c.draft.text === null) return base;
  const from = c.base, to = c.draft.text, end = Date.now() + PATIENCE;
  let list: ChangeList, b: HouseBatch;
  try { list = changeList(from, to); b = houseToBatch(from, to, () => Date.now() > end); } catch (e) { throw new DraftError(`cannot compare the two houses: ${(e as Error).message}`, 1, { cause: e }); }
  if (b.whole && !b.batches.length) return { ...base, textOnly: true };
  const r: ChangesResult = {
    ...base, done: b.whole ? 'whole' : 'partial', changes: list.changes, locked: b.locked, deletedConfirmed: b.deleted,
    notCovered: b.uncovered.map((u) => ({ ...u, words: changesAt(list, u.thing).map(changeLine) })),
    ...(b.whole || o.partial ? { batches: b.batches } : {}),
  };
  if (o.out && r.batches?.length) r.out = await writeBatches(resolve(o.out), r);
  return r;
}

const short = (v: unknown): string => { const s = v === undefined ? 'nothing' : typeof v === 'string' ? v : JSON.stringify(v); return s.length > 80 ? `${s.slice(0, 77)}...` : s; };
const lackLine = (u: NotCovered): string => (u.what === 'order' ? `the order of ${u.key}: ${u.why}` : `${u.key}: ${u.what === 'missing' ? `not there after the batch (${short(u.there)})` : u.what === 'extra' ? `still there after the batch (${short(u.here)})` : `${short(u.here)} after the batch, ${short(u.there)} in Home Assistant`}: ${u.why}`);

/** One file, or batch-1, batch-2 ... Nothing that is there already is written over. */
async function writeBatches(out: string, r: ChangesResult): Promise<string[]> {
  const batches = r.batches!, ext = extname(out), names = batches.map((_, i) => (batches.length === 1 ? out : `${out.slice(0, -ext.length)}-${i + 1}${ext}`));
  const there = names.find((n) => existsSync(n));
  if (there) throw new DraftError(`${there} is there already; nothing was written. Give another name`, 2);
  const done: string[] = [];
  try { for (const [i, n] of names.entries()) { await writeFile(n, fileText(r, i, ext.toLowerCase() !== '.json'), { flag: 'wx' }); done.push(n); } } catch (e) {
    for (const n of done) await unlink(n).catch(() => {});                 // ours, made a moment ago: some of the batches are no use
    throw new DraftError(`cannot write ${names[done.length]}: ${(e as Error).message}`, 1, { cause: e });
  }
  return names;
}
/** What the file itself says it lacks: short, because the whole file has to go through `home-studio edit`. */
function lacks(r: ChangesResult): string[] {
  const out: string[] = [];
  let size = 0;
  for (const u of r.notCovered) {
    const line = `${u.what === 'order' ? 'the order of ' : ''}${u.key}`.slice(0, 160);
    if ((size += Buffer.byteLength(JSON.stringify(line)) + 6) > 3000) { out.push(`and ${r.notCovered.length - out.length} more, listed by the command`); break; }
    out.push(line);
  }
  return out;
}
export function fileText(r: ChangesResult, i: number, yaml: boolean): string {
  const ops = r.batches![i]!, of = r.batches!.length > 1 ? `, part ${i + 1} of ${r.batches!.length}` : '', part = r.done === 'partial', no = lacks(r);
  const lines = (v: unknown[], pad: string) => v.map((x, n) => `${pad}${JSON.stringify(x)}${n < v.length - 1 ? ',' : ''}\n`).join('');
  if (!yaml) return part ? `{\n  "partial": true,\n  "not_covered": [\n${lines(no, '    ')}  ],\n  "operations": [\n${lines(ops, '    ')}  ]\n}\n` : `[\n${lines(ops, '  ')}]\n`;
  const locked = r.locked[i] ?? [], row = (pad: string) => (x: unknown) => `${pad}- ${JSON.stringify(x)}\n`;
  const head = `# What changed in Home Assistant's draft since the last sync${of}: operations for home-studio edit\n${part ? '# PARTIAL: not every change is in it. home-studio edit takes it only with --partial\n' : ''}${locked.length ? `# Changes confirmed measurements, which need the owner's yes: ${locked.slice(0, 20).map((l) => `${l.id}:${l.quantity}`).join(', ')}${locked.length > 20 ? ' ...' : ''}\n` : ''}`;
  return part ? `${head}partial: true\nnot_covered:\n${no.map(row('  ')).join('')}operations:\n${ops.map(row('  ')).join('')}` : `${head}${ops.map(row('')).join('')}`;
}

const quote = (s: string) => (/^[\w./@%+=:,-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
function usage(r: ChangesResult): string[] {
  const out: string[] = ['', 'To use it, on the house as it was at the last sync:'];
  r.out.forEach((file, i) => {
    const locked = r.locked[i] ?? [], kept = locked.filter((l) => l.reconfirm), free = locked.filter((l) => !l.reconfirm), flags = r.done === 'partial' ? ' --partial' : '';
    // --reconfirm is for all of one --unlock: with both kinds the operations go into the file
    const mixed = kept.length > 0 && free.length > 0, unlock = locked.length && !mixed ? ` --unlock ${quote(locked.map((l) => `${l.id}:${l.quantity}`).join(','))}${kept.length ? ' --reconfirm' : ''}` : '';
    out.push(`  home-studio inspect ${quote(r.house)}          # the revision, REV below${i ? ': the one after the part before' : ''}`,
      `  home-studio edit ${quote(r.house)} --expect REV${flags}${unlock} --preview preview${r.out.length > 1 ? `-${i + 1}` : ''}.png < ${quote(file)}`,
      `  home-studio edit ${quote(r.house)} --write --expect REV${flags}${unlock} < ${quote(file)}`);
    if (mixed) out.push(`  with the owner's yes, add to the operations in ${file}:`, ...unlockOps(locked).map((o) => `    ${JSON.stringify(o)}`));
  });
  return out;
}
const FILE_WORDS: Record<ChangesFile['state'], string> = { 'only-in-home-assistant': 'only in Home Assistant', 'different-there': 'another one in Home Assistant than here', here: 'here already', nowhere: 'neither here nor in Home Assistant', 'not-known': 'look with ha draft status' };

export function changesText(r: ChangesResult): string {
  if (r.refused) return `changes: ${r.refused}. Nothing was changed`;
  const at = `Home Assistant's draft${r.haName ? ` (${r.haName})` : ''}, revision ${r.haRevision}`, out: string[] = [], n = (r.batches ?? []).reduce((k, b) => k + b.length, 0);
  if (r.done === 'nothing') out.push(r.textOnly ? `${at}: the house is the same as at the last sync; only comments or the way it is written differ. No operations are needed` : `${at}: nothing changed in the house since the last sync`);
  else {
    out.push(`${at}: changed since the last sync${r.since ? ` (${r.since})` : ''}`);
    for (const g of changeGroups({ changes: r.changes, ids: 0 })) out.push(`  ${g.title}:`, ...g.lines.map((l) => `    ${l}`));
    if (r.done === 'whole') out.push('', `As operations: ${n}, in ${r.batches!.length === 1 ? 'one batch' : `${r.batches!.length} batches, to be used in turn`}. Checked: replayed on the text of the last sync they give the same house as Home Assistant's. Comments and formatting are not part of that comparison, and an edit made in Home Assistant to a comment is not carried over`);
    else {
      out.push('', `NOT everything can be written as operations. Not covered (${r.notCovered.length}):`);
      for (const u of r.notCovered) out.push(`  ${lackLine(u)}`, ...u.words.map((w) => `    ${w}`));
      out.push(r.batches ? r.batches.length ? `The other changes: ${n} operations, marked as partial. Replaying them does not give Home Assistant's house` : 'None of the changes has an operation' : 'No batch was written. --partial gives the operations for the rest, marked as partial; or take the whole house with pull, or combine with merge');
    }
    const locked = r.locked.flat();
    if (locked.length) out.push('', 'Confirmed measurements that change; the replay refuses them until the owner says yes (--unlock):', ...locked.map((l) => `  ${l.id}:${l.quantity} ${l.from} → ${l.to}${l.reconfirm ? ', confirmed there too (--reconfirm)' : ''}`));
    if (r.deletedConfirmed.length) out.push('', 'Things with confirmed measurements that go away:', ...r.deletedConfirmed.map((d) => `  ${d.id} (${d.confirmed.join(', ')})`));
  }
  if (r.files.length) out.push('', 'Files that go with it, not fetched (ha draft ... pull brings them):', ...r.files.map((f) => `  ${f.path}: ${FILE_WORDS[f.state]}`));
  if (r.localChanged && r.done !== 'nothing') out.push('', 'The house here changed too since the last sync. The batch was checked on the text of the last sync, not on the house here: do a dry run first, or use merge');
  if (r.out.length) out.push('', `Written: ${r.out.join(', ')}`, ...usage(r));
  else if (r.batches?.length) out.push('', 'Give --out batch.json (or .yaml) for the file, or --json for the operations here');
  return out.join('\n');
}

export async function runHaChanges(argv: string[], o: { target?: HaTarget; log?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const log = o.log ?? console.log, err = o.err ?? console.error, pos: string[] = [], c: ChangesOpts = { ...(o.target ? { target: o.target } : {}) };
  const bad = (why: string) => { err(`ha draft changes: ${why}\n${haDraftHelp}`); return 2; };
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (a === '--partial') c.partial = true;
    else if (a === '--out') { const v = argv[++i]; if (!v || v.startsWith('--') || c.out) return bad('--out needs one file name'); c.out = v; }
    else if (a.startsWith('--')) return bad(`unknown option ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 2) return bad('give one house');
  try {
    const r = await haChanges(pos[0]!, c);
    if (json) log(JSON.stringify(r, null, 2)); else (r.done === 'refused' ? err : log)(changesText(r));
    return r.done === 'refused' ? 2 : r.done === 'partial' ? NOT_WHOLE : 0;
  } catch (e) {
    err(`ha draft changes: ${(e as Error).message}`);
    return e instanceof DraftError ? e.status : 1;
  }
}
