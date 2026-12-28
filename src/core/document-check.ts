// The safety net under patched edits (#657): the parsed house file a HouseDocument holds is compared with a full parse
// of its text. A wrong one would make a later edit write in the wrong place, so nothing leaves memory from it:
// HouseDocument.toString() and every full reparse run this first. The details name no key or value of the house.

import { isAlias, isMap, isScalar, isSeq, parseDocument, type Document } from 'yaml';
import { HouseError } from './normalize.ts';

/** The yaml version document-entries.ts was fuzzed with. test/document-entries.test.ts fails on any other: run
 *  `DOCUMENT_FUZZ=20 bun test test/document-entries.test.ts` with a few SEEDs, then change this. */
export const YAML_CHECKED = '2.9.1';

/** For tests: break the held file after a patched change, to see that nothing gets written. */
export const testHooks: { afterPatch?: (doc: Document.Parsed) => void } = {};

export class HouseStateError extends HouseError {
  constructor(readonly detail: string) {
    super(`Home Studio lost track of the house file while changing it, so this change was not written; the file on disk is unchanged. Please report this: ${detail}`);
  }
}

/** Where a held node is not what parsing gives (child numbers from the top), or ''. */
function node(a: any, b: any, at: string): string {
  if (!a || !b) return !a && !b ? '' : `missing node at ${at}`;
  if (a.constructor !== b.constructor) return `node kind at ${at}`;
  const r = a.range, s = b.range;
  if (!r !== !s || (r && (r[0] !== s[0] || r[1] !== s[1] || r[2] !== s[2]))) return `range at ${at}: ${r} for ${s}`;
  if (a.anchor !== b.anchor) return `anchor at ${at}`;
  if (isScalar(a)) return Object.is(a.value, (b as any).value) ? '' : `value at ${at}`;
  if (isAlias(a)) return a.source === (b as any).source ? '' : `alias at ${at}`;
  if (isMap(a) || isSeq(a)) {
    const x = a.items as any[], y = (b as any).items as any[];
    if (!!a.flow !== !!(b as any).flow || x.length !== y.length) return `collection at ${at}`;
    for (let i = 0; i < x.length; i++) {
      const bad = isMap(a) ? node(x[i].key, y[i].key, `${at}.${i}k`) || node(x[i].value, y[i].value, `${at}.${i}`) : node(x[i], y[i], `${at}.${i}`);
      if (bad) return bad;
    }
  }
  return '';
}

/** The full parse of the text checked last. A change made through the tools is tried on a copy and then made in the
 *  house (src/app/tool-base.ts commit), so the same text is checked twice in a row, and on a large house the parse is
 *  most of what a Delete key waits for (#824). The parse is read here and nowhere else, and never changed. */
let parsed: { text: string; fresh: Document.Parsed } | null = null;
/** How often a text was parsed in full for the check (tests). */
export const checkWork = { parsed: 0 };

/** What differs between `held` and a full parse of `text`, or ''. */
export function heldDiffers(held: Document.Parsed, text: string): string {
  if (parsed?.text !== text) { checkWork.parsed++; parsed = { text, fresh: parseDocument(text, { uniqueKeys: true, prettyErrors: false }) }; }
  const fresh = parsed.fresh;
  if (fresh.errors.length) return `the text does not parse (${fresh.errors[0]!.code} at ${fresh.errors[0]!.pos[0]})`;
  if (String(held.range) !== String(fresh.range)) return `document range: ${held.range} for ${fresh.range}`;
  return node(held.contents, fresh.contents, '0');
}
