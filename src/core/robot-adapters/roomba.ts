// iRobot Roomba vacuums through Home Assistant's own integration (#955): the `position` attribute of the vacuum, on models
// that report where they are. Read 2026-12-29:
//   the text  https://github.com/home-assistant/core/blob/dev/homeassistant/components/roomba/vacuum.py
//             "(x, y, theta)", whole numbers; None while it has no place
//   what it is https://github.com/pschmitt/roombapy/blob/main/roombapy/rrtp.py (RobotPosition, pose_from_shadow):
//             "integer millimetres and degrees", "origin at the dock, x-axis along the direction the robot faces when docked"
// Not confirmed: which way theta turns. It is taken from +x towards +y, and only until the robot has moved.
import { isNum } from './vacuum-map.ts';
import type { VacuumPlace } from './position-watch.ts';

const NUMBER = '(-?\\d+(?:\\.\\d+)?)', TEXT = new RegExp(`^\\(${NUMBER}, ?${NUMBER}, ?${NUMBER}\\)$`);

export function roombaPlace(position: unknown): VacuumPlace {
  const n = typeof position === 'string' && position.length < 100 ? TEXT.exec(position)?.slice(1).map(Number) : undefined;
  return n?.every(isNum) ? { at: [n[0]!, n[1]!], heading: n[2]!, dock: [0, 0] } : {};
}
