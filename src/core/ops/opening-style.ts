// An opening's style from the openings library (#357): `style` on opening.set. A door's style says how its leaf
// is built (flush, half-glass, full-glass, panel), a window's how its frame, sashes and glass are (fixed, casement,
// two-pane, the house's own ...), or a style of the opening's own, {like: <style>, ...keys} (#222); null removes it. Placement stays the opening's own (offset, width, sill, head). The normalizer
// checks the style against the opening's kind too, so a later kind change that leaves a wrong style is refused.
import type { HouseDocument } from '../document.ts';
import { OpError, type OpeningT } from '../edit-ops.ts';
import { resolveStyles, styleProblem } from '../../geom/opening-styles.ts';

/** Why a style can't go on an opening of this kind, with the house's own styles (opening_styles:) counted, or null. */
export function openingStyleProblem(doc: HouseDocument, style: unknown, kind: string, shaped: boolean): string | null {
  return styleProblem(style, kind, shaped, resolveStyles((doc.raw() as any).opening_styles).styles);
}

/** Set (or with null remove) the style of an opening, checked against its kind and shape as the file has them. */
export function setOpeningStyle(doc: HouseDocument, t: OpeningT, style: unknown) {
  const path = ['floors', t.fi, 'walls', t.wi, 'openings', t.j];
  const o = (doc.raw() as any).floors?.[t.fi]?.walls?.[t.wi]?.openings?.[t.j];
  if (!o || typeof o !== 'object') throw new OpError('there is no such opening', 'opening');
  if (style === null) {
    if (o.style !== undefined) doc.remove([...path, 'style']);
    return { style: null };
  }
  const why = openingStyleProblem(doc, style, o.type ?? 'window', !!o.shape && o.shape !== 'rect');
  if (why) throw new OpError(why, 'style');
  if (JSON.stringify(o.style) !== JSON.stringify(style)) doc.set([...path, 'style'], style);
  return { style };
}
