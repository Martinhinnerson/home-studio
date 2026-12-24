// Personal inventory and object records (H4, #263). Private facts about an instance (serial, purchase, manuals, service
// history, HA mapping) live in a sidecar next to the house file, `<house>.records.yaml`, keyed by the instance's stable id
// (the uid of normalize.ts: an explicit `id:` or the derived one). The house file never holds them and no build or export
// reads the sidecar except through exportFilter() / publicView() (inventory.ts), which keep private fields out.
// Pure (the editor uses it too, #461); where the file is: src/io/records-path.ts.
import { isMap, parseDocument, Document, YAMLMap } from 'yaml';
import { uids } from './normalize.ts';
import { hiddenIds } from './hidden.ts';

export interface Size { w: number; d: number; h: number }
export interface Purchase { date?: string; shop?: string; price?: number; currency?: string }
export interface Service { date: string; note: string }
export interface HaMapping { entity_id?: string; device_id?: string }

export interface ObjectRecord {
  model?: string; maker?: string; serial?: string; size?: Size;
  purchase?: Purchase; warranty_until?: string;
  manuals?: string[]; spares?: string[]; service?: Service[];
  ha?: HaMapping; notes?: string;
  /** Photos and receipts of a hidden run (#268), keyed by the run's id. Never exported (not in PUBLIC_FIELDS). */
  photos?: string[]; receipts?: string[];
  /** Installed date (YYYY-MM-DD) when it differs from the house's install history. Public by kind. */
  installed?: string;
  /** How often it is serviced, e.g. `12m`, `1y`, `90d`; the next service is due from the last `service` date (#391). */
  service_every?: string;
  /** `true` keeps the whole record out of every export. */
  private?: boolean;
  /** Per-field override of the kind default: `{serial: false}` releases it, `{model: true}` keeps it in the sidecar. */
  field_private?: Record<string, boolean>;
}
export type Records = Record<string, ObjectRecord>;

/** Public by kind (an export carries them unless the field is marked private). Everything else (serial, purchase and price,
 *  receipts, notes, warranty, service, spares, the HA mapping) is private by kind and leaves only with `field_private: {f: false}`.
 *  The object's name and category come from the house, not the record. */
export const PUBLIC_FIELDS = ['model', 'maker', 'size', 'manuals', 'installed'] as const;
export const DATA_FIELDS = ['model', 'maker', 'serial', 'size', 'purchase', 'warranty_until', 'manuals', 'spares', 'service', 'service_every', 'ha', 'notes', 'photos', 'receipts', 'installed'] as const;
export const FIELDS = [...DATA_FIELDS, 'private', 'field_private'] as const;
export type ExportTarget = 'house' | 'glb' | 'viewer' | 'snapshot' | 'twin' | (string & {});

export class RecordsError extends Error {}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export interface RecordsFile { doc: Document; records: Records }

export function parseRecords(text: string): RecordsFile {
  const doc = parseDocument(text || 'records: {}\n');
  if (doc.errors.length) throw new RecordsError(`records file: ${doc.errors[0].message}`);
  const raw = doc.toJS() ?? {};
  const recs = raw.records ?? {};
  if (!isObj(recs)) throw new RecordsError("records file: 'records' must be a map of instance id to record");
  const records: Records = {};
  for (const [id, r] of Object.entries(recs)) {
    if (!isObj(r)) throw new RecordsError(`records file: record '${id}' must be a map`);
    for (const k of Object.keys(r)) if (!(FIELDS as readonly string[]).includes(k)) throw new RecordsError(`record '${id}': unknown field '${k}'`);
    for (const f of Object.keys((r as any).field_private ?? {})) if (!(DATA_FIELDS as readonly string[]).includes(f)) throw new RecordsError(`record '${id}': field_private names unknown field '${f}'`);
    records[id] = r as ObjectRecord;
  }
  return { doc, records };
}

/** The file's text with `records` replaced by `next`, keeping every comment on keys that still exist. */
export function writeRecords(file: RecordsFile, next: Records): string {
  const doc = file.doc;
  if (!isMap(doc.contents)) doc.contents = doc.createNode({}) as YAMLMap;
  const cur = doc.get('records', true);
  if (!isMap(cur)) { doc.set('records', doc.createNode(next)); return String(doc); }
  cur.flow = false;
  for (const k of [...cur.items.map((p) => String((p.key as any)?.value ?? p.key))]) if (!(k in next)) cur.delete(k);
  for (const [id, rec] of Object.entries(next)) {
    const node = cur.get(id, true);
    if (!isMap(node)) { const n = doc.createNode(rec) as YAMLMap; cur.set(id, n); continue; }
    for (const k of node.items.map((p) => String((p.key as any)?.value ?? p.key))) if (!(k in rec)) node.delete(k);
    for (const [k, v] of Object.entries(rec)) if (JSON.stringify(node.toJS(doc)[k]) !== JSON.stringify(v)) node.set(k, doc.createNode(v));
  }
  return String(doc);
}

/** Ids of every furniture, device, lamp, outdoor or feature instance in the (raw) house. */
export function instanceIds(raw: unknown): Set<string> { return new Set([...uids(raw).values(), ...hiddenIds(raw)]); }

/** Records whose instance no longer exists in the house. */
export function orphans(records: Records, raw: unknown): string[] {
  const ids = instanceIds(raw);
  return Object.keys(records).filter((id) => !ids.has(id)).sort();
}

/** Records attached to the instances of the house (orphans left out). */
export function attach(records: Records, raw: unknown): Map<string, ObjectRecord> {
  const ids = instanceIds(raw);
  return new Map(Object.entries(records).filter(([id]) => ids.has(id)));
}

/** Whether a field of a record may leave the sidecar: the record is not `private: true`, and the field's own flag, else its kind. */
export function fieldReleased(r: ObjectRecord, field: string): boolean {
  if (r.private === true) return false;
  const own = r.field_private?.[field];
  return own !== undefined ? own === false : (PUBLIC_FIELDS as readonly string[]).includes(field);
}

/**
 * What an export may carry of the records: per field, the flag in `field_private` or else the kind default (PUBLIC_FIELDS
 * public, the rest private); a `private: true` record carries nothing. The same for every target: no target gets more than
 * another, so a new export path cannot leak by being forgotten.
 */
export function exportFilter(records: Records, _target: ExportTarget = 'house'): Records {
  const out: Records = {};
  for (const [id, r] of Object.entries(records)) {
    const pub: Record<string, unknown> = {};
    for (const f of DATA_FIELDS) if ((r as any)[f] !== undefined && fieldReleased(r, f)) pub[f] = (r as any)[f];
    if (Object.keys(pub).length) out[id] = pub as ObjectRecord;
  }
  return out;
}

// ---- editing ------------------------------------------------------------------------------------------------------------

const LIST_KEYS = new Set(['manuals', 'spares', 'service', 'photos', 'receipts']);
const num = (v: string, k: string): number => { const n = Number(v); if (!Number.isFinite(n)) throw new RecordsError(`${k}: '${v}' is not a number`); return n; };

/** Applies one `key=value` (or `key+=value` to append to a list) to a record. Keys: model maker serial size (WxDxH metres)
 *  purchase.date|shop|price|currency warranty_until manuals spares service ("DATE: note") service_every installed ha.entity_id ha.device_id notes
 *  private=true|false (whole record) private.FIELD=true|false (one field). */
export function setField(rec: ObjectRecord, assign: string): ObjectRecord {
  const m = /^([a-z_.]+?)(\+?)=(.*)$/s.exec(assign);
  if (!m) throw new RecordsError(`'${assign}': expected key=value`);
  const [, key, plus, value] = m;
  const [head, sub] = key.split('.');
  const r: Record<string, any> = { ...rec };
  if (!(FIELDS as readonly string[]).includes(head)) throw new RecordsError(`unknown field '${head}' (${FIELDS.join(', ')})`);
  if (plus && !LIST_KEYS.has(head)) throw new RecordsError(`'${head}' is not a list; use ${head}=...`);
  if (head === 'size') {
    const p = value.split(/[x×,]/).map((s) => num(s.trim(), 'size'));
    if (p.length !== 3 || p.some((n) => n <= 0)) throw new RecordsError('size: write WxDxH in metres, e.g. size=0.6x0.6x0.85');
    r.size = { w: p[0], d: p[1], h: p[2] };
  } else if (head === 'purchase' || head === 'ha') {
    const subs = head === 'purchase' ? ['date', 'shop', 'price', 'currency'] : ['entity_id', 'device_id'];
    if (!sub || !subs.includes(sub)) throw new RecordsError(`${head}: use ${subs.map((s) => `${head}.${s}`).join(', ')}`);
    r[head] = { ...(r[head] ?? {}), [sub]: sub === 'price' ? num(value, key) : value };
  } else if (head === 'private') {
    if (value !== 'true' && value !== 'false') throw new RecordsError('private: true or false');
    if (sub) {
      if (!(DATA_FIELDS as readonly string[]).includes(sub)) throw new RecordsError(`private.${sub}: not a record field (${DATA_FIELDS.join(', ')})`);
      r.field_private = { ...(r.field_private ?? {}), [sub]: value === 'true' };
    } else r.private = value === 'true';
  } else if (head === 'field_private') {
    throw new RecordsError('use private.FIELD=true|false');
  } else if (head === 'service') {
    const s = /^(\d{4}-\d{2}-\d{2})\s*[:,]\s*(.*)$/.exec(value);
    if (!plus || !s) throw new RecordsError('service+=YYYY-MM-DD: what was done');
    r.service = [...(r.service ?? []), { date: s[1], note: s[2] }];
  } else if (LIST_KEYS.has(head)) {
    const items = value.split(',').map((s) => s.trim()).filter(Boolean);
    r[head] = plus ? [...(r[head] ?? []), ...items] : items;
  } else r[head] = value;
  return r as ObjectRecord;
}

// ---- one record at a time (the editor, #461) ----------------------------------------------------------------------------

const DAY = /^\d{4}-\d{2}-\d{2}$/, SPAN = /^\d{1,4}\s*[dwmy]$/i;
const isText = (v: unknown, max = 2000): boolean => typeof v === 'string' && v.length <= max;
const isDay = (v: unknown): boolean => typeof v === 'string' && DAY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const only = (v: unknown, checks: Record<string, (x: unknown) => boolean>): boolean => isObj(v) && Object.entries(v).every(([k, x]) => Object.hasOwn(checks, k) && checks[k]!(x));
const listOf = (ok: (x: unknown) => boolean) => (v: unknown): boolean => Array.isArray(v) && v.length <= 500 && v.every((x) => ok(x));
const amount = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const bool = (v: unknown): boolean => typeof v === 'boolean';
const CHECKS: Record<(typeof FIELDS)[number], (v: unknown) => boolean> = {
  model: isText, maker: isText, serial: isText, notes: (v) => isText(v, 20000),
  size: (v) => only(v, { w: amount, d: amount, h: amount }),
  purchase: (v) => only(v, { date: isDay, shop: isText, price: amount, currency: isText }),
  warranty_until: isDay, installed: isDay, service_every: (v) => typeof v === 'string' && SPAN.test(v),
  manuals: listOf(isText), spares: listOf(isText), photos: listOf(isText), receipts: listOf(isText),
  service: listOf((x) => only(x, { date: isDay, note: isText })),
  ha: (v) => only(v, { entity_id: isText, device_id: isText }),
  private: bool, field_private: (v) => isObj(v) && Object.entries(v).every(([k, x]) => (DATA_FIELDS as readonly string[]).includes(k) && bool(x)),
};
/** The first field whose value is not of its kind, or null. */
export function recordProblem(r: unknown): string | null {
  if (!isObj(r)) return 'record';
  for (const [k, v] of Object.entries(r)) if (!Object.hasOwn(CHECKS, k) || !CHECKS[k as keyof typeof CHECKS](v)) return k;
  return null;
}

export class RecordsConflict extends RecordsError {}
/** The file's text with one record set (or, for null, removed). `base` is the record as the caller read it (null: none);
 *  when the file holds another by now, RecordsConflict and nothing changes. */
export function putRecord(text: string, id: string, record: ObjectRecord | null, base: ObjectRecord | null): string {
  const bad = record && recordProblem(record);
  if (bad) throw new RecordsError(`record '${id}': ${bad} has a value that does not fit`);
  if (!id || id.length > 300) throw new RecordsError('a record needs the id of its thing');
  const file = parseRecords(text), now = Object.hasOwn(file.records, id) ? file.records[id]! : null;
  if (JSON.stringify(now) !== JSON.stringify(base)) throw new RecordsConflict('this record was changed somewhere else');
  const next = Object.fromEntries(Object.entries(file.records).filter(([k]) => k !== id));
  return writeRecords(file, record && Object.keys(record).length ? { ...next, [id]: record } : next);
}
