// What a wall's elevation draws inside an opening (#883): a window's panes and glazing bars, the glass beside a door's
// leaf and the joints of a folding door. Rectangles along the wall's axis and up from the floor, from the same boxes
// the 3D build uses. Pure.
import type { Opening } from '../core/spec.ts';
import { doorFold, lookupStyle, sideLightBoxes, windowBoxes, type StyleLib } from './opening-styles.ts';

export interface OpeningLines {
  /** panes of glass, and glazing bars over them */
  glass: Rect[]; bars: Rect[];
  /** the stretch a door's leaf hangs in, when that is not the whole opening */
  leaf?: [number, number];
  /** upright joints between a folding door's panels */
  joints: number[];
}
interface Rect { a: number; b: number; z0: number; z1: number }

/** The lines in `op` from `sill` to `head`; null when there is nothing to draw but its outline (one pane, one leaf). */
export function openingLines(op: Opening, sill: number, head: number, styles?: StyleLib): OpeningLines | null {
  if (op.shape || !op.style || head - sill < 0.1) return null;
  const st = lookupStyle(op.style, styles), out: OpeningLines = { glass: [], bars: [], joints: [] };
  const rect = (q: { u0: number; u1: number; z0: number; z1: number }): Rect => ({ a: q.u0, b: q.u1, z0: q.z0, z1: q.z1 });
  if (st?.kind === 'window' && op.frame !== false) {
    if (st.cols * st.rows === 1 && !st.transom && !st.bars) return null;
    for (const q of windowBoxes(st, op.a, op.b, sill, head)) if (q.part === 'glass') out.glass.push(rect(q)); else if (q.part === 'bar') out.bars.push(rect(q));
    return out;
  }
  if (st?.kind !== 'door') return null;
  const s = op.side_lights, a = op.a + (s?.a ? s.a + s.bar : 0), b = op.b - (s?.b ? s.b + s.bar : 0);
  if (s) {
    const top = st.transom && head - st.transom.height - st.transom.bar >= 1.5 ? head - st.transom.height - st.transom.bar : head;
    const boxes = [...(s.a ? sideLightBoxes(op.a, op.a + s.a, a, top) : []), ...(s.b ? sideLightBoxes(op.b - s.b, op.b, b, top) : [])];
    out.glass.push(...boxes.filter((q) => q.part === 'glass').map(rect));
    out.leaf = [a, b];
  }
  const n = doorFold(st);
  for (let i = 1; i < n; i++) out.joints.push(a + ((b - a) * i) / n);
  return s || n > 1 ? out : null;
}
