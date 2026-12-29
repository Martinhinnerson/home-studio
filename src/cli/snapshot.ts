// home-studio snapshot <house|Name.hstudio> [create --name N [--reason R]|list|diff <id> [<id2>]|restore <id> [--to PATH]|prune --keep N]  (N3, #306)
// Logic: core/snapshots.ts (pure), io/snapshots.ts (files). A project folder is read as its house (main.ts).
import { diffSummary } from '../core/snapshots.ts';
import { SNAPSHOT_REASONS, type SnapshotReason } from '../core/snapshots.ts';
import { createSnapshot, diffSnapshot, listSnapshots, pruneSnapshots, restoreSnapshot } from '../io/snapshots.ts';

const HELP = `usage:
  home-studio snapshot <house|Name.hstudio> [create [--name NAME] [--reason R]] [--json]
  home-studio snapshot <house> list [--json]
  home-studio snapshot <house> diff <id|name> [<id2>] [--json]      (against the current house unless a second snapshot is given)
  home-studio snapshot <house> restore <id|name> [--to PATH] [--json]   (always a copy: Name (restored DATE).hstudio, never the current house)
  home-studio snapshot <house> prune --keep N [--json]               (keeps the newest N automatic ones, the newest N a person saved, and every named one)
A snapshot keeps the house, its alternatives and the files it references in history/ (a loose house: <house>.history/); unchanged files are stored once.
Automatic snapshots are made before: project migrate, capture import, alt/capture adopt, publish apply and MCP apply (at most one per 10 minutes each), and before any command replaces text that no snapshot holds. The editor keeps each Save by hand, and what it replaced.`;

export async function runSnapshot(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--help') opt[a.slice(2)] = '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos.length || 'help' in opt) { console.log(HELP); return pos.length ? 0 : 1; }
  const [house, sub = 'create', arg, arg2] = pos, json = 'json' in opt;
  const out = (v: unknown, text: string) => console.log(json ? JSON.stringify(v, null, 2) : text);
  try {
    if (sub === 'create') {
      const reason = (opt.reason ?? 'manual') as SnapshotReason;
      if (!SNAPSHOT_REASONS.includes(reason)) { console.error(`--reason is one of ${SNAPSHOT_REASONS.join(', ')}`); return 2; }
      const e = createSnapshot(house, { name: opt.name, reason });
      out(e, `snapshot ${e.id} (${e.name}): ${e.alts} alternative(s), ${e.assets} file(s)`);
    } else if (sub === 'list') {
      const l = listSnapshots(house);
      out(l, l.length ? l.map((s) => `${s.id.padEnd(40)} ${s.named ? s.name : '-'}`.padEnd(54) + ` ${s.reason.padEnd(14)} rev ${s.revision.slice(0, 10)}  ${s.alts} alt, ${s.assets} file`).join('\n') : 'no snapshots');
    } else if (sub === 'diff') {
      if (!arg) { console.error('snapshot diff needs a snapshot id or name'); return 2; }
      const d = diffSnapshot(house, arg, arg2);
      out(d, `${d.from} -> ${d.to}: ${diffSummary(d.diff)}\n` + d.diff.changes.map((c) => `  ${c.op.padEnd(7)} ${c.key}`).join('\n'));
    } else if (sub === 'restore') {
      if (!arg) { console.error('snapshot restore needs a snapshot id or name'); return 2; }
      const r = restoreSnapshot(house, arg, { to: opt.to });
      out({ folder: r.folder, snapshot: r.entry.id }, `restored ${r.entry.id} as a copy: ${r.folder}\nthe current house was not touched`);
    } else if (sub === 'prune') {
      if (opt.keep === undefined) { console.error('snapshot prune needs --keep N'); return 2; }
      const r = pruneSnapshots(house, Number(opt.keep));
      out(r, `removed ${r.removed.length} snapshot(s), freed ${r.objectsFreed} stored file(s)`);
    } else { console.error(`unknown snapshot command '${sub}'\n${HELP}`); return 2; }
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : e); return 1; }
}
