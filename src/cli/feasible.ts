// home-studio feasible <house.yaml> island|widen-door ...   (H7, #266, first slice)
// Read-only. Answers fit questions with evidence and PROPOSED edit ops (never applied). Logic: core/feasibility.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../core/index.ts';
import { takeOnto } from '../core/adopt.ts';
import type { Costs } from '../core/compare-alts.ts';
import { renovation } from '../core/renovation.ts';
import { compareFeasibility, feasibilityTable, type FeasInput } from '../core/feasibility-compare.ts';
import { altText, createAlt, loadAlt, metricsFor } from './alt.ts';
import { CliFailure } from './failure.ts';
import { editHouse } from './edit.ts';
import { LAYOUT_OPS, layoutsText, suggestLayouts } from '../core/layout-suggest.ts';
import { stageWithConstraints } from '../core/constraints-stage.ts';
import { revisionOf } from '../core/sha256.ts';
import { AltError } from '../core/alternatives.ts';
import { checkIsland, checkWidenDoor, FeasibilityError, FEASIBILITY_EXIT, INFEASIBLE_EXIT, islandText, widenText } from '../core/feasibility.ts';
import { plannedHouse } from '../core/part-states.ts';

const HELP = `usage: home-studio feasible <house.yaml> island --room <key|floor/key|name> --size 2.0x0.9 [--clearance 1.1] [--end-clearance M] [--floor ID] [--grid M] [--limit N] [--json]
       home-studio feasible <house.yaml> widen-door <opening id> --width 1.0 [--jamb 0.1] [--json]
       home-studio feasible <house.yaml> layouts --room <key|floor/key|name> [--alternative NAME] [--limit 3] [--pick N [--write [--expect REV] | --keep NAME]] [--json]
       home-studio feasible <house.yaml> --compare altA,altB [--costs costs.yaml] [--island room:2.0x0.9] [--pull-out 0.75] [--json]
island: searches positions and both orientations on a grid in the room's free floor (less walls, furniture, door swings) and keeps those with
  --clearance m along the long sides and --end-clearance m past the ends. Feasible: placements ranked by margin, nearest obstacles with gaps,
  a proposed item.add. Infeasible: free width/depth against the need, the limiting element, the best clearance still possible.
widen-door: checks the wall's room (ends, corners, T-junctions, other openings) for the wider opening, proposes the least shift and reports
  wall removed, infill and lintel quantities, and re-checks the wider leaf's swing. Infeasible: names the limiting element.
layouts: up to three ways to stand the furniture the room already has: moves and turns only, nothing added or resized. Built-in,
  plumbed, hung, connected and confirmed things stay. Each one passes the checks of --compare; what finds no place is LEFT OVER, by
  name. --pick N shows suggestion N's operations (a dry run); with --write it is written to the house (only over the revision it was
  worked out from), with --keep NAME it is kept as a design alternative instead. --alternative NAME works on that alternative.
  It checks measurements, not load-bearing walls or building rules.
--compare: the house and each alternative side by side: door swings, chair pull-out, appliance doors, blocked windows and
  rooms without one, clearance; area, cost (--costs as alt compare), walls/openings changed, furniture moved; facts only.
Writes nothing but with --pick and --write or --keep. Proposed ops are plain edit ops (stage them with 'do'/'edit'). Exit 0 feasible, 6 infeasible, 2 bad input, 4 not found, 5 ambiguous.`;

export async function runFeasible(argv: string[]): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}, flags = new Set<string>(); let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--write' || a === '--dry-run') flags.add(a.slice(2));
    else if (a.startsWith('--')) { o[a.slice(2)] = argv[++i] ?? ''; }
    else pos.push(a);
  }
  const num = (k: string): number | undefined => { if (o[k] === undefined) return undefined; const v = Number(o[k]); if (o[k] === '' || !Number.isFinite(v)) throw new FeasibilityError('invalid_input', `--${k} must be a number`); return v; };
  try {
    const [file, sub, target] = pos;
    if (file && o.compare !== undefined) return await compare(resolve(file), o, json);
    if (file && sub === 'layouts') return await layouts(resolve(file), o, flags, json);
    if (!file || (sub !== 'island' && sub !== 'widen-door')) { console.error(HELP); return 2; }
    const source = await readFile(resolve(file), 'utf8');
    if (sub === 'island') {
      const m = /^(\d*\.?\d+)\s*[x,]\s*(\d*\.?\d+)$/i.exec(o.size ?? '');
      if (!o.room || !m) throw new FeasibilityError('invalid_input', 'island needs --room <id|name> and --size WxD (e.g. 2.0x0.9)');
      const r = checkIsland(source, { room: o.room, floor: o.floor, size: [+m[1], +m[2]], clearance: num('clearance'), endClearance: num('end-clearance'), grid: num('grid'), limit: num('limit') });
      console.log(json ? JSON.stringify(r) : islandText(r));
      return r.feasible ? 0 : INFEASIBLE_EXIT;
    }
    const width = num('width');
    if (!target || width === undefined) throw new FeasibilityError('invalid_input', 'widen-door needs an opening id and --width M');
    const r = checkWidenDoor(source, { opening: target, width, jamb: num('jamb') });
    console.log(json ? JSON.stringify(r) : widenText(r));
    return r.feasible ? 0 : INFEASIBLE_EXIT;
  } catch (e) {
    if (e instanceof CliFailure) { console.log(JSON.stringify(e.body)); return e.status; }
    if (e instanceof FeasibilityError) {
      if (json) console.log(JSON.stringify({ error: e.code, message: e.message, candidates: e.candidates }));
      else console.error(`feasible: ${e.message}`);
      return FEASIBILITY_EXIT[e.code];
    }
    console.error(e instanceof Error ? e.message : e);
    return 1;
  }
}

/** `--compare a,b`: the house as it stands and each alternative (merged onto it, as alt compare) through every check. */
async function compare(house: string, o: Record<string, string>, json: boolean): Promise<number> {
  const names = o.compare.split(',').map(n => n.trim()).filter(Boolean);
  if (!names.length) throw new FeasibilityError('invalid_input', '--compare needs alternative names: --compare altA,altB');
  const pullOut = o['pull-out'] === undefined ? undefined : Number(o['pull-out']);
  if (pullOut !== undefined && !(pullOut > 0)) throw new FeasibilityError('invalid_input', '--pull-out must be a positive number');
  const im = o.island === undefined ? null : /^(.+):(\d*\.?\d+)\s*x\s*(\d*\.?\d+)$/i.exec(o.island);
  if (o.island !== undefined && !im) throw new FeasibilityError('invalid_input', '--island is room:WxD (kitchen:2.0x0.9)');
  const costs = o.costs ? parse(await readFile(resolve(o.costs), 'utf8')) as Costs : undefined;
  const current = await readFile(house, 'utf8'), dir = dirname(house);
  const entry = async (name: string, text: string, extra: Partial<FeasInput> = {}): Promise<FeasInput> => ({
    name, house: plannedHouse(loadHouse(text, { dir, lenient: true }).house), metrics: await metricsFor(house, text, costs), ...extra,
    ...(im ? { island: checkIsland(text, { room: im[1], size: [+im[2], +im[3]] }) } : {}),
  });
  const inputs = [await entry('base', current)];
  for (const n of names) {
    let a;
    try { a = await loadAlt(house, n); } catch (e) { throw new FeasibilityError('not_found', (e as Error).message); }
    let text = altText(a), note: string | undefined;
    const m = takeOnto(a, text, current);
    if (m.mode === 'conflict') note = 'conflicts with edits since its base; checked as it was made';
    else text = m.text!;
    inputs.push(await entry(n, text, { renovation: renovation(current, text, { dir }), status: a.status, planned: a.planned, date: a.date, note }));
  }
  const r = compareFeasibility(inputs, { pullOut });
  console.log(json ? JSON.stringify(r) : feasibilityTable(r));
  return r.columns.slice(1).some(c => c.pass) ? 0 : INFEASIBLE_EXIT;
}

/** `layouts`: suggestions; `--pick` one to see its operations, write it, or keep it as an alternative. */
async function layouts(house: string, o: Record<string, string>, flags: Set<string>, json: boolean): Promise<number> {
  const bad = (m: string): never => { throw new FeasibilityError('invalid_input', m); };
  const known = ['room', 'floor', 'limit', 'alternative', 'pick', 'expect', 'keep'];
  for (const k of Object.keys(o)) if (!known.includes(k)) bad(`layouts does not take --${k}`);
  if (!o.room) bad('layouts needs --room <key|floor/key|name>');
  const whole = (k: string) => { if (o[k] === undefined) return undefined; const v = Number(o[k]); return o[k] !== '' && Number.isInteger(v) && v >= 1 ? v : bad(`--${k} must be a whole number from 1`); };
  const pick = whole('pick'), write = flags.has('write');
  if ((write || o.keep !== undefined) && pick === undefined) bad('--write and --keep need --pick N');
  if (write && (o.keep !== undefined || flags.has('dry-run'))) bad('give one of --write, --keep and --dry-run');
  if (o.keep !== undefined && flags.has('dry-run')) bad('give one of --write, --keep and --dry-run');
  if (write && o.alternative !== undefined) bad('--write writes the house: use --keep NAME with --alternative, or adopt the alternative first');
  if (o.expect !== undefined && !write) bad('--expect goes with --write');
  const current = await readFile(house, 'utf8'), revision = revisionOf(current);
  let source = current;
  if (o.alternative !== undefined) {
    let a;
    try { a = await loadAlt(house, o.alternative); } catch (e) { throw new FeasibilityError('not_found', (e as Error).message); }
    const m = takeOnto(a, altText(a), current);
    source = m.mode === 'conflict' ? bad(`${o.alternative} conflicts with edits made since its base: see alt apply-preview`) : m.text!;
  }
  const r = suggestLayouts(source, { room: o.room!, floor: o.floor, limit: whole('limit') });
  if (pick === undefined) {
    console.log(json ? JSON.stringify({ ...r, revision }) : layoutsText(r));
    return r.feasible ? 0 : INFEASIBLE_EXIT;
  }
  const s = r.suggestions[pick - 1];
  if (!s) { if (r.feasible) bad(`--pick ${pick}: there ${r.suggestions.length === 1 ? 'is 1 suggestion' : `are ${r.suggestions.length} suggestions`}`); console.log(json ? JSON.stringify({ ...r, revision }) : layoutsText(r)); return INFEASIBLE_EXIT; }
  let kept: string | undefined, newRevision: string | undefined;
  if (write) newRevision = (await editHouse({ file: house, expected: o.expect ?? revision, write: true, batch: async () => s.ops, maxOps: LAYOUT_OPS })).revision;
  else if (o.keep !== undefined) {
    const text = stageWithConstraints(source, s.ops, false, { maxOps: LAYOUT_OPS }).document.toString();
    try { await createAlt(house, o.keep, { from: revision, text }); } catch (e) { if (e instanceof AltError) bad(e.message); throw e; }
    kept = o.keep;
  }
  const { ops, ...about } = s;
  if (json) console.log(JSON.stringify({ check: 'layouts', room: r.room, pick, revision, dryRun: !write && !kept, ...(newRevision ? { newRevision } : {}), ...(kept ? { alternative: kept } : {}), ops, ...about }));
  else console.log(`${layoutsText({ ...r, suggestions: [s] })}\n${newRevision ? `written: ${ops.length} operations` : kept ? `kept as the alternative ${kept}` : `dry run, nothing written. Operations: ${JSON.stringify(ops)}`}`);
  return 0;
}
