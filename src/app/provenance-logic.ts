// Where measurements come from (#430, #317) as the inspector uses it. It writes only `provenance:`, never a value or a
// `confirmed:`/`guessed:` mark. DOM-free.
import type { HouseDocument, Path } from '../core/document.ts';
import { QUANTITIES, marksOf, provenanceValue, type CertaintyKind, type Provenance, type ProvenanceKind } from '../core/certainty-format.ts';
import { provenanceOf } from '../core/provenance.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export interface Target { path: Path; kind: CertaintyKind }

/** The element of a selection that can carry provenance, or null. */
export function provenanceTarget(doc: HouseDocument, path: Path, selection: string): Target | null {
  if (!isObj(doc.get(path))) return null;                      // a wall written as four numbers has nowhere to keep it
  if (selection === 'wall') return { path, kind: 'wall' };
  if (selection === 'opening') return { path, kind: 'opening' };
  if (selection === 'room') return { path, kind: 'room' };
  if (selection !== 'item') return null;
  if (path[0] === 'floors') return ['furniture', 'devices', 'lamps'].includes(String(path[2])) ? { path, kind: 'item' } : null;
  return path[1] === 'outdoor' ? { path, kind: 'item' } : path[1] === 'features' ? { path, kind: 'feature' } : null;
}

export interface Row { q: string; source: Provenance; confirmed: boolean; choices: ProvenanceKind[] }

// a confirmed quantity keeps its mark whatever is said here; only these say more about it (provenanceOf)
const OF_CONFIRMED: ProvenanceKind[] = ['confirmed', 'measured', 'specified', 'live'];
const OF_OTHER: ProvenanceKind[] = ['estimated', 'measured', 'imported', 'specified', 'calculated', 'live'];

export function provenanceRows(value: unknown, kind: CertaintyKind): Row[] {
  if (!isObj(value)) return [];
  const door = value.type === 'door';
  const names = QUANTITIES[kind].filter((q) => !(kind === 'opening' && q === 'sill' && door) && !(kind === 'feature' && q !== 'position' && value[q] === undefined));
  let confirmed = new Set<string>();
  try { confirmed = marksOf(value, kind, '').confirmed; } catch { /* a broken mark: nothing counts as confirmed */ }
  return names.map((q) => {
    const source = provenanceOf(value, kind, q), own = confirmed.has(q) ? OF_CONFIRMED : OF_OTHER;
    return { q, source, confirmed: confirmed.has(q), choices: own.includes(source.kind) ? own : [...own, source.kind] };
  });
}

/** Writes where `q` comes from, inside an edit. Saying only what is assumed anyway removes the entry. */
export function setProvenance(doc: HouseDocument, { path, kind }: Target, q: string, p: Provenance): void {
  const value = doc.get(path) as Record<string, any>;
  const { provenance, ...rest } = value;
  const assumed = provenanceOf(rest, kind, q).kind;
  const next: Provenance = { kind: p.kind, ...(p.source?.trim() ? { source: p.source.trim() } : {}), ...(p.date ? { date: p.date } : {}) };
  if (next.kind === assumed && !next.source && !next.date) {
    if (!isObj(provenance) || provenance[q] === undefined) return;
    doc.remove(Object.keys(provenance).length === 1 ? [...path, 'provenance'] : [...path, 'provenance', q]);
  } else doc.set([...path, 'provenance', q], provenanceValue(next));
}
