// The built-in materials' names in the editor's language, and the words they are found by (#717). The house file
// keeps the ids; a material the house itself names keeps its own name. `words` are looked for, never shown: other
// names people use, in English and Swedish. Colour words come from the material's colour.
import { LIBRARY } from '../geom/materials.ts';
import { msg, t } from './i18n.ts';
import { words as SV } from '#swedish';

const NAMES: Record<string, [name: string, words?: string]> = {
  wall: [msg('Wall|material'), 'paint väggfärg målad'], wall_cap: [msg('Wall cut|material')], ceiling: [msg('Ceiling|material'), 'tak takfärg'],
  trim: [msg('Trim|material'), 'skirting foder golvlist snickeri'], chimney: [msg('Chimney|material')], frame: [msg('Window frame|material'), 'fönster'],
  glass: [msg('Glass|material')], door: [msg('Outer door|material'), 'dörr'], door_inner: [msg('Inner door|material'), 'dörr'],
  frosted_glass: [msg('Frosted glass|material'), 'frostat glas matt glas obscure'],
  door_glass: [msg('Door glass|material')], car_glass: [msg('Car glass|material')], door_dark: [msg('Door dark|material')],
  brick: [msg('Brick|material'), 'tegelsten fasad'], render: [msg('Render|material'), 'stucco putsad fasad'],
  panel_white: [msg('Panel white|material'), 'fasad pärlspont'], boards_black: [msg('Boards black|material'), 'wood trä fasad brädor'],
  boards: [msg('Boards|material'), 'wood trä fasad brädor'], plinth: [msg('Plinth|material'), 'grund betong'],
  roof_tiles: [msg('Roof tiles|material'), 'tegel taktegel tak'], roof_metal: [msg('Roof metal|material'), 'tak takplåt'], roof_seam: [msg('Standing seam|material'), 'tak bandtäckt takplåt'], solar_panel: [msg('Solar panel|material'), 'solceller solpanel tak'],
  garage_panel: [msg('Garage panel|material')],
  wood_floor: [msg('Wood floor|material'), 'planks parkett plankgolv brädgolv'], herringbone: [msg('Herringbone|material'), 'parquet parkett trägolv'],
  floor_tiles: [msg('Floor tiles|material'), 'golvplattor kakel'], stone_tiles: [msg('Stone tiles|material'), 'stengolv klinker skiffer kalksten'],
  wall_tiles: [msg('Wall tiles|material'), 'väggplattor'], concrete: [msg('Concrete|material'), 'cement'], carpet: [msg('Carpet|material'), 'matta textilgolv'],
  ground: [msg('Ground|material')], grass: [msg('Grass|material'), 'äng'], lawn: [msg('Lawn|material'), 'gräs'], slabs: [msg('Slabs|material'), 'trädgårdsplattor stenplattor sten'],
  pavers: [msg('Pavers|material'), 'gatsten plattor'], gravel: [msg('Gravel|material'), 'singel sten'], asphalt: [msg('Asphalt|material')],
  decking: [msg('Decking|material'), 'altan trädäck'], decking_grey: [msg('Decking grey|material'), 'altan trädäck'], timber: [msg('Timber|material'), 'virke'],
  fence: [msg('Fence|material'), 'plank'], lattice: [msg('Lattice|material'), 'trellis'], leaves: [msg('Leaves|material'), 'blad'], leaves_light: [msg('Leaves light|material'), 'blad'],
  hedge: [msg('Hedge|material')], shrub_dark: [msg('Shrub dark|material')], shrub_red: [msg('Shrub red|material')], grass_tall: [msg('Ornamental grass|material')],
  trunk: [msg('Trunk|material')], conifer: [msg('Conifer|material'), 'gran tall'], pine_needles: [msg('Pine needles|material'), 'tall tallbarr'], pine_bark: [msg('Pine bark|material'), 'tall'], pine_bark_grey: [msg('Pine bark grey|material'), 'tall'], birch_bark: [msg('Birch bark|material')], soil: [msg('Soil|material'), 'mull rabatt'],
  bark_mulch: [msg('Bark mulch|material'), 'barkflis'], stone: [msg('Stone|material')], water: [msg('Water|material')], pond: [msg('Pond water|material')], pool_tile: [msg('Pool tile|material')],
  oak: [msg('Oak|material')], walnut: [msg('Walnut|material')], white: [msg('White|material')], black: [msg('Black|material')], grey: [msg('Grey|material'), 'gray'],
  steel: [msg('Steel|material'), 'rostfritt'], brass: [msg('Brass|material'), 'gold guld'], fabric: [msg('Fabric|material')], fabric_light: [msg('Fabric light|material')],
  fabric_warm: [msg('Fabric warm|material')], cushion: [msg('Cushion|material')], bedding: [msg('Bedding|material'), 'lakan'], rug: [msg('Rug|material')],
  cabinet: [msg('Kitchen fronts|material'), 'skåp kök'], worktop: [msg('Worktop|material'), 'countertop kök'], plant: [msg('Plant|material')], plant_light: [msg('Plant light|material')],
  pot: [msg('Pot|material'), 'terrakotta'], shade: [msg('Lamp shade|material')], screen: [msg('Screen|material')], porcelain: [msg('Porcelain|material')], room_glow: [msg('Room glow|material')],
};
const PAVERS_HERRINGBONE = msg('Pavers herringbone|material');

/** A built-in material's name in the editor's language; undefined for an id the builder does not have. */
export const builtInName = (id: string): string | undefined =>
  Object.hasOwn(NAMES, id) ? t(NAMES[id]![0]) : Object.hasOwn(LIBRARY, id) ? LIBRARY[id]![0] : undefined;

/** A pattern's name: the built-in material it belongs to. */
export const patternName = (id: string): string => builtInName(id) ?? (id === 'pavers_herringbone' ? t(PAVERS_HERRINGBONE) : id);

const COLOURS = {
  white: 'white vit vitt vita', black: 'black svart svarta', grey: 'grey gray grå grått gråa', beige: 'beige', brown: 'brown brun brunt bruna', red: 'red röd rött röda',
  orange: 'orange', yellow: 'yellow gul gult gula', green: 'green grön grönt gröna', blue: 'blue blå blått blåa', pink: 'pink purple rosa lila',
} as const;

/** What people call a #rrggbb colour, in English and Swedish. */
export function colourWords(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), c = hi - lo, l = (hi + lo) / 2;
  if (l < 0.1) return COLOURS.black;
  if (c < 0.1) return l > 0.87 ? COLOURS.white : l < 0.26 ? COLOURS.black : COLOURS.grey;
  const s = c / (1 - Math.abs(2 * l - 1));
  const h = 60 * (hi === r ? ((g - b) / c + 6) % 6 : hi === g ? (b - r) / c + 2 : (r - g) / c + 4);
  if (h < 14 || h >= 345) return l > 0.75 ? COLOURS.pink : COLOURS.red;
  if (h < 50) return l > 0.72 ? COLOURS.beige : h > 35 && s > 0.6 ? COLOURS.yellow : s > 0.7 && l > 0.4 ? COLOURS.orange : COLOURS.brown;
  return h < 70 ? COLOURS.yellow : h < 170 ? COLOURS.green : h < 260 ? COLOURS.blue : COLOURS.pink;
}

/** A built-in material's English and Swedish name. */
export const bothNames = (id: string): string[] => (Object.hasOwn(NAMES, id) ? [LIBRARY[id]?.[0], SV[NAMES[id]![0]]].filter((n): n is string => !!n) : []);

/** The words a material is found by besides its name and id: both languages' names, its kind and its colour. */
export function searchWords(id: string, color: string, kind?: string): string {
  return [...bothNames(id), NAMES[id]?.[1], kind && `${kind} ${SV[`${kind}|kind`] ?? ''}`, colourWords(color)].filter(Boolean).join(' ').toLowerCase();
}
