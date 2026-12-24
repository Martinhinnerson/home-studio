// Where a quantity's value comes from (#317), on top of the confirmed/guessed marks (#362). Pure reading: the guard
// (certainty.ts) still only protects `confirmed:`. See docs/format.md, "Confirmed and guessed measurements".
import { marksOf, parseProvenance, type CertaintyKind, type Provenance, type ProvenanceKind } from './certainty-format.ts';

export type { Provenance, ProvenanceKind } from './certainty-format.ts';

/** Kinds that count as checked by a person or an instrument (what `confidence` calls verified). */
export const VERIFIED_KINDS: readonly ProvenanceKind[] = ['confirmed', 'measured'];
/** Kinds with a source but no on-site check. */
export const SOURCED_KINDS: readonly ProvenanceKind[] = ['imported', 'specified', 'live'];

export const isVerified = (k: ProvenanceKind) => VERIFIED_KINDS.includes(k);

/** The provenance of one quantity of an element's raw value (a mapping; anything else is all defaults):
 *  - in `confirmed:`: `confirmed`, or the more specific measured/specified/live a `provenance:` entry names;
 *  - else the `provenance:` entry (kind, source, date);
 *  - else `estimated` (also what `guessed:` says), `calculated` for a room's area. */
export function provenanceOf(value: unknown, kind: CertaintyKind, q: string): Provenance {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;
  if (!v) return { kind: kind === 'room' && q === 'area' ? 'calculated' : 'estimated' };
  let marks, prov: Record<string, Provenance>;
  try { marks = marksOf(v, kind, ''); prov = parseProvenance(v.provenance, kind, ''); } catch { return { kind: 'estimated' }; }
  const p = prov[q];
  if (marks.confirmed.has(q)) return p && ['measured', 'specified', 'live', 'confirmed'].includes(p.kind) ? p : { ...p, kind: 'confirmed' };
  if (p && !(marks.guessed.has(q) && p.kind === 'estimated' && !p.source && !p.date)) return p;
  return { kind: kind === 'room' && q === 'area' && !marks.guessed.has(q) ? 'calculated' : 'estimated' };
}
