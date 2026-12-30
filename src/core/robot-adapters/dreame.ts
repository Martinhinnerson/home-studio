// Dreame, Mova and Xiaomi vacuums through Tasshack's dreame-vacuum (#954): the attributes of its map camera. Read
// 2026-12-29 (v2.0.5), on its main branch:
//   names    https://github.com/Tasshack/dreame-vacuum/blob/master/custom_components/dreame_vacuum/dreame/types.py
//            (MapData.as_dict; Point {x, y, a}; Segment {x0, y0, x1, y1, name}; Line {x0..y1}; Area {x0..y3, angle})
//   on them  https://github.com/Tasshack/dreame-vacuum/blob/master/custom_components/dreame_vacuum/camera.py
//            (extra_state_attributes: only with the cloud connected, and with a map that is not empty)
//   turning  https://github.com/Tasshack/dreame-vacuum/blob/master/custom_components/dreame_vacuum/dreame/map.py
//            (the robot is drawn turned `a` degrees counter-clockwise on a picture whose y is the vacuum's y turned over,
//            so `a` goes from its +x towards its +y)
// The driven path is only in the picture, so the line is made from where it is heard. No unit is written in the source
// (its grid is about 50 a cell, so millimetres are likely: NOT confirmed): `track.map.scale` says it, never this file.
// A place where mopping is off (no_mopping_areas) is one it may still drive over, so it is no no-go zone.
import { nameOf, noGoAreas, placeOf, pointOf, roomBoxes, virtualWalls, type Attrs, type VacuumMap } from './vacuum-map.ts';

export function dreameMap(a: Attrs): VacuumMap | null {
  const position = placeOf(a.vacuum_position), dock = pointOf(a.charger_position);
  const areas = [...roomBoxes(a.rooms), ...noGoAreas(a.no_go_areas), ...virtualWalls(a.virtual_walls)];
  if (!position && !dock && !areas.length) return null;
  const id = typeof a.map_id === 'number' ? String(a.map_id) : undefined;
  return { ...(position && { position }), ...(dock && { dock }), route: [], areas, names: [nameOf(a.map_name), id].filter((n) => n !== undefined) };
}
