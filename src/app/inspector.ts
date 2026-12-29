// Plain words for what is selected: a friendly name, where it is in the house, and an icon. The
// inspector's header and the context bar use them; the file path stays under Advanced.

import { showLength } from '../core/display-units.ts';
import { outerSide } from '../geom/outer-side.ts';
import { allPlants, houseNow, isPlantingPath, plantingTitle } from './planting-logic.ts';
import type { Editor, Selection } from './editor.ts';
import { roofPart } from '../core/roof-level.ts';
import { isTerrainPath } from './terrain-edit.ts';
import { isPointPath, typeName } from './electrical-view.ts';
import { wallLine } from './edits.ts';
import { t } from './i18n.ts';
import { featureWord, itemWord } from './words.ts';

export interface Described { icon: string; title: string; where: string }

const KIND_NAMES: Record<string, string> = { window: t('Window'), door: t('Door'), open: t('Opening') };

export function floorName(ed: Editor, s: Selection): string {
  const fi = s.path[0] === 'floors' ? Number(s.path[1]) : -1;
  const f = ed.raw?.floors?.[fi];
  return f ? String(f.name ?? f.id ?? t('Floor ') + (fi + 1)) : s.path[0] === 'site' ? t('Whole plot') : '';
}

/** The side of the floor an outer wall faces: its normal pointing away from the floor's middle. */
export function wallSide(ed: Editor, fi: number, wall: unknown): string {
  const l = wallLine(wall);
  const walls: unknown[] = ed.raw?.floors?.[fi]?.walls ?? [];
  if (!l) return '';
  const pts = walls.flatMap(w => wallLine(w) ?? []);
  if (!pts.length) return '';
  // an outer wall's side as the façade has it (geom/outer-side.ts), when the floor as built knows the wall
  const floor = houseNow(ed)?.floors[fi], i = walls.findIndex((w) => w === wall || JSON.stringify(w) === JSON.stringify(wall));
  const built = floor?.walls.find((w) => w.src === `${floor.id}.walls[${i}]`);
  if (floor && built?.outer) return ({ n: 'north', s: 'south', e: 'east', w: 'west' })[outerSide(floor, built)];
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const [[x0, y0], [x1, y1]] = l, L = Math.hypot(x1 - x0, y1 - y0) || 1;
  let nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
  if (((x0 + x1) / 2 - cx) * nx + ((y0 + y1) / 2 - cy) * ny < 0) { nx = -nx; ny = -ny; }
  return Math.abs(nx) > Math.abs(ny) ? (nx > 0 ? 'east' : 'west') : (ny > 0 ? 'north' : 'south');
}

/** "north side", for the line under a wall's or an opening's name. */
const sideWords = (side: string): string => ({ north: t('north side'), south: t('south side'), east: t('east side'), west: t('west side') })[side] ?? side;

export function wallTitle(wall: any): string {
  return Array.isArray(wall) ? t('Wall') : wall?.outer ? t('Outer wall') : t('Inner wall');
}

export function openingTitle(op: any): string {
  return String(op?.door?.name || KIND_NAMES[op?.type] || (op?.type ? String(op.type) : t('Window')));
}

/** What the selection is, in the house's words. */
export function describe(ed: Editor, s: Selection): Described {
  const doc = ed.doc;
  const value: any = doc?.get(s.path);
  const floor = floorName(ed, s);
  const fi = s.path[0] === 'floors' ? Number(s.path[1]) : -1;
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  if (isPointPath(s.path)) return { icon: 'layers', title: String(value?.name || typeName(String(value?.type))), where: join(value?.name ? typeName(String(value.type)) : String(value?.id ?? ''), floor) };
  if (s.kind === 'wall') {
    const outer = !Array.isArray(value) && value?.outer;
    return { icon: 'wall', title: wallTitle(value), where: join(floor, outer ? sideWords(wallSide(ed, fi, value)) : '') };
  }
  if (s.kind === 'opening') {
    const wallPath = s.path.slice(0, -2);
    const wall: any = doc?.get(wallPath);
    const side = wall?.outer ? sideWords(wallSide(ed, fi, wall)) : '';
    return { icon: value?.type === 'door' ? 'door' : 'door', title: openingTitle(value), where: join(t('in {wall}', { wall: wallTitle(wall).toLowerCase() }), floor, side) };
  }
  if (s.kind === 'room') {
    const key = String(value?.key ?? '');
    return { icon: 'room', title: String(value?.name || key.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase()) || t('Room')), where: join(t('Room'), floor) };
  }
  if (isPlantingPath(s.path)) {
    const house = houseNow(ed), p = house ? allPlants(house)[s.path[2] as number]?.planting : undefined;
    return { icon: 'plant', title: p ? plantingTitle(p) : t('Planting'), where: join(t('Whole plot'), t('Planting')) };
  }
  if (s.kind === 'item' && s.path[0] === 'site' && s.path[1] === 'features') {
    const type = String(value?.type ?? 'feature');
    const area = ['lawn', 'paving', 'deck', 'bed', 'water', 'terrace', 'pool'].includes(type);
    return { icon: area ? 'lawn' : ['fence', 'hedge', 'wall', 'rail'].includes(type) ? 'fence' : type === 'railing' ? 'railing' : 'road', title: String(value?.name || featureWord(type)), where: join(t('Whole plot'), featureWord(type)) };
  }
  if (isTerrainPath(s.path)) {           // a spot height, contour line or pad (#154)
    const point = s.path[2] === 'points', h = Number(value?.h ?? 0);
    const what = point ? t('Spot height') : value?.flat ? t('Pad') : t('Contour line');
    return { icon: 'terrain', title: String(value?.name || what), where: join(t('Whole plot'), what.toLowerCase(), `${h > 0 ? '+' : ''}${showLength(h, (m) => `${fmt(m)} m`)}`) };
  }
  if (s.path[0] === 'floors') {
    const list = String(s.path[2]);
    const titles: Record<string, string> = { lamps: t('Lamp'), devices: t('Device'), motion: t('Motion sensor'), leaks: t('Leak sensor'), power: t('Power sensor') };
    if (value?.kind === 'listening') titles.devices = t('Listening place');
    if (titles[list]) return { icon: 'layers', title: String(value?.name || value?.label || value?.entity || value?.sensor || titles[list]), where: join(titles[list], floor) };
  }
  if (s.kind === 'item') {
    const type = String(value?.type ?? '');
    const word = type ? itemWord(type) : t('Item');
    const name = String(value?.name ?? '');
    return { icon: 'sofa', title: name || word, where: join(name && name !== word ? word : '', floor) };
  }
  if (/\.chimneys\[\d+\]$/.test(s.src ?? '')) return { icon: 'house', title: String(value?.name || t('Chimney')), where: floor };
  if (/\.blocks\[\d+\]$/.test(s.src ?? '')) return { icon: 'wall', title: String(value?.name || t('Solid block')), where: floor };
  if (s.kind === 'stair') return { icon: 'stairs', title: t('Stairs'), where: floor };
  if (s.kind === 'void') return { icon: 'stairs', title: String(value?.name || (value?.kind === 'hatch' ? t('Hatch') : t('Floor void'))), where: floor };
  if (s.kind === 'roof') return { icon: 'house', title: { window: t('Roof window'), dormer: t('Dormer'), solar: t('Solar panels'), roof: t('Roof') }[roofPart(s.path) ?? 'roof'], where: s.path[0] === 'floors' ? floor : t('Whole plot') };
  return { icon: 'layers', title: s.label, where: floor };
}

/** Numbers as people write them: two decimals unless the value has more ("0.30", "1.125"). */
export function fmt(n: number): string {
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-9 ? n.toFixed(2) : String(n);
}
