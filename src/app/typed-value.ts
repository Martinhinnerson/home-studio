// A property value as it travels between fields (#335): its kind and the value in the file's own terms
// (metres, degrees, a plain number, #rrggbb, a material id), the readable text put on the system clipboard,
// and reading text back for the kind of field it is pasted into. Pure: the fields and the clipboard are in
// field-copy.ts.
import { displayUnits, parseFeetInches, showLength, type DisplayUnits } from '../core/display-units.ts';
import { lengthInput } from './length-input.ts';
import { t } from './i18n.ts';

export type Kind = 'length' | 'angle' | 'number' | 'colour' | 'material';
/** `unit`: what a number is counted in ("lm", "K"); numbers only move between equal units. */
export type Typed =
  | { kind: 'length' | 'angle'; value: number }
  | { kind: 'number'; value: number; unit: string }
  | { kind: 'colour' | 'material'; value: string };
export interface Accepts { kind: Kind; unit?: string }
export interface MaterialName { id: string; name: string }
export type Read = { ok: true; typed: Typed } | { ok: false; message: string };

const round = (v: number) => Math.round(v * 1e6) / 1e6;

export function clipText(v: Typed, units: DisplayUnits = displayUnits()): string {
  if (v.kind === 'length') {
    if (units !== 'm') return showLength(v.value, undefined, units);
    const text = String(Math.round(v.value * 1000) / 1000), decimals = text.split('.')[1]?.length ?? 0;
    return `${decimals < 2 ? v.value.toFixed(2) : text} m`;
  }
  if (v.kind === 'angle') return `${round(v.value)}°`;
  if (v.kind === 'number') return String(round(v.value));
  return String(v.value);
}

/** "#abc", "#AABBCC" or "rgb(1, 2, 3)" as #rrggbb; null for anything else. */
export function readColour(text: string): string | null {
  const s = text.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*1(?:\.0+)?\s*)?\)$/.exec(s);
  if (!rgb) return null;
  const parts = rgb.slice(1, 4).map(Number);
  return parts.every((n) => n <= 255) ? '#' + parts.map((n) => n.toString(16).padStart(2, '0')).join('') : null;
}

export function findMaterial(text: string, materials: MaterialName[]): string | null {
  const s = text.trim(), q = s.toLowerCase();
  if (!q) return null;
  return (materials.find((m) => m.id === s) ?? materials.find((m) => m.id.toLowerCase() === q)
    ?? materials.find((m) => m.name.toLowerCase() === q || `${m.name} (${m.id})`.toLowerCase() === q))?.id ?? null;
}

const BARE = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
const ANGLE = /^([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*(?:°|deg(?:rees)?)$/i;
/** Feet and inches with a hyphen between them (12'-6 1/2") read like 12' 6 1/2". */
const unhyphened = (s: string) => s.replace(/(['′’]|\b(?:ft|feet|foot)\.?)\s*-\s*(?=\d)/gi, '$1 ');
const marked = (s: string) => /\d\s*(?:mm|cm|m|ft|feet|foot|in|inch|inches)\b|['"′″’”]/i.test(s);

const num = (s: string) => Number(s.replace(',', '.'));

/** A length with its unit written, in metres; null when the text is not one. */
function writtenLength(s: string): number | null {
  if (!marked(s)) return null;
  const clean = unhyphened(s);
  const feet = parseFeetInches(clean);
  if (feet !== null) return feet;
  const r = lengthInput(clean, { signed: true });
  return r.ok ? r.metres : null;
}

/** What `text` says it is, whatever it is pasted into; a bare number says nothing. */
export function written(text: string, materials: MaterialName[]): Kind | null {
  const s = text.replace(/\u2212/g, '-').trim();
  if (readColour(s)) return 'colour';
  if (ANGLE.test(s)) return 'angle';
  if (writtenLength(s) !== null) return 'length';
  return findMaterial(s, materials) ? 'material' : null;
}

export const kindName = (k: Kind): string =>
  k === 'length' ? t('a length') : k === 'angle' ? t('an angle') : k === 'colour' ? t('a colour') : k === 'material' ? t('a material') : t('a number');

const mismatch = (got: Kind, to: Accepts): Read =>
  ({ ok: false, message: t('This field takes {wanted}, not {got}', { wanted: kindName(to.kind), got: kindName(got) }) });

/** Whether a copied value goes into a field: a colour also goes where a material does. */
export function fit(v: Typed, to: Accepts): Read {
  if (v.kind === 'colour' && to.kind === 'material') return { ok: true, typed: v };
  if (v.kind !== to.kind) return mismatch(v.kind, to);
  if (v.kind === 'number' && v.unit !== (to.unit ?? '')) return { ok: false, message: t('These numbers are counted in different units') };
  return { ok: true, typed: v };
}

/** Text from elsewhere, for the field it is pasted into. A bare length is in the units shown. */
export function readText(text: string, to: Accepts, materials: MaterialName[]): Read {
  const s = text.replace(/\u2212/g, '-').trim();
  const no = (): Read => {
    const got = written(s, materials);
    if (got && got !== to.kind) return mismatch(got, to);
    return { ok: false, message: t('"{text}" is not {wanted}', { text: s.length > 30 ? s.slice(0, 30) + '…' : s, wanted: kindName(to.kind) }) };
  };
  if (to.kind === 'colour') { const c = readColour(s); return c ? { ok: true, typed: { kind: 'colour', value: c } } : no(); }
  if (to.kind === 'material') {
    const colour = readColour(s);
    if (colour) return { ok: true, typed: { kind: 'colour', value: colour } };
    const id = findMaterial(s, materials);
    return id ? { ok: true, typed: { kind: 'material', value: id } } : no();
  }
  if (to.kind === 'angle') {
    const m = ANGLE.exec(s);
    if (!m && !BARE.test(s)) return no();
    return { ok: true, typed: { kind: 'angle', value: num(m ? m[1]! : s) } };
  }
  if (to.kind === 'number') return BARE.test(s) ? { ok: true, typed: { kind: 'number', value: num(s), unit: to.unit ?? '' } } : no();
  const known = writtenLength(s);
  if (known !== null) return { ok: true, typed: { kind: 'length', value: round(known) } };
  if (ANGLE.test(s) || readColour(s)) return no();
  const r = lengthInput(s, { signed: true });
  if (r.ok) return { ok: true, typed: { kind: 'length', value: round(r.metres) } };
  return r.code === 'ambiguous-unit' ? { ok: false, message: r.message } : no();
}
