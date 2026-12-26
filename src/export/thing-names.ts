// What materials, furniture types, models and opening styles are called on a drawing (#719): their names, never the
// ids the house file uses. Pure.

import type { House } from '../core/spec.ts';
import { Materials } from '../geom/materials.ts';
import { lookupStyle } from '../geom/opening-styles.ts';
import type { SheetWords } from './sheet-words.ts';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A furniture type in plain words: `round_table` is 'Round table'. */
export const itemType = (type: string): string => (type === 'tv' ? 'TV' : cap(type.replaceAll('_', ' ')));

/** A material's name; a plain colour stays its code, and an id nothing knows is written without its underscores. */
export function materialName(house: House, id: string, words: SheetWords): string {
  if (!id || id.startsWith('#')) return id;
  const own = house.materials?.[id] as { name?: string; color?: string } | undefined;
  if (own?.name) return own.name;
  try { return words.name(new Materials(own ? {} : house.materials).get(id).name); } catch { return cap(id.replace(/[_-]+/g, ' ')); }
}

/** A model's name: the house's own, the library's, or the file's without its folder and ending. */
export function modelName(house: House, model: string, words: SheetWords): string {
  const own = /^house:(.+)$/.exec(model)?.[1];
  if (own) return (house.models?.[own] as { name?: string } | undefined)?.name ?? cap(own.replace(/[_-]+/g, ' '));
  const said = words.name(model);
  return said !== model ? said : cap(model.replace(/^lib:/, '').replace(/^.*\//, '').replace(/\.glb$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase());
}

/** An opening style as the schedule has it (`panel`, `panel + stile, rail`) by its label. */
export function styleName(house: House, text: string, words: SheetWords): string {
  const [id, changed] = text.split(' + ');
  if (!id || id === '—') return text;
  const label = lookupStyle(id, house.openingStyles)?.label;
  const name = label ? words.name(label) : words.say('own style');
  return changed ? words.say('{style}, changed', { style: name }) : name;
}
