// What Render builds (#820): the open house, or the design alternative on show in its place (Editor.showAlternative,
// #388). The key tells one from the other, so a build of the house is never taken for the alternative's or the other
// way round: the house's own text, or the alternative's name with a number for each time one is shown.
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';

export interface Rendered {
  /** Same key, same house: nothing to build again. */
  key: string;
  /** The alternative's name; null for the house itself. */
  alternative: string | null;
  /** The house to build (read when asked: the house's own may have an error). */
  house(): House;
}

const shownIds = new WeakMap<House, number>();
let next = 0;

export function rendered(ed: Pick<Editor, 'doc' | 'shownAlternative'>): Rendered | null {
  const alt = ed.shownAlternative;
  if (alt) {
    let id = shownIds.get(alt.house);
    if (id === undefined) shownIds.set(alt.house, id = ++next);
    return { key: `alternative ${id}\u0000${alt.title}`, alternative: alt.title, house: () => alt.house };
  }
  const doc = ed.doc;
  return doc ? { key: doc.toString(), alternative: null, house: () => doc.house({ dir: '.' }) } : null;
}
