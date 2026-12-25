// Putting several readings (readings.ts) into the open targets of a measurement session, in its order (#588). Pure.
// Nothing is written here: the rows are shown first, then `fillEntries` makes the log entries of the ones that stand.
import type { Reading } from './readings.ts';
import { buildTargets, targetKey, targetOf, verdictOf, type Entry, type Ranked, type Session, type Source, type Verdict } from './measure-session.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface FillRow {
  reading: Reading;
  target: Ranked | null;     // null: there are more readings than open targets
  named: boolean;            // the line's name said which target
  verdict: Verdict | null;
  delta: number | null;      // measured - model, metres
  /** Why nothing would be stored: the line's own problem, a name that does not give one target, or no target left. */
  blocked: Reading['problem'] | 'confirmed' | 'several-quantities' | 'taken' | 'no-target' | null;
}

/** `queue`: the targets to fill (rankTargets, the open ones), in order. `from`: the targetKey to start at; those before it
 *  come last. `skip`: targetKeys left out. A line named exactly like a target (`south`, `win1:opening.sill`) goes there.
 *  A line that cannot be read keeps its place, so the next ones do not move up. */
export function fillRows(raw: any, readings: Reading[], queue: Ranked[], o: { from?: string; skip?: Set<string> } = {}): FillRow[] {
  const all = buildTargets(raw);
  const named = readings.map((r): { target?: Ranked; why?: FillRow['blocked'] } | null => {
    if (!r.name) return null;
    const hits = all.filter((t) => t.id === r.name || `${t.id}:${t.what}` === r.name);
    if (!hits.length) return null;
    if (hits.length > 1) return { why: 'several-quantities' };
    const open = queue.find((t) => targetKey(t) === targetKey(hits[0]!));
    return open ? { target: open } : { why: hits[0]!.status === 'open' ? 'confirmed' : 'taken' };
  });
  const claimed = new Set(named.flatMap((n) => (n?.target ? [targetKey(n.target)] : [])));
  const start = Math.max(0, queue.findIndex((t) => targetKey(t) === o.from));
  const free = [...queue.slice(start), ...queue.slice(0, start)].filter((t) => !claimed.has(targetKey(t)) && !o.skip?.has(targetKey(t)));
  const used = new Set<string>();
  return readings.map((reading, i): FillRow => {
    const n = named[i];
    let target = n ? n.target ?? null : free.shift() ?? null, why = n?.why ?? null;
    if (target && used.has(targetKey(target))) { why = 'taken'; target = null; }
    if (target) used.add(targetKey(target));
    const blocked = reading.problem ?? why ?? (target ? null : 'no-target');
    const value = blocked ? null : r3(reading.value!);
    return {
      reading, target, named: !!n, blocked,
      verdict: value === null ? null : verdictOf(target!.model, value),
      delta: value === null || target!.model === null ? null : r3(value - target!.model),
    };
  });
}

/** The log entries of the rows that stand: a `target` line for each one the session does not list yet, then the reading. */
export function fillEntries(session: Session, rows: FillRow[], o: { source?: Source; now?: Date } = {}): Entry[] {
  const known = new Set(session.targets.map(targetKey)), at = (o.now ?? new Date()).toISOString();
  const out: Entry[] = [];
  for (const row of rows) {
    if (row.blocked || !row.target) continue;
    const t = targetOf(row.target), { id, what, place } = t;
    if (!known.has(targetKey(t))) { known.add(targetKey(t)); out.push({ k: 'target', ...t }); }
    out.push({ k: 'measure', target: id, what, value: r3(row.reading.value!), unit: row.reading.unit!, input: row.reading.input, span: row.target.span.key, source: o.source ?? 'laser', taken_at: at, ...(place ? { place } : {}) });
  }
  return out;
}
