// Keys the editor shows from values that stay English in the file and in code (lamp and device kinds,
// furniture types, categories): listed here so the language check knows about them.
import { msg } from './i18n.ts';

export const DYNAMIC_WORDS = [
  msg('All'), msg('Library'), msg('Living'), msg('Dining'), msg('Office'), msg('Bedroom'), msg('Kitchen'), msg('Bathroom'), msg('Basics'),
  msg('Sofa'), msg('Armchair'), msg('Rug'), msg('Sideboard'), msg('Bookcase'), msg('Piano'), msg('Plant'), msg('TV'), msg('Speaker'), msg('Table'),
  msg('Round table'), msg('Chair'), msg('Desk'), msg('Bed'), msg('Wardrobe'), msg('Closet'), msg('Island'), msg('Fridge'), msg('Toilet'),
  msg('Washbasin'), msg('Bathtub'), msg('Shower'), msg('Washer'), msg('Box'), msg('Cylinder'), msg('Radiator'),
  msg('ceiling'), msg('spots'), msg('pendant'), msg('chandelier'), msg('crystal'), msg('table'), msg('mushroom'), msg('ball'), msg('window'),
  msg('candles'), msg('lantern'), msg('bollard'), msg('string'), msg('spot'), msg('strip'), msg('screen'), msg('speaker'), msg('running'),
  msg('heat'), msg('fridge'), msg('meter'), msg('turntable'), msg('water'), msg('charger'), msg('car'), msg('lift'), msg('heatpump'), msg('mower'),
  msg('slide'), msg('camera'), msg('access_point'), msg('router'), msg('coordinator'), msg('border_router'),
  msg('grass'), msg('leaf'), msg('roof'), msg('paved'), msg('floor'), msg('wall'), msg('façade'), msg('outdoor'), msg('paint'),
  msg('the language changed: element ids made from names (windows, floors, doors) are renamed, so references by id may need updating'), msg('Lawn'), msg('Paving'), msg('Deck'), msg('Bed'), msg('Pool'), msg('Terrace'), msg('Gravel'), msg('Path'), msg('Road'), msg('Drive'), msg('Kerb'), msg('Edging'), msg('Fence'), msg('Hedge'), msg('Wall'), msg('Rail'), msg('N'), msg('NE'), msg('E'), msg('SE'), msg('S'), msg('SW'), msg('W'), msg('NW'),
  // the viewer's weather chip in Render
  msg('Sunny'), msg('Clear'), msg('Partly cloudy'), msg('Cloudy'), msg('Fog'), msg('Rain'), msg('Pouring'), msg('Snow'), msg('Sleet'), msg('Hail'), msg('Thunder'),
  msg('Thunder and rain'), msg('Windy'), msg('Exceptional weather'),
  msg('While drawing'), msg('Drawing tools'), msg('Move the camera'), msg('Help'), msg('m along'),
  msg('Low'), msg('Medium'), msg('High'),
  msg('flat'), msg('shed'), msg('gable'), msg('hip'), msg('north'), msg('south'), msg('east'), msg('west'),
];
