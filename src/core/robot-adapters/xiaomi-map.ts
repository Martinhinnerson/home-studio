// Xiaomi, Roborock, Viomi, Roidmi and Dreame vacuums through the Xiaomi Cloud Map Extractor (#954): the attributes of its
// camera. The user chooses which ones it has, so any may be missing. Read 2026-12-29, on its master branch (v2):
//   names    https://github.com/PiotrMachowski/Home-Assistant-custom-components-Xiaomi-Cloud-Map-Extractor/blob/master/README.md
//            ("Attributes configuration")
//   shapes   .../blob/master/custom_components/xiaomi_cloud_map_extractor/common/map_data.py
//            (Point {x, y, a}; Path {path: [[Point]]}; Room {x0, y0, x1, y1, name}; Wall {x0..y1}; Area {x0..y3}), the same
//            in the library of its v3: https://github.com/PiotrMachowski/Python-package-vacuum-map-parser-base
//   turning  .../blob/master/custom_components/xiaomi_cloud_map_extractor/common/image_handler.py
//            (`a` in degrees from the vacuum's +x towards its +y)
// Units differ by vendor (its own Viomi reader multiplies by 20 where the Xiaomi one divides by 50), so `track.map.scale`
// says it, never this file. goto_path is not used: whether it is driven or planned is not written (NOT confirmed).
import { nameOf, newest, noGoAreas, pathRuns, placeOf, pointOf, roomBoxes, virtualWalls, type Attrs, type VacuumMap } from './vacuum-map.ts';
import type { P2 } from '../spec.ts';

const runs = (v: unknown): P2[][] => newest(pathRuns(v)).map((l) => l.flatMap((p) => { const q = pointOf(p); return q ? [q] : []; })).filter((l) => l.length > 1);

export function xiaomiMap(a: Attrs): VacuumMap | null {
  const position = placeOf(a.vacuum_position), dock = pointOf(a.charger), path = runs(a.path);
  const areas = [...roomBoxes(a.rooms), ...noGoAreas(a.no_go_areas), ...virtualWalls(a.walls)];
  if (!position && !dock && !path.length && !areas.length) return null;
  const name = nameOf(a.map_name);
  return { ...(position && { position }), ...(dock && { dock }), ...(path.length && { path }), route: runs(a.goto_predicted_path), areas, names: name ? [name] : [] };
}
