// The inventory form (#461) without the page: a record as typed text, and what was typed read back. Only fields that
// were changed are written, so what this form does not show, or cannot read, stays as it is in the file.
import { fieldReleased, recordProblem, type ObjectRecord } from '../core/records.ts';
import { t } from './i18n.ts';

export const KEYS = ['maker', 'model', 'size', 'installed', 'manuals', 'serial', 'date', 'shop', 'price', 'currency', 'warranty_until', 'every', 'unit', 'spares', 'notes'] as const;
export type Key = (typeof KEYS)[number];
export type Fields = Record<Key, string>;
/** The record's field a form field belongs to. */
export const fieldOf = (k: Key): string => (['date', 'shop', 'price', 'currency'].includes(k) ? 'purchase' : k === 'every' || k === 'unit' ? 'service_every' : k);

export function toFields(r: ObjectRecord): Fields {
  const span = /^(\d+)\s*([dwmy])$/i.exec(String(r.service_every ?? '').trim());
  const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  const lines = (v: unknown) => (Array.isArray(v) ? v.join('\n') : '');
  return {
    maker: s(r.maker), model: s(r.model), size: r.size ? `${r.size.w} × ${r.size.d} × ${r.size.h}` : '', installed: s(r.installed), manuals: lines(r.manuals),
    serial: s(r.serial), date: s(r.purchase?.date), shop: s(r.purchase?.shop), price: s(r.purchase?.price), currency: s(r.purchase?.currency),
    warranty_until: s(r.warranty_until), every: span?.[1] ?? '', unit: span?.[2]?.toLowerCase() ?? 'm', spares: lines(r.spares), notes: s(r.notes),
  };
}

export type Read = { ok: true; record: ObjectRecord } | { ok: false; key: Key | null; message: string };

/** `base` with what differs between its own fields and `f`. */
export function fromFields(base: ObjectRecord, f: Fields): Read {
  const was = toFields(base), r: Record<string, any> = { ...base };
  const set = (o: Record<string, any>, k: string, v: unknown) => { if (v === undefined) delete o[k]; else o[k] = v; };
  const text = (v: string) => v.trim() || undefined;
  const lines = (v: string) => { const l = v.split('\n').map((x) => x.trim()).filter(Boolean); return l.length ? l : undefined; };
  const changed = (k: Key) => f[k].trim() !== was[k].trim();
  for (const k of ['maker', 'model', 'serial', 'installed', 'warranty_until', 'notes'] as const) if (changed(k)) set(r, k, text(f[k]));
  for (const k of ['manuals', 'spares'] as const) if (changed(k)) set(r, k, lines(f[k]));
  if (changed('size')) {
    const p = f.size.trim() ? f.size.split(/[x×*]/i).map((x) => Number(x.trim().replace(',', '.') || NaN)) : [];
    if (p.length && (p.length !== 3 || p.some((n) => !(n > 0 && Number.isFinite(n))))) return { ok: false, key: 'size', message: t('Write width × depth × height in metres, like 0.6 × 0.6 × 0.85.') };
    set(r, 'size', p.length ? { w: p[0], d: p[1], h: p[2] } : undefined);
  }
  if ((['date', 'shop', 'price', 'currency'] as const).some(changed)) {
    const p: Record<string, any> = { ...(base.purchase ?? {}) };
    for (const k of ['date', 'shop', 'currency'] as const) if (changed(k)) set(p, k, text(f[k]));
    if (changed('price')) {
      const v = f.price.replace(/[\s\u00a0\u202f]/g, '');
      // 1,299 is a thousand to some and one to others: ask instead of guessing
      if (v && !/^\d+([.,]\d{1,2})?$/.test(v)) return { ok: false, key: 'price', message: t('Write the price as a plain number, like 1299 or 1299.50.') };
      set(p, 'price', v ? Number(v.replace(',', '.')) : undefined);
    }
    set(r, 'purchase', Object.keys(p).length ? p : undefined);
  }
  if (changed('every') || (changed('unit') && f.every.trim())) {
    const v = f.every.trim();
    if (v && !/^[1-9]\d{0,3}$/.test(v)) return { ok: false, key: 'every', message: t('Write how often as a whole number.') };
    set(r, 'service_every', v ? v + f.unit : undefined);
  }
  const bad = recordProblem(r);
  if (bad) return { ok: false, key: KEYS.find((k) => fieldOf(k) === bad) ?? null, message: t('This does not fit here: {field}. Dates are written like 2026-03-02.', { field: bad }) };
  return { ok: true, record: r as ObjectRecord };
}

/** Whether exports may carry the field: the same rule every export uses. */
export const shared = (r: ObjectRecord, k: Key): boolean => fieldReleased(r, fieldOf(k));

/** Something worth keeping: a record with only privacy flags left is removed instead. */
export const isEmpty = (r: ObjectRecord): boolean => !Object.keys(r).some((k) => k !== 'private' && k !== 'field_private');

/** A manual that can be opened from the page: only a web address. */
export function webLink(v: string): string | null {
  try { const u = new URL(v); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; }
}

/** Today by the person's own calendar, YYYY-MM-DD. */
export function today(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
