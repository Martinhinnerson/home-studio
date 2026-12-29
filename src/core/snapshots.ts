// N3 (#306) · Named project snapshots: the pure part (no node, no fs), shared by the CLI and the editor.
// A snapshot is the house text, its alternatives and the files it references, kept in history/ (a loose house: in
// `<house>.history/`). Files are content-addressed (sha256), so an asset that did not change is stored once. This
// module holds the data shapes, ids, throttling, pruning and the element diff; src/io/snapshots.ts does the files.
import { parse } from 'yaml';
import { diffElements, type Change } from './alternatives.ts';

export const SNAPSHOT_REASONS = ['manual', 'before-import', 'before-agent', 'before-publish', 'before-migrate', 'before-adopt', 'before-save', 'before-ha-pull', 'replaced-ha-draft', 'saved', 'before-outside', 'before-command'] as const;
export type SnapshotReason = (typeof SNAPSHOT_REASONS)[number];
/** What a person made here (#896): saved by hand, or in the editor when something else wrote the file. */
const OWN: readonly SnapshotReason[] = ['saved', 'before-outside'];
export const SNAPSHOT_FORMAT = 'home-studio-snapshots';

/** What one snapshot holds: path (relative to the house, or `alts/<name>.yaml`) -> sha256 of the bytes. */
export interface SnapshotManifest { house: string; alts: Record<string, string>; assets: Record<string, string> }
export interface SnapshotEntry {
  id: string;
  name: string;          // the owner's name, or the reason for an automatic one
  named: boolean;        // the owner chose the name: prune keeps these
  at: string;            // ISO time
  reason: SnapshotReason;
  revision: string;      // revision hash of the house text (as alternatives and inspect use)
  alts: number; assets: number;
}
export interface SnapshotIndex { format: typeof SNAPSHOT_FORMAT; version: 1; snapshots: SnapshotEntry[] }

export const emptyIndex = (): SnapshotIndex => ({ format: SNAPSHOT_FORMAT, version: 1, snapshots: [] });
export function parseIndex(text: string): SnapshotIndex {
  let v: any;
  try { v = JSON.parse(text); } catch { throw new Error('history/index.json is not valid JSON'); }
  if (v?.format !== SNAPSHOT_FORMAT || !Array.isArray(v.snapshots)) throw new Error('history/index.json is not a snapshot index');
  if (typeof v.version !== 'number' || v.version > 1) throw new Error(`snapshot index version ${v.version} is newer than this program reads`);
  return v;
}
export const indexText = (i: SnapshotIndex) => JSON.stringify(i, null, 1) + '\n';
/** The versions of `to` and those only `from` has, oldest first; null when one id means two different versions. */
export function mergeIndex(to: SnapshotIndex, from: SnapshotIndex): SnapshotIndex | null {
  const have = new Map(to.snapshots.map((s) => [s.id, s]));
  if (from.snapshots.some((s) => have.has(s.id) && JSON.stringify(have.get(s.id)) !== JSON.stringify(s))) return null;
  const more = from.snapshots.filter((s) => !have.has(s.id));
  return more.length ? { ...to, snapshots: [...to.snapshots, ...more].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)) } : to;
}

/** `2026-12-24T09-30-00Z-before-import`, made unique among `taken`. */
export function snapshotId(at: Date | string, reason: SnapshotReason, taken: Iterable<string> = []): string {
  const t = (typeof at === 'string' ? at : at.toISOString()).replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
  const used = new Set(taken);
  let id = `${t}-${reason}`;
  for (let n = 2; used.has(id); n++) id = `${t}-${reason}-${n}`;
  return id;
}

/** The index entry of a new snapshot, the same whoever writes it (CLI, dev server, editor). A name makes it `named`. */
export function newEntry(index: SnapshotIndex, o: { name?: string; reason: SnapshotReason; now: Date; revision: string; manifest: SnapshotManifest }): SnapshotEntry {
  const name = o.name?.trim();
  return { id: snapshotId(o.now, o.reason, index.snapshots.map((s) => s.id)), name: name || o.reason, named: !!name, at: o.now.toISOString(), reason: o.reason, revision: o.revision, alts: Object.keys(o.manifest.alts).length, assets: Object.keys(o.manifest.assets).length };
}

/** The snapshot an id (full, unique prefix, or exact name) names; throws with the choices when unclear. */
export function findSnapshot(index: SnapshotIndex, key: string): SnapshotEntry {
  const all = index.snapshots;
  const hit = all.find((s) => s.id === key) ?? (all.filter((s) => s.id.startsWith(key)).length === 1 ? all.find((s) => s.id.startsWith(key)) : undefined)
    ?? (all.filter((s) => s.named && s.name === key).length === 1 ? all.find((s) => s.named && s.name === key) : undefined);
  if (!hit) throw new Error(all.some((s) => s.id.startsWith(key) || s.name === key) ? `'${key}' names more than one snapshot; give the full id` : `no snapshot '${key}'. See snapshot list`);
  return hit;
}

/** An automatic snapshot is skipped when one of the same reason was made less than `minutes` ago. */
export function throttled(index: SnapshotIndex, reason: SnapshotReason, now: Date, minutes: number): boolean {
  if (minutes <= 0) return false;
  return index.snapshots.some((s) => s.reason === reason && !s.named && now.getTime() - Date.parse(s.at) < minutes * 60_000 && now.getTime() >= Date.parse(s.at));
}

/** A version holds the house text with this revision. */
export const holdsText = (index: SnapshotIndex, revision: string): boolean => index.snapshots.some((s) => s.revision === revision);

/** Newest first; of two made in the same moment, the later one. */
export const newestFirst = (index: SnapshotIndex): SnapshotEntry[] => [...index.snapshots].reverse().sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
/** The newest version holds the text with this revision: saving it once more adds nothing (#896). */
export const newestHolds = (index: SnapshotIndex, revision: string): boolean => newestFirst(index)[0]?.revision === revision;

/** What prune removes: unnamed snapshots beyond the newest `keep`, and of those a person saved beyond their own newest
 *  `keep`, so that many automatic ones never push out a save by hand (#896). Named ones always stay. */
export function pruneSelect(index: SnapshotIndex, keep: number): SnapshotEntry[] {
  if (!Number.isInteger(keep) || keep < 0) throw new Error('--keep needs a whole number, 0 or more');
  const unnamed = index.snapshots.filter((s) => !s.named).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1));
  const own = (s: SnapshotEntry) => OWN.includes(s.reason);
  return [...unnamed.filter(own).slice(keep), ...unnamed.filter((s) => !own(s)).slice(keep)];
}

/** The manifest as it is written to `<id>.json`. */
export const manifestJson = (m: SnapshotManifest) => JSON.stringify(m, null, 1) + '\n';

/** The folder a restored copy goes to: `Name (restored 2026-12-24).hstudio`, beside the project. */
export const restoredName = (name: string, at: Date | string) => `${name} (restored ${(typeof at === 'string' ? at : at.toISOString()).slice(0, 10)}).hstudio`;

export interface SnapshotDiff { changes: Change[]; added: number; changed: number; removed: number; alts: { added: string[]; removed: string[]; changed: string[] }; assets: { added: string[]; removed: string[]; changed: string[] } }
const delta = (a: Record<string, string>, b: Record<string, string>) => ({
  added: Object.keys(b).filter((k) => !(k in a)).sort(), removed: Object.keys(a).filter((k) => !(k in b)).sort(),
  changed: Object.keys(b).filter((k) => k in a && a[k] !== b[k]).sort(),
});
/** What `to` changes against `from`: house elements (the alternatives' element diff) and which alternatives/assets differ. */
export function diffSnapshots(from: { text: string; manifest: SnapshotManifest }, to: { text: string; manifest: SnapshotManifest }): SnapshotDiff {
  const changes = from.text === to.text ? [] : diffElements(parse(from.text), parse(to.text));
  const n = (op: Change['op']) => changes.filter((c) => c.op === op && !c.ids).length;   // a thing that only got an id did not change (#808)
  return { changes, added: n('add'), changed: n('change'), removed: n('remove'), alts: delta(from.manifest.alts, to.manifest.alts), assets: delta(from.manifest.assets, to.manifest.assets) };
}
export function diffSummary(d: SnapshotDiff): string {
  const parts = [`${d.added} added, ${d.changed} changed, ${d.removed} removed element(s)`];
  for (const [k, v] of [['alternatives', d.alts], ['assets', d.assets]] as const) {
    const bits = [...v.added.map((x) => '+' + x), ...v.removed.map((x) => '-' + x), ...v.changed.map((x) => '~' + x)];
    if (bits.length) parts.push(`${k}: ${bits.join(' ')}`);
  }
  return parts.join('; ');
}
