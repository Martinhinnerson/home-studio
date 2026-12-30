// Roborock vacuums through Home Assistant's own integration (#955): the answers of its two reading services, asked by
// src/ha/response-poll.ts. Read 2026-12-29:
//   answers  https://github.com/home-assistant/core/blob/dev/homeassistant/components/roborock/vacuum.py
//            get_vacuum_current_position: {x, y}, or an error when the map has no robot on it
//            get_maps: {maps: [{flag, name, rooms: {room id: name}}]}. It does not say which map the robot is on, and a
//            room has a name but no outline, so rooms cannot be drawn
//   units    https://github.com/Python-roborock/python-roborock/blob/main/roborock/devices/traits/b01/q10/map.py
//            ("the common Roborock millimetre coordinate space"); y goes up on the map, as its picture is made by
//            https://github.com/PiotrMachowski/Python-package-vacuum-map-parser-base (ImageDimensions.to_img)
//   origin   .../components/roborock/strings.json: "x=25500,y=25500 is the dock position" (said of the go-to service)
// Q7 models give no position and Q10 ones no list of maps (ServiceNotSupported): that answer is then missing.
import { isNum, listOf, nameOf, pointOf } from './vacuum-map.ts';
import type { VacuumPlace } from './position-watch.ts';

export function roborockPlace(answer: unknown): VacuumPlace {
  const at = pointOf(answer);
  return at ? { at } : {};
}

export interface RoborockMap { flag: number; name?: string; rooms: { id: string; name: string }[] }
/** The robot's maps with the names of their rooms: for a list or a choice, not for drawing. */
export function roborockMaps(answer: unknown): RoborockMap[] {
  return listOf((answer as { maps?: unknown } | null)?.maps).flatMap((m: any) => {
    if (!m || !isNum(m.flag)) return [];
    const name = nameOf(m.name), rooms = m.rooms && typeof m.rooms === 'object' && !Array.isArray(m.rooms) ? Object.entries(m.rooms) : [];
    return [{ flag: m.flag, ...(name && { name }), rooms: rooms.flatMap(([id, n]) => { const text = nameOf(n); return text ? [{ id, name: text }] : []; }) }];
  });
}
