// The names a house template writes (src/core/templates.ts), in the editor's language (#710): the New house dialog,
// Add building from a template and a new design from a template. The command line and agents get English.
import { msg, t, lang } from './i18n.ts';
import type { Say } from '../core/templates.ts';

/** Every name a template writes into the house (floors, rooms, doors, things, materials), for sv.ts.
 *  test/template-words.test.ts names one that is missing here. */
export const TEMPLATE_NAMES: string[] = [
  msg('Ground floor'), msg('Upper floor'), msg('Top floor'), msg('Apartment'),
  msg('Living room'), msg('Kitchen'), msg('Bedroom'), msg('Bedroom {n}'), msg('Hall'), msg('Bathroom'), msg('Bathroom (top)'),
  msg('Shower room'), msg('Utility room'), msg('Office'), msg('Family room'), msg('Family room (top)'), msg('Landing|room'),
  msg('Landing (top)|room'), msg('Storage west'), msg('Storage east'), msg('Storage (top) west'), msg('Storage (top) east'),
  msg('Cottage room'), msg('Garage'),
  msg('Front door'), msg('Terrace door'), msg('Balcony door'), msg('Bathroom door'), msg('{room} door'), msg('Garage door'),
  msg('Garage side door'),
  msg('Living room rug'), msg('Sofa'), msg('Sofa bed'), msg('{room} sofa'), msg('Coffee table'), msg('Armchair'), msg('Dining table'),
  msg('Dining chair'), msg('{room} bed'), msg('{room} wardrobe'), msg('{room} toilet'), msg('{room} basin'), msg('{room} shower'),
  msg('{room} shelves'), msg('Desk'), msg('Desk chair'), msg('Washing machine'), msg('Kitchenette'), msg('Cottage bed'),
  msg('Cottage table'), msg('Cottage chair'), msg('Cottage chair {n}'), msg('Rug'), msg('Cupboard'), msg('Shower'), msg('Toilet'), msg('Basin'),
  msg('Roof'), msg('Garage roof'), msg('House pad'), msg('Path'), msg('Driveway'), msg('Terrace'), msg('Garden table'),
  msg('Hedge west'), msg('Hedge middle'), msg('Hedge east'), msg('Tree'), msg('Birch'), msg('Spruce'),
  msg('Window frame'), msg('Red paint'), msg('Grey boards'),
  msg('Yellow paint'), msg('Bookcase'), msg('{room} bathtub'),
];
/** A translator for template names: a room named inside a sentence ("Dörr till sovrum 2") is in lower case. */
export const roomSay = (tr: Say): Say => (s, vars) =>
  tr(s, vars?.room !== undefined && !tr(s).startsWith('{room}') ? { ...vars, room: String(vars.room).toLowerCase() } : vars);

/** The editor's own translator for them, for what is written into a house; undefined in English (nothing to say). */
export const templateSay = (): Say | undefined => (lang === 'en' ? undefined : roomSay(t));
