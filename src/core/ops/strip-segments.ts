// Writing a strip's segments (#966, core/strip-segments.ts): the `segments` of lamp.add and lamp.set.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { segmentsOf, segmentsProblem } from '../strip-segments.ts';

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** `segments` of lamp.add and lamp.set: written on the lamp `uid`, null takes them away. */
export function setSegments(doc: HouseDocument, uid: string, value: unknown, dropRefs = false): void {
  const { path, item } = doc.findItem(uid)!;
  const why = segmentsProblem(value);
  if (why) throw new OpError(why, 'segments');
  const kind = item.kind ?? (typeof item.component === 'string' ? (doc.raw() as any).components?.[item.component]?.kind : undefined);
  if (value !== null && kind !== 'strip') throw new OpError('only a strip has segments', 'segments');
  const next = segmentsOf(value), now = new Set(next.map((s) => s.entity)), gone = segmentsOf(item.segments).filter((s) => !now.has(s.entity));
  if (gone.length && !dropRefs) throw new OpError(`this would drop ${gone.map((s) => s.entity).join(', ')} (${uid}.segments); pass drop_refs: true to drop it`, 'drop_refs');
  if (value === null) { if (item.segments !== undefined) doc.remove([...path, 'segments']); return; }
  const plain = (value as unknown[]).every((s) => typeof s === 'string');
  doc.set([...path, 'segments'], plain ? [...value as string[]] : next.map((s) => ({ entity: s.entity, from: r4(s.from), to: r4(s.to) })));
}
