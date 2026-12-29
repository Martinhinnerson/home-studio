// The plain white ceiling of a floor on foot (#922): the shape of the floor inside its outer walls, not the box
// round its walls. The box hung a ceiling over the garden beside a wing, a veranda or an extension, so first
// person outside saw a grey slab overhead instead of the sky.

/** A rectangle in the scene's x and z (three.js metres). */
export interface Rect { x0: number; z0: number; x1: number; z1: number }

/**
 * The ceiling as rectangles in the scene's x, z: the 10 cm cells inside `box` whose middle lies in the floor
 * (`inside`, in Blender metres: x east, y north, so z = -y), less a rim of one cell along the outside (the
 * outline counts every cell a wall touches, so it reaches a little past the walls' outer face) and less the
 * stairs' `holes` (one rectangle or several). Cells are joined greedily into the widest, then tallest runs. Without an outline the box.
 */
export function ceilingRects(inside: ((x: number, y: number) => boolean) | null, box: Rect, holes: Rect | Rect[] | null = null, S = 0.1): Rect[] {
  const hole = holes ? (Array.isArray(holes) ? holes : [holes]) : [];
  if (!inside && !hole.length) return [box];
  const nx = Math.max(1, Math.ceil((box.x1 - box.x0) / S - 1e-6)), nz = Math.max(1, Math.ceil((box.z1 - box.z0) / S - 1e-6));
  const cx = (i: number) => Math.min(box.x0 + (i + 0.5) * S, box.x1), cz = (j: number) => Math.min(box.z0 + (j + 0.5) * S, box.z1);
  const inner = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) inner[j * nx + i] = !inside || inside(cx(i), -cz(j)) ? 1 : 0;
  const cell = new Uint8Array(nx * nz);
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < nz && inner[j * nx + i] === 1;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (!inner[j * nx + i]) continue;
    // the rim: a cell next to the outside (the box's own edge is the walls' box, already outside them)
    if (inside && !(at(i - 1, j) && at(i + 1, j) && at(i, j - 1) && at(i, j + 1))) continue;
    if (hole.some((h) => cx(i) > h.x0 && cx(i) < h.x1 && cz(j) > h.z0 && cz(j) < h.z1)) continue;
    cell[j * nx + i] = 1;
  }
  const out: Rect[] = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (cell[j * nx + i] !== 1) continue;
    let w = 1;
    while (i + w < nx && cell[j * nx + i + w] === 1) w++;
    let h = 1;
    const full = (b: number) => { for (let a = i; a < i + w; a++) if (cell[b * nx + a] !== 1) return false; return true; };
    while (j + h < nz && full(j + h)) h++;
    for (let b = j; b < j + h; b++) for (let a = i; a < i + w; a++) cell[b * nx + a] = 2;
    out.push({ x0: box.x0 + i * S, z0: box.z0 + j * S, x1: Math.min(box.x1, box.x0 + (i + w) * S), z1: Math.min(box.z1, box.z0 + (j + h) * S) });
  }
  return out;
}
