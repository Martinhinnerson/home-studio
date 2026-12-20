import type { Floor, Rect } from '../core/spec.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { itemSvg } from './plan-items.ts';
import { wallSvg } from './plan-walls.ts';

function text(s: string) {
  return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

export function planBounds(f: Floor): Rect {
  const boxes = [...f.walls.map(w => w.rect), ...f.rooms.flatMap(r => r.rects), ...f.stairs.map(s => s.rect)];
  for (const i of f.furniture) {
    if (i.rect) boxes.push(i.rect);
    else if (i.at) {
      const [x,y] = i.at, r = Math.hypot(i.size?.[0] ?? 2, i.size?.[1] ?? 2)/2;
      boxes.push([x-r,y-r,x+r,y+r]);
    }
  }
  if (!boxes.length) return [-5,-5,5,5];
  return [Math.min(...boxes.map(b=>b[0])), Math.min(...boxes.map(b=>b[1])),
    Math.max(...boxes.map(b=>b[2])), Math.max(...boxes.map(b=>b[3]))];
}

/** House coordinates stay north-up until the single SVG reflection. */
export function planDrawing(f: Floor, labels = false): string {
  const rooms: string[] = [], names: string[] = [];
  for (const [index, room] of f.rooms.entries()) {
    const path = room.points ? 'M' + room.points.join(' L') + 'Z' :
      room.rects.map(([x,y,u,v]) => 'M'+x+' '+y+'H'+u+'V'+v+'H'+x+'Z').join(' ');
    rooms.push(`<path data-room-index="${index}" d="${path}" fill="${room.floor === null ? '#f0f3f1' : '#fffdf8'}"/>`);
    if (labels) {
      const {label:[x,y], area} = roomGeometry(room);
      names.push(`<text transform="translate(${x} ${y}) scale(1 -1)" text-anchor="middle" font-family="sans-serif" font-size=".18" stroke="white" stroke-width=".06" paint-order="stroke" fill="#243d35">${text(room.name || room.key)}<tspan x="0" dy=".23">${area.toFixed(2)} m²</tspan></text>`);
    }
  }
  return `<g transform="scale(1 -1)">${rooms.join('')}${itemSvg(f)}${wallSvg(f)}${names.join('')}</g>`;
}

export function planSvg(f: Floor): string {
  const [x,y,u,v] = planBounds(f);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x-.6} ${-v-.6} ${u-x+1.2} ${v-y+1.2}" width="1000" height="${Math.ceil(1000*(v-y+1.2)/(u-x+1.2))}"><rect x="${x-.6}" y="${-v-.6}" width="${u-x+1.2}" height="${v-y+1.2}" fill="#eff2ee"/>${planDrawing(f,true)}</svg>`;
}
