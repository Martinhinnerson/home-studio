import { showArea, showLength } from '../core/display-units.ts';
import type { Rect, Room } from '../core/spec.ts';
import { roomGeometry, RoomGeometryError } from '../geom/room-geometry.ts';
import { t } from './i18n.ts';

// Read the current draft directly. A delayed or failed build may describe an older room.
export function roomSummary(room: Partial<Room> | null) {
  const key = String(room?.key ?? '');
  const fallback = key.replaceAll('_', ' ');
  const name = String(room?.name || (fallback.charAt(0).toUpperCase() + fallback.slice(1)) || t('Unnamed room'));
  const haArea = room?.area || null;
  try {
    const rects = room?.points ? undefined : room?.rects?.map(([x,y,u,v]): Rect =>
      [Math.min(x,u), Math.min(y,v), Math.max(x,u), Math.max(y,v)]);
    const { area, perimeter } = roomGeometry({ rects, points: room?.points });
    const measured = area < 0.01 ? '< 0.01 m²' : showArea(area);
    return { key, name, haArea, measured, perimeter: perimeter < 0.01 ? '< 0.01 m' : showLength(perimeter), error: null };
  } catch (e) {
    const error = e instanceof RoomGeometryError ? e.message : t('Invalid room coordinates');
    return { key, name, haArea, measured: t('Check shape'), perimeter: t('Check shape'), error };
  }
}
