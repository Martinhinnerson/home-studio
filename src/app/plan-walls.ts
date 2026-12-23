import type { Door, Floor, P2, Side, Wall } from '../core/spec.ts';
import { INK, PAPER, WEIGHT } from './plan-style.ts';
import { butted } from '../geom/butt.ts';

const n = (value: number) => Number(value.toFixed(5));
const directions: Record<Side, P2> = { n: [0,1], s: [0,-1], e: [1,0], w: [-1,0] };

function swingSvg(d: Door): string {
  const [x,y] = d.hinge, [u,v] = d.free;
  const [nx,ny] = d.opens_vec ?? directions[d.opens];
  const dx = u-x, dy = v-y;
  const sign = dx*ny - dy*nx > 0 ? 1 : -1;
  const angle = Math.min(180, Math.abs(d.swing)) * Math.PI / 180;
  const c = Math.cos(angle), s = sign*Math.sin(angle);
  const end = `${n(x + dx*c - dy*s)} ${n(y + dx*s + dy*c)}`;
  const r = n(Math.hypot(dx,dy));
  // The card draws the swing as 14 segments, every other one: pathLength 14 and a dash of 1 do the same.
  return `<g class="plan-door" fill="none" stroke="${INK}"><path pathLength="14" stroke-dasharray="1" stroke-width="${WEIGHT.swing}" d="M${n(u)} ${n(v)} A${r} ${r} 0 0 ${sign > 0 ? 1 : 0} ${end}"/><path stroke-width="${WEIGHT.leaf}" d="M${n(x)} ${n(y)} L${end}"/></g>`;
}

// Opening intervals are absolute along X or Y for straight walls and local
// distances from the origin for diagonal ones. Work along each wall's axis.
function wallParts(w: Wall, floor: Floor): string {
  const [x0,y0,x1,y1] = w.rect;
  const angled = w.angle != null;
  const t = angled ? w.thickness! : w.horiz ? y1-y0 : x1-x0;
  const half = t / 2;
  const transform = angled ? `translate(${w.origin!.join(' ')}) rotate(${w.angle})` :
    w.horiz ? `translate(0 ${n((y0+y1)/2)})` : `translate(${n((x0+x1)/2)} 0) rotate(90)`;
  let start = angled ? -half : w.horiz ? x0 : y0;
  let end = angled ? w.length! + half : w.horiz ? x1 : y1;
  // Match floor.ts mitre offsets at diagonal joins, including façade allowance.
  const theta = (angled ? w.angle! : w.horiz ? 0 : 90) * Math.PI / 180;
  const [ox,oy] = w.origin ?? (w.horiz ? [0,(y0+y1)/2] : [(x0+x1)/2,0]);
  for (const sign of [-1,1]) {
    const axis = sign < 0 ? (angled ? 0 : start) : (angled ? w.length! : end);
    const dx = sign*Math.cos(theta), dy = sign*Math.sin(theta);
    const px = ox + sign*axis*dx, py = oy + sign*axis*dy;
    const past = diagonalJoin(floor,w,px,py,dx,dy,half);
    if (past !== undefined) {
      if (sign < 0) start = axis - past;
      else end = axis + past;
    }
  }
  const parts: string[] = [];
  function solid(a: number, b: number) {
    if (b > a) parts.push(`<rect x="${n(a)}" y="${n(-half)}" width="${n(b-a)}" height="${n(t)}"/>`);
  }
  for (const op of w.ops) {
    solid(start, Math.min(end,op.a));
    if (op.kind === 'window') {
      // Paper in the gap (it keeps the window pickable), the jambs, and two thin lines for the glass.
      const a = n(op.a), b = n(op.b), y = n(half), g = n(t * .2);
      parts.push(`<g class="plan-window"><rect x="${a}" y="-${y}" width="${n(b-a)}" height="${n(t)}" fill="${PAPER}"/>` +
        `<path fill="none" stroke="${INK}" stroke-width="${WEIGHT.jamb}" d="M${a} -${y} V${y} M${b} -${y} V${y}"/>` +
        `<path fill="none" stroke="${INK}" stroke-width="${WEIGHT.glass}" d="M${a} -${g} H${b} M${a} ${g} H${b}"/></g>`);
    } else if (op.kind === 'door') {
      const a = n(op.a), b = n(op.b), y = n(half);
      parts.push(`<path class="plan-jamb" fill="none" stroke="${INK}" stroke-width="${WEIGHT.jamb}" d="M${a} -${y} V${y} M${b} -${y} V${y}"/>`);
    }
    start = Math.max(start, op.b);
  }
  solid(start,end);
  return `<g transform="${transform}">${parts.join('')}</g>`;
}

function diagonalJoin(floor: Floor, w: Wall, px: number, py: number, dx: number, dy: number, half: number) {
  for (const other of floor.walls) {
    if (other === w || other.angle == null || other.outer !== w.outer) continue;
    const angle = other.angle*Math.PI/180, c = Math.cos(angle), s = Math.sin(angle);
    for (const sign of [-1,1]) {
      const pos = sign < 0 ? 0 : other.length!;
      const x = px - other.origin![0] - c*pos, y = py - other.origin![1] - s*pos;
      const along = x*dx + y*dy;
      if (along < -.02 || along > .3 || Math.abs(x*dy-y*dx) > .02) continue;
      const turn = Math.acos(Math.max(-1,Math.min(1,-sign*(dx*c+dy*s))));
      if (turn > .05 && turn < 100*Math.PI/180) {
        return (half + (w.outer && floor.facade ? .04 : 0))*Math.tan(turn/2) - along;
      }
    }
  }
}

/** SVG fragment in house metres, Y up. The surrounding view flips the Y axis. */
export function wallSvg(f: Floor): string {
  // solid blocks (#87) are drawn filled like a wall's cut
  const blocks = (f.blocks ?? []).map(b => `<path data-src="${b.src}" d="M${b.points.map(p => `${n(p[0])} ${n(p[1])}`).join('L')}Z"/>`).join('');
  return `<g class="plan-walls" fill="${INK}" stroke="none">${butted(f.walls).map(w => wallParts(w,f)).join('')}${blocks}</g>` +
    f.doors.map(swingSvg).join('');
}
