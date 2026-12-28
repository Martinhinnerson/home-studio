// home-studio ha sync <house.yaml> --from old.json --to new.json [--json | --ops]
// K3 (#280): reconcile two K1 snapshots into what changed and *proposed* binding changes (E2's shape). Reads files only;
// never opens HA, never writes the house.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { loadHouse, problemText } from '../core/index.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';
import { validateSnapshot } from '../ha/snapshot.ts';
import { reconcile, type Reconciliation } from '../ha/registry-sync.ts';

const HELP = `usage: home-studio ha sync <house.yaml> --from old.json --to new.json [--json | --ops]
Compares two K1 snapshots (GET /api/ha/snapshot): renamed entities (matched by registry id or unique_id), moved ones (area or
device), removed and new entities and state changes; for the house's bindings it proposes rebinds (renamed), flags (removed)
and area reviews (moved). Proposals carry E2 edit commands (ops/undo) but nothing is written: apply them through an edit batch:
--ops prints only the renames as one, to pipe into home-studio edit <house.yaml> (a dry run without --write).
Exit 1 I/O, 2 invalid input.`;

const read = async (p: string, what: string) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch (e) { throw Object.assign(new Error(`cannot read ${what} ${p}: ${(e as Error).message}`), { status: 1 }); } };

export function syncText(r: Reconciliation): string {
  const L: string[] = [];
  for (const w of r.warnings) L.push(`warning: ${w}`);
  L.push(r.changed ? `changes since revision ${r.from} -> ${r.to}:` : 'no changes');
  for (const x of r.renamed) L.push(`  renamed  ${x.from} -> ${x.to}  (${x.by})`);
  for (const x of r.moved) L.push(`  moved    ${x.entity}: area ${x.area.from ?? '-'} -> ${x.area.to ?? '-'}${x.device.from !== x.device.to ? `, device ${x.device.from ?? '-'} -> ${x.device.to ?? '-'}` : ''}`);
  for (const x of r.movedDevices) L.push(`  device   ${x.name} (${x.device}): area ${x.area.from ?? '-'} -> ${x.area.to ?? '-'}`);
  for (const x of r.removed) L.push(`  removed  ${x}`);
  for (const x of r.added) L.push(`  new      ${x}`);
  if (r.stateChanges.length) L.push(`  ${r.stateChanges.length} state change(s)`);
  if (r.discovery.length) { L.push('discovery candidates:'); for (const d of r.discovery) L.push(`  ${d.entity}${d.area_id ? ' @' + d.area_id : ''}${d.suggestedFor ? '  ~ ' + d.suggestedFor : ''}`); }
  if (r.proposals.length) {
    L.push('proposed binding changes (not applied):');
    for (const p of r.proposals) L.push(`  [${p.kind}] ${p.id}: ${p.reason}${p.ops.length ? `  ops: ${JSON.stringify(p.ops)}` : p.note ? `  (${p.note})` : ''}`);
  }
  return L.join('\n');
}

/** The renames as one edit batch; two places with the same entity need its command once. */
export const rebindBatch = (r: Reconciliation) => [...new Map(r.proposals.filter(p => p.kind === 'rebind').flatMap(p => p.ops).map(o => [JSON.stringify(o), o])).values()];

export async function runHaSync(argv: string[]): Promise<number> {
  let file = '', from = '', to = '', json = false, opsOnly = false;
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i], v = () => { const x = argv[++i]; if (x === undefined || x.startsWith('--')) throw Object.assign(new Error(`${a} needs a value`), { status: 2 }); return x; };
      if (a === '--help') { console.log(HELP); return 0; }
      else if (a === '--json') json = true;
      else if (a === '--ops') opsOnly = true;
      else if (a === '--from') from = v();
      else if (a === '--to') to = v();
      else if (a.startsWith('-')) throw Object.assign(new Error(`unknown flag ${a}`), { status: 2 });
      else if (!file) file = a;
      else throw Object.assign(new Error(`unexpected argument ${a}`), { status: 2 });
    }
    if (json && opsOnly) throw Object.assign(new Error('--json or --ops, not both'), { status: 2 });
    if (!file || !from || !to) throw Object.assign(new Error('ha sync needs a house file, --from and --to'), { status: 2 });
    file = resolve(file);
    const bytes = await readFile(file).catch(e => { throw Object.assign(e, { status: 1 }); });
    const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) throw Object.assign(new Error(`${file}: ${problemText(loaded.problems)}`), { status: 2 });
    const [a, b] = [await read(from, 'old snapshot'), await read(to, 'new snapshot')];
    for (const [p, s] of [[from, a], [to, b]] as const) { const bad = validateSnapshot(s); if (bad.length) throw Object.assign(new Error(`${p}: not a valid K1 snapshot: ${bad[0]}`), { status: 2 }); }
    const revision = createHash('sha256').update(bytes).digest('base64url');
    const r = reconcile(a, b, modelFromHouse(loaded.house, loaded.document.raw(), revision));
    console.log(opsOnly ? JSON.stringify(rebindBatch(r)) : json ? JSON.stringify({ version: 1, revision, ...r }) : syncText(r));
    return 0;
  } catch (e) {
    const status = (e as any).status ?? 1;
    if (json) console.log(JSON.stringify({ version: 1, error: { code: status === 2 ? 'invalid_input' : 'io_failed', message: String((e as Error).message).slice(0, 320) } }));
    else console.error(`ha sync: ${(e as Error).message}${status === 2 ? '\n' + HELP : ''}`);
    return status;
  }
}
