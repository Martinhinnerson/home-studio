// Doors with two leaves and doors that slide (#357): how a style's `leaves: 2` or `slide:` lays out in its opening.
// Pure: the 3D builder, the plan symbols, the clearance checks and the tests all read this.
//
// The door's own words say which way: `hinge` is the jamb the door belongs to (a sliding leaf slides towards it,
// so does a patio or bypass door's moving panel) and `opens` the side of the wall (the face a sliding leaf runs
// on, the side the moving panel of a patio or bypass door is on). No key of the opening's own is needed.
//
// Coordinates here are the door's own: u along the wall from the hinge jamb (0) to the other jamb (width), v
// across the wall from its middle, positive towards `opens`.
import type { Door, P2, Side } from '../core/spec.ts';
import type { DoorStyle } from './opening-styles.ts';

export type DoorForm = 'double' | 'sliding' | 'pocket' | 'patio' | 'bypass' | 'folding';

export const formOf = (st: DoorStyle): DoorForm | undefined =>
  st.slide === 'surface' ? 'sliding' : st.slide ? st.slide : st.leaves === 2 ? 'double' : st.fold ? 'folding' : undefined;

/** Does this door sweep an arc? A sliding door, a folding door and a garage door do not. */
export const hasSwing = (d: Door): boolean => !d.overhead && (!d.form || d.form === 'double');

const SIDE: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

/** The door's own frame: `at(u, v)` in house metres, and `side`: +1 when `opens` is counter-clockwise from hinge to free. */
export function doorFrame(d: Door): { width: number; side: 1 | -1; at: (u: number, v: number) => P2 } {
  const [x, y] = d.hinge, dx = d.free[0] - x, dy = d.free[1] - y, width = Math.hypot(dx, dy) || 1e-9;
  const c: P2 = [dx / width, dy / width];
  const [ox, oy] = d.opens_vec ?? SIDE[d.opens];
  const side = c[0] * oy - c[1] * ox >= 0 ? 1 : -1;
  return { width, side, at: (u, v) => [x + c[0] * u - side * c[1] * v, y + c[1] * u + side * c[0] * v] };
}

/** A double door as its two leaves, each an ordinary swinging door of half the width; any other door as itself. */
export function swingLeaves(d: Door): Door[] {
  if (d.form !== 'double') return [d];
  const mid: P2 = [(d.hinge[0] + d.free[0]) / 2, (d.hinge[1] + d.free[1]) / 2];
  return [{ ...d, width: d.width / 2, free: mid }, { ...d, width: d.width / 2, hinge: d.free, free: mid }];
}

/** A sliding leaf or a patio or bypass panel: from u0 to u0 + w, its middle at v, `half` thick either way; a
 *  moving one is `dx` further along u when open. */
export interface Panel { u0: number; w: number; v: number; half: number; dx: number; moving: boolean }

/** The casing's thickness on the wall's face, and the door lining's width (floor.ts trims()). */
const CASING = 0.012, LINING = 0.02;
export const SURFACE_GAP = 0.006, LEAF_HALF = 0.022;
/** How much of an open pocket door stays out of the wall, to take hold of. */
const GRIP = 0.09;

/** The panels of a door that slides, `t` the wall's thickness. The first is the moving one. */
export function slidePanels(form: DoorForm, width: number, t: number): Panel[] {
  if (form === 'sliding') return [{ u0: 0, w: width, v: t / 2 + CASING + SURFACE_GAP + LEAF_HALF, half: LEAF_HALF, dx: -width, moving: true }];
  if (form === 'pocket') {
    const w = width - LINING;
    return [{ u0: 0, w, v: 0, half: LEAF_HALF, dx: -(w - GRIP), moving: true }];
  }
  if (form === 'patio' || form === 'bypass') {
    // two panels inside the lining, their meeting edges overlapping, on tracks side by side
    const inner = width - 2 * LINING, over = form === 'patio' ? 0.07 : 0.04;
    const half = form === 'patio' ? 0.018 : LEAF_HALF, v = half + 0.002, w = (inner + over) / 2;
    return [
      { u0: LINING + inner - w, w, v, half, dx: -(inner - w), moving: true },
      { u0: LINING, w, v: -v, half, dx: 0, moving: false },
    ];
  }
  return [];
}

// ---- a folding door (#883)
/** One panel of a folding door: `n` in all fill the hole inside the lining, hinged to each other, half as thick as a leaf. */
export const foldPanel = (d: Pick<Door, 'width' | 'fold'>): { n: number; w: number; half: number; from: number } => {
  const n = d.fold ?? 2;
  return { n, w: (d.width - 2 * LINING) / n, half: 0.015, from: LINING };
};
/** The panels' ends along the door with every pair folded `deg` out of the line: [u, v], from the hinge jamb. */
export function foldPoints(d: Pick<Door, 'width' | 'fold'>, deg: number): P2[] {
  const { n, w, from } = foldPanel(d), a = (deg * Math.PI) / 180;
  return Array.from({ length: n + 1 }, (_, i) => [from + i * w * Math.cos(a), i % 2 ? w * Math.sin(a) : 0]);
}
const foldAngle = (d: Pick<Door, 'swing'>) => Math.min(89, Math.abs(d.swing || 80));
/** What the plan draws of a folding door: its panels half folded, and the rest of the hole as a dashed line. */
export function foldSymbol(d: Door): { leaves: P2[]; track: [P2, P2] } {
  const { width, at } = doorFrame(d), pts = foldPoints({ ...d, width }, 60);
  return { leaves: pts.map(([u, v]) => at(u, v)), track: [at(pts[pts.length - 1][0], 0), at(width, 0)] };
}
/** The floor a folding door's panels pass over, as one convex outline (a little more than they need). */
export function foldSweep(d: Door): P2[] {
  const { width, at } = doorFrame(d), { w, from } = foldPanel({ ...d, width }), max = foldAngle(d), k = Math.sin((max * Math.PI) / 180);
  const c = Math.cos((max * Math.PI) / 180);
  return [at(0, 0), at(from + w * c, w * k), at(Math.max(from + w * c, width - from - w), w * k), at(width, 0)];
}

/** The width one can walk through, metres: a hinged door's leaf (never the side light beside it), a patio or bypass
 *  door's one half, what a folding door's folded panels leave. */
export function freeWidth(d: Door): number {
  if (d.form === 'patio' || d.form === 'bypass') return d.width / 2;
  if (d.form === 'folding') { const p = foldPoints(d, foldAngle(d)); return d.width - p[p.length - 1][0]; }
  return d.width;
}

/** What the plan draws of a door that slides, house metres: the panels shut, where a moving one goes when open
 *  (dashed), the pocket in the wall, and an arrow the way it slides. `t` the wall's thickness. */
export function slideSymbol(d: Door): { panels: P2[][]; dashed: P2[][]; slot: P2[] | null; arrow: [P2, P2][] } {
  const { width, at } = doorFrame(d), t = d.thick ?? 0.12;
  const panels = slidePanels(d.form!, width, t);
  const box = (u0: number, u1: number, v0: number, v1: number): P2[] => [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
  const of = (p: Panel, du = 0) => box(p.u0 + du, p.u0 + du + p.w, p.v - p.half, p.v + p.half);
  const move = panels[0];
  const slot = d.form === 'pocket' ? box(move.dx, 0, -0.033, 0.033) : null;
  const dashed = d.form === 'sliding' ? [of(move, move.dx)] : [];
  // the arrow over the moving panel, clear of the wall on the side it runs on
  const v = d.form === 'sliding' ? move.v + 0.12 : t / 2 + 0.12;
  const from = move.u0 + move.w * 0.75, to = move.u0 + move.w * 0.25;
  const arrow: [P2, P2][] = [[at(from, v), at(to, v)], [at(to, v), at(to + 0.09, v + 0.05)], [at(to, v), at(to + 0.09, v - 0.05)]];
  return { panels: panels.map((p) => of(p)), dashed, slot, arrow };
}

/** The panels as convex outlines and lines, for drawing bounds and exports. */
export const slidePoints = (d: Door): P2[] => {
  if (d.form === 'folding') { const s = foldSymbol(d); return [...s.leaves, ...s.track]; }
  const s = slideSymbol(d);
  return [...s.panels, ...s.dashed, ...(s.slot ? [s.slot] : []), ...s.arrow].flat();
};
