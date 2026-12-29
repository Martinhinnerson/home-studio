// The fields of the House settings window by name (#868), for Ctrl/⌘+K and the window's own search: a table, so that
// nothing is built or laid out while the window is closed. test/browser/house-settings.ts holds it against the pages.
// Not here: what a list has one of per thing (components, limits, steps, links). No DOM.
import { msg, t } from './i18n.ts';

export interface SettingsField {
  /** the command is `field:<id>` */
  id: string;
  /** its name on the page */
  label: string;
  /** its name in a list, where the page's own says too little alone or is another thing's too */
  name?: string;
  /** the letter in the name ('Plot x0') */
  a?: string;
  /** other names, English and Swedish, never shown */
  words: string;
  section: string;
  /** the field itself */
  find: string;
}

const size = (key: string, label: string, words: string, name?: string): SettingsField => ({ id: key, label, words, section: 'usual-sizes', find: `#hs-default-${key}`, ...(name ? { name } : {}) });
const site = (id: string, label: string, words: string): SettingsField => ({ id, label, words, section: 'plot-ground', find: `#hs-site-${id}` });
const place = (id: string, label: string, words: string): SettingsField => ({ id: id.replace(/^\w+-/, ''), label, words, section: 'place-on-map', find: `#hs-${id}` });
const slope = (id: string, label: string, words: string): SettingsField => ({ id, label, words, section: 'plot:ground', find: `#terrain-${id}` });
const base = (id: string, label: string, words: string, name?: string): SettingsField => ({ id: `foundation-${id}`, label, words, section: 'foundation', find: `#fnd-${id}`, ...(name ? { name } : {}) });

export const FIELDS: SettingsField[] = [
  size('wall', msg('Inner wall'), 'inner wall thickness|partition thickness|innervägg|innerväggens tjocklek|mellanvägg'),
  size('outer_wall', msg('Outer wall'), 'outer wall thickness|exterior wall|yttervägg|ytterväggens tjocklek'),
  size('sill', msg('Window sill'), 'sill height|window sill height|bröstningshöjd|fönstrets underkant'),
  size('head', msg('Head height'), 'top of windows|lintel height|överkantshöjd|fönstrets överkant'),
  size('door_height', msg('Door height'), 'door height|height of doors|dörrhöjd|dörrarnas höjd'),
  size('door_width', msg('Door width'), 'door width|width of doors|dörrbredd|dörrarnas bredd'),
  size('window_width', msg('Window width'), 'window width|width of windows|fönsterbredd|fönstrens bredd'),
  size('height', msg('Ceiling height'), 'usual ceiling height|standard ceiling height|vanlig takhöjd', msg('Usual ceiling height')),
  size('cut', msg('Plan cut height'), 'cut height|section height of the plan|snitthöjd|planens snitthöjd'),
  size('furniture', msg('Furniture'), 'library furniture|simple furniture|enkla möbler|möbler från biblioteket', msg('Usual furniture')),
  place('site-latitude', msg('Latitude'), 'latitude|latitud|breddgrad'),
  place('site-longitude', msg('Longitude'), 'longitude|longitud|längdgrad'),
  place('geo-north', msg('North'), 'north|compass|direction of north|orientation|norr|väderstreck|kompass|riktning mot norr'),
  place('geo-anchor-x', msg('Point x'), 'point on the map x|kartpunktens x'),
  place('geo-anchor-y', msg('Point y'), 'point on the map y|kartpunktens y'),
  site('grade', msg('Grade'), 'grade|garden level|level of the garden|marknivå|trädgårdens nivå'),
  ...['x0', 'y0', 'x1', 'y1'].map((a) => ({ ...site(`plot-${a}`, msg('Plot {a}'), 'plot size|extent of the plot|tomtens storlek|tomtens mått'), a })),
  ...['x', 'y'].map((a) => ({ ...site(`center-${a}`, msg('Centre {a}'), 'centre of the plot|plot center|tomtens mitt|centrum'), a })),
  slope('corner-nw', msg('NW corner height'), 'northwest corner|corner heights|nordvästra hörnet|hörnhöjder'),
  slope('corner-ne', msg('NE corner height'), 'northeast corner|corner heights|nordöstra hörnet|hörnhöjder'),
  slope('corner-sw', msg('SW corner height'), 'southwest corner|corner heights|sydvästra hörnet|hörnhöjder'),
  slope('corner-se', msg('SE corner height'), 'southeast corner|corner heights|sydöstra hörnet|hörnhöjder'),
  slope('fall', msg('Fall across the plot'), 'how much the plot falls|sloping plot|fall över tomten|tomtens lutning'),
  slope('towards', msg('The plot falls towards'), 'direction of the slope|downhill|lutningens riktning|nedåt mot'),
  base('type', msg('Foundation type'), 'foundation type|kind of foundation|slab|crawl space|piers|basement|walk-out|raised|stepped|grundtyp|platta|krypgrund|plintar|källare|suterräng|souterräng'),
  base('level', msg('Lowest floor level'), 'foundation level|grundens nivå|nedersta golvet'),
  base('sill', msg('Floor above lowest ground'), 'height above the ground|höjd över marken'),
  base('slab', msg('Slab thickness'), 'thickness of the slab|plattans tjocklek'),
  base('wall', msg('Wall thickness'), 'foundation wall thickness|grundmurens tjocklek|murens tjocklek', msg('Foundation wall thickness')),
  base('spacing', msg('Pier spacing'), 'distance between piers|avstånd mellan plintar'),
  base('crawl', msg('Crawl space height'), 'height of the crawl space|krypgrundens höjd'),
  base('axis', msg('Steps run along'), 'foundation steps|stepped foundation|grundens steg|trappad grund'),
];
export const fieldName = (f: SettingsField): string => t(f.name ?? f.label, f.a ? { a: f.a } : undefined);
export const fieldCommand = (f: SettingsField): string => `field:${f.id}`;
