// Length parsing and display for single-value inputs (C06). Pure: no DOM, no I/O.
// Values are metres everywhere; text may be metres, centimetres or millimetres.
// A decimal string is converted by shifting its decimal exponent, never by multiplying a double,
// so "1.2 cm" is exactly the double 0.012 and re-parsing displayed text cannot drift.

export type Unit = 'm' | 'cm' | 'mm';

/** Powers of ten between a unit and metres (value in metres = number * 10^shift). */
const SHIFT: Record<Unit, number> = { m: 0, cm: -2, mm: -3 };
const DECIMALS: Record<Unit, number> = { m: 3, cm: 1, mm: 0 };
const UNIT_RE = /^(mm|cm|m)$/i;

export type LengthErrorCode = 'empty' | 'syntax' | 'ambiguous-separator' | 'ambiguous-unit' | 'unknown-unit' | 'negative' | 'out-of-range' | 'not-finite';

export interface ParseOptions {
  /** Unit of a bare number such as "1.5". Default 'm'. */
  defaultUnit?: Unit;
  /** Allow a leading minus (elevations, offsets). Default false. */
  signed?: boolean;
  /** Smallest / largest accepted value, in metres. Default: no minimum, ±1000 m. */
  min?: number;
  max?: number;
  /** A bare number in metres above this is refused as a likely unit mix-up ("150"). Default 50 m. Applies only to a bare number. */
  ambiguousAbove?: number;
}

export type ParseResult =
  | { ok: true; metres: number; /** the unit the text named, or null for a bare number */ unit: Unit | null }
  | { ok: false; code: LengthErrorCode; message: string };

const fail = (code: LengthErrorCode, message: string): ParseResult => ({ ok: false, code, message });

/** Parse "1.5", "1,5 m", "150cm", "-35 mm", "+0.12". Accepts one decimal separator, point or comma; refuses
 *  thousands separators, exponents, several numbers, NaN and anything else. */
export function parseLength(text: string, opts: ParseOptions = {}): ParseResult {
  const raw = typeof text === 'string' ? text.replace(/\u2212/g, '-').trim() : '';
  if (!raw) return fail('empty', 'enter a length');
  const m = /^([+-])?\s*(\d*)([.,]?)(\d*)(?:\s*([A-Za-z]+))?$/.exec(raw);
  if (!m) {
    if (/[.,].*[.,]/.test(raw.replace(/[A-Za-z\s].*$/, ''))) return fail('ambiguous-separator', `"${text}" has more than one decimal separator`);
    return fail('syntax', `"${text}" is not a length (try 1.5, 150 cm or 1500 mm)`);
  }
  const [, sign, whole, sep, frac, unitText] = m;
  if (!whole && !frac) return fail('syntax', `"${text}" has no digits`);
  if (sep && !frac && !whole) return fail('syntax', `"${text}" has no digits`);
  let unit: Unit | null = null;
  if (unitText) {
    if (!UNIT_RE.test(unitText)) return fail('unknown-unit', `unknown unit "${unitText}" (use m, cm or mm)`);
    unit = unitText.toLowerCase() as Unit;
  }
  const signed = opts.signed ?? false;
  const negative = sign === '-';
  const use = unit ?? opts.defaultUnit ?? 'm';
  const digits = (whole + frac).replace(/^0+(?=\d)/, '');
  const exp = SHIFT[use] - frac.length;
  let value = Number(`${digits || '0'}e${exp}`);
  if (!Number.isFinite(value)) return fail('not-finite', `"${text}" is not a finite length`);
  if (negative && value !== 0) {
    if (!signed) return fail('negative', 'a negative length is not allowed here');
    value = -value;
  }
  if (value === 0) value = 0;     // no -0
  if (unit === null && Math.abs(value) > (opts.ambiguousAbove ?? 50)) {
    return fail('ambiguous-unit', `"${text}" is ambiguous: write ${text.trim()} cm, ${text.trim()} mm or the length in m`);
  }
  const min = opts.min ?? -1000, max = opts.max ?? 1000;
  if (value < min || value > max) return fail('out-of-range', `${formatLength(value)} is outside ${formatLength(min)} .. ${formatLength(max)}`);
  return { ok: true, metres: value, unit };
}

/** The metres of `text`, or throws an Error with the reason. */
export function parseLengthOrThrow(text: string, opts?: ParseOptions): number {
  const r = parseLength(text, opts);
  if (!r.ok) throw new Error(r.message);
  return r.metres;
}

export interface FormatOptions {
  /** 'auto': mm under 1 cm, cm under 1 m, else m. Default 'm'. */
  unit?: Unit | 'auto';
  /** Decimals shown (the most). Default: 3 for m, 1 for cm, 0 for mm. */
  decimals?: number;
  /** Drop trailing zeros. Default true. */
  trim?: boolean;
  /** ',' for decimal comma. Default '.'. */
  separator?: '.' | ',';
  /** Show a unit after the number. Default true. */
  suffix?: boolean;
  /** Show "+" before positive values and 0 (elevations). Default false. */
  plus?: boolean;
}

/** Round half away from zero to `d` decimals by decimal shifting (1.005 -> 1.01, not 1). */
export function roundDecimal(v: number, d: number): number {
  if (!Number.isFinite(v)) return v;
  const [mant, e] = Math.abs(v).toExponential(14).split('e');
  const r = Math.round(Number(`${mant}e${Number(e) + d}`));
  const out = Number(`${r}e${-d}`);
  return v < 0 && out !== 0 ? -out : out;
}

/** Text of a length in metres. Parsing the result (with the same unit) gives back the displayed value, and
 *  displaying that again gives the same text. */
export function formatLength(metres: number, opts: FormatOptions = {}): string {
  if (!Number.isFinite(metres)) return 'NaN';
  let unit: Unit;
  if (opts.unit === 'auto') {
    const a = Math.abs(metres);
    unit = a === 0 ? 'm' : a < 0.01 ? 'mm' : a < 1 ? 'cm' : 'm';
  } else unit = opts.unit ?? 'm';
  const d = opts.decimals ?? DECIMALS[unit];
  // the number in `unit`, from the decimal exponent (no double multiplication)
  const [mant, e] = Math.abs(metres).toExponential(14).split('e');
  const n = Math.round(Number(`${mant}e${Number(e) - SHIFT[unit] + d}`));
  const neg = metres < 0 && n !== 0;
  let s = String(n);
  if (d > 0) {
    s = s.padStart(d + 1, '0');
    s = `${s.slice(0, -d)}.${s.slice(-d)}`;
    if (opts.trim ?? true) s = s.replace(/\.?0+$/, '');
  }
  if (opts.separator === ',') s = s.replace('.', ',');
  const sign = neg ? '-' : opts.plus ? '+' : '';
  return `${sign}${s}${(opts.suffix ?? true) ? ' ' + unit : ''}`;
}

/** An elevation: signed, with an explicit "+" ("+0.12 m", "-0.35 m", "+0 m"). */
export function formatElevation(metres: number, opts: FormatOptions = {}): string {
  return formatLength(metres, { plus: true, ...opts });
}

/** The value a display of `metres` stands for: what you get by formatting and parsing it again. */
export function displayedLength(metres: number, opts: FormatOptions = {}): number {
  const r = parseLength(formatLength(metres, { ...opts, suffix: true, unit: opts.unit ?? 'm' }), { signed: true, min: -Infinity, max: Infinity });
  return r.ok ? r.metres : NaN;
}
