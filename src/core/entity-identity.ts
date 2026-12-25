// Who a Home Assistant entity is when its entity_id has changed (#289, #280): the entity registry's own id, else the
// integration's unique_id. Names are never compared. The one rule for the registry sync (ha/registry-sync.ts), the drift
// report (core/drift.ts) and the editor's links (ha/house-links.ts). Pure.
export interface Identity { id?: string | null; unique_id?: string | null; platform?: string | null }
export interface Match<T> { entity: T; by: 'registry-id' | 'unique-id' }

/** Finds the entity with an identity among `entities`. A unique_id counts within its integration (`platform`); without
 *  one, only when a single entity has it. Null when there is none, or more than one could be meant. */
export function identityFinder<T extends Identity>(entities: Iterable<T>): (who: Identity | null | undefined) => Match<T> | null {
  const byId = new Map<string, T>(), byUnique = new Map<string, T[]>();
  for (const e of entities) {
    if (e.id) byId.set(String(e.id), e);
    if (e.unique_id) { const k = String(e.unique_id), l = byUnique.get(k); if (l) l.push(e); else byUnique.set(k, [e]); }
  }
  return (who) => {
    const same = who?.id ? byId.get(String(who.id)) : undefined;
    if (same) return { entity: same, by: 'registry-id' };
    const hits = who?.unique_id ? (byUnique.get(String(who.unique_id)) ?? []).filter((e) => !who.platform || e.platform === who.platform) : [];
    return hits.length === 1 ? { entity: hits[0]!, by: 'unique-id' } : null;
  };
}
