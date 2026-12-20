// The house file in one place: read it (keeping comments, for editing), check it against the schema,
// normalize it. See docs/format.md.

import { HouseDocument } from './document.ts';
import { HouseError, normalize } from './normalize.ts';
import { validate, type Problem } from './validate.ts';
import type { House } from './spec.ts';

export { HouseDocument, roundMm, flowString, type Path } from './document.ts';
export { HouseError, normalize, uids, uidKey, uidOfObject, slug, DEFAULTS, ROOF_DEFAULTS, type NormalizeOptions } from './normalize.ts';
export { validate, check, pathString, HOUSE_SCHEMA, type Problem } from './validate.ts';

export interface Loaded {
  document: HouseDocument;
  house: House;
  problems: Problem[];          // against schema/house.schema.json
  warnings: string[];           // keys read no more (site.card ...)
}

/** Reads a house file's text. Throws HouseError on bad YAML, on schema problems (unless `lenient`)
 *  and on what normalize() cannot build. */
export function loadHouse(text: string, opts: { dir?: string; lenient?: boolean } = {}): Loaded {
  const document = HouseDocument.parse(text);
  const raw = document.raw();
  const problems = validate(raw);
  if (problems.length && !opts.lenient) throw new HouseError(problemText(problems));
  const warnings: string[] = [];
  const house = normalize(raw, { dir: opts.dir, warnings });
  return { document, house, problems, warnings };
}

/** "3 problem(s):\n  floors[0].walls[2].openings[0]: 'offset' is a required property ..." (the first 12). */
export function problemText(problems: Problem[]): string {
  return [`${problems.length} problem(s):`, ...problems.slice(0, 12).map((p) => `${p.path}: ${p.message.slice(0, 200)}`)].join('\n  ');
}
