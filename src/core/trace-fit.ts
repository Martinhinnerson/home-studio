// Which traced openings the house would not take (#612): each is tried with the edit commands on a copy, so overlaps,
// a wall's ends and the walls that join it are the same checks as for a hand-drawn one.
import { stringify } from 'yaml';
import { applyCommands, type EditCommand } from '../app/commands.ts';
import { opsOf, type CaptureSet, type Suggestion } from './capture-suggest.ts';
import { HouseDocument } from './document.ts';

/** The places in the tracing of the openings in `set` that are refused. With walls the house refuses, all of them. */
export function openingsThatDoNotFit(raw: any, set: CaptureSet): Set<number> {
  const openings = set.suggestions.filter((s) => s.kind === 'opening'), index = (s: Suggestion) => s.source[0]!.index;
  const bad = new Set<number>();
  if (!openings.length) return bad;
  const walls = set.suggestions.filter((s) => s.kind === 'wall').flatMap(opsOf) as EditCommand[];
  let doc: HouseDocument;
  try {
    doc = HouseDocument.parse(stringify(raw));
    applyCommands(doc, walls, false, { maxOps: walls.length });
  } catch { return new Set(openings.map(index)); }
  for (const o of openings) {
    const next = doc.clone();
    try {
      applyCommands(next, opsOf(o) as EditCommand[]);
      doc = next;
    } catch { bad.add(index(o)); }
  }
  return bad;
}
