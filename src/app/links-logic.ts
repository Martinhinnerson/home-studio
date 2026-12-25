// Repairing a link to Home Assistant (#289), without DOM: every place in the house file that names the entity gets
// another one, or none. Called inside one edit, so it is one undo step.
import type { HouseDocument, Path } from '../core/document.ts';
import { UNKNOWN_DATE, currentIndex } from '../core/installs.ts';
import { usedEntities } from '../ha/match.ts';
import { applyList, correct, entriesAt } from './install-logic.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Links `entity`'s places to `to`, or to nothing (null). Returns how many places changed. A place with an installation
 *  history keeps it: the entry there now is corrected, and unlinking says it was removed, at a date nobody knows. */
export function relink(doc: HouseDocument, entity: string, to: string | null): number {
  const paths = usedEntities(doc.raw()).get(entity) ?? [];
  for (const path of paths.toReversed()) {              // last first: taking one out of a list moves the later ones
    const owner: Path = path.slice(0, -1), key = path.at(-1)!, at: any = doc.get(owner);
    if (key === 'entity' && isObj(at) && Array.isArray(at.installs) && at.installs.length) {
      const list = entriesAt(doc, owner), k = currentIndex(list), now = list[k]!;
      applyList(doc, owner, correct(list, k, to ? { ...now, entity: to } : { ...now, to: UNKNOWN_DATE }));
    } else if (key === entity && isObj(at)) {           // `alert: {entity: text}`: the entity is the key
      const text = at[key];
      if (!to && Object.keys(at).length === 1) { doc.remove(owner); continue; }
      doc.remove(path);
      if (to) doc.set([...owner, to], text);
    } else if (to) doc.set(path, to);
    else doc.remove(path);
  }
  return paths.length;
}
