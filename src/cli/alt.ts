// home-studio alt create|list|compare|adopt|apply-preview <house.yaml> ...   (H1, #260, first slice)
// Alternatives are change sets against one base revision, stored in <house>.alts/<name>.yaml. Logic: core/alternatives.ts, core/compare-alts.ts.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { applyUnlocks, certaintyCheck, parseUnlock, refusalText } from '../core/certainty.ts';
import { HouseDocument } from '../core/document.ts';
import { loadHouse } from '../core/index.ts';
import { AltError, ALT_NAME, altDir, carryIds, mergeAlt, stampIds, parseAlt, stringifyAlt, type Alternative, type MergeResult } from '../core/alternatives.ts';
import { compareAlts, comparisonTable, metricsOf, type Costs } from '../core/compare-alts.ts';
import { stageCommands } from '../app/commands.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { violationsOf } from './query.ts';
import { pending } from '../core/capture-suggest.ts';
import { autoSnapshot } from '../io/snapshots.ts';

const HELP = `usage:
  home-studio alt create <house.yaml> <name> [--from git:REV] [--ops ops.json|-] [--text changed.yaml] [--json]
  home-studio alt list <house.yaml> [--json]
  home-studio alt compare <house.yaml> <name> [<name2>] [--costs costs.yaml] [--json]
  home-studio alt apply-preview <house.yaml> <name> [--json]
  home-studio alt adopt <house.yaml> <name> [--only id,id] [--unlock id:qty,...] [--reconfirm] [--json]
An alternative is stored beside the house in <house>.alts/<name>.yaml with the base revision it starts from. 'create' takes
edit-style JSON ops (as 'edit', stdin with '-') or a whole changed house file (--text); --from git:<rev> branches from the house as committed at that git revision (plain --from <hash> is refused: stored revisions keep summaries only).
'create' stamps stable ids on walls, openings, rooms and items that lack one (in the house file too).
'compare' lines up the house (base) with one or two alternatives: area per floor and room, rooms, wall length/area, openings,
clearance violations, storage volume, quantities, and cost with --costs (yaml: floor_m2, wall_m, wall_m2, opening, finishes: {material: per m2}, currency).
'adopt --only id,id' takes just those elements (and what they need: an opening's new wall) and keeps the rest as the alternative. A change to a confirmed
measurement is refused unless --unlock names it (as edit). 'adopt' writes the alternative into the house only when the base is unchanged, or when the changes since then do not touch the same
elements (rebased by stable id, else position). A conflict reports both sides and writes nothing. The previous house is kept as the
alternative original-<date>. 'apply-preview' shows what adopt would do. Exit 2 invalid input, 3 stale or conflict.`;

const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');
export const altPath = (house: string, name: string) => join(altDir(house), name + '.yaml');
const checkName = (n: string) => { if (!ALT_NAME.test(n)) throw new AltError(`'${n}' is not an alternative name (letters, digits, . _ -)`, 'invalid_input'); };

export async function loadAlt(house: string, name: string): Promise<Alternative> {
  checkName(name);
  let t: string;
  try { t = await readFile(altPath(house, name), 'utf8'); } catch { throw new AltError(`no alternative '${name}'. See alt list`, 'not_found'); }
  return parseAlt(t);
}
export const saveAlt = async (house: string, a: Alternative) => { await mkdir(altDir(house), { recursive: true }); await writeFile(altPath(house, a.name), stringifyAlt(a)); };

/** The alternative's own house text: its snapshot, or its ops replayed on its base. */
export function altText(a: Alternative, maxOps = (a as { capture?: unknown }).capture ? a.ops?.length : undefined): string {
  if (a.text != null) return a.text;
  if (!a.ops?.length) return a.base.text;
  // a batch our own code built from a scan or picture may be longer than a request's (#612)
  try { return stageCommands(a.base.text, a.ops as any, false, maxOps && maxOps > 100 ? { maxOps } : {}).document.toString(); } catch (e) { throw new AltError(`alternative '${a.name}' no longer applies to its base: ${(e as Error).message}`, 'invalid_input'); }
}

/** The house file as it was at a git revision (`git show <rev>:<path>`). */
export function houseAtGit(house: string, rev: string): string {
  const dir = dirname(house), run = (args: string[]) => Bun.spawnSync(['git', '-C', dir, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const top = run(['rev-parse', '--show-prefix']);
  if (top.exitCode !== 0) throw new AltError(`--from git:${rev}: ${dir} is not inside a git repository`, 'invalid_input');
  const prefix = top.stdout.toString().trim();
  const r = run(['show', `${rev}:${prefix}${basename(house)}`]);
  if (r.exitCode !== 0) throw new AltError(`--from git:${rev}: cannot read ${basename(house)} at that revision (${r.stderr.toString().trim().split('\n')[0]})`, 'invalid_input');
  return r.stdout.toString();
}

export async function createAlt(house: string, name: string, o: { from?: string; ops?: unknown[]; text?: string; /** for ops our own code built, never a request's */ maxOps?: number } = {}) {
  checkName(name);
  if (existsSync(altPath(house, name))) throw new AltError(`alternative '${name}' exists`, 'exists');
  const bytes = await readFile(house);
  let revision = digest(bytes), text = bytes.toString('utf8'), stamped = 0;
  if (o.ops && o.text) throw new AltError('give --ops or --text, not both', 'invalid_input');
  const git = o.from?.startsWith('git:') ? o.from.slice(4) : null;
  if (git != null) {
    if (!git) throw new AltError('--from git: needs a revision (git:HEAD~3, git:<hash>)', 'invalid_input');
    text = houseAtGit(house, git); revision = digest(text);   // an older house, read from git; the stored revisions keep only summaries
  } else {
    if (o.from && o.from !== revision) throw new AltError(`--from ${o.from} is not the current revision ${revision}: alternatives branch from the house as it is now. A stored revision keeps only a summary, not the file; to branch from an older house give --from git:<rev> (its file as committed in git)`, 'stale');
    try {   // stable ids on walls, openings, rooms and items, so a merge after deletes or inserts matches by id, not position
      const s = stampIds(text);
      if (s !== text) { loadHouse(s, { dir: dirname(house), lenient: true }); stamped = 1; }
      if (stamped) { await commitHouse(house, bytes, s); text = s; revision = digest(s); }
    } catch (e) { if (e instanceof CommitConflict) throw e; stamped = 0; }
  }
  const a: Alternative = { name, created: new Date().toISOString(), base: { revision, text }, ...(o.ops ? { ops: o.ops } : {}), ...(o.text != null ? { text: stamped ? carryIds(o.text, bytes.toString('utf8'), text) : o.text } : {}) };
  loadHouse(altText(a, o.maxOps), { dir: dirname(house), lenient: true });   // it must apply and load
  recordRevision(house, text, revision);
  await saveAlt(house, a);
  return { name, base: revision, ops: o.ops?.length ?? 0, ...(git != null ? { fromGit: git } : {}), ...(stamped ? { stampedIds: true } : {}) };
}

export async function listAlts(house: string) {
  const revision = digest(await readFile(house));
  const names = existsSync(altDir(house)) ? (await readdir(altDir(house))).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5)).sort() : [];
  const out = [];
  for (const n of names) { const a = await loadAlt(house, n); out.push({ name: n, created: a.created, base: a.base.revision, stale: a.base.revision !== revision, ...(a.adopted ? { adopted: a.adopted } : {}) }); }
  return { revision, alternatives: out };
}

/** What adopting would do now. Writes nothing. */
export async function planAdopt(house: string, name: string, only?: string[]) {
  const a = await loadAlt(house, name), bytes = await readFile(house), current = bytes.toString('utf8');
  const merge: MergeResult = mergeAlt(a.base.text, altText(a), current, { only });
  return { a, bytes, current, revision: digest(bytes), merge };
}

export interface AdoptOpts { only?: string[]; unlock?: string[]; reconfirm?: boolean }
export interface AdoptResult { alternative: string; mode: MergeResult['mode']; baseRevision: string; revision: string; changes: MergeResult['changes']; conflicts: MergeResult['conflicts']; written: boolean; dryRun?: boolean; note?: string; newRevision?: string; original?: string; remaining?: MergeResult['changes']; refused?: string }
export async function adoptAlt(house: string, name: string, write = true, o: AdoptOpts = {}): Promise<AdoptResult> {
  const { a, bytes, current, revision, merge } = await planAdopt(house, name, o.only);
  const cap = (a as any).capture;   // a capture alternative (#261) is adopted only once its uncertain dimensions are confirmed
  if (write && cap && pending(cap).length) throw new AltError(`alternative '${name}' has ${pending(cap).length} unconfirmed capture dimension(s): ${pending(cap).map((d) => d.id).join(', ')} (capture confirm)`, 'conflict');
  // a trial layout (#312) was compared on its base only: it is never rebased onto a house that changed since
  if (a.trial && a.base.revision !== revision) throw new AltError(`trial ${a.trial.set}/${a.trial.layout} was made from revision ${a.base.revision} and the house is now ${revision}; nothing was written. Run the trials again from the current revision`, 'stale');
  const chosen = o.only?.length ? merge.changes.filter((c) => !merge.skipped?.some((s) => s.key === c.key)) : merge.changes;
  const base = { alternative: name, mode: merge.mode, baseRevision: a.base.revision, revision, changes: chosen, conflicts: merge.conflicts, ...(merge.skipped ? { remaining: merge.skipped } : {}) };
  if (merge.mode === 'conflict') return { ...base, written: false };
  if (merge.text === current) return { ...base, written: false, note: 'nothing to adopt: the house already matches' };
  // confirmed measurements (#362): the alternative may not change one unless it is unlocked (the same guard as an edit)
  let text = merge.text!;
  const cert = certaintyCheck(parse(current), parse(text), (o.unlock ?? []).map((u) => parseUnlock(u, !!o.reconfirm)));
  if (cert.violations.length) {
    if (write) throw new AltError(refusalText(cert).replace('edit --unlock', 'alt adopt --unlock'), 'conflict');
    return { ...base, written: false, dryRun: true, refused: refusalText(cert).replace('edit --unlock', 'alt adopt --unlock') };
  }
  if (cert.unlocked.length) { const d = HouseDocument.parse(text); applyUnlocks(d, cert); text = d.toString(); }
  loadHouse(text, { dir: dirname(house), lenient: true });
  if (!write) return { ...base, written: false, dryRun: true };
  const snap = autoSnapshot(house, 'before-adopt');
  if (snap.error) console.warn(`snapshot before adopt failed: ${snap.error}`);
  const day = new Date().toISOString().slice(0, 10);
  let keep = `original-${day}`;
  for (let n = 2; existsSync(altPath(house, keep)); n++) keep = `original-${day}-${n}`;
  const newRev = digest(text);
  await saveAlt(house, { name: keep, created: new Date().toISOString(), base: { revision: newRev, text }, text: current });
  await commitHouse(house, bytes, text);
  recordRevision(house, text, newRev);
  const at = new Date().toISOString();
  let rest: string | null = null;
  if (merge.skipped?.length) {   // what was not taken stays an alternative, rebased on the house as it now is
    const left = mergeAlt(a.base.text, altText(a), text, { only: merge.skipped.map((c) => c.key) });
    if (left.mode !== 'conflict' && left.text) rest = left.text;
  }
  if (merge.skipped?.length) {
    const { ops: _o, text: _t, ...keepRest } = a;
    await saveAlt(house, rest != null
      ? { ...keepRest, base: { revision: newRev, text }, text: rest, partial: { at, revision: newRev, adopted: o.only! } }
      : { ...a, partial: { at, revision: newRev, adopted: o.only! } });
    return { ...base, written: true, newRevision: newRev, original: keep, ...(rest == null ? { note: 'the remaining changes conflict with the house now; the alternative is kept as it was' } : {}) };
  }
  await saveAlt(house, { ...a, adopted: { at, revision: newRev } });
  return { ...base, written: true, newRevision: newRev, original: keep };
}

export async function metricsFor(house: string, text: string, costs?: Costs) {
  const loaded = loadHouse(text, { dir: dirname(house), lenient: true });
  const v = violationsOf(loaded).reduce((s, m) => s + (m.overlaps?.length ?? 0) + (m.doors?.length ?? 0) + (m.outside?.length ?? 0) + (m.inWalls?.length ?? 0) + (m.walls?.length ?? 0), 0);
  return metricsOf(loaded.house, v, costs);
}

export async function compareCli(house: string, names: string[], costsFile?: string) {
  const current = (await readFile(house)).toString('utf8');
  const costs = costsFile ? parse(await readFile(costsFile, 'utf8')) as Costs : undefined;
  const entries = [{ name: 'base', metrics: await metricsFor(house, current, costs) }];
  const notes: string[] = [];
  for (const n of names) {
    const a = await loadAlt(house, n);
    let text = altText(a);
    const m = mergeAlt(a.base.text, text, current);
    if (m.mode === 'conflict') notes.push(`${n}: conflicts with edits since its base; compared as it was made`);
    else if (m.mode === 'rebased') text = m.text!;
    if (a.base.revision !== digest(current) && m.mode === 'direct') notes.push(`${n}: base is not the current house`);
    entries.push({ name: n, metrics: await metricsFor(house, text, costs) });
  }
  return { comparison: compareAlts(entries), metrics: Object.fromEntries(entries.map((e) => [e.name, e.metrics])), notes };
}

export async function runAlt(argv: string[]): Promise<number> {
  const json = argv.includes('--json'), flags: Record<string, string> = {}, pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') continue;
    if (a === '--reconfirm') { flags.reconfirm = '1'; continue; }
    if (a === '--help') { console.log(HELP); return 0; }
    if (['--from', '--ops', '--text', '--costs', '--only', '--unlock'].includes(a)) flags[a.slice(2)] = argv[++i] ?? '';
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}. See alt --help`); return 2; }
    else pos.push(a);
  }
  const [sub, houseArg, name, name2] = pos;
  if (!sub || !houseArg) { console.log(HELP); return sub ? 2 : 0; }
  const house = resolve(houseArg);
  const show = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
  try {
    if (sub === 'create') {
      if (!name) throw new AltError('alt create needs a name', 'invalid_input');
      let ops: unknown[] | undefined, text: string | undefined;
      if (flags.ops) { ops = JSON.parse(flags.ops === '-' ? await new Response(Bun.stdin.stream()).text() : await readFile(flags.ops, 'utf8')); if (!Array.isArray(ops)) throw new AltError('ops must be a JSON array', 'invalid_input'); }
      if (flags.text) text = await readFile(flags.text, 'utf8');
      const r = await createAlt(house, name, { from: flags.from, ops, text });
      show(r, `created alternative ${r.name} (base ${r.base}, ${r.ops} op(s))`);
    } else if (sub === 'list') {
      const r = await listAlts(house);
      show(r, r.alternatives.length ? r.alternatives.map((a) => `${a.name.padEnd(28)} base ${a.base.slice(0, 10)}${a.stale ? ' (base changed)' : ''}${a.adopted ? ' adopted ' + a.adopted.at.slice(0, 10) : ''}`).join('\n') : 'no alternatives');
    } else if (sub === 'compare') {
      if (!name) throw new AltError('alt compare needs a name', 'invalid_input');
      const r = await compareCli(house, [name, ...(name2 ? [name2] : [])], flags.costs);
      show(r, comparisonTable(r.comparison) + (r.notes.length ? '\n' + r.notes.join('\n') : ''));
    } else if (sub === 'adopt' || sub === 'apply-preview') {
      if (!name) throw new AltError(`alt ${sub} needs a name`, 'invalid_input');
      const list = (v?: string) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
      const r = await adoptAlt(house, name, sub === 'adopt', { only: list(flags.only), unlock: list(flags.unlock), reconfirm: !!flags.reconfirm });
      const lines = [`${r.mode}: ${r.changes.length} element change(s)${r.written ? `; written, original kept as ${r.original}` : r.mode === 'conflict' ? '; NOT written' : r.dryRun ? '; dry run' : ''}${r.note ? '; ' + r.note : ''}`,
        ...r.changes.map((c) => `  ${c.op.padEnd(7)} ${c.key}`), ...r.conflicts.map((c) => `  CONFLICT ${c.key}: changed in both`),
        ...(r.remaining?.length ? [`  ${r.remaining.length} change(s) stay in the alternative`] : []), ...(r.refused ? ['  REFUSED: ' + r.refused] : [])];
      show(r, lines.join('\n'));
      return r.mode === 'conflict' || r.refused ? 3 : 0;
    } else throw new AltError(`unknown alt command '${sub}'. See alt --help`, 'invalid_input');
    return 0;
  } catch (e) {
    const code = e instanceof AltError ? e.code : e instanceof CommitConflict ? 'stale' : 'invalid_input';
    const status = code === 'stale' || code === 'conflict' ? 3 : 2;
    if (json) console.log(JSON.stringify({ version: 1, error: { code, message: (e as Error).message } })); else console.error((e as Error).message);
    return status;
  }
}
