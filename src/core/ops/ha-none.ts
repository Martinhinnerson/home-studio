// `ha: none` on a thing (O3, #318): the owner says it has no Home Assistant entity or area, so completeness no
// longer counts it as missing (core/completeness.ts). Written on its own, so nothing else about the thing changes.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';

/** 'none' writes the mark, null removes it. */
export function setHa(doc: HouseDocument, path: (string | number)[], value: unknown): { ha: 'none' | null } {
  if (value !== 'none' && value !== null) throw new OpError('ha is "none" (no Home Assistant entity or area), or null to count it again', 'ha');
  const thing = doc.get(path) as { ha?: unknown } | undefined;
  if (!thing || typeof thing !== 'object' || Array.isArray(thing)) throw new OpError('there is nothing here to mark', 'ha');
  if (value === null) { if (thing.ha !== undefined) doc.remove([...path, 'ha']); }
  else if (thing.ha !== 'none') doc.set([...path, 'ha'], 'none');
  return { ha: value };
}
