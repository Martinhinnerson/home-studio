// Keys the editor shows from values that stay English in the file and in code (lamp and device kinds,
// furniture types, categories): listed here so the language check knows about them.
import { msg, t } from './i18n.ts';

/** The type words of the house file as they are read (#706); the file and the ids keep its own word. A type that is not
 *  here reads as itself: capitalised, spaces for underscores, translated when that happens to be a word. */
const ITEM_WORDS: Record<string, string> = {
  sofa: msg('Sofa'), armchair: msg('Armchair'), rug: msg('Rug'), sideboard: msg('Sideboard'), bookcase: msg('Bookcase'), piano: msg('Piano'), plant: msg('Plant'),
  tv: msg('TV'), speaker: msg('Speaker'), table: msg('Table'), round_table: msg('Round table'), chair: msg('Chair'), desk: msg('Desk'), bed: msg('Bed'),
  wardrobe: msg('Wardrobe'), closet: msg('Closet'), kitchen: msg('Kitchen'), island: msg('Island'), fridge: msg('Fridge'), toilet: msg('Toilet'),
  washbasin: msg('Washbasin'), bathtub: msg('Bathtub'), shower: msg('Shower'), washer: msg('Washer'), box: msg('Box'), cylinder: msg('Cylinder'), radiator: msg('Radiator'),
  wood_stove: msg('Wood stove'), fireplace: msg('Fireplace'), tiled_stove: msg('Tiled stove'), sauna_heater: msg('Sauna heater'), sauna_bench: msg('Sauna bench'),
  water_heater: msg('Water heater'), wall_heat_pump: msg('Wall heat pump'), dryer: msg('Dryer'), dishwasher: msg('Dishwasher'), oven: msg('Oven'),
  parts: msg('Custom shape'), import: msg('Imported model'), lamp: msg('Lamp'), car: msg('Car'), tree: msg('Tree'), bush: msg('Bush'), hedge: msg('Hedge'),
  paving: msg('Paving'), pergola: msg('Pergola'), fence: msg('Fence'), water: msg('Pond'), flowerbed: msg('Flower bed'), planter: msg('Planter'), shed: msg('Garden shed'),
  parasol: msg('Parasol'), trampoline: msg('Trampoline'), mailbox: msg('Mailbox'), lamppost: msg('Lamp post'), stones: msg('Stones'),
  sport_boat: msg('Sport boat'), small_motorboat: msg('Small motorboat'), kitchen_unit: msg('Kitchen cabinet'),
};
/** What site.features can be: a bed there is a flower bed and a wall a garden wall. */
const FEATURE_WORDS: Record<string, string> = {
  lawn: msg('Lawn'), paving: msg('Paving'), deck: msg('Deck'), bed: msg('Flower bed'), water: msg('Pond'), terrace: msg('Terrace'), pool: msg('Pool'),
  path: msg('Path'), road: msg('Road'), driveway: msg('Driveway'), kerb: msg('Kerb'), edging: msg('Edging'), fence: msg('Fence'), hedge: msg('Hedge'),
  wall: msg('Garden wall'), rail: msg('Rail'), railing: msg('Railing'),
};
const word = (words: Record<string, string>, type: string): string => {
  if (Object.hasOwn(words, type)) return t(words[type]!);
  const s = type.replaceAll('_', ' ');
  return t(s.charAt(0).toUpperCase() + s.slice(1));
};
export const itemWord = (type: string): string => word(ITEM_WORDS, type);
export const featureWord = (type: string): string => word(FEATURE_WORDS, type);

export const DYNAMIC_WORDS = [
  msg('All'), msg('Library'), msg('Living'), msg('Dining'), msg('Office'), msg('Bedroom'), msg('Kitchen'), msg('Bathroom'), msg('Basics'), msg('Outdoors'), msg('Heating'),
  msg('Wood stove'), msg('Fireplace'), msg('Tiled stove'), msg('Sauna heater'), msg('Sauna bench'), msg('Water heater'), msg('Wall heat pump'), msg('Dryer'), msg('Dishwasher'), msg('Oven'), msg('Base cabinet, door'),
  msg('Sofa'), msg('Armchair'), msg('Rug'), msg('Sideboard'), msg('Bookcase'), msg('Piano'), msg('Plant'), msg('TV'), msg('Speaker'), msg('Table'),
  msg('Round table'), msg('Chair'), msg('Desk'), msg('Bed'), msg('Wardrobe'), msg('Closet'), msg('Island'), msg('Fridge'), msg('Toilet'),
  msg('Washbasin'), msg('Bathtub'), msg('Shower'), msg('Washer'), msg('Box'), msg('Cylinder'), msg('Radiator'),
  msg('ceiling'), msg('spots'), msg('pendant'), msg('chandelier'), msg('crystal'), msg('table'), msg('mushroom'), msg('ball'), msg('window'),
  msg('candles'), msg('lantern'), msg('bollard'), msg('string'), msg('spot'), msg('strip'), msg('screen'), msg('speaker'), msg('running'),
  msg('heat'), msg('fridge'), msg('meter'), msg('turntable'), msg('water'), msg('charger'), msg('car'), msg('lift'), msg('heatpump'), msg('mower'), msg('vacuum'),
  msg('slide'), msg('camera'), msg('access_point'), msg('router'), msg('coordinator'), msg('border_router'), msg('battery'), msg('inverter'),
  msg('grass'), msg('leaf'), msg('roof'), msg('paved'), msg('floor'), msg('wall'), msg('façade'), msg('outdoor'), msg('paint'),
  msg('the language changed: element ids made from names (windows, floors, doors) are renamed, so references by id may need updating'), msg('Lawn'), msg('Paving'), msg('Deck'), msg('Bed'), msg('Pool'), msg('Terrace'), msg('Gravel'), msg('Path'), msg('Road'), msg('Drive'), msg('Kerb'), msg('Edging'), msg('Fence'), msg('Hedge'), msg('Wall'), msg('Rail'), msg('N'), msg('NE'), msg('E'), msg('SE'), msg('S'), msg('SW'), msg('W'), msg('NW'),
  // what its tags over batteries and printers say (viewer/tech.ts)
  msg('charging'), msg('discharging'), msg('on battery'), msg('{time} left'),
  // its energy layer (viewer/energy-flow.ts, core.ts)
  msg('Made by the solar panels'), msg('Sold to the grid'), msg('Bought from the grid'), msg('The grid'), msg('Battery'), msg('Into the battery'), msg('From the battery'), msg('Battery at rest'), msg('Used in the home'), msg('Not measured on its own'), msg('at most {power}'), msg('Price now'), msg('cheap now'), msg('normal price now'), msg('dear now'), msg('Cheapest {hours}'), msg('The price for the coming {n} hours'),
  msg('Solar panels'), msg('Fuse box'), msg('From the grid'), msg('Other'), msg('Today'), msg('Grid'), msg('today'),
  // the viewer's weather chip in Render
  msg('Sunny'), msg('Clear'), msg('Partly cloudy'), msg('Cloudy'), msg('Fog'), msg('Rain'), msg('Pouring'), msg('Snow'), msg('Sleet'), msg('Hail'), msg('Thunder'),
  msg('Thunder and rain'), msg('Windy'), msg('Exceptional weather'),
  msg('While drawing'), msg('Drawing tools'), msg('Move the camera'), msg('Help'), msg('m along'),
  msg('Low'), msg('Medium'), msg('High'),
  msg('flat'), msg('shed'), msg('gable'), msg('hip'), msg('gambrel'), msg('half-hip'), msg('north'), msg('south'), msg('east'), msg('west'),
];
