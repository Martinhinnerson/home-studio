// Where device trackers have been (#950): their recorded history WITH the few attributes that say a place. The ordinary
// history read leaves attributes out, and for a tracker on the plot the state itself ("home") never changes. Read only.
import { attributeAllowList } from './live.ts';

export type Places = Record<string, { state: string; at: string; attributes?: Record<string, unknown> }[]>;

/** The message to Home Assistant. */
export const placesMessage = (ids: string[], start: string, end: string) => ({
  type: 'history/history_during_period' as const, start_time: start, end_time: end, entity_ids: ids,
  minimal_response: false, no_attributes: false, significant_changes_only: false,
});

/** Home Assistant's compressed answer ({entity: [{s, a, lu, lc}]}); only the attributes Live may show are kept. */
export function placesFrom(r: any, ids: string[]): Places {
  const out: Places = {};
  for (const id of ids) {
    const allowed = attributeAllowList(id.slice(0, id.indexOf('.')));
    out[id] = (Array.isArray(r?.[id]) ? r[id] : []).map((x: any) => {
      const t = x.lu ?? x.lc ?? x.last_updated ?? x.last_changed, a = x.a ?? x.attributes ?? {};
      return { state: String(x.s ?? x.state ?? ''), at: typeof t === 'number' ? new Date(t * 1000).toISOString() : String(t ?? ''), attributes: Object.fromEntries(allowed.filter((k) => k in a).map((k) => [k, a[k]])) };
    });
  }
  return out;
}
