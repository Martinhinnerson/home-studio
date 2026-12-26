// The DOM-free part of trying houses on the plot (#748): the design that puts one house on one spot, and the designs
// an old whole-house alternative's added buildings become. A design is an alternative with `building: <spot>`
// (docs/format.md), written as a snapshot of the house with the building on it.
import type { Alternative } from '../core/alternatives.ts';
import { composeDesigns, designPrefix } from '../core/designs.ts';
import { revisionOf } from '../core/sha256.ts';
import { addedHouses, type StandingHouse } from '../core/tryout.ts';
import type { P2 } from '../core/spec.ts';
import type { Say } from '../core/templates.ts';
import { stageCommands, type EditCommand } from './commands.ts';

/** What is put on the spot: a template, or one building (null: the main house) of a house file's text. */
export type TrySource = { kind: 'template'; id: string; params: Record<string, number | string> } | { kind: 'text'; text: string; building: string | null };

export interface Try { name: string; title: string; spot: string; at: P2; rot: number; source: TrySource; say?: Say }

/** The design that puts `source` on the spot. Throws with why it cannot be made. */
export function tryDesign(real: string, o: Try, now = new Date()): Alternative {
  const src = o.source.kind === 'template' ? { template: o.source.id, params: o.source.params }
    : { text: o.source.text, ...(o.source.building !== null ? { building: o.source.building } : {}) };
  const command = { op: 'building.import', name: o.spot, at: o.at, ...(o.rot ? { rot: o.rot } : {}), id_prefix: designPrefix(o.spot), ...src } as unknown as EditCommand;
  const text = stageCommands(real, [command], false, o.say ? { say: o.say } : {}).document.toString();
  const alt: Alternative = { name: o.name, ...(o.title !== o.name ? { title: o.title } : {}), created: now.toISOString(), building: o.spot, base: { revision: revisionOf(real), text: real }, text };
  const r = composeDesigns(real, [{ alt, text }]);
  if (!r.applied.length) throw new Error(r.refused[0]?.reason ?? [...r.conflicts.flatMap((c) => c.elements.map((e) => e.key)), ...r.clashes.map((c) => c.id)].join(', '));
  return alt;
}

/** What a choice made from an alternative is called: what the person called it; else its file name as words. */
export function titleOfAlternative(alt: Pick<Alternative, 'name' | 'title'>, shown: string): string {
  if (alt.title || shown !== alt.name) return shown;      // a title of its own, or words the editor already has for it
  const words = alt.name.replace(/[-_]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : alt.name;
}

/** The buildings an alternative adds to the house, each to become a house to try; empty when it adds none. */
export function housesOfAlternative(real: string, altText: string): StandingHouse[] {
  try { return addedHouses(real, altText); } catch { return []; }
}
