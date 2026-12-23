// home-studio alt create|list|compare|adopt|apply-preview <house.yaml> ...   (H1, #260, first slice)
// Alternatives are change sets against one base revision, stored in <house>.alts/<name>.yaml. Logic: core/alternatives.ts, core/compare-alts.ts.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../core/index.ts';
import { AltError, ALT_NAME, altDir, mergeAlt, parseAlt, stringifyAlt, type Alternative, type MergeResult } from '../core/alternatives.ts';
import { compareAlts, comparisonTable, metricsOf, type Costs } from '../core/compare-alts.ts';
import { stageCommands } from '../app/commands.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { violationsOf } from './query.ts';
import { pending } from '../core/capture-suggest.ts';

const HELP = `usage:
  home-studio alt create <house.yaml> <name> [--from REV] [--ops ops.json|-] [--text changed.yaml] [--json]
  home-studio alt list <house.yaml> [--json]
  home-studio alt compare <house.yaml> <name> [<name2>] [--costs costs.yaml] [--json]
  home-studio alt apply-preview <house.yaml> <name> [--json]
  home-studio alt adopt <house.yaml> <name> [--json]
An alternative is stored beside the house in <house>.alts/<name>.yaml with the base revision it starts from. 'create' takes
edit-style JSON ops (as 'edit', stdin with '-') or a whole changed house file (--text); --from REV must be the house's current revision.
'compare' lines up the house (base) with one or two alternatives: area per floor and room, rooms, wall length/area, openings,
clearance violations, storage volume, quantities, and cost with --costs (yaml: floor_m2, wall_m, wall_m2, opening, currency).
'adopt' writes the alternative into the house only when the base is unchanged, or when the changes since then do not touch the same
elements (rebased by stable id, else position). A conflict reports both sides and writes nothing. The previous house is kept as the
alternative original-<date>. 'apply-preview' shows what adopt would do. Exit 2 invalid input, 3 stale or conflict.`;

const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');
const altPath = (house: string, name: string) => join(altDir(house), name + '.yaml');
const checkName = (n: string) => { if (!ALT_NAME.test(n)) throw new AltError(`'${n}' is not an alternative name (letters, digits, . _ -)`, 'invalid_input'); };

export async function loadAlt(house: string, name: string): Promise<Alternative> {
  checkName(name);
  let t: string;
  try { t = await readFile(altPath(house, name), 'utf8'); } catch { throw new AltError(`no alternative '${name}'. See alt list`, 'not_found'); }
  return parseAlt(t);
}
const saveAlt = async (house: string, a: Alternative) => { await mkdir(altDir(house), { recursive: true }); await writeFile(altPath(house, a.name), stringifyAlt(a)); };

/** The alternative's own house text: its snapshot, or its ops replayed on its base. */
export function altText(a: Alternative): string {
  if (a.text != null) return a.text;
  if (!a.ops?.length) return a.base.text;
  try { return stageCommands(a.base.text, a.ops as any, false).document.toString(); } catch (e) { throw new AltError(`alternative '${a.name}' no longer applies to its base: ${(e as Error).message}`, 'invalid_input'); }
}

export async function createAlt(house: string, name: string, o: { from?: string; ops?: unknown[]; text?: string } = {}) {
  checkName(name);
  if (existsSync(altPath(house, name))) throw new AltError(`alternative '${name}' exists`, 'exists');
  const bytes = await readFile(house), revision = digest(bytes), text = bytes.toString('utf8');
  if (o.from && o.from !== revision) throw new AltError(`--from ${o.from} is not the current revision ${revision}: alternatives branch from the house as it is now`, 'stale');
  if (o.ops && o.text) throw new AltError('give --ops or --text, not both', 'invalid_input');
  const a: Alternative = { name, created: new Date().toISOString(), base: { revision, text }, ...(o.ops ? { ops: o.ops } : {}), ...(o.text != null ? { text: o.text } : {}) };
  altText(a); loadHouse(altText(a), { dir: dirname(house), lenient: true });   // it must apply and load
  recordRevision(house, text, revision);
  await saveAlt(house, a);
  return { name, base: revision, ops: o.ops?.length ?? 0 };
}

export async function listAlts(house: string) {
  const revision = digest(await readFile(house));
  const names = existsSync(altDir(house)) ? (await readdir(altDir(house))).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5)).sort() : [];
  const out = [];
  for (const n of names) { const a = await loadAlt(house, n); out.push({ name: n, created: a.created, base: a.base.revision, stale: a.base.revision !== revision, ...(a.adopted ? { adopted: a.adopted } : {}) }); }
  return { revision, alternatives: out };
}

/** What adopting would do now. Writes nothing. */
export async function planAdopt(house: string, name: string) {
  const a = await loadAlt(house, name), bytes = await readFile(house), current = bytes.toString('utf8');
  const merge: MergeResult = mergeAlt(a.base.text, altText(a), current);
  return { a, bytes, current, revision: digest(bytes), merge };
}

export interface AdoptResult { alternative: string; mode: MergeResult['mode']; baseRevision: string; revision: string; changes: MergeResult['changes']; conflicts: MergeResult['conflicts']; written: boolean; dryRun?: boolean; note?: string; newRevision?: string; original?: string }
export async function adoptAlt(house: string, name: string, write = true): Promise<AdoptResult> {
  const { a, bytes, current, revision, merge } = await planAdopt(house, name);
  const cap = (a as any).capture;   // a capture alternative (#261) is adopted only once its uncertain dimensions are confirmed
  if (write && cap && pending(cap).length) throw new AltError(`alternative '${name}' has ${pending(cap).length} unconfirmed capture dimension(s): ${pending(cap).map((d) => d.id).join(', ')} (capture confirm)`, 'conflict');
  const base = { alternative: name, mode: merge.mode, baseRevision: a.base.revision, revision, changes: merge.changes, conflicts: merge.conflicts };
  if (merge.mode === 'conflict') return { ...base, written: false };
  if (merge.text === current) return { ...base, written: false, note: 'nothing to adopt: the house already matches' };
  loadHouse(merge.text!, { dir: dirname(house), lenient: true });
  if (!write) return { ...base, written: false, dryRun: true };
  const day = new Date().toISOString().slice(0, 10);
  let keep = `original-${day}`;
  for (let n = 2; existsSync(altPath(house, keep)); n++) keep = `original-${day}-${n}`;
  const newRev = digest(merge.text!);
  await saveAlt(house, { name: keep, created: new Date().toISOString(), base: { revision: newRev, text: merge.text! }, text: current });
  await commitHouse(house, bytes, merge.text!);
  recordRevision(house, merge.text!, newRev);
  await saveAlt(house, { ...a, adopted: { at: new Date().toISOString(), revision: newRev } });
  return { ...base, written: true, newRevision: newRev, original: keep };
}

async function metricsFor(house: string, text: string, costs?: Costs) {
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
    if (a === '--help') { console.log(HELP); return 0; }
    if (['--from', '--ops', '--text', '--costs'].includes(a)) flags[a.slice(2)] = argv[++i] ?? '';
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
      const r = await adoptAlt(house, name, sub === 'adopt');
      const lines = [`${r.mode}: ${r.changes.length} element change(s)${r.written ? `; written, original kept as ${r.original}` : r.mode === 'conflict' ? '; NOT written' : r.dryRun ? '; dry run' : ''}${r.note ? '; ' + r.note : ''}`,
        ...r.changes.map((c) => `  ${c.op.padEnd(7)} ${c.key}`), ...r.conflicts.map((c) => `  CONFLICT ${c.key}: changed in both`)];
      show(r, lines.join('\n'));
      return r.mode === 'conflict' ? 3 : 0;
    } else throw new AltError(`unknown alt command '${sub}'. See alt --help`, 'invalid_input');
    return 0;
  } catch (e) {
    const code = e instanceof AltError ? e.code : e instanceof CommitConflict ? 'stale' : 'invalid_input';
    const status = code === 'stale' || code === 'conflict' ? 3 : 2;
    if (json) console.log(JSON.stringify({ version: 1, error: { code, message: (e as Error).message } })); else console.error((e as Error).message);
    return status;
  }
}
