// The garden things placed one at a time from the Furniture tab at the whole plot (#853). Each is one entry of
// `site.outdoor`. They are kept out of CATALOGUE, which is what stands indoors: AI furnishing, the feasibility
// checks, the recipes and Replace with read that list and must not be offered a tree.
// The boats (#852) are in CATALOGUE and share the group Outdoors with these.
// Left out: paving, hedges, fences, water and flower beds (drawn with the Areas and Fences & hedges tools),
// stepping stones (they run along points) and sheds (a building).

import type { P3 } from '../core/spec.ts';
import { msg } from './i18n.ts';
import { words as SV } from './lang/sv.ts';

export interface GardenThing {
  /** The card's key: a tree kind has one of its own, for they are all `tree` in the file. */
  type: string;
  /** The `type` written in the file. */
  builds: string;
  category: 'Outdoors';
  name: string;
  /** Width, depth and height, for the card and the outline while placing. */
  size: P3;
  kit: false;
  /** The keys written with it. */
  extra: Record<string, unknown>;
  /** Also found by these, in either language. */
  words: string;
}

const thing = (type: string, builds: string, name: string, size: P3, extra: Record<string, unknown>, words = ''): GardenThing =>
  ({ type, builds, category: 'Outdoors', name, size, kit: false, extra, words });
const tree = (type: string, shape: string, name: string, size: P3, extra: Record<string, unknown>, words = '') =>
  thing(type, 'tree', name, size, { shape, ...extra }, `tree träd ${words}`);

export const GARDEN_THINGS: GardenThing[] = [
  tree('tree', 'round', msg('Round tree'), [3.6, 3.6, 4.5], { r: 1.8, trunk: 1.6 }, 'deciduous lövträd'),
  tree('birch', 'birch', msg('Birch'), [3, 3, 6.2], { r: 1.5, trunk: 3 }, 'lövträd'),
  tree('spruce', 'conifer', msg('Spruce'), [3, 3, 6], { r: 1.5, h: 6 }, 'conifer barrträd'),
  tree('pine', 'pine', msg('Pine'), [3.2, 3.2, 7], { r: 1.6, h: 7 }, 'conifer barrträd fura'),
  thing('bush', 'bush', msg('Bush'), [1, 1, 0.9], { r: 0.5 }, 'shrub'),
  thing('planter', 'planter', msg('Planter'), [1.8, 0.8, 0.4], { size: [1.8, 0.8, 0.4] }, 'raised bed odlingslåda pallkrage'),
  thing('parasol', 'parasol', msg('Parasol'), [2.6, 2.6, 2.5], { r: 1.3 }, 'umbrella'),
  thing('pergola', 'pergola', msg('Pergola'), [3, 3, 2.6], { size: [3, 3] }, 'carport'),
  thing('trampoline', 'trampoline', msg('Trampoline'), [3.4, 3.4, 0.85], { r: 1.7 }, 'studsmatta'),
  thing('mailbox', 'mailbox', msg('Mailbox'), [0.34, 0.44, 1.2], {}, 'letterbox postlåda'),
  thing('lamppost', 'lamppost', msg('Lamp post'), [0.24, 0.24, 1.06], { h: 0.8 }, 'garden light lykta belysning'),
  thing('car', 'car', msg('Car'), [1.85, 4.6, 1.5], { size: [1.85, 4.6, 1.5] }),
];

export const gardenThing = (type: string): GardenThing | undefined => GARDEN_THINGS.find((g) => g.type === type);

/** Garden things matching every word of `query`, by the start of a word: "träd" finds the trees, not all of
 *  Trädgård (the category, which is found from five letters on). */
export function searchGarden(query: string, translate: (s: string) => string = (s) => s): GardenThing[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return GARDEN_THINGS.filter((g) => {
    const own = `${g.type} ${g.name} ${SV[g.name] ?? ''} ${translate(g.name)} ${g.words}`.toLowerCase().split(/\s+/);
    return words.every((w) => own.some((x) => x.startsWith(w)) || (w.length > 4 && ['garden', 'trädgård', 'outdoors'].some((c) => c.startsWith(w))));
  });
}
