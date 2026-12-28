import { showArea as areaLabel } from '../core/display-units.ts';
import { DEVICE_SYMBOL_RADIUS, deviceSymbols, devicesSvg } from './plan-devices.ts';
import { isMarker, type Floor, type Item, type Rect } from '../core/spec.ts';
import { roomInside } from '../geom/room-inside.ts';
import { placeRoomLabels } from '../geom/plan-labels.ts';
import { itemSvg } from './plan-items.ts';
import { coveringSvg } from '../geom/plan-coverings.ts';
import { wallSvg } from './plan-walls.ts';
import { LABEL, OUTSIDE, PAPER, ROOM } from './plan-style.ts';

function text(s: string) {
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

/** The floor's building: walls, rooms and stairs, plus the things inside or touching it (within a
 *  metre). Outdoor lamps and garden things farther out belong on the site plan and are left out. With
 *  no building at all, everything counts. */
export function planBounds(f: Floor): Rect {
  const core: Rect[] = [...f.walls.map(w => w.rect), ...f.rooms.flatMap(r => r.rects ?? []), ...f.stairs.map(s => s.rect), ...(f.blocks ?? []).flatMap(b => b.chimney && b.rect ? [b.rect] : [])];
  const extra: Rect[] = [];
  for (const i of [...f.furniture, ...f.devices]) {
    if (isMarker(i)) continue;     // its symbol is counted below
    if (i.rect) extra.push(i.rect);
    else if (i.at) {
      const [x,y] = i.at, r = Math.hypot(i.size?.[0] ?? 2, i.size?.[1] ?? 2)/2;
      extra.push([x-r,y-r,x+r,y+r]);
    }
  }
  const r = DEVICE_SYMBOL_RADIUS;
  for (const symbol of deviceSymbols(f)) {
    for (const [x, y] of symbol.points) extra.push([x-r, y-r, x+r, y+r]);
  }
  const hull = (bs: Rect[]): Rect => [Math.min(...bs.map(b=>b[0])), Math.min(...bs.map(b=>b[1])),
    Math.max(...bs.map(b=>b[2])), Math.max(...bs.map(b=>b[3]))];
  if (!core.length && !extra.length) return [-5,-5,5,5];
  if (!core.length) return hull(extra);
  const c = hull(core), M = 1;
  // an item is kept when its centre is inside the building box (plus a metre): a big one overhanging the wall still counts
  const near = (b: Rect) => (b[0]+b[2])/2 >= c[0]-M && (b[0]+b[2])/2 <= c[2]+M && (b[1]+b[3])/2 >= c[1]-M && (b[1]+b[3])/2 <= c[3]+M;
  return hull([...core, ...extra.filter(near)]);
}

/** A room's label (the card's: the name 600 12 px, the area 500 11 px beneath, left off a tiny room, a white halo). */
export function roomLabelSvg(name: string, x: number, y: number, area: number, scale = 1, showArea = true): string {
  const tiny = area <= .5 || !showArea;
  return `<text transform="translate(${x} ${y}) scale(1 -1)" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${+(.18*scale).toFixed(4)}" font-weight="600" stroke="white" stroke-width=".06" paint-order="stroke" fill="${LABEL}">${text(name)}${tiny ? '' : `<tspan x="0" dy="${+(.23*scale).toFixed(4)}" font-size="${+(.165*scale).toFixed(4)}" font-weight="500">${areaLabel(area)}</tspan>`}</text>`;
}

/** House coordinates stay north-up until the single SVG reflection. */
export function planDrawing(f: Floor, labels = false, tint?: (it: Item) => string | undefined): string {
  const rooms: string[] = [], names: string[] = [];
  const places = labels ? placeRoomLabels(f) : [];
  for (const [index, room] of f.rooms.entries()) {
    const path = room.points ? 'M' + room.points.join(' L') + 'Z' :
      room.rects.map(([x,y,u,v]) => 'M'+x+' '+y+'H'+u+'V'+v+'H'+x+'Z').join(' ');
    rooms.push(`<path data-room-index="${index}" d="${path}" fill="${room.floor === null ? OUTSIDE : ROOM}" data-src="${String(room.src).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}"/>`);
    if (labels) {
      const { net: area } = roomInside(f, room), pl = places[index];     // inside the walls, less voids and hatches
      names.push(roomLabelSvg(room.name || room.key, pl.x, pl.y, area, pl.scale, pl.area));
    }
  }
  return `<g transform="scale(1 -1)">${rooms.join('')}${itemSvg(f, undefined, tint)}${wallSvg(f)}${coveringSvg(f)}${devicesSvg(f)}${names.join('')}</g>`;
}

export function planSvg(f: Floor): string {
  const [x,y,u,v] = planBounds(f);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x-.6} ${-v-.6} ${u-x+1.2} ${v-y+1.2}" width="1000" height="${Math.ceil(1000*(v-y+1.2)/(u-x+1.2))}"><rect x="${x-.6}" y="${-v-.6}" width="${u-x+1.2}" height="${v-y+1.2}" fill="${PAPER}"/>${planDrawing(f,true)}</svg>`;
}
