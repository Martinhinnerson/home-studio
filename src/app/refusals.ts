// Refusals as people read them (#484). The commands say precisely what and where ("segment 1 [12, 0]-[14, 0]
// is a duplicate of main.walls[5]"), which is what the CLI and agents need; the editor shows plain words. One
// mapping, applied where text meets a person: the toast, the note and error tags beside the pointer, and the
// message beside a field. `ed.refusal` and the dry runs keep the precise text. What is not listed shows as it is.
import { msg, t } from './i18n.ts';

const PLAIN: [RegExp, string][] = [
  // walls
  [/is a duplicate of (segment \d|\S+\.walls\[)|already has a wall there|would lie on/, msg('A wall is already there')],
  [/has zero length|would have zero length/, msg('A wall would have no length there')],
  [/would move past the (far )?end of/, msg('The wall cannot move past the end of a wall joined to it')],
  // doors and windows
  [/^overlaps the (window|door|opening)\b/, msg('There is already a door or window there')],
  [/this would strand /, msg('A door or window would no longer fit in its wall')],
  [/^the [\d.]+ m (window|door|opening) ends |: does not fit in the wall/, msg('The door or window does not fit in the wall there')],
  [/is across the cut at/, msg('A door or window is in the way of the cut. Move it first, or cut elsewhere.')],
  [/outline crosses itself/, msg('The outline crosses itself')],
  // rooms
  [/^room edges intersect|^overlapping room edges/, msg('The outline crosses itself')],
  [/room outline needs three points/, msg('A room needs at least three corners')],
  [/^rect \d+ is too small/, msg('That is too small for a room')],
  [/^no room at .*inside a solid block/, msg('That is inside a solid block')],
  [/^no room at |^the walls round \[.*\] leak/, msg('The walls here do not close: no room to fill')],
  [/^room '.*' already exists/, msg('There is already a room with that name')],
  // stairs
  [/no room for (a flight|the flight)|leaves less than .* for the flights/, msg('The stair is too short for its landing or turn')],
  [/flights .* do not fit across its rect/, msg('The stair is too narrow for two flights of that width')],
  [/^there is no floor above /, msg('There is no floor above this one')],
  [/at or above floor /, msg('The stair starts above the floor it should climb to')],
  // voids and hatches
  [/the rect must be more than 5 cm each way/, msg('The opening must be more than 5 cm each way')],
  [/each edge of the outline must run along x or y|edge along x or y/, msg('Every edge of the opening must be straight across or straight up')],
  [/^there is a void .* already/, msg('There is already a floor opening with that name')],
  // roofs
  [/has no outer walls for the roof to rest on/, msg('There are no outer walls for the roof to rest on. Draw them first.')],
  [/\.windows\[\d+\]: the window .* does not fit/, msg('The roof window does not fit on the roof there')],
  [/\.dormers\[\d+\]: the dormer (.* does not fit|reaches )/, msg('The dormer does not fit on the roof there')],
  [/: it cannot run into it/, msg('The roof is too high to run into the other one')],
  // anything that went away under the person's hands
  [/^there is no (wall|opening|room|stair|void|roof|dormer)\b/, msg('That is no longer in the house')],
];

export function plainRefusal(message: string): string {
  const hit = PLAIN.find(([re]) => re.test(message));
  return hit ? t(hit[1]) : message;
}
