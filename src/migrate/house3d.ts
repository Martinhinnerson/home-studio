// An ha-house3d house file -> a home-studio house file (format 1). Generic: works for anyone's house.
//
// What changes:
// - `format: 1` goes first;
// - `site.roof` (one roof) becomes `site.roofs: [roof]`;
// - `site.card` (the card's site values, set by hand) goes: `center`, `outdoor_center`, `lift` and
//   `plot` move up into `site` (unless it gives them already); `roof` (the roof for rain, set by hand)
//   becomes `site.rain`; `footprint` is worked out by home-studio from the walls, so it goes, with a note;
// - the schema comment points at home-studio's schema.
// Everything else (walls, rooms, furniture, imports, lamps, `twin:` ...) carries over as it is.
// convertDocument() works on a YAML document and keeps its comments and order.

import { Document, isMap, isScalar, parseDocument, Scalar, Pair } from 'yaml';

export interface ConvertResult {
  doc: Document;
  notes: string[];
}

/** The plain-data form: an ha-house3d house (as parsed) -> a format-1 house. */
export function convertHouse3d(raw: any): any {
  const doc = new Document(raw);
  convertDocument(doc);
  return doc.toJS();
}

/** House file text -> format-1 house file text, comments kept. */
export function convertHouse3dText(text: string): { text: string; notes: string[] } {
  const doc = parseDocument(text);
  const notes = convertDocument(doc);
  return { text: doc.toString({ lineWidth: 140, flowCollectionPadding: false, indentSeq: false }), notes };
}

/** Converts in place; returns notes on what went and why. */
export function convertDocument(doc: Document): string[] {
  const notes: string[] = [];
  const top = doc.contents;
  if (!isMap(top)) throw new Error('the house file must be a mapping');
  const first = top.items[0]?.key;
  if (!doc.commentBefore && isScalar(first) && first.commentBefore) { doc.commentBefore = first.commentBefore; first.commentBefore = undefined; }
  if (top.has('format')) {
    const f = top.get('format');
    if (Number(f) !== 1) throw new Error(`format ${f} is not an ha-house3d house file`);
  } else {
    top.items.unshift(new Pair(new Scalar('format'), new Scalar(1)));
  }
  if (doc.commentBefore) {
    doc.commentBefore = doc.commentBefore.replace(/(\$schema=\S*?)ha-house3d\/schema\/house\.schema\.json/, '$1home-studio/schema/house.schema.json');
  }
  const site = top.get('site', true);
  if (isMap(site)) {
    const roofPair = site.items.find((p) => isScalar(p.key) && p.key.value === 'roof');
    if (roofPair) {
      if (site.has('roofs')) throw new Error('site has both roof and roofs');
      const roofs = doc.createNode([]) as any;
      if (roofPair.value && !(isScalar(roofPair.value) && (roofPair.value.value === null || roofPair.value.value === false))) roofs.items.push(roofPair.value);
      (roofPair.key as Scalar).value = 'roofs';
      roofPair.value = roofs;
    }
    const cardPair = site.items.find((p) => isScalar(p.key) && p.key.value === 'card');
    if (cardPair) {
      const card = cardPair.value;
      const idx = site.items.indexOf(cardPair);
      site.items.splice(idx, 1);
      if (isMap(card)) {
        const moved: Pair[] = [];
        for (const p of card.items) {
          const k = isScalar(p.key) ? String(p.key.value) : '';
          if (['center', 'outdoor_center', 'lift', 'plot', 'latitude', 'longitude'].includes(k)) {
            if (site.has(k)) notes.push(`site.card.${k} dropped: site.${k} is given already`);
            else moved.push(p);
          } else if (k === 'footprint') {
            notes.push(`site.card.footprint (${JSON.stringify((p.value as any)?.toJSON?.() ?? p.value)}) dropped: home-studio works the footprint out from the outer walls`);
          } else if (k === 'roof') {
            if (site.has('rain')) notes.push('site.card.roof dropped: site.rain is given already');
            else { p.key = new Scalar('rain'); moved.push(p); }
          } else {
            notes.push(`site.card.${k} dropped: not a site value home-studio reads`);
          }
        }
        site.items.splice(idx, 0, ...moved);
      }
    }
  }
  return notes;
}

