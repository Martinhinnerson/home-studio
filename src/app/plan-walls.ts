import type { Block, Door, Floor, P2, Side } from '../core/spec.ts';
import { sectionLoops } from '../geom/block-solid.ts';
import { INK, PAPER, WEIGHT } from './plan-style.ts';
import { butted } from '../geom/butt.ts';
import { overheadDoorSvg, slideDoorSvg, wallParts } from '../geom/plan-walls.ts';
import { hasSwing, swingLeaves } from '../geom/door-forms.ts';

export { wallParts, diagonalJoin } from '../geom/plan-walls.ts';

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

/** A block's outline at the floor view's cut: itself, or for one with cuts what is solid there. */
export function blockSection(b: Block, f: Floor): P2[][] {
  if (b.chimney && b.cuts) return sectionLoops(b.points, b.cuts.map((c) => ({ ...c, z0: -1, z1: 1e3 })), 1);   // a fireplace is shown wherever the cut is (#859)
  return b.cuts ? sectionLoops(b.points, b.cuts, Math.min(f.cut, b.height ?? f.height) - 1e-4) : [b.points];
}

/** SVG fragment in house metres, Y up. The surrounding view flips the Y axis. */
export function wallSvg(f: Floor): string {
  // solid blocks (#87) are drawn filled like a wall's cut
  // one with recesses or holes: as it is at the cut (#223), lower ones as seen from above
  const loop = (pts: P2[]) => `M${pts.map(p => `${n(p[0])} ${n(p[1])}`).join('L')}Z`;
  const blocks = (f.blocks ?? []).map(b => `<path data-src="${String(b.src).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}" d="${blockSection(b, f).map(loop).join('')}"/>`).join('');
  return `<g class="plan-walls" fill="${INK}" stroke="none">${butted(f.walls).map(w => `<g data-src="${String(w.src).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}">${wallParts(w,f)}</g>`).join('')}${blocks}</g>` +
    f.doors.map(d => d.overhead ? overheadDoorSvg(d) : hasSwing(d) ? swingLeaves(d).map(swingSvg).join('') : slideDoorSvg(d)).join('');
}
