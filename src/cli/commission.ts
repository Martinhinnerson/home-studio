// home-studio commission <house.yaml> --snapshot f [--previous f] [--json] [--approve id,id | --approve-all-above N] [--dry-run]
// E2 (#240): rank HA entities for the things in the house that have no binding, list the entities nothing uses and,
// when asked, write the chosen bindings as one ordinary edit batch. Reads a snapshot file only; never opens HA.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { bindingOps, commission, select, type CommissionResult } from '../core/commission.ts';
import { validateSnapshot } from '../ha/snapshot.ts';
import { stageCommands } from '../app/commands.ts';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';

const HELP = `usage: home-studio commission <house.yaml> --snapshot f.json [--previous old.json] [--json]
         [--approve ID,ID | --approve-all-above 0.8] [--dry-run] [--expect REV]
Matches things with no Home Assistant binding (rooms without an area, lamps, devices, doors, windows) to a K1 snapshot:
candidates ranked by area, kind (E3) and name, each with a score and its reasons; then the tray of HA entities nothing in
the house uses. Without --approve it only prints. --approve takes target ids (their best candidate) or target=candidate
(an entity id, or an area id for a room). --approve-all-above N takes every best candidate scoring N or more that is not
ambiguous, contested or unavailable (refused on a stale snapshot). Approval writes ONE edit batch (revision recorded for
inspect --since; the JSON gives the "undo" batch); --dry-run stages it only. It never replaces an existing binding.
--previous: an earlier snapshot, to spot renamed entities (same registry id, new entity_id).
Windows cannot be written yet (no edit command sets an opening's entity). Exit 1 I/O, 2 invalid input, 3 stale revision.`;

const readJson = async (p: string, what: string) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch (e) { throw Object.assign(new Error(`cannot read ${what} ${p}: ${(e as Error).message}`), { status: 1 }); } };

function text(r: CommissionResult, shown: number): string {
  const L: string[] = [];
  for (const w of r.warnings) L.push(`warning: ${w}`);
  const open = r.targets.length;
  L.push(`${open} unbound target(s), ${r.tray.length} unmatched HA entit${r.tray.length === 1 ? 'y' : 'ies'}`);
  for (const t of r.targets) {
    const best = t.candidates[0];
    L.push(`${t.id}  [${t.kind}] ${t.name}${t.area ? ` area ${t.area.id}` : ''}${t.applicable ? '' : '  (not writable yet)'}`);
    if (!best) L.push('    no candidate');
    for (const c of t.candidates.slice(0, shown)) L.push(`    ${c.score.toFixed(2)} ${c.id}${c.flags.length ? ' [' + c.flags.join(',') + ']' : ''}  ${c.reasons.map(x => x.text).join('; ')}`);
  }
  if (r.renames.length) { L.push('renamed entities (same registry id):'); for (const x of r.renames) L.push(`    ${x.target}: ${x.from} -> ${x.to}  (rebind by hand: existing bindings are never replaced)`); }
  if (r.deadBindings.length) { L.push('bound to entities the snapshot lacks:'); for (const d of r.deadBindings) L.push(`    ${d.target} -> ${d.entity}`); }
  if (r.tray.length) { L.push('tray (HA entities no thing uses):'); for (const e of r.tray) L.push(`    ${e.entity_id}${e.area_id ? ' @' + e.area_id : ''}${e.kind ? ' ' + e.kind : ''}${e.available ? '' : ' UNAVAILABLE'}${e.suggestedFor ? '  ~ ' + e.suggestedFor : ''}`); }
  return L.join('\n');
}

export async function runCommission(argv: string[]): Promise<number> {
  let file = '', snap = '', previous = '', json = false, dry = false, approve: string[] | undefined, above: number | undefined, expect = '';
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], v = () => { const x = argv[++i]; if (x === undefined || x.startsWith('--')) throw Object.assign(new Error(`${a} needs a value`), { status: 2 }); return x; };
      if (a === '--help') { console.log(HELP); return 0; }
      else if (a === '--json') json = true;
      else if (a === '--dry-run') dry = true;
      else if (a === '--snapshot') snap = v();
      else if (a === '--previous') previous = v();
      else if (a === '--expect') expect = v();
      else if (a === '--approve') approve = v().split(',').map(s => s.trim()).filter(Boolean);
      else if (a === '--approve-all-above') { above = Number(v()); if (!(above >= 0 && above <= 1)) throw Object.assign(new Error('--approve-all-above takes a number from 0 to 1'), { status: 2 }); }
      else if (a.startsWith('-')) throw Object.assign(new Error(`unknown flag ${a}`), { status: 2 });
      else if (!file) file = a;
      else throw Object.assign(new Error(`unexpected argument ${a}`), { status: 2 });
    }
    if (!file || !snap) throw Object.assign(new Error('commission needs a house file and --snapshot'), { status: 2 });
    file = resolve(file);
    const bytes = await readFile(file).catch(e => { throw Object.assign(e, { status: 1 }); });
    const revision = createHash('sha256').update(bytes).digest('base64url');
    if (expect && expect !== revision) throw Object.assign(new Error('source changed. Inspect again before retrying'), { status: 3 });
    const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) throw Object.assign(new Error(`${file}: ${problemText(loaded.problems)}`), { status: 2 });
    const s = await readJson(snap, 'snapshot');
    const bad = validateSnapshot(s);
    if (bad.length) throw Object.assign(new Error(`${snap}: not a valid K1 snapshot: ${bad.slice(0, 3).join('; ')}`), { status: 2 });
    let prev = null;
    if (previous) { prev = await readJson(previous, 'previous snapshot'); const pb = validateSnapshot(prev); if (pb.length) throw Object.assign(new Error(`${previous}: ${pb[0]}`), { status: 2 }); }
    const result = commission(modelFromHouse(loaded.house, loaded.document.raw(), revision), s, { previous: prev });

    let applied: any;
    if (approve || above !== undefined) {
      const sel = select(result, { ids: approve, above, stale: s.stale });
      const { ops, undo } = bindingOps(result, sel.chosen);
      applied = { dryRun: dry, revision, bindings: sel.chosen, skipped: sel.skipped, ops, undo };
      if (ops.length) {
        const { document } = stageCommands(bytes.toString('utf8'), ops as any, false);
        if (!dry) {
          recordRevision(file, bytes.toString('utf8'), revision);
          const updated = document.toString();
          try { await commitHouse(file, bytes, updated); } catch (e) { if (e instanceof CommitConflict) throw Object.assign(e as object, { status: 3 }); throw Object.assign(e as object, { status: 1 }); }
          applied.revision = createHash('sha256').update(updated).digest('base64url');
          applied.previousRevision = revision;
          recordRevision(file, updated, applied.revision);
        }
      }
    }
    if (json) console.log(JSON.stringify({ version: 1, revision, ...result, ...(applied ? { applied } : {}) }));
    else {
      console.log(text(result, 3));
      if (applied) {
        console.log(`${applied.dryRun ? 'would bind' : 'bound'} ${applied.bindings.length}${applied.dryRun ? ' (dry run)' : ` (revision ${applied.previousRevision ?? revision} -> ${applied.revision})`}:`);
        for (const b of applied.bindings) console.log(`    ${b.target} = ${b.to}  (${b.score})`);
        for (const k of applied.skipped) console.log(`    skipped ${k.target}: ${k.why}`);
      }
    }
    return 0;
  } catch (e) {
    const status = (e as any).status ?? 1;
    if (json) console.log(JSON.stringify({ version: 1, error: { code: status === 3 ? 'stale_revision' : status === 2 ? 'invalid_input' : 'io_failed', message: String((e as Error).message).slice(0, 320) } }));
    else console.error(`commission: ${(e as Error).message}${status === 2 ? '\n' + HELP : ''}`);
    return status;
  }
}
