// Where each command lives in the editor, for the Ctrl/⌘+K box (#752): the words at the right of a row, and the kinds
// the empty box lists. This is the only table of places: when something moves to another menu, change it here.
// A command that is not named here gets the place its group has, so a new row always has one. No DOM: test/command-places.test.ts.
import { FIELDS, fieldCommand } from './house-settings-fields.ts';
import { whereIs } from './house-settings-places.ts';
import { msg, t } from './i18n.ts';

/** The kinds of things the editor does, in the order the empty box lists them; `more`: what is in it, `where`: the place most of it has. */
export const KINDS = {
  draw: { name: msg('Draw and place'), more: msg('walls, rooms, stairs, furniture, garden…'), where: 'tools' },
  go: { name: msg('Floors and views'), more: msg('floors, roof, whole plot, plan, 3D, saved views…'), where: 'floors' },
  see: { name: msg('What is shown'), more: msg('whole walls, layers, map, sun, weather, grid…'), where: 'show' },
  study: { name: msg('Studies'), more: msg('light levels, coverage, hours of sun, runoff, heat loss, Wi-Fi, things to check…'), where: 'studies' },
  selection: { name: msg('The selection'), more: msg('turn, replace, align, hide, lock…'), where: 'menu' },
  house: { name: msg('House, plot and floors'), more: msg('add a floor, place on map, sizes, alternatives…'), where: 'house' },
  file: { name: msg('Open, save and export'), more: msg('drawings, 3D model, handbook, share a view…'), where: 'file' },
  history: { name: msg('History|kind'), more: msg('undo, changes, earlier versions…'), where: 'history' },
  settings: { name: msg('Settings and help'), more: msg('units, language, theme, shortcuts…'), where: 'settings' },
} as const satisfies Record<string, { name: string; more: string; where: keyof typeof HOMES }>;
export type Kind = keyof typeof KINDS;

/** The places, named as the editor names them today. */
export const HOMES = {
  tools: msg('Tools'),
  floors: msg('Floor list'),
  views: msg('Top of the drawing'),
  render: msg('Live'),
  display: msg('Right edge of the drawing'),
  show: msg('Show'),
  layers: msg('Show ▸ Layers'),
  studies: msg('Studies'),
  contents: msg('Contents'),
  film: msg('Saved views'),
  devices: msg('Devices tool'),
  openings: msg('Doors & windows tool'),
  building: msg('Building tool'),
  menu: msg('Right-click menu'),
  many: msg('Selection menu'),
  arrange: msg('Arrange'),
  panel: msg('Side panel'),
  house: msg('House tab'),
  plot: msg('House tab, on the whole plot'),
  'settings-general': msg('House settings ▸ General'),
  'settings-sizes': msg('House settings ▸ Usual sizes'),
  'settings-components': msg('House settings ▸ Components and styles'),
  'settings-place': msg('House settings ▸ Place on map'),
  'settings-plot': msg('House settings ▸ Plot and property line'),
  'settings-ground': msg('House settings ▸ Ground and foundation'),
  'settings-rules': msg('House settings ▸ Rules and limits'),
  'settings-ha': msg('House settings ▸ Home Assistant'),
  file: msg('File'),
  open: msg('File ▸ Open'),
  save: msg('File ▸ Save'),
  export: msg('File ▸ Export'),
  top: msg('Top bar'),
  history: msg('History'),
  status: msg('Status bar'),
  settings: msg('Settings'),
  several: msg('Several places'),
} as const;
export type Home = keyof typeof HOMES;

/** By command id, or by the part before its ':' (the whole id wins). */
const PLACES: Record<string, [Kind, Home]> = {
  tool: ['draw', 'tools'], 'tool:railings': ['draw', 'tools'], wall: ['draw', 'tools'], 'place-devices': ['draw', 'devices'], 'garden-things': ['draw', 'panel'],
  'piece:balcony': ['draw', 'openings'], 'piece:porch': ['draw', 'openings'], 'piece:carport': ['draw', 'building'], 'roof-solar': ['draw', 'tools'],
  view: ['go', 'views'], split: ['go', 'views'], render: ['go', 'views'], 'render-picture': ['go', 'views'], floor: ['go', 'floors'], roof: ['go', 'floors'], site: ['go', 'floors'],
  fit: ['go', 'display'], 'fit-house': ['go', 'display'], 'zoom-in': ['go', 'display'], 'zoom-out': ['go', 'display'], walk: ['go', 'display'],
  'camera-back': ['go', 'display'], 'camera-forward': ['go', 'display'], 'look-back': ['go', 'panel'], 'look-forward': ['go', 'panel'],
  'saved-views': ['go', 'display'], 'save-view': ['go', 'film'], 'compare-photo': ['go', 'film'], tour: ['go', 'film'], turntable: ['go', 'film'], video: ['go', 'film'],
  'floor-up': ['house', 'house'], 'floor-down': ['house', 'house'], 'floor-delete': ['house', 'house'], 'align-floor': ['house', 'house'],
  tab: ['go', 'panel'],
  layer: ['see', 'layers'], label: ['see', 'layers'], pick: ['see', 'layers'], 'plan-layers': ['see', 'show'],
  lens: ['see', 'show'], 'lens-normal': ['see', 'show'], 'sun-date': ['see', 'show'], weather: ['see', 'show'], season: ['see', 'show'], lamps: ['see', 'show'], map: ['see', 'show'], 'around-ground': ['see', 'show'], 'around-neighbours': ['see', 'show'], 'around-distance': ['see', 'show'], 'around-building': ['see', 'show'], 'around-christmas': ['see', 'show'],
  studies: ['study', 'display'], 'light-levels': ['study', 'studies'], coverage: ['study', 'studies'], 'label:terrain-runoff': ['study', 'studies'], 'layer:audio': ['study', 'studies'],
  'sun-hours': ['study', 'studies'], 'solar-yield': ['study', 'studies'], 'mesh-links': ['study', 'studies'], sections: ['study', 'studies'], 'heat-loss': ['study', 'studies'], 'radio-reach': ['study', 'studies'], 'cut-fill': ['study', 'studies'], missing: ['study', 'house'],
  copy: ['selection', 'menu'], paste: ['selection', 'menu'], sel: ['selection', 'many'], 'copy-to': ['selection', 'many'], arrange: ['selection', 'arrange'],
  'steps-stair': ['selection', 'panel'], repeat: ['selection', 'panel'],
  'whole-house': ['selection', 'menu'], 'show-all': ['selection', 'menu'], 'door-opens': ['selection', 'panel'], 'opening-look': ['selection', 'panel'], 'opening-glass': ['selection', 'panel'], 'window-well': ['selection', 'panel'], 'opening-shape': ['selection', 'panel'], 'roof-edge': ['selection', 'panel'],
  'make-part': ['selection', 'panel'], 'show-everything': ['see', 'panel'], part: ['see', 'panel'],
  'house-today': ['see', 'panel'], 'house-planned': ['see', 'panel'], 'part-replaces': ['selection', 'panel'],      // #935
  houses: ['house', 'plot'], 'try-house': ['house', 'plot'], 'make-house': ['house', 'plot'],
  'ground-heights': ['house', 'plot'], 'suggest-retaining': ['house', 'plot'], 'level-area': ['draw', 'tools'], 'level-here': ['selection', 'panel'], 'ramp-profile': ['selection', 'panel'], plot: ['house', 'plot'], automations: ['house', 'render'],
  'menu-alternatives': ['house', 'house'], 'menu-styles': ['house', 'house'], 'menu-measure': ['house', 'house'], 'menu-walk': ['house', 'house'], 'menu-wishes': ['house', 'house'], 'menu-assets': ['house', 'settings-general'], 'house-settings': ['house', 'house'],
  'menu-renovation': ['study', 'studies'], 'menu-quantities': ['study', 'studies'], 'menu-garden-year': ['study', 'studies'], 'shopping-list': ['study', 'studies'], 'line-up': ['house', 'show'],
  'menu-new': ['file', 'open'], open: ['file', 'open'], 'open-folder': ['file', 'open'], 'open-archive': ['file', 'open'], example: ['file', 'open'],
  'menu-save': ['file', 'save'], 'save-as': ['file', 'save'], 'menu-save-project': ['file', 'save'], 'menu-ha-house': ['file', 'save'],
  'export-archive': ['file', 'export'], 'export-drawing': ['file', 'export'], 'export-drawing-set': ['file', 'export'], 'export-model': ['file', 'export'],
  'menu-handbook': ['file', 'export'], 'menu-share': ['file', 'export'], 'menu-sheets': ['file', 'export'],
  undo: ['history', 'top'], redo: ['history', 'top'], 'undo-history': ['history', 'top'], changes: ['history', 'history'], 'menu-versions': ['history', 'history'],
  'menu-ha': ['settings', 'settings'], 'menu-designer': ['settings', 'settings'], snap: ['settings', 'status'], 'save-automatically': ['settings', 'settings'],
  help: ['settings', 'top'], search: ['settings', 'top'], settings: ['settings', 'top'], chat: ['settings', 'top'], tasks: ['settings', 'top'],
};

/** For a command without a line of its own: what its group says. */
const BY_GROUP: [string, [Kind, Home]][] = [
  [msg('Tools'), ['draw', 'tools']], [msg('View'), ['see', 'show']], [msg('Floor'), ['go', 'floors']], [msg('Layers'), ['see', 'layers']],
  [msg('Panel'), ['go', 'panel']], [msg('House'), ['house', 'house']], [msg('File'), ['file', 'file']], [msg('Edit'), ['selection', 'menu']],
  [msg('Selection'), ['selection', 'menu']], [msg('Settings'), ['settings', 'settings']], [msg('Help'), ['settings', 'settings']],
];

export interface Place { kind: Kind; home: string }
/** Where a command lives; `group` is the shown (translated) group. */
export function placeOf(c: { id: string; group: string }): Place {
  const where = whereIs(FIELDS.find((f) => fieldCommand(f) === c.id)?.section ?? c.id);
  if (where) return { kind: where === 'studies' ? 'study' : 'house', home: t(where === 'studies' || where === 'contents' ? HOMES[where] : HOMES[`settings-${where}`]) };
  const [kind, home] = PLACES[c.id] ?? PLACES[c.id.split(':')[0]!] ?? BY_GROUP.find(([g]) => t(g) === c.group)?.[1] ?? ['house', 'several'];
  return { kind, home: t(HOMES[home]) };
}

/** The commands by kind, in the table's order; a kind without any is left out. */
export function byKind<T extends { id: string; group: string }>(list: readonly T[]): { kind: Kind; name: string; more: string; home: string; items: T[] }[] {
  return (Object.keys(KINDS) as Kind[]).map((kind) => ({ kind, name: t(KINDS[kind].name), more: t(KINDS[kind].more), home: t(HOMES[KINDS[kind].where]),
    items: list.filter((c) => placeOf(c).kind === kind) })).filter((k) => k.items.length);
}
