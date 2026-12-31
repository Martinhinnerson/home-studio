// A kitchen planner's project opened with no house open (#1031): the room it was drawn in becomes an unsaved new house
// with the kitchen in it (src/io/kitchen-room.ts), and a dialog says what came in, as for a Live Home 3D project. Loaded
// with import() by main.ts, so the planner's reader stays out of the first download.
import { readPlannerProject } from '../io/kitchen-planner.ts';
import { KITCHEN_ROOM_TEXT, kitchenHouse, type KitchenHouse, type RoomLine } from '../io/kitchen-room.ts';
import { msg, t, tn } from './i18n.ts';
import { importReport } from './import-report.ts';
import { materialName, pieceName } from './tool-kitchen.ts';

/** The report's own texts, for the language check (test/app-i18n.test.ts); test/kitchen-room.test.ts keeps the list whole. */
export const KITCHEN_ROOM_WORDS = [
  msg('{n} wall'), msg('{n} walls'), msg('{n} door'), msg('{n} doors'), msg('{n} window'), msg('{n} windows'), msg('{n} room'), msg('{n} rooms'),
  msg('{n} kitchen piece'), msg('{n} kitchen pieces'), msg('Every door is a plain door on hinges. Change sliding and double doors by hand.'),
  msg('{n} door or window was made smaller to fit its wall.'), msg('{n} doors or windows were made smaller to fit their walls.'),
  msg('{n} room had no name and got a number.'), msg('{n} rooms had no name and got numbers.'), msg('The walls close in no room: draw the room by hand.'),
  msg('{n} door, window or passage that has no place in a wall'), msg('{n} doors, windows or passages that have no place in a wall'),
  msg('{n} door or window on top of another'), msg('{n} doors or windows on top of others'),
  msg('{n} room with an outline that cannot be used'), msg('{n} rooms with outlines that cannot be used'),
];

/** The new house from the picked or dropped file; null when the project has no walls to make one of. */
export async function readKitchenHouse(file: File): Promise<KitchenHouse | null> {
  const k = readPlannerProject(await file.text());
  if (!k.walls.length) return null;
  let fridges = 0;
  return kitchenHouse(k, { name: file.name.replace(/\.(bmproj|json)$/i, ''), words: { house: t('House'), ground: t('Ground floor'), room: t('Room {n}') },
    names: (u) => pieceName(u, u.unit === 'tall_fridge' ? fridges++ : 0), materialName });
}

const say = (l: RoomLine) => { const [one, many] = KITCHEN_ROOM_TEXT[l.key]; return tn(l.n, one, many); };

/** What became of the project. What the kitchen's reader left out is said in its own words, as when it goes into a house. */
export function kitchenHouseReport(made: KitchenHouse): void {
  const part = (p: RoomLine['part']) => made.report.filter((l) => l.part === p).map(say);
  importReport(t('{name} from the kitchen planner', { name: made.name }), part('in'), part('changed'), [...part('out'), ...made.left]);
}
