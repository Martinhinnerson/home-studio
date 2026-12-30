// Which chip of the Furniture tab a library model is under (#937). The library's own categories are finer than the tab's.
import type { LibraryModel } from './catalogue.ts';
import { msg } from './i18n.ts';

const ALSO: Record<string, string> = { Sofa: 'Living', Decor: 'Living', Garden: 'Outdoors', Laundry: 'Bathroom', Hall: 'Storage', Appliances: 'Kitchen' };
const BY_ID: Record<string, string> = { 'tv-wall': 'Living', 'heat-pump-ground': 'Heating', dehumidifier: 'Heating', 'electrical-panel': 'Storage', 'ev-charger': 'Outdoors' };
/** In the order the Library lists them. */
export const LIBRARY_GROUPS = [msg('Living'), msg('Dining'), msg('Kitchen'), msg('Bedroom'), msg('Children'), msg('Bathroom'), msg('Office'), msg('Storage'), msg('Lamps'), msg('Hobby'), msg('Heating'), msg('Tech'), msg('Outdoors')];
export const libraryGroup = (m: Pick<LibraryModel, 'id' | 'category'>): string => BY_ID[m.id] ?? ALSO[m.category] ?? m.category;
/** The models group by group, in the tab's order. */
export const byGroup = (models: LibraryModel[]): [string, LibraryModel[]][] =>
  [...new Set([...LIBRARY_GROUPS, ...models.map(libraryGroup)])].map((g): [string, LibraryModel[]] => [g, models.filter((m) => libraryGroup(m) === g)]).filter(([, l]) => l.length);
