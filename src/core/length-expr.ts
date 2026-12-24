// Unit-aware arithmetic for numeric length fields (A1, #208; the fields of C5). Pure: no DOM, no I/O.
//
//   input    := ['='] [op] expr        a leading + - * / works on the current value: "+10 cm", "*2", "=/3"
//   expr     := term (('+' | '-') term)*
//   term     := factor (('*' | '/') factor)*
//   factor   := ('+' | '-') factor | atom atom*      side by side lengths add: 2'6", 1 m 20 cm
//   atom     := number [unit] | '(' expr ')'
//   number   := digits with one '.' or ',' as decimal separator
//   unit     := m cm mm dm km | in " ″ | ft ' ′ | m² m2 cm² … (areas: allowed in the middle, never as the answer)
//
// A bare number beside a length in + or - is metres ("3 + 40 cm" is 3.4 m); in * and / it is a plain factor.
// The answer is metres, rounded to a micrometre so 3.2 m + 40 cm gives 3.6, not 3.6000000000000005.
// Errors say what is wrong: an unknown unit, a division by zero, adding m² to m, an answer that is an area.

export type ExprErrorCode = 'empty' | 'syntax' | 'unknown-unit' | 'div-zero' | 'mixed-units' | 'not-length' | 'no-current' | 'negative' | 'out-of-range' | 'not-finite';

export interface ExprOptions {
  /** The field's value now, metres: needed for a relative input ("+10 cm", "*2"). */
  current?: number;
  /** Allow an answer below zero (offsets, elevations). Default false. */
  signed?: boolean;
  /** Smallest / largest answer, metres. Default -1000 .. 1000. */
  min?: number;
  max?: number;
}

export type ExprResult =
  | { ok: true; metres: number; /** the input worked on the current value */ relative: boolean }
  | { ok: false; code: ExprErrorCode; message: string; /** character index of the problem, when there is one */ at?: number };

/** metres per unit, and the unit's power of length (1 a length, 2 an area) */
const UNITS: Record<string, [number, number]> = {
  m: [1, 1], cm: [0.01, 1], mm: [0.001, 1], dm: [0.1, 1], km: [1000, 1],
  in: [0.0254, 1], '"': [0.0254, 1], '″': [0.0254, 1], ft: [0.3048, 1], "'": [0.3048, 1], '′': [0.3048, 1],
  'm²': [1, 2], m2: [1, 2], 'cm²': [1e-4, 2], cm2: [1e-4, 2], 'mm²': [1e-6, 2], mm2: [1e-6, 2],
};
const DIM_NAME = (d: number) => (d === 0 ? 'a plain number' : d === 1 ? 'a length' : d === 2 ? 'an area (m²)' : `m^${d}`);

/** A value with its power of length; `bare` while it is a number written without a unit. */
interface Q { v: number; d: number; bare: boolean }

class Fail extends Error { constructor(readonly code: ExprErrorCode, message: string, readonly at?: number) { super(message); } }

type Tok = { k: 'num'; v: number; at: number } | { k: 'unit'; u: string; at: number } | { k: 'op'; o: string; at: number };

function lex(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[\d.,]/.test(c)) {
      const m = /^\d*(?:[.,]\d*)?/.exec(s.slice(i))![0];
      if (!/\d/.test(m)) throw new Fail('syntax', `"${c}" at ${i + 1} is not a number`, i);
      if (/^[.,]/.test(s.slice(i + m.length)) && /\d/.test(s[i + m.length + 1] ?? '')) throw new Fail('syntax', `"${m}${s[i + m.length]}…" has more than one decimal separator`, i);
      out.push({ k: 'num', v: Number(m.replace(',', '.')), at: i });
      i += m.length;
      continue;
    }
    if ('+-*/()×÷−'.includes(c)) { out.push({ k: 'op', o: c === '×' ? '*' : c === '÷' ? '/' : c === '−' ? '-' : c, at: i }); i++; continue; }
    if (`'"′″`.includes(c)) { out.push({ k: 'unit', u: c, at: i }); i++; continue; }
    const w = /^[A-Za-zµ]+[²2]?/.exec(s.slice(i));
    if (w) { out.push({ k: 'unit', u: w[0], at: i }); i += w[0].length; continue; }
    throw new Fail('syntax', `"${c}" at ${i + 1} is not part of a length (use numbers, units, + - * / and brackets)`, i);
  }
  return out;
}

function parse(toks: Tok[], src: string): Q {
  let p = 0;
  const peek = () => toks[p];
  const isOp = (o: string) => { const t = toks[p]; return !!t && t.k === 'op' && t.o === o; };
  const end = () => (toks[p] ? toks[p].at : src.length);

  const add = (a: Q, b: Q, sign: 1 | -1, at: number): Q => {
    // a bare number beside a length is metres
    if (a.bare && a.d === 0 && b.d === 1) a = { v: a.v, d: 1, bare: false };
    if (b.bare && b.d === 0 && a.d === 1) b = { v: b.v, d: 1, bare: false };
    if (a.d !== b.d) throw new Fail('mixed-units', `cannot ${sign > 0 ? 'add' : 'subtract'} ${DIM_NAME(b.d)} ${sign > 0 ? 'to' : 'from'} ${DIM_NAME(a.d)}`, at);
    return { v: a.v + sign * b.v, d: a.d, bare: a.bare && b.bare };
  };

  const atom = (): Q => {
    const t = peek();
    if (!t) throw new Fail('syntax', `"${src.trim()}" ends too early: a number is missing`, src.length);
    if (t.k === 'op' && t.o === '(') {
      p++;
      const q = expr();
      if (!isOp(')')) throw new Fail('syntax', 'a ")" is missing', end());
      p++;
      return q;
    }
    if (t.k === 'num') {
      p++;
      const u = peek();
      if (u?.k === 'unit') {
        p++;
        const def = UNITS[u.u] ?? UNITS[u.u.toLowerCase()];
        if (!def) throw new Fail('unknown-unit', `unknown unit "${u.u}" (use m, cm, mm, ft or in)`, u.at);
        return { v: t.v * def[0], d: def[1], bare: false };
      }
      return { v: t.v, d: 0, bare: true };
    }
    if (t.k === 'unit') throw new Fail('syntax', `"${t.u}" at ${t.at + 1} has no number before it`, t.at);
    throw new Fail('syntax', `"${t.o}" at ${t.at + 1} is out of place`, t.at);
  };

  const factor = (): Q => {
    if (isOp('-') || isOp('+')) {
      const neg = (peek() as any).o === '-';
      p++;
      const q = factor();
      return neg ? { ...q, v: -q.v } : q;
    }
    let q = atom();
    // side by side: 2'6", 1 m 20 cm (only lengths with units)
    while (peek()?.k === 'num' && !q.bare && toks[p + 1]?.k === 'unit') {
      const at = peek()!.at;
      q = add(q, atom(), 1, at);
    }
    return q;
  };

  const term = (): Q => {
    let q = factor();
    while (isOp('*') || isOp('/')) {
      const t = peek() as Tok & { o: string };
      p++;
      const r = factor();
      if (t.o === '*') q = { v: q.v * r.v, d: q.d + r.d, bare: q.bare && r.bare };
      else {
        if (r.v === 0) throw new Fail('div-zero', 'division by zero', t.at);
        q = { v: q.v / r.v, d: q.d - r.d, bare: q.bare && r.bare };
      }
    }
    return q;
  };

  function expr(): Q {
    let q = term();
    while (isOp('+') || isOp('-')) {
      const t = peek() as Tok & { o: string };
      p++;
      q = add(q, term(), t.o === '+' ? 1 : -1, t.at);
    }
    return q;
  }

  const q = expr();
  if (p < toks.length) {
    const t = toks[p];
    throw new Fail('syntax', t.k === 'op' && t.o === ')' ? 'a "(" is missing' : `unexpected "${src.slice(t.at).trim()}"`, t.at);
  }
  return q;
}

/** The metres an input stands for: an absolute length or an edit of `opts.current`. */
export function evalLength(text: string | number, opts: ExprOptions = {}): ExprResult {
  if (typeof text === 'number') text = String(text);
  if (typeof text !== 'string') return { ok: false, code: 'syntax', message: 'enter a length' };
  let s = text.replace(/\u2212/g, '-').trim();
  if (s.startsWith('=')) s = s.slice(1).trim();
  if (!s) return { ok: false, code: 'empty', message: 'enter a length' };
  const rel = /^[+\-*/×÷]/.exec(s)?.[0];
  try {
    const toks = lex(s);
    let q: Q;
    if (rel) {
      if (opts.current === undefined || !Number.isFinite(opts.current)) throw new Fail('no-current', `"${text.trim()}" changes the current value, and there is none here`, 0);
      q = parseRelative(toks, s, { v: opts.current, d: 1, bare: false });
    } else q = parse(toks, s);
    if (q.d === 0) q = { v: q.v, d: 1, bare: false };   // a bare answer is metres
    if (q.d !== 1) throw new Fail('not-length', `the answer is ${DIM_NAME(q.d)}, not a length`);
    if (!Number.isFinite(q.v)) throw new Fail('not-finite', 'the answer is not a finite length');
    const metres = Math.round(q.v * 1e6) / 1e6 + 0;
    if (metres < 0 && !opts.signed) throw new Fail('negative', `the answer (${metres} m) is below zero`);
    const min = opts.min ?? -1000, max = opts.max ?? 1000;
    if (metres < min || metres > max) throw new Fail('out-of-range', `${metres} m is outside ${min} .. ${max} m`);
    return { ok: true, metres, relative: !!rel };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, code: e.code, message: e.message, ...(e.at !== undefined ? { at: e.at } : {}) };
    throw e;
  }
}

/** "+10 cm", "*2", "-3 cm / 2": the current value, then the operator and the rest as written (current + 10 cm,
 *  current * 2, current - 1.5 cm). The rest is one expression: "*2 + 1 cm" is current * (2 + 1 cm) → mixed units. */
function parseRelative(toks: Tok[], src: string, cur: Q): Q {
  const op = (toks[0] as Tok & { o: string }).o;
  if (toks.length < 2) throw new Fail('syntax', `"${src}" needs a number after "${op}"`, 1);
  const rest = parse(toks.slice(1), src);
  if (op === '+' || op === '-') {
    const r = rest.bare && rest.d === 0 ? { v: rest.v, d: 1, bare: false } : rest;
    if (r.d !== 1) throw new Fail('mixed-units', `cannot ${op === '+' ? 'add' : 'subtract'} ${DIM_NAME(r.d)} ${op === '+' ? 'to' : 'from'} a length`, 0);
    return { v: cur.v + (op === '+' ? r.v : -r.v), d: 1, bare: false };
  }
  if (op === '*') return { v: cur.v * rest.v, d: 1 + rest.d, bare: false };
  if (rest.v === 0) throw new Fail('div-zero', 'division by zero', 0);
  return { v: cur.v / rest.v, d: 1 - rest.d, bare: false };
}

/** The metres of an input, or throws an Error with the reason. */
export function evalLengthOrThrow(text: string | number, opts?: ExprOptions): number {
  const r = evalLength(text, opts);
  if (!r.ok) throw new Error(r.message);
  return r.metres;
}
