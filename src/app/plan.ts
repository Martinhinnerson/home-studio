import { showArea as areaLabel } from '../core/display-units.ts';
import { DEVICE_SYMBOL_RADIUS, deviceSymbols, devicesSvg } from './plan-devices.ts';
import { isMarker, type Floor, type Rect } from '../core/spec.ts';
import { roomFloorArea } from '../geom/stairwell.ts';
import { placeRoomLabels } from '../geom/plan-labels.ts';
import { itemSvg } from './plan-items.ts';
import { coveringSvg } from '../geom/plan-coverings.ts';
import { wallSvg } from './plan-walls.ts';
import { LABEL, OUTSIDE, PAPER, ROOM } from './plan-style.ts';

function text(s: string) {
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function planBounds(f: Floor): Rect {
  const boxes = [...f.walls.map(w => w.rect), ...f.rooms.flatMap(r => r.rects), ...f.stairs.map(s => s.rect)];
  for (const i of [...f.furniture, ...f.devices]) {
    if (isMarker(i)) continue;     // its symbol is counted below
    if (i.rect) boxes.push(i.rect);
    else if (i.at) {
      const [x,y] = i.at, r = Math.hypot(i.size?.[0] ?? 2, i.size?.[1] ?? 2)/2;
      boxes.push([x-r,y-r,x+r,y+r]);
    }
  }
  const r = DEVICE_SYMBOL_RADIUS;
  for (const symbol of deviceSymbols(f)) {
    for (const [x, y] of symbol.points) boxes.push([x-r, y-r, x+r, y+r]);
  }
  if (!boxes.length) return [-5,-5,5,5];
  return [Math.min(...boxes.map(b=>b[0])), Math.min(...boxes.map(b=>b[1])),
    Math.max(...boxes.map(b=>b[2])), Math.max(...boxes.map(b=>b[3]))];
}

/** A room's label (the card's: the name 600 12 px, the area 500 11 px beneath, left off a tiny room, a white halo). */
export function roomLabelSvg(name: string, x: number, y: number, area: number, scale = 1, showArea = true): string {
  const tiny = area <= .5 || !showArea;
  return `<text transform="translate(${x} ${y}) scale(1 -1)" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${+(.18*scale).toFixed(4)}" font-weight="600" stroke="white" stroke-width=".06" paint-order="stroke" fill="${LABEL}">${text(name)}${tiny ? '' : `<tspan x="0" dy="${+(.23*scale).toFixed(4)}" font-size="${+(.165*scale).toFixed(4)}" font-weight="500">${areaLabel(area)}</tspan>`}</text>`;
}

/** House coordinates stay north-up until the single SVG reflection. */
export function planDrawing(f: Floor, labels = false): string {
  const rooms: string[] = [], names: string[] = [];
  const places = labels ? placeRoomLabels(f) : [];
  for (const [index, room] of f.rooms.entries()) {
    const path = room.points ? 'M' + room.points.join(' L') + 'Z' :
      room.rects.map(([x,y,u,v]) => 'M'+x+' '+y+'H'+u+'V'+v+'H'+x+'Z').join(' ');
    rooms.push(`<path data-room-index="${index}" d="${path}" fill="${room.floor === null ? OUTSIDE : ROOM}"/>`);
    if (labels) {
      const { net: area } = roomFloorArea(f, room), pl = places[index];     // less voids and hatches (#475)
      names.push(roomLabelSvg(room.name || room.key, pl.x, pl.y, area, pl.scale, pl.area));
    }
  }
  return `<g transform="scale(1 -1)">${rooms.join('')}${itemSvg(f)}${wallSvg(f)}${coveringSvg(f)}${devicesSvg(f)}${names.join('')}</g>`;
}

export function planSvg(f: Floor): string {
  const [x,y,u,v] = planBounds(f);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x-.6} ${-v-.6} ${u-x+1.2} ${v-y+1.2}" width="1000" height="${Math.ceil(1000*(v-y+1.2)/(u-x+1.2))}"><rect x="${x-.6}" y="${-v-.6}" width="${u-x+1.2}" height="${v-y+1.2}" fill="${PAPER}"/>${planDrawing(f,true)}</svg>`;
}
