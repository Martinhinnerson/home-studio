// Plain words for what is selected: a friendly name, where it is in the house, and an icon. The
// inspector's header and the context bar use them; the file path stays under Advanced.

import type { Editor, Selection } from './editor.ts';
import { isTerrainPath } from './terrain-edit.ts';
import { wallLine } from './edits.ts';

export interface Described { icon: string; title: string; where: string }

const KIND_NAMES: Record<string, string> = { window: 'Window', door: 'Door', open: 'Opening' };

function floorName(ed: Editor, s: Selection): string {
  const fi = s.path[0] === 'floors' ? Number(s.path[1]) : -1;
  const f = ed.raw?.floors?.[fi];
  return f ? String(f.name ?? f.id ?? 'Floor ' + (fi + 1)) : s.path[0] === 'site' ? 'Site' : '';
}

/** The side of the floor an outer wall faces: its normal pointing away from the floor's middle. */
export function wallSide(ed: Editor, fi: number, wall: unknown): string {
  const l = wallLine(wall);
  const walls: unknown[] = ed.raw?.floors?.[fi]?.walls ?? [];
  if (!l) return '';
  const pts = walls.flatMap(w => wallLine(w) ?? []);
  if (!pts.length) return '';
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const [[x0, y0], [x1, y1]] = l, L = Math.hypot(x1 - x0, y1 - y0) || 1;
  let nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
  if (((x0 + x1) / 2 - cx) * nx + ((y0 + y1) / 2 - cy) * ny < 0) { nx = -nx; ny = -ny; }
  return Math.abs(nx) > Math.abs(ny) ? (nx > 0 ? 'east' : 'west') : (ny > 0 ? 'north' : 'south');
}

export function wallTitle(wall: any): string {
  return Array.isArray(wall) ? 'Wall' : wall?.outer ? 'Outer wall' : 'Inner wall';
}

export function openingTitle(op: any): string {
  return String(op?.door?.name || KIND_NAMES[op?.type] || (op?.type ? String(op.type) : 'Window'));
}

/** What the selection is, in the house's words. */
export function describe(ed: Editor, s: Selection): Described {
  const doc = ed.doc;
  const value: any = doc?.get(s.path);
  const floor = floorName(ed, s);
  const fi = s.path[0] === 'floors' ? Number(s.path[1]) : -1;
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  if (s.kind === 'wall') {
    const outer = !Array.isArray(value) && value?.outer;
    return { icon: 'wall', title: wallTitle(value), where: join(floor, outer ? wallSide(ed, fi, value) + ' side' : '') };
  }
  if (s.kind === 'opening') {
    const wallPath = s.path.slice(0, -2);
    const wall: any = doc?.get(wallPath);
    const side = wall?.outer ? wallSide(ed, fi, wall) + ' side' : '';
    return { icon: value?.type === 'door' ? 'door' : 'door', title: openingTitle(value), where: join('in ' + wallTitle(wall).toLowerCase(), floor, side) };
  }
  if (s.kind === 'room') {
    const key = String(value?.key ?? '');
    return { icon: 'room', title: String(value?.name || key.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase()) || 'Room'), where: join('Room', floor) };
  }
  if (s.kind === 'item' && s.path[0] === 'site' && s.path[1] === 'features') {
    const type = String(value?.type ?? 'feature');
    const area = ['lawn', 'paving', 'deck', 'bed', 'water', 'terrace', 'pool'].includes(type);
    return { icon: area ? 'lawn' : ['fence', 'hedge', 'wall', 'rail'].includes(type) ? 'fence' : 'road', title: String(value?.name || type.charAt(0).toUpperCase() + type.slice(1)), where: join('Site', type) };
  }
  if (isTerrainPath(s.path)) {           // a spot height, contour line or pad (#154)
    const point = s.path[2] === 'points', h = Number(value?.h ?? 0);
    const what = point ? 'Spot height' : value?.flat ? 'Pad' : 'Contour line';
    return { icon: 'terrain', title: String(value?.name || what), where: join('Site', what.toLowerCase(), `${h > 0 ? '+' : ''}${fmt(h)} m`) };
  }
  if (s.path[0] === 'floors') {
    const list = String(s.path[2]);
    const titles: Record<string, string> = { lamps: 'Lamp', devices: 'Device', motion: 'Motion sensor', leaks: 'Leak sensor', power: 'Power sensor' };
    if (titles[list]) return { icon: 'layers', title: String(value?.name || value?.label || value?.entity || value?.sensor || titles[list]), where: join(titles[list], floor) };
  }
  if (s.kind === 'item') {
    const type = String(value?.type ?? 'item').replaceAll('_', ' ');
    const typeName = type.charAt(0).toUpperCase() + type.slice(1);
    const name = String(value?.name ?? '');
    return { icon: 'sofa', title: name || typeName, where: join(name && name !== typeName ? typeName : '', floor) };
  }
  if (s.kind === 'stair') return { icon: 'stairs', title: 'Stairs', where: floor };
  if (s.kind === 'roof') return { icon: 'house', title: s.path[3] === 'windows' ? 'Roof window' : 'Roof', where: 'Site' };
  return { icon: 'layers', title: s.label, where: floor };
}

/** Numbers as people write them: two decimals unless the value has more ("0.30", "1.125"). */
export function fmt(n: number): string {
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-9 ? n.toFixed(2) : String(n);
}

/** A typed number: a comma or a point, spaces and a trailing unit are fine ("2,5", "0.3 m"). */
export function parseNum(text: string): number | null {
  const t = text.trim().replace(/\s*(m|cm|°)$/i, '').replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  return Number(t);
}
