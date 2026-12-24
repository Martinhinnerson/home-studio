// Inventory views over the records sidecar (#391): the public subset an export may carry (publicView), and the warranty and
// service reminders (dueList). Private fields reach neither unless a caller asks for them (handbook --include-private).
import { LISTS, uidKey, uids } from './normalize.ts';
import { exportFilter, type ObjectRecord, type Records } from './records.ts';

export interface PublicRecord extends Partial<Pick<ObjectRecord, 'model' | 'maker' | 'size' | 'manuals' | 'installed'>> { name: string; category: string }
type Info = { name: string; category: string };
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** uid -> {name, category} of every furniture, device, lamp, outdoor thing and feature of the raw house. */
export function instanceInfo(raw: any): Map<string, Info> {
  const ids = uids(raw), out = new Map<string, Info>();
  const secs: [string, any, readonly string[]][] = [];
  for (const fl of Array.isArray(raw?.floors) ? raw.floors : []) if (isObj(fl)) secs.push([String(fl.id), fl, LISTS]);
  secs.push(['site', isObj(raw?.site) ? raw.site : {}, ['outdoor', 'features']]);
  for (const [sec, holder, lists] of secs) for (const lst of lists) (Array.isArray(holder[lst]) ? holder[lst] : []).forEach((e: any, i: number) => {
    const uid = ids.get(uidKey(sec, lst, i));
    if (uid && isObj(e)) out.set(uid, { name: String(e.name ?? uid.split(':').pop()), category: lst === 'devices' ? 'device' : lst === 'lamps' ? 'lamp' : lst });
  });
  return out;
}

/** The public subset per instance: name, category and the released fields (exportFilter). Orphans and records with nothing released are left out. */
export function publicView(records: Records, raw: unknown): Record<string, PublicRecord> {
  const info = instanceInfo(raw), out: Record<string, PublicRecord> = {};
  for (const [id, pub] of Object.entries(exportFilter(records))) {
    const i = info.get(id);
    if (i) out[id] = { ...i, ...pub } as PublicRecord;
  }
  return out;
}

type N = { extras?: Record<string, unknown>; children?: N[] };
/** Puts the public subset on the `record` extra of every build node whose uid it names. */
export function mergePublic(nodes: N[], view: Record<string, PublicRecord>): void {
  const visit = (n: N) => {
    const uid = n.extras?.uid;
    if (typeof uid === 'string' && view[uid]) n.extras = { ...n.extras, record: view[uid] };
    for (const c of n.children ?? []) visit(c);
  };
  nodes.forEach(visit);
}

// ---- reminders ----------------------------------------------------------------------------------------------------------

export interface Due { id: string; name: string; kind: 'warranty' | 'service'; date: string; days: number; what: string }

/** `from` plus a span like 90d, 12w, 6m or 2y (months and years by the calendar), as YYYY-MM-DD. */
export function addSpan(from: string, span: string): string {
  const m = /^(\d+)\s*([dwmy])$/i.exec(span.trim());
  if (!m) throw new Error(`'${span}': write a span like 90d, 12w, 6m or 2y`);
  const n = Number(m[1]), d = new Date(`${from}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`'${from}' is not a date (YYYY-MM-DD)`);
  const u = m[2].toLowerCase();
  if (u === 'd') d.setUTCDate(d.getUTCDate() + n); else if (u === 'w') d.setUTCDate(d.getUTCDate() + 7 * n);
  else d.setUTCMonth(d.getUTCMonth() + (u === 'm' ? n : 12 * n));
  return d.toISOString().slice(0, 10);
}
const dayNo = (s: string) => Math.round(Date.parse(`${s}T00:00:00Z`) / 86400000);

/**
 * Warranties ending and services falling due from `today` to `today + within`, plus overdue services, soonest first (ties by
 * object id, then warranty before service). A service is due `service_every` after the latest `service` entry, else after
 * the purchase or installed date. With `raw`, records whose instance is gone are left out.
 */
export function dueList(records: Records, today: string, within: string, raw?: unknown): Due[] {
  const end = addSpan(today, within), info = raw ? instanceInfo(raw) : null, out: Due[] = [];
  for (const [id, r] of Object.entries(records)) {
    if (info && !info.has(id)) continue;
    const name = info?.get(id)?.name ?? id;
    if (r.warranty_until && r.warranty_until >= today && r.warranty_until <= end) out.push({ id, name, kind: 'warranty', date: r.warranty_until, days: dayNo(r.warranty_until) - dayNo(today), what: 'warranty ends' });
    if (r.service_every) {
      const last = [...(r.service ?? []).map((s) => s.date), ...(r.service?.length ? [] : [r.purchase?.date, r.installed])].filter((d): d is string => !!d).sort().pop();
      if (!last) continue;
      const date = addSpan(last, r.service_every);
      if (date <= end) out.push({ id, name, kind: 'service', date, days: dayNo(date) - dayNo(today), what: `service every ${r.service_every}, last ${last}` });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id) || b.kind.localeCompare(a.kind));
}
