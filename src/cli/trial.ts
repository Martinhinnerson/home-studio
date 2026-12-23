// home-studio trial run|compare|list|adopt|propose|discard <house.yaml> <set> ...   (P3, #312, first slice)
// A trial set is several layouts tried from one revision of the house. Each layout is an H1 alternative (alt.ts) named
// `<set>.<layout>` in <house>.alts/, staged on its own on the same base text, so no layout sees another and none touches
// the house. Adopting goes through `alt adopt`, refused unless the house is still at the set's revision; a layout can
// also become a D4 proposal for review. Discarding removes the trial files and reports the house revision before and
// after. Rules: core/trials.ts; functions return data and throw AltError, ProposalError or CommitConflict.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { AltError, altDir, parseAlt, stringifyAlt, type Alternative } from '../core/alternatives.ts';
import { metricsOf } from '../core/compare-alts.ts';
import { classifyChanges, compareTrials, findingsOf, MAX_LAYOUTS, MIN_LAYOUTS, TRIAL_PART, trialAltName, trialTable, type TrialComparison, type TrialEntry } from '../core/trials.ts';
import { PROPOSAL_EXIT, ProposalError } from '../app/proposals.ts';
import { adoptAlt, altPath, altText, type AdoptResult } from './alt.ts';
import { CommitConflict } from './commit.ts';
import { propose, type ProposalSummary } from './proposal-store.ts';
import { recordRevision } from './inspect.ts';
import { violationsOf } from './query.ts';

const HELP = `usage:
  home-studio trial run <house.yaml> <set> --from REV (--layouts layouts.json|- | --layout NAME=ops.json|changed.yaml ...) [--json]
  home-studio trial compare <house.yaml> <set> [--json]
  home-studio trial list <house.yaml> [--json]
  home-studio trial adopt <house.yaml> <set> <layout> [--json]
  home-studio trial propose <house.yaml> <set> <layout> [--title T] [--reason R] [--json]
  home-studio trial discard <house.yaml> <set> [<layout>] [--json]
Tries ${MIN_LAYOUTS} to ${MAX_LAYOUTS} layouts from one revision of the house (--from, as 'inspect' gives it), each staged on its own
copy of that revision, and compares them with the base on clearance (blocked door zones), collisions (overlaps, items in
walls), storage and structural changes (walls, openings, floor settings, stairs, roofs, blocks). The house is never
written: layouts are stored as alternatives <set>.<layout> in <house>.alts/. --layouts is {"name": [ops]} or
[{"name", "ops"} | {"name", "text"}]; a --layout file ending .yaml/.yml is a whole changed house, else a JSON ops list.
'adopt' writes one layout only while the house is still at the set's revision (else exit 3, nothing written) and
keeps the previous house as alternative original-<date>. 'propose' makes it a D4 proposal (see propose --help) to
review and accept in parts. 'discard' removes the set (or one layout) and reports that the house bytes are unchanged.
Exit 2 invalid input, 3 stale, 4 not found.`;

const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');
const check = (v: string, what: string) => { if (!TRIAL_PART.test(v)) throw new AltError(`'${v}' is not a ${what} name (letters, digits, _ -, up to 29)`, 'invalid_input'); };

export interface LayoutInput { name: string; ops?: unknown[]; text?: string }

/** The layouts of a `--layouts` file: {"name": [ops]} or [{name, ops} | {name, text}]. */
export function parseLayouts(v: unknown): LayoutInput[] {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' ? Object.entries(v).map(([name, ops]) => ({ name, ops })) : null;
  if (!list) throw new AltError('layouts is {"name": [ops]} or [{"name", "ops"}]', 'invalid_input');
  return list.map((l: any) => {
    if (!l || typeof l.name !== 'string') throw new AltError('a layout is {"name", "ops"} or {"name", "text"}', 'invalid_input');
    if ((l.ops === undefined) === (l.text === undefined)) throw new AltError(`layout ${l.name}: give ops or text`, 'invalid_input');
    if (l.ops !== undefined && !Array.isArray(l.ops)) throw new AltError(`layout ${l.name}: ops is a list of edit operations`, 'invalid_input');
    if (l.text !== undefined && typeof l.text !== 'string') throw new AltError(`layout ${l.name}: text is a house file`, 'invalid_input');
    return { name: l.name, ...(l.ops ? { ops: l.ops } : { text: l.text }) };
  });
}

/** The stored layouts of a set, by layout name. */
async function loadSet(house: string, set: string): Promise<Alternative[]> {
  check(set, 'trial set');
  const dir = altDir(house);
  const files = existsSync(dir) ? (await readdir(dir)).filter((f) => f.startsWith(set + '.') && f.endsWith('.yaml')) : [];
  const out: Alternative[] = [];
  for (const f of files.sort()) { const a = parseAlt(await readFile(resolve(dir, f), 'utf8')); if (a.trial?.set === set) out.push(a); }
  return out;
}

async function evaluate(dir: string, name: string, text: string, baseRaw?: unknown): Promise<TrialEntry> {
  const loaded = loadHouse(text, { dir, lenient: true });
  const matches = violationsOf(loaded), findings = findingsOf(matches);
  const metrics = metricsOf(loaded.house, findings.clearance.length + findings.collisions.length, undefined);
  return { name, metrics, findings, ...(baseRaw !== undefined ? { changes: classifyChanges(baseRaw, loaded.document.raw()) } : {}) };
}

export interface TrialReport { comparison: TrialComparison; revision: string; stale: boolean; house: { revision: string; untouched: boolean } }
async function report(house: string, set: string, layouts: Alternative[], before: string): Promise<TrialReport> {
  const dir = dirname(house), baseText = layouts[0].base.text, baseRevision = layouts[0].base.revision;
  const base = await evaluate(dir, 'base', baseText);
  const baseRaw = loadHouse(baseText, { dir, lenient: true }).document.raw();
  const entries: TrialEntry[] = [base];
  for (const a of layouts) {
    try { entries.push(await evaluate(dir, a.trial!.layout, altText(a), baseRaw)); }
    catch (e) { entries.push({ name: a.trial!.layout, metrics: base.metrics, findings: { clearance: [], collisions: [], outside: [], walls: [] }, error: (e as Error).message.slice(0, 200) }); }
  }
  const after = digest(await readFile(house));
  return { comparison: compareTrials(set, baseRevision, entries), revision: after, stale: after !== baseRevision, house: { revision: after, untouched: after === before } };
}

/** Stages each layout on its own copy of revision `from` and stores them; the house is read, never written. */
export async function runTrials(house: string, set: string, from: string, layouts: LayoutInput[]): Promise<TrialReport> {
  check(set, 'trial set');
  if (layouts.length < MIN_LAYOUTS || layouts.length > MAX_LAYOUTS) throw new AltError(`a trial set has ${MIN_LAYOUTS} to ${MAX_LAYOUTS} layouts, not ${layouts.length}`, 'invalid_input');
  const names = layouts.map((l) => l.name);
  names.forEach((n) => check(n, 'layout'));
  if (new Set(names).size !== names.length) throw new AltError('two layouts have the same name', 'invalid_input');
  if ((await loadSet(house, set)).length || names.some((n) => existsSync(altPath(house, trialAltName(set, n))))) throw new AltError(`trial set '${set}' exists: discard it or choose another name`, 'exists');
  const bytes = await readFile(house), revision = digest(bytes), text = bytes.toString('utf8');
  if (from !== revision) throw new AltError(`--from ${from} is not the current revision ${revision}: inspect again and run the trials from the house as it is`, 'stale');
  const created = new Date().toISOString(), dir = dirname(house);
  const alts = layouts.map((l): Alternative => ({ name: trialAltName(set, l.name), created, base: { revision, text }, ...(l.ops ? { ops: l.ops } : {}), ...(l.text != null ? { text: l.text } : {}), trial: { set, layout: l.name } }));
  for (const a of alts) {   // every layout must apply to the base and load before any is stored
    try { loadHouse(altText(a), { dir, lenient: true }); } catch (e) { throw new AltError(`layout ${a.trial!.layout}: ${(e as Error).message}`, 'invalid_input'); }
  }
  await mkdir(altDir(house), { recursive: true });
  const written: string[] = [];
  try { for (const a of alts) { await writeFile(altPath(house, a.name), stringifyAlt(a), { flag: 'wx' }); written.push(a.name); } }
  catch (e) { for (const n of written) await rm(altPath(house, n), { force: true }); if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new AltError(`trial set '${set}' exists`, 'exists'); throw e; }
  recordRevision(house, text, revision);
  return report(house, set, [...alts].sort((x, y) => (x.name < y.name ? -1 : 1)), revision);   // as compare lists them
}

export async function compareTrialSet(house: string, set: string): Promise<TrialReport> {
  const layouts = await loadSet(house, set);
  if (!layouts.length) throw new AltError(`no trial set '${set}'. See trial list`, 'not_found');
  return report(house, set, layouts, digest(await readFile(house)));
}

export async function listTrialSets(house: string) {
  const revision = digest(await readFile(house)), dir = altDir(house), sets = new Map<string, { set: string; base: string; stale: boolean; created: string; layouts: string[]; adopted?: string }>();
  for (const f of existsSync(dir) ? (await readdir(dir)).filter((x) => x.endsWith('.yaml')).sort() : []) {
    let a: Alternative;
    try { a = parseAlt(await readFile(resolve(dir, f), 'utf8')); } catch { continue; }
    if (!a.trial) continue;
    const s = sets.get(a.trial.set) ?? { set: a.trial.set, base: a.base.revision, stale: a.base.revision !== revision, created: a.created, layouts: [] };
    s.layouts.push(a.trial.layout);
    if (a.adopted) s.adopted = a.trial.layout;
    sets.set(a.trial.set, s);
  }
  return { revision, sets: [...sets.values()] };
}

async function layoutOf(house: string, set: string, layout: string) {
  check(set, 'trial set'); check(layout, 'layout');
  const a = (await loadSet(house, set)).find((x) => x.trial!.layout === layout);
  if (!a) throw new AltError(`no layout '${layout}' in trial set '${set}'. See trial list`, 'not_found');
  return a;
}

/** Writes one layout into the house, only while the house is at the set's revision. */
export async function adoptTrial(house: string, set: string, layout: string): Promise<AdoptResult> {
  const a = await layoutOf(house, set, layout);
  return adoptAlt(house, a.name);   // refuses a stale trial before anything is written
}

/** Turns one layout into a D4 proposal bound to the set's revision (refused when the house has moved on). */
export async function proposeTrial(house: string, set: string, layout: string, o: { title?: string; reason?: string } = {}): Promise<ProposalSummary> {
  const a = await layoutOf(house, set, layout);
  if (!a.ops?.length) throw new AltError(`layout ${layout} is a whole house file, not edit operations; adopt it, or run it again with ops to propose it`, 'invalid_input');
  return propose(house, { title: o.title ?? `${set}: ${layout}`, reason: o.reason ?? `trial layout ${layout} of set ${set}`, ops: a.ops }, a.base.revision);
}

export interface DiscardResult { set: string; removed: string[]; house: { before: string; after: string; untouched: boolean; atBase: boolean } }
/** Removes a set (or one layout). The house bytes are hashed before and after: the proof it was not touched. */
export async function discardTrials(house: string, set: string, layout?: string): Promise<DiscardResult> {
  const before = digest(await readFile(house));
  const layouts = layout ? [await layoutOf(house, set, layout)] : await loadSet(house, set);
  if (!layouts.length) throw new AltError(`no trial set '${set}'. See trial list`, 'not_found');
  for (const a of layouts) await rm(altPath(house, a.name), { force: true });
  const after = digest(await readFile(house));
  return { set, removed: layouts.map((a) => a.trial!.layout), house: { before, after, untouched: before === after, atBase: after === layouts[0].base.revision } };
}

export const trialReportText = (r: TrialReport) =>
  trialTable(r.comparison) + `\nhouse ${r.house.untouched ? 'untouched' : 'CHANGED meanwhile'} (${r.house.revision.slice(0, 12)})${r.stale ? '; the house is no longer at this revision: adopt is refused' : ''}`;

/** The code and exit status of a trial command's error, the same for the CLI and MCP. */
export function trialFailure(e: unknown): { code: string; status: number; message: string } {
  const code = e instanceof AltError || e instanceof ProposalError ? e.code : e instanceof CommitConflict ? 'stale' : 'invalid_input';
  const status = e instanceof ProposalError ? PROPOSAL_EXIT[e.code] : code === 'stale' || code === 'conflict' ? 3 : code === 'not_found' ? 4 : 2;
  return { code, status, message: (e as Error).message };
}

export async function runTrial(argv: string[]): Promise<number> {
  const json = argv.includes('--json'), flags: Record<string, string> = {}, pos: string[] = [], layoutFlags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') continue;
    if (a === '--help') { console.log(HELP); return 0; }
    if (a === '--layout') layoutFlags.push(argv[++i] ?? '');
    else if (['--from', '--layouts', '--title', '--reason'].includes(a)) flags[a.slice(2)] = argv[++i] ?? '';
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}. See trial --help`); return 2; }
    else pos.push(a);
  }
  const [sub, houseArg, set, layout] = pos;
  if (!sub || !houseArg) { console.log(HELP); return sub ? 2 : 0; }
  const house = resolve(houseArg);
  const show = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
  try {
    const needSet = () => { if (!set) throw new AltError(`trial ${sub} needs a set name`, 'invalid_input'); return set; };
    const needLayout = () => { if (!layout) throw new AltError(`trial ${sub} needs a layout name`, 'invalid_input'); return layout; };
    if (sub === 'run') {
      if (!flags.from) throw new AltError('trial run needs --from REV (the revision inspect gives)', 'invalid_input');
      const layouts: LayoutInput[] = [];
      if (flags.layouts) {
        let v: unknown;
        try { v = JSON.parse(flags.layouts === '-' ? await new Response(Bun.stdin.stream()).text() : await readFile(flags.layouts, 'utf8')); } catch (e) { throw new AltError(`--layouts: ${(e as Error).message}`, 'invalid_input'); }
        layouts.push(...parseLayouts(v));
      }
      for (const l of layoutFlags) {
        const m = /^([^=]+)=(.+)$/.exec(l);
        if (!m) throw new AltError(`--layout is NAME=file, not '${l}'`, 'invalid_input');
        const body = await readFile(m[2], 'utf8');
        if (/\.ya?ml$/i.test(m[2])) layouts.push({ name: m[1], text: body });
        else { let ops: unknown; try { ops = JSON.parse(body); } catch (e) { throw new AltError(`--layout ${m[1]}: ${(e as Error).message}`, 'invalid_input'); } layouts.push(...parseLayouts([{ name: m[1], ops }])); }
      }
      const r = await runTrials(house, needSet(), flags.from, layouts);
      show(r, trialReportText(r));
    } else if (sub === 'compare') {
      const r = await compareTrialSet(house, needSet());
      show(r, trialReportText(r));
    } else if (sub === 'list') {
      const r = await listTrialSets(house);
      show(r, r.sets.length ? r.sets.map((s) => `${s.set.padEnd(24)} ${s.layouts.join(', ')}  base ${s.base.slice(0, 10)}${s.stale ? ' (house changed since)' : ''}${s.adopted ? ` adopted ${s.adopted}` : ''}`).join('\n') : 'no trial sets');
    } else if (sub === 'adopt') {
      const r = await adoptTrial(house, needSet(), needLayout());
      show(r, `${r.written ? `adopted ${layout}: ${r.changes.length} element change(s); previous house kept as alternative ${r.original}` : r.note ?? 'not written'}`);
    } else if (sub === 'propose') {
      const r = await proposeTrial(house, needSet(), needLayout(), { title: flags.title, reason: flags.reason });
      show(r, `proposal ${r.id} (${r.groups.reduce((n, g) => n + g.ops, 0)} op(s)) bound to ${r.revision.slice(0, 12)}. Review: propose show ${houseArg} ${r.id}`);
    } else if (sub === 'discard') {
      const r = await discardTrials(house, needSet(), layout);
      show(r, `discarded ${r.removed.join(', ')} of ${r.set}; house ${r.house.untouched ? 'untouched' : 'CHANGED during discard'} (${r.house.after.slice(0, 12)}${r.house.atBase ? ', still at the trial revision' : ''})`);
      return r.house.untouched ? 0 : 1;
    } else throw new AltError(`unknown trial command '${sub}'. See trial --help`, 'invalid_input');
    return 0;
  } catch (e) {
    const { code, status, message } = trialFailure(e);
    if (json) console.log(JSON.stringify({ version: 1, error: { code, message } })); else console.error(message);
    return status;
  }
}
