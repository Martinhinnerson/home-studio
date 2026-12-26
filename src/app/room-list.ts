import { showArea, showLength } from '../core/display-units.ts';
import type { Floor, Rect, Room } from '../core/spec.ts';
import { roomInside } from '../geom/room-inside.ts';
import { roomGeometry, RoomGeometryError } from '../geom/room-geometry.ts';
import { t } from './i18n.ts';

// Read the current draft directly. A delayed or failed build may describe an older room.
/** With the room's floor: the area and boundary length are inside the walls (#712), less voids and hatches (#475), as
 *  on the plan's labels, and "opened" says what it was before those. Without a floor: the outline's. `built` is the room as the house has it, whose edge follows a curved
 *  wall (#626); without it (a draft that does not load) the file's own shape counts. */
export function roomSummary(room: Partial<Room> | null, floor?: Pick<Floor, 'wells'>, built?: Pick<Room, 'rects' | 'points'>) {
  const key = String(room?.key ?? '');
  const fallback = key.replaceAll('_', ' ');
  const name = String(room?.name || (fallback.charAt(0).toUpperCase() + fallback.slice(1)) || t('Unnamed room'));
  const haArea = room?.area || null;
  try {
    const shape = built ?? room;
    const rects = shape?.points ? undefined : shape?.rects?.map(([x,y,u,v]): Rect =>
      [Math.min(x,u), Math.min(y,v), Math.max(x,u), Math.max(y,v)]);
    let { area, perimeter } = roomGeometry({ rects, points: shape?.points });
    let open = 0;
    if (floor && shape) ({ area, perimeter, open } = roomInside(floor as Floor, { rects, points: shape.points }));
    const square = (a: number) => (a < 0.01 ? '< 0.01 m²' : showArea(a));
    const measured = square(area - open);
    const opened = open > 0.005 ? t('{area} inside the walls, less {open} open (voids and hatches)', { area: square(area), open: square(open) }) : '';
    return { key, name, haArea, measured, ...(opened ? { opened } : {}), perimeter: perimeter < 0.01 ? '< 0.01 m' : showLength(perimeter), error: null };
  } catch (e) {
    const error = e instanceof RoomGeometryError ? e.message : t('Invalid room coordinates');
    return { key, name, haArea, measured: t('Check shape'), perimeter: t('Check shape'), error };
  }
}
