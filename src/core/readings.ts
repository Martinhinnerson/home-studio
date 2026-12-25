// Readings as laser meters and their apps give them, or as a person types them (#588): one or many lengths, with a
// name or a number per line and spreadsheet columns. Pure. Nothing is guessed: a line that can be read two ways, or
// not at all, comes back with why. A number without a unit is in the units shown (#474) and is marked `assumed`.
//
// A line that holds no number at all (a column heading) is listed in `unread`. A line that should have been a reading
// but cannot be read comes back as a reading with `problem`: it keeps its place, so the values after it do not move
// up to the wrong target.
import { bareMetres, displayUnits, parseFeetInches, type DisplayUnits } from './display-units.ts';
import { parseLength } from './units.ts';

export type ReadingUnit = 'm' | 'cm' | 'mm' | 'ft' | 'in';
export type Problem = 'unreadable' | 'ambiguous' | 'range' | 'negative' | 'not-length' | 'error-code';
export interface Reading {
  line: number;            // 1-based line of the text
  text: string;            // that line, trimmed
  name?: string;           // the words or the number that came with the value
  value?: number;          // metres; absent when there is a problem
  unit?: ReadingUnit;
  assumed: boolean;        // the text named no unit
  input: string;           // the value as written
  problem?: Problem;
}
export interface Readings { readings: Reading[]; unread: { line: number; text: string }[] }

/** The unit a bare number means in these display units. */
export const bareUnit = (u: DisplayUnits = displayUnits()): ReadingUnit => (u === 'ft-in' ? 'ft' : u);
/** Metres a reading may be: a millimetre to 100 m. */
const MIN = 0.001, MAX = 100, BARE_MAX = 50;

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const UNIT_WORD = /^(mm|cm|m|meter|meters|metre|metres|ft|feet|foot|in|inch|inches|'|")\.?$/i;
const META = /^(\d{4}-\d\d-\d\d([ T]\d\d:\d\d(:\d\d)?)?|\d{1,2}:\d\d(:\d\d)?|\d{1,2}[/.]\d{1,2}[/.]\d{4})$/;
const ERROR_CODE = /^(err(or)?\s*[\d.]*|-{2,}|\?+)$/i;
const NOT_LENGTH = /[²³°]|\b(sqm|sqft|deg)\b|\d\s*(m|ft)[23]\b/i;
const REF = /^\S+:(wall|opening|room|floor)\.[a-z]+$/;
const QUALIFIED = /[~≈<>±≤≥]|(?<![\p{L}])(ca|approx|about|circa|cirka|ungefär)(?![\p{L}])/iu;

type Value = { value: number; unit: ReadingUnit; assumed: boolean; input: string; integer: boolean } | { problem: Problem; input: string };

const IMPERIAL = /^(?:\d+(?:[.,]\d+)?\s*(?:'|(?:ft|feet|foot)(?![a-z])\.?)(?:\s*-?\s*(?:(?:\d+[\s-]+)?\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?)\s*(?:"|(?:inches|inch|in)(?![a-z])\.?))?|(?:(?:\d+[\s-]+)?\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?)\s*(?:"|(?:inches|inch|in)(?![a-z])\.?))/i;
const METRIC = /^(\d+(?:[.,]\d+)?|[.,]\d+)(?:\s*(millimetres?|millimeters?|mm|centimetres?|centimeters?|cm|metres?|meters?|m)(?![a-z]))?/i;

function metric(num: string, unitWord: string | undefined, u: DisplayUnits, input: string): Value {
  const unit: ReadingUnit = !unitWord ? bareUnit(u) : /^(mm|milli)/i.test(unitWord) ? 'mm' : /^(cm|centi)/i.test(unitWord) ? 'cm' : 'm';
  const frac = /[.,](\d+)$/.exec(num)?.[1]?.length ?? 0;
  // "3,420 mm" is three thousand four hundred and twenty to some and 3.42 to others; meters give no such decimals
  if ((unit === 'mm' || unit === 'cm') && frac === 3) return { problem: 'ambiguous', input };
  const n = num.replace(',', '.');
  let value: number;
  if (unit === 'ft' || unit === 'in') value = r4(Number(n) * bareMetres('ft') / (unit === 'in' ? 12 : 1));
  else {
    const p = parseLength(`${n} ${unit}`, { min: 0, max: 1e9 });
    if (!p.ok) return { problem: 'unreadable', input };
    value = p.metres;
  }
  // a bare 150 in metres is centimetres typed by habit
  if (!unitWord && unit === 'm' && value > BARE_MAX) return { problem: 'ambiguous', input };
  if (value < MIN || value > MAX) return { problem: 'range', input };
  return { value, unit, assumed: !unitWord, input, integer: !frac };
}

/** The values written one after another in a cell; a single problem when any of it cannot be read for certain. */
function values(text: string, u: DisplayUnits): Value[] {
  const out: (Value & { imperial?: boolean; written?: boolean })[] = [];
  const bad = (problem: Problem): Value[] => [{ problem, input: text }];
  let rest = text;
  while (rest) {
    const im = IMPERIAL.exec(rest);
    let used: string;
    if (im) {
      used = im[0];
      const metres = parseFeetInches(used.replace(/,/g, '.').replace(/(\d)-(?=\d+\s*\/)/g, '$1 '));
      if (metres === null) return bad('unreadable');
      const feet = /'|ft|feet|foot/i.test(used);
      out.push(metres < MIN || metres > MAX ? { problem: 'range', input: used } : { value: r4(metres), unit: feet ? 'ft' : 'in', assumed: false, input: used, integer: false, imperial: true, written: true });
    } else {
      const m = METRIC.exec(rest);
      if (!m) return bad(/^[-−]\s*\d/.test(rest) ? 'negative' : 'unreadable');
      used = m[0];
      out.push({ ...metric(m[1]!, m[2], u, used), written: !!m[2] });
    }
    const after = rest.slice(used.length);
    if (after && !/^\s/.test(after)) return bad(/^[.,]\d/.test(after) ? 'ambiguous' : 'unreadable');
    rest = after.trim();
  }
  if (out.length > 1) {
    // several in one cell only when each says for itself that it is a length: "3.42 2.10", not "3 420" or "11' 2"
    for (const [i, v] of out.entries()) {
      if ('problem' in v) continue;
      const before = out[i - 1];
      if (before?.imperial && !v.written) return bad('ambiguous');
      if (!v.written && v.integer) return bad('ambiguous');
      if (before && !('problem' in before) && before.integer && before.unit === 'm' && (v.unit === 'cm' || v.unit === 'mm')) return bad('ambiguous');   // "3 m 20 cm"
    }
    if (out.some((v) => !v.written) && out.some((v) => v.written)) return bad('ambiguous');
  }
  return out;
}

/** Words before and after the values are their name. */
function cellValues(cell: string, u: DisplayUnits): { name: string[]; values: Value[] } {
  const name: string[] = [];
  let rest = cell;
  const ref = /^(\S+:(?:wall|opening|room|floor)\.[a-z]+)\s+(.*)$/.exec(cell);
  if (ref) { name.push(ref[1]!); rest = ref[2]!; }
  const labelled = ref ? null : /^(.*?)\s*[:=]\s*([^:=]*)$/.exec(rest);
  if (labelled && !META.test(cell)) { name.push(labelled[1]!); rest = labelled[2]!.trim(); }
  const words = rest.split(/\s+/).filter(Boolean);
  while (words.length && !/^[-−+.,]?\d/.test(words[0]!) && !QUALIFIED.test(words[0]!)) name.push(words.shift()!);
  const tail: string[] = [];
  while (words.length && !/\d/.test(words[words.length - 1]!) && !UNIT_WORD.test(words[words.length - 1]!) && !QUALIFIED.test(words[words.length - 1]!)) tail.unshift(words.pop()!);
  name.push(...tail);
  rest = words.join(' ').replace(/^\+\s*/, '');
  return { name, values: rest ? values(rest, u) : [] };
}

/** Columns: tabs or semicolons, else commas where they cannot be decimal commas. Null: the commas could be either. */
function cells(line: string): string[] | null {
  // a quoted cell of a CSV file keeps its commas
  const held = line.replace(/(^|[,;\t]\s*)"((?:[^"]|"")*)"(?=\s*(?:[,;\t]|$))/g, (_m, before: string, body: string) => before + body.replace(/""/g, '"').replace(/,/g, '\u0001').replace(/;/g, '\u0002'));
  let parts: string[];
  if (/[\t;]/.test(held)) parts = held.split(/[\t;]/);
  else {
    // 1,234.5 and 1.234,5 are thousands to some
    if (/(?<![\d.,])\d{1,3},\d{3}\.\d|\d\.\d{3},\d{1,2}(?![\d.])/.test(held)) return null;
    parts = held.split(/\d\.\d/.test(held) ? /,/ : /,(?=\s|$)|(?<!\d),|,(?!\d)/);
  }
  return parts.map((c) => c.trim().replace(/\u0001/g, ',').replace(/\u0002/g, ';'));
}

/** Whether a first column of a whole number is the reading's number: the other columns hold the lengths. */
function numbering(others: string[]): boolean {
  const cols = others.filter((c) => !META.test(c));
  return cols.some((c) => /\d[.,]\d|\d\s*['"/]|\d\s*(mm|cm|m|ft|in)\b/i.test(c)) || (cols.some((c) => UNIT_WORD.test(c)) && cols.some((c) => /^\d/.test(c)));
}

export function parseReadings(text: string, u: DisplayUnits = displayUnits()): Readings {
  const readings: Reading[] = [], unread: Readings['unread'] = [];
  text.replace(/\r\n?/g, '\n').split('\n').forEach((raw, i) => {
    const line = i + 1, shown = raw.trim();
    if (!shown) return;
    const fail = (problem: Problem, name?: string, input = shown) => { readings.push({ line, text: shown, ...(name ? { name } : {}), assumed: false, input, problem }); };
    let s = raw.replace(/[\u00a0\u2007\u2009\u202f]/g, ' ').replace(/[′’]/g, "'").replace(/[″”“]/g, '"').replace(/''/g, '"').trim();
    const names: string[] = [];
    // "1. 3.42", "#2 3,10", "3) 2.5": the number of the reading
    const marker = /^(#\s*\d+\s*[.):]?|\d+\s*\)|\d+[.:](?=\s))\s*/.exec(s);
    if (marker && s.length > marker[0].length) { names.push(marker[1]!.replace(/[#.):\s]/g, '')); s = s.slice(marker[0].length); }
    if (ERROR_CODE.test(s)) return fail('error-code', names.join(' '));
    const cols = cells(s);
    if (!cols) return fail('ambiguous', names.join(' '));
    const found: Value[] = [];
    let problem: Problem | null = null;
    for (const [k, cell] of cols.entries()) {
      if (!cell || META.test(cell)) continue;
      if (UNIT_WORD.test(cell)) {
        // a unit in its own column belongs to the number before it
        const before = found[found.length - 1], word = cell.replace(/\.$/, '');
        if (before && !('problem' in before) && before.assumed) {
          found[found.length - 1] = /^(ft|feet|foot|in|inch|inches|'|")$/i.test(word) ? values(`${before.input} ${word}`, u)[0]! : metric(before.input, word, u, `${before.input} ${word}`);
        }
        continue;
      }
      if (ERROR_CODE.test(cell)) { problem = 'error-code'; continue; }
      if (NOT_LENGTH.test(cell)) { problem = 'not-length'; continue; }
      // words, a target's ref (win1:opening.width) and, in a table, a name with a number in it (Room 2)
      if (!/\d/.test(cell) || REF.test(cell) || (cols.length > 1 && /^\p{L}/u.test(cell) && !numbering([cell]) && numbering(cols.filter((_c, j) => j !== k)))) { names.push(cell); continue; }
      if (k === 0 && /^\d+$/.test(cell) && numbering(cols.slice(1))) { names.push(cell); continue; }
      const c = cellValues(cell, u);
      names.push(...c.name);
      found.push(...c.values);
    }
    const name = names.join(' ').replace(/["']+$/, '').trim() || undefined;
    if (problem) return fail(problem, name);
    if (found.some((v) => QUALIFIED.test(v.input)) || (found.length && QUALIFIED.test(name ?? ''))) return fail('unreadable', name);
    if (!found.length) {
      if (/\d/.test(s) && cols.some((c) => /^[-−~≈<>±]/.test(c))) return fail('unreadable', name);
      unread.push({ line, text: shown }); return;
    }
    // a whole number beside other values may be a number of something else
    if (found.length > 1 && found.some((v) => !('problem' in v) && v.assumed && v.integer)) return fail('ambiguous', name);
    for (const v of found) {
      if ('problem' in v) fail(v.problem, name, v.input);
      else readings.push({ line, text: shown, ...(name ? { name } : {}), value: v.value, unit: v.unit, assumed: v.assumed, input: v.input });
    }
  });
  return { readings, unread };
}

/** One value, as typed into a field: the reading, or why it is not one. */
export function parseReading(text: string, u: DisplayUnits = displayUnits()): { reading: Reading } | { problem: Problem | 'empty' | 'several' } {
  const r = parseReadings(text, u);
  if (!r.readings.length) return { problem: r.unread.length ? 'unreadable' : 'empty' };
  if (r.readings.length > 1 || r.unread.length) return { problem: 'several' };
  const reading = r.readings[0]!;
  return reading.problem ? { problem: reading.problem } : { reading };
}
