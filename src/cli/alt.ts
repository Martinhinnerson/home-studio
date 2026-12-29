// home-studio alt create|list|compare|show|adopt|apply-preview|rename|duplicate <house.yaml> ...   (H1, #260; building designs #607)
// Alternatives are change sets against one base revision, stored in <house>.alts/<name>.yaml. Logic: core/alternatives.ts, core/compare-alts.ts.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { adoptionRefusal, altNameFor, assertAdoptable, duplicateAlt, freeName, keepEdited, kindOf, newLook, openToEdit, outsideKind, renamedAlt, keptAlt, planAdoption, removedConfirmed, removedWords, takeOnto, type Removed } from '../core/adopt.ts';
import { buildingChanged, buildingNames, composeDesigns, designText, outsideBuilding, outsideRefusal, type Composed } from '../core/designs.ts';
import { HouseDocument } from '../core/document.ts';
import { freshBuildingOps } from '../core/design-new.ts';
export { freshBuildingOps };
import { runPreview } from './preview.ts';
import { loadHouse } from '../core/index.ts';
import { ROOF_TYPES } from '../core/ops/roof.ts';
import { applyLook, leftText, type LookLeft } from '../core/look.ts';
import { AltError, ALT_NAME, altDir, carryIds, stampIds, parseAlt, stringifyAlt, type Alternative, type MergeResult } from '../core/alternatives.ts';
import { compareAlts, comparisonTable, metricsOf, type Costs } from '../core/compare-alts.ts';
import { stageCommands } from '../app/commands.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { violationsOf } from './query.ts';
import { autoSnapshot } from '../io/snapshots.ts';

const HELP = `usage:
  home-studio alt create <house.yaml> <name> [--from git:REV] [--ops ops.json|-] [--text changed.yaml] [--json]
  home-studio alt create <house.yaml> <name> --building B [--template ID [--<param> v ...] | --box WxD [--height H] [--roof gable|hip|shed|flat [--pitch DEG]] | --ops ops.json|- | --text changed.yaml] [--json]
  home-studio alt create <house.yaml> <name> --look [--ops ops.json|- | --text changed.yaml] [--json]
  home-studio alt edit <house.yaml> <name> --ops ops.json|- | --text changed.yaml [--json]
  home-studio alt list <house.yaml> [--building B] [--json]
  home-studio alt show <house.yaml> <name> [<name> ...] [--preview FILE.png|.svg] [--floor ID] [--json]
  home-studio alt compare <house.yaml> <name> [<name2>] [--building NAME] [--costs costs.yaml] [--json]
  home-studio alt apply-preview <house.yaml> <name> [--json]
  home-studio alt adopt <house.yaml> <name> [--only id,id] [--unlock id:qty,...] [--reconfirm] [--expect REV] [--json]
  home-studio alt rename <house.yaml> <name> <new title> [--json]
  home-studio alt duplicate <house.yaml> <name> <new title> [--json]
An alternative is stored beside the house in <house>.alts/<name>.yaml with the base revision it starts from. 'create' takes
edit-style JSON ops (as 'edit', stdin with '-') or a whole changed house file (--text); --from git:<rev> branches from the house as committed at that git revision (plain --from <hash> is refused: stored revisions keep summaries only).
A name that is not a file name ("Big one") is kept as the title, and the file gets a name made from it, as in the editor.
'create' stamps stable ids on walls, openings, rooms and items that lack one (in the house file too).
'compare' lines up the house (base) with one or two alternatives: area per floor and room, rooms, wall length/area, openings,
clearance violations, storage volume, quantities, and cost with --costs (yaml: floor_m2, wall_m, wall_m2, opening, finishes: {material: per m2}, currency).
'adopt --only id,id' takes just those elements (and what they need: an opening's new wall) and keeps the rest as the alternative. A change to a confirmed
measurement is refused unless --unlock names it (as edit). 'adopt' writes the alternative into the house only when the base is unchanged, or when the changes since then do not touch the same
elements (rebased by stable id, else position). A conflict reports both sides and writes nothing. The previous house is kept as the
alternative original-<date>. 'apply-preview' shows what adopt would do. Exit 2 invalid input, 3 stale or conflict.

A design of one detached building (--building B) may change only that building: its floors, the roofs on them, where it
stands (its buildings: entry) and new materials or models it needs. Anything else is refused. Without more it starts as
the building is now; --template puts a template's building in its place, --box an empty box of that outer size in the
same spot (walls H high, 2.4; --roof gable|hip|shed|flat with --pitch, 30, puts a roof on it). What a design adds gets ids starting with the building's name (cottage-1-bench).
'show' prints the house with those designs on it, one per building, and writes nothing to the house. Adopting a design
keeps the building as it was as <building>-before-<date>; adopting that one brings it back. --only does not apply.
--expect REV (the revision inspect gives) refuses when the house changed since.
'rename' gives it another title to be shown by; its file keeps its name. 'duplicate' copies it, base and changes, under a
new title (and a file name made from it), for a variant; the copy is not marked as adopted. As in the editor (#842).

A look (--look, #855) is an alternative of colours, materials and furniture pieces only: a style. It holds what it changes
by stable ids and is put on the house as it is, so changes to walls and ground never conflict with it. Ops that move, build
or measure something, or touch a Home Assistant link, are refused with a list. What has nothing to go on (a sofa that was
removed, a confirmed size) is left out and named as NOT APPLIED; it stays in the look.
'edit' changes an alternative of any kind: --ops are run on it as 'show' prints it (a look and a design: on the house as
it is now), --text is that house as changed. 'show' takes one alternative of any kind, or several designs.`;

const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');
export const altPath = (house: string, name: string) => join(altDir(house), name + '.yaml');
const checkName = (n: string) => { if (!ALT_NAME.test(n)) throw new AltError(`'${n}' is not an alternative name (letters, digits, . _ -). See alt list`, 'invalid_input'); };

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
  if (a.look) return applyLook(a, a.base.text).text;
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

/** `create`'s name for the file: the one given, or, as the editor makes it, one from a free name ("Big one" is big-one). */
export function nameFor(house: string, given: string, building?: string): { name: string; title?: string } {
  if (ALT_NAME.test(given)) return { name: given };
  const title = given.trim().slice(0, 80);
  return title ? { name: freeName(altNameFor(building ? `${building} ${title}` : title), (n) => existsSync(altPath(house, n))), title } : { name: given };
}

export interface CreateOptions { /** what a person calls it */ title?: string; from?: string; ops?: unknown[]; text?: string; /** for ops our own code built, never a request's */ maxOps?: number;
  /** only colours, materials and furniture pieces (#855) */ look?: boolean;
  /** a design of one detached building (#607) */ building?: string; template?: string; params?: Record<string, string>; box?: [number, number]; height?: number; roof?: { type: string; pitch?: number } }
export async function createAlt(house: string, name: string, o: CreateOptions = {}) {
  checkName(name);
  if (existsSync(altPath(house, name))) throw new AltError(`alternative '${name}' exists`, 'exists');
  const bytes = await readFile(house);
  let revision = digest(bytes), text = bytes.toString('utf8'), stamped = 0;
  if ([o.ops, o.text, o.template, o.box].filter((x) => x !== undefined).length > 1) throw new AltError('give one of --ops, --text, --template and --box', 'invalid_input');
  const b = o.building;
  if (o.look && b !== undefined) throw new AltError('--look is of the whole house: leave out --building', 'invalid_input');
  if (b === undefined && (o.template !== undefined || o.box !== undefined)) throw new AltError('--template and --box make a design of a building: name it with --building', 'invalid_input');
  if (b !== undefined) {
    const names = buildingNames(HouseDocument.parse(text).raw());
    if (!names.includes(b)) throw new AltError(`there is no detached building '${b}'${names.length ? `; the buildings are ${names.join(', ')}` : ' in this house'}`, 'not_found');
  }
  const git = o.from?.startsWith('git:') ? o.from.slice(4) : null;
  if (git != null) {
    if (!git) throw new AltError('--from git: needs a revision (git:HEAD~3, git:<hash>)', 'invalid_input');
    text = houseAtGit(house, git); revision = digest(text);   // an older house, read from git; the stored revisions keep only summaries
  } else {
    if (o.from && o.from !== revision) throw new AltError(`--from ${o.from} is not the current revision ${revision}: alternatives branch from the house as it is now. A stored revision keeps only a summary, not the file; to branch from an older house give --from git:<rev> (its file as committed in git)`, 'stale');
    try {   // stable ids on walls, openings, rooms and items, so a merge after deletes or inserts matches by id, not position
      const s = stampIds(text, b === undefined ? undefined : (f) => f.building === b);   // a design leaves the rest of the file alone
      if (s !== text) { loadHouse(s, { dir: dirname(house), lenient: true }); stamped = 1; }
      if (stamped) { await commitHouse(house, bytes, s); text = s; revision = digest(s); }
    } catch (e) { if (e instanceof CommitConflict) throw e; stamped = 0; }
  }
  const ops = b !== undefined && (o.template !== undefined || o.box !== undefined) ? freshBuildingOps(text, b, o) : o.ops;
  let a: Alternative = { name, ...(o.title ? { title: o.title } : {}), created: new Date().toISOString(), ...(b !== undefined ? { building: b } : {}), base: { revision, text }, ...(ops ? { ops } : {}), ...(o.text != null ? { text: stamped && b === undefined ? carryIds(o.text, bytes.toString('utf8'), text) : o.text } : {}) };
  const made = altText(a, o.maxOps);
  loadHouse(made, { dir: dirname(house), lenient: true });   // it must apply and load
  if (o.look) a = { ...newLook(name, text, () => false, made), name, ...(o.title ? { title: o.title } : {}) };
  if (b !== undefined) {
    const own = designText(text, made, b), outside = outsideBuilding(text, own, b);
    if (outside.length) throw new AltError(outsideRefusal(b, outside), 'invalid_input');
    loadHouse(own, { dir: dirname(house), lenient: true });
  }
  recordRevision(house, text, revision);
  await saveAlt(house, a);
  return { name, ...(o.title ? { title: o.title } : {}), ...(b !== undefined ? { building: b } : {}), kind: kindOf(a), ...(a.look ? { look: a.look.length } : {}), base: revision, ops: ops?.length ?? 0, ...(git != null ? { fromGit: git } : {}), ...(stamped ? { stampedIds: true } : {}) };
}

export async function listAlts(house: string) {
  const bytes = await readFile(house), revision = digest(bytes), current = bytes.toString('utf8');
  const names = existsSync(altDir(house)) ? (await readdir(altDir(house))).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5)).sort() : [];
  const out = [];
  for (const n of names) { const a = await loadAlt(house, n); out.push({ name: n, kind: kindOf(a), ...(a.title ? { title: a.title } : {}), ...(a.building ? { building: a.building } : {}), ...(a.copy ? { copy: true } : {}), created: a.created, base: a.base.revision, stale: !a.look && a.base.revision !== revision && (!a.building || buildingChanged(a.base.text, current, a.building)), ...(a.adopted ? { adopted: a.adopted } : {}) }); }
  return { revision, alternatives: out };
}

/** What adopting would do now. Writes nothing. */
export async function planAdopt(house: string, name: string, only?: string[]) {
  const a = await loadAlt(house, name), bytes = await readFile(house), current = bytes.toString('utf8');
  const merge: MergeResult = takeOnto(a, altText(a), current, { only });
  return { a, bytes, current, revision: digest(bytes), merge };
}

/** Changes one alternative of any kind (#855): ops run on it as it is shown, or that house as changed. */
export async function editAltFile(house: string, name: string, o: { ops?: unknown[]; text?: string }) {
  if ((o.ops === undefined) === (o.text === undefined)) throw new AltError('alt edit needs --ops or --text', 'invalid_input');
  const a = await loadAlt(house, name), own = altText(a), current = (await readFile(house)).toString('utf8');
  const { text, left } = openToEdit(a, own, current);
  const edited = o.text ?? stageCommands(text, o.ops as any).document.toString();
  const outside = outsideKind(a, current, text, text, edited);
  if (outside.length) throw new AltError(a.building ? outsideRefusal(a.building, outside) : `a look holds only colours, materials and furniture pieces. This is not in it:\n  ${outside.join('\n  ')}`, 'invalid_input');
  const next = keepEdited(a, own, current, text, edited, left);
  loadHouse(altText(next), { dir: dirname(house), lenient: true });
  await saveAlt(house, { ...next, name });
  return { name, kind: kindOf(a), ...(next.look ? { look: next.look.length } : {}), ...(left.length ? { left } : {}) };
}

/** The house with these building designs on it (core/designs.ts), or with one alternative of any kind. Writes nothing. */
export async function showAlts(house: string, names: string[]): Promise<Composed & { revision: string; left?: LookLeft[] }> {
  const designs = [];
  if (names.length === 1) {
    const a = await loadAlt(house, names[0]!);
    if (!a.building) {
      const bytes = await readFile(house), current = bytes.toString('utf8'), m = takeOnto(a, altText(a), current), clash = m.text === undefined;
      return { text: m.text ?? current, revision: digest(bytes), applied: clash ? [] : [{ name: a.name, building: '', changes: m.changes }], conflicts: clash ? [{ design: a.name, building: 'the house', elements: m.conflicts }] : [], clashes: [], refused: [], ...(m.left ? { left: m.left } : {}) };
    }
  }
  for (const n of names) {
    const alt = await loadAlt(house, n);
    if (!alt.building) throw new AltError(`'${n}' is not a design of a building: 'show' takes one alternative, or several designs made with alt create --building`, 'invalid_input');
    designs.push({ alt, text: altText(alt) });
  }
  const bytes = await readFile(house);
  return { ...composeDesigns(bytes.toString('utf8'), designs), revision: digest(bytes) };
}

const notShown = (r: Composed & { left?: LookLeft[] }): string[] => [
  ...(r.left ?? []).map(leftText),
  ...r.conflicts.map((c) => `NOT SHOWN ${c.design}: ${c.building} was changed both in the design and since it was made: ${c.elements.map((e) => e.key).join(', ')}`),
  ...r.clashes.map((c) => `NOT SHOWN ${c.between[1]}: the id ${c.id} is also used by ${c.between[0]}`),
  ...r.refused.map((c) => `NOT SHOWN ${c.design}: ${c.reason}`),
];

export interface AdoptOpts { only?: string[]; unlock?: string[]; reconfirm?: boolean; /** the revision the caller saw */ expect?: string }
export interface AdoptResult { alternative: string; mode: MergeResult['mode']; baseRevision: string; revision: string; changes: MergeResult['changes']; conflicts: MergeResult['conflicts']; written: boolean; dryRun?: boolean; note?: string; newRevision?: string; original?: string; remaining?: MergeResult['changes']; /** what of a look could not be put on the house */ left?: LookLeft[]; refused?: string; /** confirmed measurements that go with what is removed */ removed?: Removed & { kept_in: string; message: string } }
export async function adoptAlt(house: string, name: string, write = true, o: AdoptOpts = {}): Promise<AdoptResult> {
  const a = await loadAlt(house, name), bytes = await readFile(house), current = bytes.toString('utf8'), revision = digest(bytes);
  if (o.expect !== undefined && o.expect !== revision) throw new AltError(`the house changed: it is revision ${revision}, not ${o.expect}. Nothing was written`, 'stale');
  assertAdoptable(a, revision, write);
  const plan = planAdoption(a, altText(a), current, o), { merge } = plan;
  const base = { alternative: name, mode: merge.mode, baseRevision: a.base.revision, revision, changes: plan.changes, conflicts: merge.conflicts, ...(merge.skipped ? { remaining: merge.skipped } : {}), ...(merge.left ? { left: merge.left } : {}) };
  if (plan.outcome === 'conflict') return { ...base, written: false };
  if (plan.outcome === 'same') return { ...base, written: false, note: 'nothing to adopt: the house already matches' };
  if (plan.outcome === 'refused') {
    if (write) throw new AltError(adoptionRefusal(plan), 'conflict');
    return { ...base, written: false, dryRun: true, refused: adoptionRefusal(plan) };
  }
  const text = plan.text!;
  loadHouse(text, { dir: dirname(house), lenient: true });
  const original = keptAlt(a, current, text, (n) => existsSync(altPath(house, n)));
  const gone = removedConfirmed(plan);
  const removed = gone.count ? { removed: { ...gone, kept_in: original.name, message: removedWords(gone, original.name) } } : {};
  if (!write) return { ...base, ...removed, written: false, dryRun: true };
  const snap = autoSnapshot(house, 'before-adopt');
  if (snap.error) console.warn(`snapshot before adopt failed: ${snap.error}`);
  const keep = original.name, newRev = original.base.revision;
  await saveAlt(house, original);
  await commitHouse(house, bytes, text);
  recordRevision(house, text, newRev);
  const at = new Date().toISOString();
  let rest: string | null = null;
  if (merge.skipped?.length) {   // what was not taken stays an alternative, rebased on the house as it now is
    const left = takeOnto(a, altText(a), text, { only: merge.skipped.map((c) => c.key) });
    if (left.mode !== 'conflict' && left.text) rest = left.text;
  }
  if (merge.skipped?.length) {
    const { ops: _o, text: _t, copy: _c, ...keepRest } = a;
    await saveAlt(house, rest != null
      ? { ...keepRest, base: { revision: newRev, text }, text: rest, partial: { at, revision: newRev, adopted: o.only! } }
      : { ...a, partial: { at, revision: newRev, adopted: o.only! } });
    return { ...base, ...removed, written: true, newRevision: newRev, original: keep, ...(rest == null ? { note: 'the remaining changes conflict with the house now; the alternative is kept as it was' } : {}) };
  }
  await saveAlt(house, { ...a, adopted: { at, revision: newRev } });
  return { ...base, ...removed, written: true, newRevision: newRev, original: keep };
}

/** Another title for an alternative; the file keeps its name (#842). */
export async function renameAlt(house: string, name: string, title: string) {
  const a = renamedAlt(await loadAlt(house, name), title);
  await saveAlt(house, a);
  return { name, title: a.title ?? a.name };
}
/** A copy of an alternative under a new title, for a variant (#842). */
export async function duplicateAltFile(house: string, name: string, title: string) {
  const a = duplicateAlt(await loadAlt(house, name), title, (n) => existsSync(altPath(house, n)));
  await saveAlt(house, a);
  return { name: a.name, title: a.title ?? a.name, from: name };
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
    const m = takeOnto(a, text, current);
    if (m.mode === 'conflict') notes.push(`${n}: conflicts with edits since its base; compared as it was made`);
    else if (m.mode === 'rebased') text = m.text!;
    notes.push(...(m.left ?? []).map((l) => `${n}: ${leftText(l)}`));
    if (a.base.revision !== digest(current) && m.mode === 'direct' && !a.copy) notes.push(`${n}: base is not the current house`);
    entries.push({ name: n, metrics: await metricsFor(house, text, costs) });
  }
  return { comparison: compareAlts(entries), metrics: Object.fromEntries(entries.map((e) => [e.name, e.metrics])), notes };
}

export async function runAlt(argv: string[]): Promise<number> {
  const json = argv.includes('--json'), flags: Record<string, string> = {}, params: Record<string, string> = {}, pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') continue;
    if (a === '--reconfirm') { flags.reconfirm = '1'; continue; }
    if (a === '--look') { flags.look = '1'; continue; }
    if (a === '--help') { console.log(HELP); return 0; }
    if (['--from', '--ops', '--text', '--costs', '--only', '--unlock', '--expect', '--building', '--template', '--box', '--height', '--roof', '--pitch', '--preview', '--floor'].includes(a)) flags[a.slice(2)] = argv[++i] ?? '';
    else if (a.startsWith('--') && argv.includes('--template') && argv[i + 1] !== undefined) params[a.slice(2).replace(/-/g, '_')] = argv[++i]!;
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}. See alt --help`); return 2; }
    else pos.push(a);
  }
  const [sub, houseArg, name, name2] = pos;
  if (!sub || !houseArg) { console.log(HELP); return sub ? 2 : 0; }
  const house = resolve(houseArg);
  const show = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
  try {
    if (sub === 'edit') {
      if (!name) throw new AltError('alt edit needs a name', 'invalid_input');
      const ops = flags.ops ? JSON.parse(flags.ops === '-' ? await new Response(Bun.stdin.stream()).text() : await readFile(flags.ops, 'utf8')) : undefined;
      if (ops !== undefined && !Array.isArray(ops)) throw new AltError('ops must be a JSON array', 'invalid_input');
      const r = await editAltFile(house, name, { ops, ...(flags.text ? { text: await readFile(flags.text, 'utf8') } : {}) });
      show(r, [`edited ${r.name}`, ...(r.left ?? []).map((l) => '  ' + leftText(l))].join('\n'));
    } else if (sub === 'create') {
      if (!name) throw new AltError('alt create needs a name', 'invalid_input');
      let ops: unknown[] | undefined, text: string | undefined;
      if (flags.ops) { ops = JSON.parse(flags.ops === '-' ? await new Response(Bun.stdin.stream()).text() : await readFile(flags.ops, 'utf8')); if (!Array.isArray(ops)) throw new AltError('ops must be a JSON array', 'invalid_input'); }
      if (flags.text) text = await readFile(flags.text, 'utf8');
      let box: [number, number] | undefined;
      if (flags.box !== undefined) {
        const m = /^(\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)$/.exec(flags.box);
        if (!m || !(+m[1]! > 1 && +m[2]! > 1)) throw new AltError('--box is WxD in metres, the outside of the walls (6x4.5)', 'invalid_input');
        box = [+m[1]!, +m[2]!];
      }
      if (flags.height !== undefined && (!box || !Number.isFinite(Number(flags.height)))) throw new AltError('--height is the wall height in metres of a --box', 'invalid_input');
      if (flags.roof !== undefined && (!box || !(ROOF_TYPES as readonly string[]).includes(flags.roof))) throw new AltError(`--roof is the roof of a --box: ${ROOF_TYPES.join(', ')}`, 'invalid_input');
      if (flags.pitch !== undefined && (flags.roof === undefined || !flags.pitch.trim() || !Number.isFinite(Number(flags.pitch)))) throw new AltError('--pitch is the slope of --roof in degrees', 'invalid_input');
      const roof = flags.roof === undefined ? undefined : { type: flags.roof, ...(flags.roof === 'flat' ? {} : { pitch: Number(flags.pitch ?? 30) }) };
      const as = nameFor(house, name, flags.building);
      const r = await createAlt(house, as.name, { title: as.title, from: flags.from, ops, text, roof, look: !!flags.look, building: flags.building, template: flags.template, params, box, ...(flags.height !== undefined ? { height: Number(flags.height) } : {}) });
      show(r, `created ${r.building ? `design ${r.name} of ${r.building}` : r.look !== undefined ? `look ${r.name}, ${r.look} change(s),` : `alternative ${r.name}`}${r.title ? ` “${r.title}”` : ''} (base ${r.base}, ${r.ops} op(s))`);
    } else if (sub === 'list') {
      const r = await listAlts(house);
      if (flags.building !== undefined) r.alternatives = r.alternatives.filter((a) => a.building === flags.building);
      show(r, r.alternatives.length ? r.alternatives.map((a) => `${a.name.padEnd(28)} base ${a.base.slice(0, 10)}${a.building ? ` design of ${a.building}` : a.kind === 'look' ? ' look only' : ''}${a.title ? ` “${a.title}”` : ''}${a.stale ? ' (base changed)' : ''}${a.adopted ? ' adopted ' + a.adopted.at.slice(0, 10) : ''}`).join('\n') : flags.building !== undefined ? `no designs of ${flags.building}` : 'no alternatives');
    } else if (sub === 'show') {
      const names = pos.slice(2);
      if (!names.length) throw new AltError('alt show needs the name of at least one design', 'invalid_input');
      const r = await showAlts(house, names), left = notShown(r);
      if (flags.preview !== undefined) {
        let summary: object = {};
        const site = (HouseDocument.parse(r.text).raw() as any).site !== undefined;
        const floor = flags.floor ?? (site ? 'site' : undefined);
        await runPreview([house, '--view', 'plan', ...(floor ? ['--floor', floor] : []), '--out', flags.preview], (s) => { summary = s; }, undefined, r.text);
        show({ ...r, text: undefined, preview: summary }, `${flags.preview}: ${r.applied.map((x) => x.name).join(', ') || 'the present house'} shown`);
      } else if (json) console.log(JSON.stringify(r, null, 2));
      else process.stdout.write(r.text);
      for (const line of left) console.error(line);
      return left.length ? 3 : 0;
    } else if (sub === 'compare') {
      if (!name) throw new AltError('alt compare needs a name', 'invalid_input');
      if (flags.building !== undefined) { const { text, ...r } = await (await import('./alt-building.ts')).compareBuilding(house, flags.building, [name, ...(name2 ? [name2] : [])], flags.costs); show(r, text); return 0; }   // #687
      const r = await compareCli(house, [name, ...(name2 ? [name2] : [])], flags.costs);
      show(r, comparisonTable(r.comparison) + (r.notes.length ? '\n' + r.notes.join('\n') : ''));
    } else if (sub === 'adopt' || sub === 'apply-preview') {
      if (!name) throw new AltError(`alt ${sub} needs a name`, 'invalid_input');
      const list = (v?: string) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
      const r = await adoptAlt(house, name, sub === 'adopt', { only: list(flags.only), unlock: list(flags.unlock), reconfirm: !!flags.reconfirm, expect: flags.expect });
      const lines = [`${r.mode}: ${r.changes.length} element change(s)${r.written ? `; written, ${r.original?.includes('-before-') ? 'the building as it was' : 'original'} kept as ${r.original}` : r.mode === 'conflict' ? '; NOT written' : r.dryRun ? '; dry run' : ''}${r.note ? '; ' + r.note : ''}`,
        ...r.changes.map((c) => `  ${c.op.padEnd(7)} ${c.key}`), ...r.conflicts.map((c) => `  CONFLICT ${c.key}: changed in both`),
        ...(r.remaining?.length ? [`  ${r.remaining.length} change(s) stay in the alternative`] : []), ...(r.left ?? []).map((l) => '  ' + leftText(l)), ...(r.removed ? ['  ' + r.removed.message] : []), ...(r.refused ? ['  REFUSED: ' + r.refused] : [])];
      show(r, lines.join('\n'));
      return r.mode === 'conflict' || r.refused ? 3 : 0;
    } else if (sub === 'rename' || sub === 'duplicate') {
      const title = pos.slice(3).join(' ');
      if (!name || !title.trim()) throw new AltError(`alt ${sub} needs a name and a new title`, 'invalid_input');
      if (sub === 'rename') { const r = await renameAlt(house, name, title); show(r, `renamed ${r.name} “${r.title}”`); }
      else { const r = await duplicateAltFile(house, name, title); show(r, `duplicated ${r.from} as ${r.name} “${r.title}”`); }
    } else throw new AltError(`unknown alt command '${sub}'. See alt --help`, 'invalid_input');
    return 0;
  } catch (e) {
    const code = e instanceof AltError ? e.code : e instanceof CommitConflict ? 'stale' : 'invalid_input';
    const status = code === 'stale' || code === 'conflict' ? 3 : 2;
    if (json) console.log(JSON.stringify({ version: 1, error: { code, message: (e as Error).message } })); else console.error((e as Error).message);
    return status;
  }
}
