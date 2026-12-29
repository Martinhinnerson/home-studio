// O4 · Persistent installation identity (#319). A fixture position in the model (a ceiling lamp point, a wall socket,
// a thermostat spot) is the stable identity; the physical device in that place, and its Home Assistant entities, change
// over time (a bulb replaced, a sensor swapped). Any element that binds an `entity` may carry an `installs:` history:
//
//   installs:
//     - {entity: light.hall_old, from: 2024-05-01, to: 2026-03-02}
//     - {entity: light.hall, from: 2026-03-02, note: new bulb, confirmed: false}
//
// The current binding is the latest confirmed entry without `to` (`confirmed` defaults to true). An unconfirmed
// replacement is never bound: until `confirm`, the twin, live states and live controls see no entity at that place (the
// old one was closed by the replacement). An element with only `entity:` works as before. Pure: no files.
import { isOwnEntity } from './own-entities.ts';
import type { Path } from './document.ts';

export interface Install { entity: string; device?: string; from?: string; to?: string; note?: string; confirmed?: boolean }
/** One element's history, as normalize keeps it and the twin carries it (`twin.installs`). */
export interface InstallRecord {
  src: string;                 // where in the file, e.g. "ground.lamps[0]"
  uid?: string;                // a lamp's, device's or garden thing's uid
  entity: string | null;       // the current (confirmed) binding, or none
  pending: string | null;      // a replacement waiting for confirmation
  since: string | null;        // when the current one was installed
  replaced: string | null;     // the last time a device was replaced here (the latest `to`)
  history: Install[];          // oldest first
}

export class InstallError extends Error {}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const DATE = /^\d{4}(-\d{2}(-\d{2}([T ][\d:.]+(Z|[+-][\d:]+)?)?)?)?$/;      // a day may carry a time, as before #430
/** A removed device whose removal date nobody knows: `to: unknown`. */
export const UNKNOWN_DATE = 'unknown';
/** Whether `d` is certainly after `e`; dates are a year, a month or a day, compared as far as both say. */
export const dateAfter = (d: string, e: string) => { const n = Math.min(d.length, e.length); return d.slice(0, n) > e.slice(0, n); };
/** A YYYY, YYYY-MM or YYYY-MM-DD that exists in the calendar. */
export function isInstallDate(d: string): boolean {
  if (!DATE.test(d)) return false;
  const [y, m = 1, day = 1] = d.slice(0, 10).split('-').map(Number) as [number, number?, number?];
  const x = new Date(Date.UTC(y, m - 1, day));
  return x.getUTCMonth() === m - 1 && x.getUTCDate() === day;
}
export const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
export const isOpen = (i: Install) => i.to === undefined || i.to === null || i.to === '';
export const isConfirmed = (i: Install) => i.confirmed !== false;
const open = isOpen;
export const dateOf = (v: unknown): string | undefined => v instanceof Date ? v.toISOString().slice(0, 10) : v === undefined || v === null ? undefined : String(v);

/** The entries of an `installs:` list, read loosely (YAML 1.1 dates become strings). */
export function installsOf(v: unknown): Install[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => isObj(x) && typeof x.entity === 'string').map((x) => {
    const out: Install = { entity: x.entity };
    for (const k of ['device', 'note'] as const) if (typeof x[k] === 'string') out[k] = x[k];
    for (const k of ['from', 'to'] as const) { const d = dateOf(x[k]); if (d) out[k] = d; }
    if (typeof x.confirmed === 'boolean') out.confirmed = x.confirmed;
    return out;
  });
}

/** Index of the latest entry matching `ok` (by `from`, then list order). */
function latest(list: Install[], ok: (i: Install) => boolean): number {
  let best = -1;
  list.forEach((i, k) => { if (ok(i) && (best < 0 || (i.from ?? '') >= (list[best].from ?? ''))) best = k; });
  return best;
}
export const currentIndex = (list: Install[]) => latest(list, (i) => isConfirmed(i) && open(i));
export const pendingIndex = (list: Install[]) => latest(list, (i) => !isConfirmed(i) && open(i));

/** The entity an element is bound to now: from its `installs` when it has any, else its `entity`. */
export function boundEntity(el: unknown): string | null {
  if (!isObj(el)) return null;
  if (Array.isArray(el.installs) && el.installs.length) { const l = installsOf(el.installs), k = currentIndex(l); return k < 0 ? null : l[k].entity; }
  return typeof el.entity === 'string' ? el.entity : null;
}

export function record(el: Record<string, any>, src: string): InstallRecord {
  const history = installsOf(el.installs), c = currentIndex(history), p = pendingIndex(history);
  const tos = history.map((i) => i.to).filter((t): t is string => !!t && t !== UNKNOWN_DATE).sort();
  return { src, entity: c < 0 ? null : history[c].entity, pending: p < 0 ? null : history[p].entity,
    since: c < 0 ? null : history[c].from ?? null, replaced: tos.at(-1) ?? null, history };
}

/** "ground.lamps[0]" for ['floors', 1, 'lamps', 0] (the floor's id names it). */
export function srcOf(raw: any, p: Path): string {
  let s = '', rest = p;
  if (p[0] === 'floors' && typeof p[1] === 'number') { s = String(raw?.floors?.[p[1]]?.id ?? p[1]); rest = p.slice(2); }
  for (const k of rest) s += typeof k === 'number' ? `[${k}]` : (s ? '.' : '') + k;
  return s;
}

/** The house with every `installs:` resolved into its element's `entity` (the current confirmed one, or none), and the
 *  records. Copy on write: the same object comes back when nothing has a history. */
export function resolveInstalls(raw: unknown): { raw: any; records: InstallRecord[] } {
  const records: InstallRecord[] = [];
  const walk = (v: any, p: Path): any => {
    if (Array.isArray(v)) {
      let out: any[] | null = null;
      // only what can hold an `installs:` is walked into: a large plot is thousands of numbers (#824)
      v.forEach((x, i) => { if (x === null || typeof x !== 'object') return; const y = walk(x, [...p, i]); if (y !== x) (out ??= [...v])[i] = y; });
      return out ?? v;
    }
    if (!isObj(v)) return v;
    let out: Record<string, any> | null = null;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'installs' || x === null || typeof x !== 'object') continue;
      const y = walk(x, [...p, k]);
      if (y !== x) (out ??= { ...v })[k] = y;
    }
    if (Array.isArray(v.installs) && v.installs.length) {
      const r = record(v, srcOf(raw, p));
      records.push(r);
      out ??= { ...v };
      if (r.entity) out.entity = r.entity; else delete out.entity;
    }
    return out ?? v;
  };
  return { raw: walk(raw, []), records };
}

/** Problems with the `installs:` lists (normalize throws them): an entry needs an entity id and dates are YYYY-MM-DD. */
export function installProblems(raw: unknown): string[] {
  const out: string[] = [];
  const walk = (v: any, p: Path) => {
    if (Array.isArray(v)) v.forEach((x, i) => { if (x !== null && typeof x === 'object') walk(x, [...p, i]); });
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) {
      if (k !== 'installs') { if (x !== null && typeof x === 'object') walk(x, [...p, k]); continue; }
      const where = `${srcOf(raw, p)}.installs`;
      if (!Array.isArray(x)) { out.push(`${where} is a list of {entity, from, to, note, confirmed}`); continue; }
      x.forEach((e, i) => {
        if (!isObj(e) || typeof e.entity !== 'string' || !ENTITY.test(e.entity)) out.push(`${where}[${i}] needs an entity id like light.hall`);
        else for (const d of ['from', 'to']) { const s = dateOf(e[d]); if (s !== undefined && !isInstallDate(s) && !(d === 'to' && s === UNKNOWN_DATE)) out.push(`${where}[${i}].${d} is a date like 2026-03-02`); }
      });
      const l = installsOf(x);
      if (l.filter((i) => !isConfirmed(i) && open(i)).length > 1) out.push(`${where}: more than one replacement waits for confirmation`);
    }
  };
  walk(raw, []);
  return out;
}

// ---- replacement suggestions --------------------------------------------------------------------------------------

export interface ReplacementCandidate { entity: string; area: string | null; reason: string }
interface EntityLike { entity_id: string; area_id?: string | null; device_class?: string | null; original_device_class?: string | null; domain?: string; hidden?: boolean; disabled?: boolean; entity_category?: string | null; own?: boolean; platform?: string | null; unique_id?: string | null }

/** A new entity that could be the device now in the place of a vanished one: same domain, same device class when both
 *  say, in the same HA area. Only a suggestion: nothing is ever replaced automatically. Null when none or ambiguous. */
export function replacementFor(gone: { entity: string; area: string | null; device_class?: string | null }, fresh: EntityLike[]): ReplacementCandidate | null {
  if (!gone.area) return null;
  const dom = gone.entity.slice(0, gone.entity.indexOf('.'));
  const cls = gone.device_class ?? null;
  const hits = fresh.filter((e) => {
    if (e.entity_id === gone.entity || e.hidden || e.disabled || e.entity_category || isOwnEntity(e)) return false;
    if (e.entity_id.slice(0, e.entity_id.indexOf('.')) !== dom || (e.area_id ?? null) !== gone.area) return false;
    const c = e.device_class ?? e.original_device_class ?? null;
    return !cls || !c || c === cls;
  });
  if (hits.length !== 1) return null;
  return { entity: hits[0].entity_id, area: gone.area, reason: `${gone.entity} is gone and ${hits[0].entity_id} appeared in the same area (${gone.area}), same ${dom}${cls ? ` ${cls}` : ''}` };
}
