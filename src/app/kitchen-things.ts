// The kitchen cabinets of the Furniture tab (#937), one card for each kind. All are the type `kitchen_unit`
// (src/geom/kitchen-unit.ts), as the tree kinds are all `tree`: the width, fronts and handles are set in Properties, so
// there is no card for every width. The plain base cabinet is the type's own card in CATALOGUE.
import { UNIT_SIZES, unitZ, type KitchenUnitName } from '../geom/kitchen-unit.ts';
import type { P3 } from '../core/spec.ts';
import { msg } from './i18n.ts';
import { words as SV } from '#swedish';

export interface KitchenThing {
  /** The card's key, `kitchen_unit:<name>`. */
  type: string;
  builds: 'kitchen_unit';
  category: 'Kitchen';
  name: string;
  size: P3;
  kit: false;
  /** The keys written with it, its height above the floor among them. */
  extra: Record<string, unknown>;
  words: string;
}

const thing = (key: string, unit: KitchenUnitName, name: string, words: string, extra: Record<string, unknown> = {}, w?: number): KitchenThing => {
  const size: P3 = [w ?? UNIT_SIZES[unit][0], UNIT_SIZES[unit][1], UNIT_SIZES[unit][2]], z = unitZ(unit);
  return { type: `kitchen_unit:${key}`, builds: 'kitchen_unit', category: 'Kitchen', name, size, kit: false, extra: { size, ...(z ? { z } : {}), unit, ...extra }, words };
};
const bar = { handle: 'bar' };

export const KITCHEN_THINGS: KitchenThing[] = [
  thing('doors', 'base_door', msg('Base cabinet, two doors'), 'cupboard underskåp dörrar', bar, 0.8),
  thing('drawers', 'base_drawers', msg('Base cabinet, drawers'), 'drawer unit lådskåp lådor underskåp lådhurts', { drawers: 3, ...bar }),
  thing('sink', 'base_door', msg('Base cabinet with sink and tap'), 'sink unit diskbänk diskho ho blandare kran vask', { sink: true, ...bar }, 0.8),
  thing('hob', 'base_drawers', msg('Base cabinet with hob'), 'cooktop stove induction spishäll häll induktion', { drawers: 2, hob: true, ...bar }),
  thing('oven', 'base_oven', msg('Base cabinet with oven and hob'), 'cooker range stove spis ugn häll', { hob: true, ...bar }),
  thing('dishwasher', 'base_dishwasher', msg('Built-in dishwasher, cabinet front'), 'integrated diskmaskin integrerad', bar),
  thing('pullout', 'base_pullout', msg('Base cabinet, narrow pull-out'), 'spice bottle rack utdragsskåp kryddor flaskor smalt', bar),
  thing('corner', 'base_corner', msg('Base corner cabinet'), 'carousel hörnskåp karusell hörn', bar),
  thing('open', 'base_open', msg('Base cabinet, open shelves'), 'öppet underskåp hylla'),
  thing('wall', 'wall_door', msg('Wall cabinet, door'), 'upper cupboard väggskåp överskåp', bar),
  thing('wall-glass', 'wall_glass', msg('Wall cabinet, glass doors'), 'vitrine upper väggskåp överskåp vitrinskåp glasdörrar', bar),
  thing('wall-open', 'wall_open', msg('Wall cabinet, open shelves'), 'upper shelf väggskåp överskåp vägghylla'),
  thing('wall-corner', 'wall_corner', msg('Wall corner cabinet'), 'upper hörnskåp väggskåp överskåp hörn', bar),
  thing('wall-hood', 'wall_hood', msg('Wall cabinet with cooker hood'), 'extractor range fan köksfläkt fläkt spiskåpa väggskåp', bar),
  thing('larder', 'tall_larder', msg('Tall cabinet, larder'), 'pantry högskåp skafferi städskåp', bar),
  thing('fridge', 'tall_fridge', msg('Tall cabinet with fridge and freezer'), 'integrated refrigerator högskåp kyl frys kylskåp integrerad', bar),
  thing('tall-oven', 'tall_oven', msg('Tall cabinet with oven and microwave'), 'built-in högskåp ugn mikro mikrovågsugn', bar),
  thing('worktop', 'worktop', msg('Worktop'), 'countertop counter bänkskiva köksbänk'),
  thing('plinth', 'plinth', msg('Plinth'), 'toe kick kickboard sockel sockellist'),
  thing('panel', 'panel', msg('Cover panel'), 'end side täcksida gavel sidopanel'),
];

export const kitchenThing = (type: string): KitchenThing | undefined => KITCHEN_THINGS.find((k) => k.type === type);

/** Those matching every word of `query`. */
export function searchKitchenThings(query: string, translate: (s: string) => string = (s) => s): KitchenThing[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return KITCHEN_THINGS.filter((k) => {
    const text = `${k.name} ${SV[k.name] ?? ''} ${translate(k.name)} ${k.words} kitchen kök cabinet skåp ${k.size.join(' ')}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
