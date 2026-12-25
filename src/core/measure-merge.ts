// Multi-device merge of two measurement logs (#390). Both are append-only lists of entries (src/core/measure.ts), made on
// different phones or sessions of the same house. The merge is a set union with a deterministic order, so merging A into B
// and B into A give the same file and merging twice changes nothing:
//  - an entry identical to one already there (same fields) is a duplicate and is kept once;
//  - targets are de-duplicated by id and quantity (the first one wins; later ones add nothing);
//  - everything else is kept, ordered by its time (`taken_at` / `at`), ties by content, so "the latest reading" means
//    the latest by the clock and not by which file was merged first;
//  - two readings of the same target that disagree by more than DISAGREE metres are both kept and reported: the
//    existing checks() note "readings disagree" and uses the latest, and the person decides (re-measure or skip).
//    Two different distances of one wall (inside, outside: `span`, #614) are not compared here. A wall without an id is known by where it was, not by its number (#616).
import { existsSync, readFileSync } from 'node:fs';
import { parseLog, MeasureError, type Entry, type Measurement } from './measure.ts';

export const DISAGREE = 0.02;
export interface Disagreement { target: string; what: string; readings: { value: number; source: string; taken_at: string }[]; spread: number }
export interface MergeResult { entries: Entry[]; added: number; duplicates: number; disagreements: Disagreement[] }

const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const when = (e: Entry): string => (e.k === 'measure' ? e.taken_at : e.k === 'skip' || e.k === 'applied' || e.k === 'moved' || e.k === 'drop' ? e.at : '');

export function mergeEntries(mine: Entry[], theirs: Entry[]): MergeResult {
  const seen = new Set<string>(), tkeys = new Set<string>();
  const targets: Entry[] = [], rest: Entry[] = [];
  let duplicates = 0;
  for (const e of [...mine, ...theirs]) {
    const key = canon(e);
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (e.k === 'target') {
      const tk = `${e.id}|${e.what}`;
      if (tkeys.has(tk)) { duplicates++; continue; }
      tkeys.add(tk); targets.push(e);
    } else rest.push(e);
  }
  const order = (a: Entry, b: Entry) => { const x = when(a), y = when(b); return x < y ? -1 : x > y ? 1 : canon(a) < canon(b) ? -1 : canon(a) > canon(b) ? 1 : 0; };
  rest.sort(order); targets.sort(order);
  const entries = [...targets, ...rest];
  const by = new Map<string, Measurement[]>();
  for (const e of rest) if (e.k === 'measure') { const k = `${e.place && (e.place.line || e.place.wall) ? JSON.stringify(e.place) : e.target}|${e.what}|${e.span ?? ''}`; (by.get(k) ?? by.set(k, []).get(k)!).push(e); }
  const disagreements: Disagreement[] = [];
  for (const [k, ms] of by) {
    const spread = Math.max(...ms.map((m) => m.value)) - Math.min(...ms.map((m) => m.value));
    if (ms.length > 1 && spread > DISAGREE) disagreements.push({ target: ms[0].target, what: ms[0].what, spread: Math.round(spread * 1000) / 1000, readings: ms.map((m) => ({ value: m.value, source: m.source, taken_at: m.taken_at })) });
    void k;
  }
  return { entries, added: entries.length - mine.length, duplicates, disagreements };
}

/** Reads another session log; throws a clear error when it is not one. */
export function readOtherLog(path: string): Entry[] {
  if (!existsSync(path)) throw new MeasureError(`no such session file: ${path}`);
  const s = parseLog(readFileSync(path, 'utf8'));
  if (!s.entries.length) throw new MeasureError(`${path} has no session entries`);
  return s.entries;
}
