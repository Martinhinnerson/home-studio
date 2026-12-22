// Small bounded store of past revisions' summaries, so an agent can ask "what changed since REV?" (P1, #310).
// Lives outside the repo and the user config: $HOME_STUDIO_CACHE, else <os tmpdir>/home-studio-revisions.
// One JSON file per (house path, revision) plus index.json. At most MAX_SNAPSHOTS are kept (oldest evicted,
// their revisions remembered as "expired" in a bounded tombstone list). Nothing here is ever the source of truth.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export type RowSig = { h: string; b?: number[] | null; f: string };   // content hash, bounds, floor
export type Snapshot = { v?: number; revision: string; file: string; rows: Record<string, RowSig>; rooms: Record<string, number[] | null>; warnings: string[]; health?: string[] };   // health: issue ids of the last `health` run (D6)
type Entry = { revision: string; file: string; key: string };
type Index = { entries: Entry[]; expired: string[] };

export const MAX_SNAPSHOTS = 24;
const MAX_TOMBSTONES = 500;

export function storeDir() { return process.env.HOME_STUDIO_CACHE || join(tmpdir(), 'home-studio-revisions'); }
const keyOf = (file: string, revision: string) => createHash('sha256').update(file + '\0' + revision).digest('hex').slice(0, 24);

function readIndex(dir: string): Index {
  try { const i = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')); if (Array.isArray(i.entries) && Array.isArray(i.expired)) return i; } catch { /* fresh */ }
  return { entries: [], expired: [] };
}

export function saveSnapshot(s: Snapshot) {
  const dir = storeDir();
  mkdirSync(dir, { recursive: true });
  const file = resolve(s.file), key = keyOf(file, s.revision);
  const index = readIndex(dir);
  index.entries = index.entries.filter(e => e.key !== key);
  index.entries.push({ revision: s.revision, file, key });
  while (index.entries.length > MAX_SNAPSHOTS) {
    const old = index.entries.shift()!;
    rmSync(join(dir, old.key + '.json'), { force: true });
    index.expired.push(old.revision);
  }
  index.expired = index.expired.filter(r => !index.entries.some(e => e.revision === r)).slice(-MAX_TOMBSTONES);
  let keep = s.health;
  if (!keep) { try { keep = JSON.parse(readFileSync(join(dir, key + '.json'), 'utf8')).health; } catch { /* none */ } }   // a later inspect must not drop it
  writeFileSync(join(dir, key + '.json'), JSON.stringify({ ...s, ...(keep ? { health: keep } : {}), file }));
  const tmp = join(dir, 'index.json.' + process.pid);
  writeFileSync(tmp, JSON.stringify(index));
  renameSync(tmp, join(dir, 'index.json'));
}

export type Lookup = { found: Snapshot } | { missing: 'unknown' | 'expired' | 'foreign' };
export function loadSnapshot(file: string, revision: string): Lookup {
  const dir = storeDir(), path = resolve(file), index = readIndex(dir);
  const own = index.entries.find(e => e.revision === revision && e.file === path);
  if (own) {
    try { return { found: JSON.parse(readFileSync(join(dir, own.key + '.json'), 'utf8')) }; } catch { return { missing: 'expired' }; }
  }
  if (index.entries.some(e => e.revision === revision)) return { missing: 'foreign' };
  return { missing: index.expired.includes(revision) ? 'expired' : 'unknown' };
}
