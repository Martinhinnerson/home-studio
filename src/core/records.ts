// Personal inventory and object records (H4, #263). Private facts about an instance (serial, purchase, manuals, service
// history, HA mapping) live in a sidecar next to the house file, `<house>.records.yaml`, keyed by the instance's stable id
// (the uid of normalize.ts: an explicit `id:` or the derived one). The house file never holds them and no build or export
// reads the sidecar. Anything that wants to publish a record must go through exportFilter().
import { isMap, parseDocument, Document, YAMLMap } from 'yaml';
import { uids } from './normalize.ts';
import { hiddenIds } from './hidden.ts';
import { openProject } from '../io/project.ts';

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
  /** Default true: nothing of the record leaves the machine. `false` releases the PUBLIC_FIELDS; see also `public`. */
  private?: boolean;
  /** Field names (of PUBLIC_FIELDS) that may be merged into an export even while the record is private. */
  public?: string[];
}
export type Records = Record<string, ObjectRecord>;

/** The only fields an export may ever carry. Serial, purchase, notes, service, spares, warranty and the HA mapping never leave. */
export const PUBLIC_FIELDS = ['model', 'maker', 'size', 'manuals'] as const;
export const FIELDS = ['model', 'maker', 'serial', 'size', 'purchase', 'warranty_until', 'manuals', 'spares', 'service', 'ha', 'notes', 'photos', 'receipts', 'private', 'public'] as const;
export type ExportTarget = 'house' | 'glb' | 'viewer' | 'snapshot' | 'twin' | (string & {});

/** `<house>.records.yaml` beside a loose house; private/records.yaml in a project folder (#398). */
export const sidecarPath = (house: string): string => openProject(house).paths.records;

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

/**
 * What an export may carry of the records: only PUBLIC_FIELDS, only for a record that is `private: false` (all of them) or
 * lists them in `public`. Everything else, including whole records with nothing public, is removed. The same for every target:
 * no target gets more than another, so a new export path cannot leak by being forgotten.
 */
export function exportFilter(records: Records, _target: ExportTarget = 'house'): Records {
  const out: Records = {};
  for (const [id, r] of Object.entries(records)) {
    const allow: readonly string[] = r.private === false ? PUBLIC_FIELDS : (r.public ?? []).filter((f) => (PUBLIC_FIELDS as readonly string[]).includes(f));
    const pub: Record<string, unknown> = {};
    for (const f of allow) if ((r as any)[f] !== undefined) pub[f] = (r as any)[f];
    if (Object.keys(pub).length) out[id] = pub as ObjectRecord;
  }
  return out;
}

// ---- editing ------------------------------------------------------------------------------------------------------------

const LIST_KEYS = new Set(['manuals', 'spares', 'service', 'public', 'photos', 'receipts']);
const num = (v: string, k: string): number => { const n = Number(v); if (!Number.isFinite(n)) throw new RecordsError(`${k}: '${v}' is not a number`); return n; };

/** Applies one `key=value` (or `key+=value` to append to a list) to a record. Keys: model maker serial size (WxDxH metres)
 *  purchase.date|shop|price|currency warranty_until manuals spares service ("DATE: note") ha.entity_id ha.device_id notes private public. */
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
    r.private = value === 'true';
  } else if (head === 'service') {
    const s = /^(\d{4}-\d{2}-\d{2})\s*[:,]\s*(.*)$/.exec(value);
    if (!plus || !s) throw new RecordsError('service+=YYYY-MM-DD: what was done');
    r.service = [...(r.service ?? []), { date: s[1], note: s[2] }];
  } else if (LIST_KEYS.has(head)) {
    const items = value.split(',').map((s) => s.trim()).filter(Boolean);
    if (head === 'public') for (const f of items) if (!(PUBLIC_FIELDS as readonly string[]).includes(f)) throw new RecordsError(`public: '${f}' can never be exported (allowed: ${PUBLIC_FIELDS.join(', ')})`);
    r[head] = plus ? [...(r[head] ?? []), ...items] : items;
  } else r[head] = value;
  return r as ObjectRecord;
}
