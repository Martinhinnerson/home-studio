import type { Floor, Wall } from '../core/spec.ts';
import { INK, PAPER, WEIGHT } from './plan-style.ts';
import { arcBand, arcPoint, arcPolyline, wallEnds } from './arc.ts';

const n = (value: number) => Number(value.toFixed(5));

/** A wall's pieces along its own axis: thickness, the transform into the world, and the start and end
 *  after the mitre at diagonal joins (including façade allowance). Shared by the plan and the DXF. */
export function wallSpan(w: Wall, floor: Floor) {
  const [x0,y0,x1,y1] = w.rect;
  const angled = w.angle != null;
  const t = angled ? w.thickness! : w.horiz ? y1-y0 : x1-x0;
  const half = t / 2;
  const transform = angled ? `translate(${w.origin!.join(' ')}) rotate(${w.angle})` :
    w.horiz ? `translate(0 ${n((y0+y1)/2)})` : `translate(${n((x0+x1)/2)} 0) rotate(90)`;
  let start = angled ? -half : w.horiz ? x0 : y0;
  let end = angled ? (w.arc ? w.arc.length : w.length!) + half : w.horiz ? x1 : y1;
  if (w.arc) {                                       // a curved wall (#476): its ends along the arc's tangents
    const L = w.arc.length;
    wallEnds(w).forEach(([p, d], e) => {
      const past = diagonalJoin(floor, w, p[0], p[1], d[0], d[1], half);
      if (past !== undefined) { if (e === 0) start = -past; else end = L + past; }
    });
    return { half, t, transform: '', start, end, theta: w.angle! * Math.PI / 180, ox: w.origin![0], oy: w.origin![1] };
  }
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
  return { half, t, transform, start, end, theta, ox, oy };
}

// Opening intervals are absolute along X or Y for straight walls and local
// distances from the origin for diagonal ones. Work along each wall's axis.
export function wallParts(w: Wall, floor: Floor): string {
  if (w.arc) return arcWallParts(w, floor);
  const { half, t, transform, start: s0, end: e0 } = wallSpan(w, floor);
  let start = s0;
  const end = e0;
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

/** A curved wall's plan (#476): the same parts as a straight wall's, bent onto its arc, in plan coordinates. */
function arcWallParts(w: Wall, floor: Floor): string {
  const arc = w.arc!;
  const { half, t, start: s0, end } = wallSpan(w, floor);
  const poly = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${n(p[0])} ${n(p[1])}`).join(' ');
  const parts: string[] = [];
  let start = s0;
  const solid = (a: number, b: number) => { if (b > a) parts.push(`<path d="${poly(arcBand(arc, a, b, -half, half, 0.005))} Z"/>`); };
  const jambs = (a: number, b: number) => [a, b].map((u) => `M${n(arcPoint(arc, u, -half)[0])} ${n(arcPoint(arc, u, -half)[1])} L${n(arcPoint(arc, u, half)[0])} ${n(arcPoint(arc, u, half)[1])}`).join(' ');
  for (const op of w.ops) {
    solid(start, Math.min(end, op.a));
    if (op.kind === 'window') {
      const g = t * .2;
      parts.push(`<g class="plan-window"><path d="${poly(arcBand(arc, op.a, op.b, -half, half, 0.005))} Z" fill="${PAPER}"/>` +
        `<path fill="none" stroke="${INK}" stroke-width="${WEIGHT.jamb}" d="${jambs(op.a, op.b)}"/>` +
        `<path fill="none" stroke="${INK}" stroke-width="${WEIGHT.glass}" d="${poly(arcPolyline(arc, op.a, op.b, -g, 0.005))} ${poly(arcPolyline(arc, op.a, op.b, g, 0.005))}"/></g>`);
    } else if (op.kind === 'door') {
      parts.push(`<path class="plan-jamb" fill="none" stroke="${INK}" stroke-width="${WEIGHT.jamb}" d="${jambs(op.a, op.b)}"/>`);
    }
    start = Math.max(start, op.b);
  }
  solid(start, end);
  return `<g class="plan-arc-wall">${parts.join('')}</g>`;
}

export function diagonalJoin(floor: Floor, w: Wall, px: number, py: number, dx: number, dy: number, half: number) {
  for (const other of floor.walls) {
    if (other === w || other.angle == null || other.outer !== w.outer) continue;
    for (const [q, f] of wallEnds(other)) {
      const x = px - q[0], y = py - q[1];
      const along = x*dx + y*dy;
      const off = Math.abs(x*dy-y*dx);
      const turn = Math.acos(Math.max(-1,Math.min(1,-(dx*f[0]+dy*f[1]))));
      if ((w.arc || other.arc) && turn <= .05 && off <= .02 && Math.abs(along) <= .02) return -along;   // a curved wall carrying on a line: both end at the joint
      if (along < -.02 || along > .3 || off > .02) continue;
      if (turn > .05 && turn < 100*Math.PI/180) {
        return (half + (w.outer && floor.facade ? .04 : 0))*Math.tan(turn/2) - along;
      }
    }
  }
}
