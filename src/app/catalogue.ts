import { LIB } from '../geom/furniture.ts';
import { BOATS } from '../geom/boats.ts';
import { HEATING_SIZES, HEAT_PUMP_Z } from '../geom/heating.ts';
import { uids } from '../core/normalize.ts';
import type { P2, P3 } from '../core/spec.ts';
import type { HouseDocument } from '../core/index.ts';
import { r3 } from './snap.ts';
import { gardenThing } from './garden-things.ts';
import { applyCommands, type EditCommand } from './commands.ts';

// Nominal placement envelopes for built-ins without a fixed kit size.
const builtIn: Record<string, P3> = {
  box: [1, .5, .8], cylinder: [.6, .6, .8], plant: [.384, .384, .736],
  kitchen: [2.4, .62, 2.2], closet: [2.4, .6, 2.4], island: [1.8, .9, .91], shower: [.9, .9, 2],
  round_table: [1.1, 1.1, .74], rug: [2, 1.4, .012], piano: [1.4, .4, .95],
  tv: [1.2, .06, .675], speaker: [.12, .12, .18], radiator: [1, .1, .6],
  bookcase: [.9, .35, 2],
  sport_boat: BOATS.sport_boat.size, small_motorboat: BOATS.small_motorboat.size,
  ...HEATING_SIZES,
};
const groups = {
  Living: ['sofa', 'armchair', 'rug', 'sideboard', 'bookcase', 'piano', 'plant', 'tv', 'speaker'],
  Dining: ['table', 'round_table', 'chair'],
  Office: ['desk'],
  Bedroom: ['bed', 'wardrobe', 'closet'],
  Kitchen: ['kitchen', 'island', 'fridge', 'oven', 'dishwasher'],
  Bathroom: ['toilet', 'washbasin', 'bathtub', 'shower', 'washer', 'dryer', 'sauna_heater', 'sauna_bench'],
  Heating: ['wood_stove', 'fireplace', 'tiled_stove', 'radiator', 'water_heater', 'wall_heat_pump'],
  Basics: ['box', 'cylinder'],
  Outdoors: ['sport_boat', 'small_motorboat'],
};

/** What a parametric type gets written with when placed, so its options show (and edit) in Properties. */
export const PLACE_DEFAULTS: Record<string, Record<string, unknown>> = {
  kitchen: { size: [2.4, 0.62, 2.2], units: 4, handle: 'bar', sink: true, hob: true, upper: true },
  closet: { size: [2.4, 0.6, 2.4], doors: 3, door_style: 'sliding' },
  sport_boat: { size: BOATS.sport_boat.size }, small_motorboat: { size: BOATS.small_motorboat.size },
  wood_stove: { size: HEATING_SIZES.wood_stove, flue: 'ceiling', base: 'legs' }, fireplace: { size: HEATING_SIZES.fireplace, flue: 'ceiling', front: 'open' },
  tiled_stove: { size: HEATING_SIZES.tiled_stove, flue: 'ceiling', shape: 'round' }, sauna_heater: { size: HEATING_SIZES.sauna_heater },
  sauna_bench: { size: HEATING_SIZES.sauna_bench, levels: 2 }, water_heater: { size: HEATING_SIZES.water_heater, kind: 'heat' },
  wall_heat_pump: { size: HEATING_SIZES.wall_heat_pump, z: HEAT_PUMP_Z, kind: 'heat' },
  dryer: { size: [0.6, 0.6, 0.85] }, dishwasher: { size: HEATING_SIZES.dishwasher }, oven: { size: HEATING_SIZES.oven },
};

/** The options of the parametric types shown in Properties, as [key, label, kind, unit or choices]. */
export type TypeOption = [key: string, label: string, kind: 'num' | 'seg' | 'bool' | 'list' | 'material', extra?: string | [string, string][]];
const BOAT_OPTIONS: TypeOption[] = [['stripe', t('Stripe'), 'material'], ['fabric', t('Cushions'), 'material']];
const FLUE: TypeOption = ['flue', t('Flue pipe'), 'seg', [['ceiling', t('To ceiling')], ['wall', t('Through wall')], ['none', t('None')]]];
export const TYPE_OPTIONS: Record<string, TypeOption[]> = {
  sport_boat: BOAT_OPTIONS, small_motorboat: BOAT_OPTIONS,
  wood_stove: [FLUE, ['base', t('Stands on'), 'seg', [['legs', t('Legs')], ['pedestal', t('Pedestal')]]]],
  fireplace: [['flue', t('Chimney breast'), 'seg', [['ceiling', t('To ceiling')], ['none', t('None')]]], ['front', t('Front'), 'seg', [['open', t('Open fire')], ['insert', t('Glass door')]]]],
  tiled_stove: [FLUE, ['shape', t('Shape'), 'seg', [['round', t('Round')], ['square', t('Square')]]]],
  sauna_bench: [['levels', t('Levels'), 'num', t('levels')]],
  kitchen: [
    ['units', t('Base units'), 'num', t('units')], ['handle', t('Handles'), 'seg', [['bar', t('Bar')], ['none', t('None')]]],
    ['sink', t('Sink'), 'bool'], ['hob', t('Hob'), 'bool'], ['upper', t('Wall units'), 'bool'],
    ['worktop', t('Worktop|material'), 'material'], ['counter', t('Worktop height'), 'num', 'm'], ['plinth', t('Plinth'), 'num', 'm'],
  ],
  island: [
    ['units', t('Base units'), 'num', t('units')],
    ['worktop', t('Worktop|material'), 'material'], ['counter', t('Worktop height'), 'num', 'm'], ['plinth', t('Plinth'), 'num', 'm'],
  ],
  closet: [
    ['doors', t('Doors'), 'num', t('doors')], ['door_style', t('Door style'), 'seg', [['sliding', t('Sliding')], ['hinged', t('Hinged')]]],
    ['sensor_doors', t('Sensor doors'), 'list', t('e.g. 2, 3')],   // 1-based from the left; the item's entity opens them
  ],
};

export const CATALOGUE = Object.entries(groups).flatMap(([category, types]) => types.map(type => ({
  type, category, name: type === 'tv' ? 'TV' : type[0].toUpperCase() + type.slice(1).replaceAll('_', ' '),
  size: LIB[type]?.[1] ?? builtIn[type], kit: !!LIB[type] && !(typeof LIB[type]![0] === 'string' && (LIB[type]![0] as string).startsWith('lib:')),
})));

/** Other words a thing is looked for by, in English and Swedish. */
const ALSO: Record<string, string> = {
  sport_boat: 'motorboat speedboat bowrider runabout water båt motorbåt sportbåt vatten',
  small_motorboat: 'motorboat dinghy outboard water båt motorbåt aktersnurra snurra utombordsmotor jolle vatten',
  wood_stove: 'stove log burner fire heating kamin braskamin vedkamin täljstenskamin eldstad',
  fireplace: 'fire hearth insert heating öppen spis eldstad kassett insats braskassett kamin',
  tiled_stove: 'stove heating kakelugn ugn eldstad',
  sauna_heater: 'sauna stove stones bastu bastuaggregat bastuugn',
  sauna_bench: 'sauna bench bastu bastulave lave',
  water_heater: 'boiler hot water tank varmvattenberedare beredare vvb',
  wall_heat_pump: 'heat pump air conditioner ac luftvärmepump värmepump luftkonditionering',
  dishwasher: 'diskmaskin vitvara', oven: 'ugn inbyggnadsugn högskåp vitvara', dryer: 'tumble dryer torktumlare vitvara',
  radiator: 'element värme',
};

export function searchCatalogue(query: string) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return CATALOGUE.filter(({ type, category, size, name }) =>
    // the name is found in either language (#574)
    words.every(word => (type + ' ' + (ALSO[type] ?? '') + ' ' + category.toLowerCase() + ' ' + size.join(' ') + ` ${name} ${SV[name] ?? ''}`.toLowerCase() + (lang === 'en' ? '' : ` ${t(name)} ${t(category)}`.toLowerCase())).includes(word)));
}

export function footprint(at: P2, [w,d]: P3, rot: number): P2[] {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-w,-d],[w,-d],[w,d],[-w,d]].map(([x,y]) =>
    [at[0] + (x*c-y*s)/2, at[1] + (x*s+y*c)/2]);
}

/** What a card's key places: a piece of CATALOGUE, or a garden thing (garden-things.ts). */
export const placeable = (type: string) => CATALOGUE.find(item => item.type === type) ?? gardenThing(type);

/** Place furniture from the Furniture tab: one `item.add` through the command layer (so one undo step). The
 *  id and name are numbered here (sofa-1, "Sofa 1"); `extra` is a library or house model (`model`, `size`).
 *  A garden thing (#853) stands at the whole plot only. */
export function insertFurniture(doc: HouseDocument, target: number | 'site', type: string, at: P2, rot: number, z: number, extra?: Record<string, unknown>, name?: string) {
  const raw = doc.raw(), floor = target === 'site' ? null : raw.floors[target];
  const entry = placeable(type), garden = gardenThing(type);
  if (garden && target !== 'site') throw new Error(t('Trees and garden things are placed at Whole plot.'));
  if (!entry || (target !== 'site' && !floor) || ![...at,rot,z].every(Number.isFinite)) throw new Error('Invalid furniture placement');
  const existing = new Set(uids(raw).values());
  const names = new Set(((target === 'site' ? raw.site?.outdoor : floor?.furniture) ?? []).map((item: any) => item.name));
  const called = name ?? entry.name, builds = garden?.builds ?? type;
  let n = 1;
  // one type, several names (the tree kinds): the id and the name are then numbered each on its own
  if (!garden) while (existing.has(builds + '-' + n) || names.has(called + ' ' + n)) n++;
  let i = n;
  if (garden) { while (existing.has(builds + '-' + i)) i++; while (names.has(called + ' ' + n)) n++; }
  const id = builds + '-' + i;
  const added = applyCommands(doc, [{ op: 'item.add', ...(target === 'site' ? { site: true } : { floor: String(floor.id) }), type: builds, id, name: called + ' ' + n, at: at.map(r3) as [number, number], rot, z: r3(z), ...(garden ? garden.extra : PLACE_DEFAULTS[type]), ...(z ? { z: r3(z) } : {}), ...extra } as EditCommand]);
  return String(added[0].id);
}

// The open model library (library/models/index.json): measured models placed as {type: box, model: lib:<id>, size}.
import modelIndex from '../../library/models/index.json';
import { lang, t } from './i18n.ts';
import { modelWords } from './model-names.ts';
import { words as SV } from './lang/sv.ts';
export interface LibraryModel { id: string; name: string; category: string; size: P3; model: string }
export const LIBRARY_MODELS: LibraryModel[] = modelIndex.models.map(({ id, name, category, size, model }) => ({ id, name, category, size: size as P3, model }));

export function searchLibraryModels(query: string): LibraryModel[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return LIBRARY_MODELS.filter(m => words.every(w => `${m.id} ${m.name} ${m.category} library ${m.size.join(' ')} ${modelWords(m.model)}`.toLowerCase().includes(w)));
}

export function libraryPlacement(m: LibraryModel): { type: string; extra: Record<string, unknown> } {
  return { type: 'box', extra: { model: m.model, size: m.size } };
}
