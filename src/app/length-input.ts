// Length fields that take sums and units (#453): everything parseLength accepted means what it did (signs,
// decimal comma, unit suffix, the "150 is probably cm" refusal); what it refused as not one number is worked
// out by evalLength ("3.2+0.15", "1 m 20 cm", 2'6"). Same result shape as parseLength. DOM-free.
import { evalLength } from '../core/length-expr.ts';
// A number without a unit is in the units the person chose (#474); `defaultUnit` fixes it, as commands do ('m').
import { bareSum, displayUnits, imperial, parseFeetInches, showLength } from '../core/display-units.ts';
import { formatLength, parseLength, type ParseOptions, type ParseResult } from '../core/units.ts';
import { t } from './i18n.ts';

export function lengthInput(text: string, opts: ParseOptions = {}): ParseResult {
  const feet = parseFeetInches(text), units = displayUnits();
  if (feet !== null) return within(feet, opts);
  if (!opts.defaultUnit && units !== 'm') {
    if (!imperial(units)) opts = { ...opts, defaultUnit: units as 'cm' | 'mm' };
    if (!/[a-z'"′″]/i.test(text)) {
      const m = text.trim() ? bareSum(/^\s*[+-]/.test(text) ? '0' + text.trim() : text, units) : null;
      if (m !== null) return within(m, opts);
      // what is not a sum either is refused in the words below
    }
  }
  return metric(text, opts);
}

/** The limits, said in the units shown. */
function within(m: number, opts: ParseOptions): ParseResult {
  if (m < 0 && !opts.signed) return { ok: false, code: 'negative', message: t('a negative length is not allowed here') };
  const min = opts.min ?? -1000, max = opts.max ?? 1000;
  if (m < min || m > max) return { ok: false, code: 'out-of-range', message: t('{length} is outside {min} .. {max}', { length: showLength(m, formatLength), min: showLength(min, formatLength), max: showLength(max, formatLength) }) };
  return { ok: true, metres: m, unit: null };
}

function metric(text: string, opts: ParseOptions): ParseResult {
  const one = parseLength(text, opts);
  if (one.ok || (one.code !== 'syntax' && one.code !== 'unknown-unit' && one.code !== 'ambiguous-separator')) return one;
  let s = text.replace(/\u2212/g, '-').trim().replace(/^=\s*/, '');
  if (/^[+-]/.test(s)) s = '0' + s;      // a sign here is the number's own, not "change the value by"
  const unitless = !/[a-z'"′″]/i.test(s);
  if (unitless && opts.defaultUnit && opts.defaultUnit !== 'm') return one;
  const r = evalLength(s, { signed: true, min: -Infinity, max: Infinity });
  // keep parseLength's words where the text was not an attempt at a sum
  if (!r.ok) return /[+*/()'"]|\d\s*-/.test(s) ? { ok: false, code: r.code === 'unknown-unit' ? 'unknown-unit' : 'syntax', message: r.message } : one;
  const m = r.metres;
  if (m < 0 && !opts.signed) return { ok: false, code: 'negative', message: t('a negative length is not allowed here') };
  if (unitless && Math.abs(m) > (opts.ambiguousAbove ?? 50)) return { ok: false, code: 'ambiguous-unit', message: t('"{text}" is ambiguous: write the unit (cm, mm or m)', { text }) };
  const min = opts.min ?? -1000, max = opts.max ?? 1000;
  if (m < min || m > max) return { ok: false, code: 'out-of-range', message: t('{length} is outside {min} .. {max}', { length: formatLength(m), min: formatLength(min), max: formatLength(max) }) };
  return { ok: true, metres: m, unit: null };
}
