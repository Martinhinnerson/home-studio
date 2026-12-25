// Home Assistant's full snapshot for the Related list and "What is missing from the twin" (#316, #318), cached per
// page. Read only through the development server, and only once the owner has set Home Assistant up and asked for it.
import { haStatus, onHaEntities } from './ha-data.ts';
import type { HaSnapshotV1 } from '../ha/snapshot.ts';

let cached: HaSnapshotV1 | null = null, asked: Promise<HaSnapshotV1 | null> | null = null;
const listeners = new Set<() => void>();
onHaEntities(() => { if (asked) { asked = null; void loadTwinSnapshot(); } });

/** The last snapshot read, without asking for one. */
export const twinSnapshot = (): HaSnapshotV1 | null => cached;
/** Runs when a snapshot arrives. */
export const onTwinSnapshot = (f: () => void): void => { listeners.add(f); };

/** The snapshot, or null without a Home Assistant connection (or on a built app). */
export function loadTwinSnapshot(): Promise<HaSnapshotV1 | null> {
  return asked ??= haStatus().then(async (status) => {
    const r = status?.configured ? await fetch('api/ha/snapshot', { cache: 'no-store' }) : null;
    const next = r?.ok ? await r.json() as HaSnapshotV1 : null;
    if (next || cached) { cached = next; listeners.forEach((f) => f()); }     // only a change redraws
    return cached;
  }).catch(() => null);
}

/** Reads the snapshot again, without redrawing the panels above (#325, the players in the Sound section). Null when
 *  there is no connection to read it over. Nothing is read before Home Assistant has been set up. */
export async function readTwinSnapshot(): Promise<HaSnapshotV1 | null> {
  if (!(await haStatus())?.configured) return null;
  try {
    const r = await fetch('api/ha/snapshot', { cache: 'no-store' });
    return r.ok ? cached = await r.json() as HaSnapshotV1 : null;
  } catch { return null; }
}
