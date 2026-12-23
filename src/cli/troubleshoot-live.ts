// `troubleshoot --live`: one read-only snapshot (and the history of the unavailable entities) from the configured
// Home Assistant, through the same K1 snapshot source the editor uses. It sends no service call. The configuration
// (HA_URL/HA_TOKEN, else <config>/ha.json) is injectable so tests never read the owner's config folder; the token
// is never printed: errors come from SnapshotError, which does not carry it.
import { loadConfig, type HaConfigOptions } from '../ha/config.ts';
import { createSnapshotSource, MAX_HISTORY_ENTITIES, readHistory, type SnapshotSourceOptions } from '../ha/snapshot-source.ts';
import type { TroubleHistory } from '../core/troubleshoot.ts';

export interface LiveDeps { config?: HaConfigOptions; source?: Omit<SnapshotSourceOptions, 'config'>; historyHours?: number }

export async function liveSnapshot(deps: LiveDeps = {}): Promise<{ snapshot: any; history: TroubleHistory }> {
  const cfg = loadConfig(deps.config);
  if (!cfg) throw new Error('--live: Home Assistant is not configured (set HA_URL and HA_TOKEN, or save it in the editor settings)');
  const src = createSnapshotSource({ ...deps.source, config: () => cfg });
  try {
    const snapshot = await src.get();
    const out = (snapshot.states ?? []).filter((s: any) => s.state === 'unavailable').map((s: any) => String(s.entity_id)).slice(0, MAX_HISTORY_ENTITIES);
    let history: TroubleHistory = {};
    if (out.length && snapshot.capabilities?.history?.status === 'available') {
      try {
        const end = new Date(), start = new Date(end.getTime() - (deps.historyHours ?? 24) * 3600e3);
        history = await readHistory(await src.socket(), out, start.toISOString(), end.toISOString());
      } catch { /* history is a refinement: last_changed stays */ }
    }
    return { snapshot, history };
  } finally { src.close(); }
}
