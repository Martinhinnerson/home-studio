// Two straight walls that carry on one another end to end, in one line and as thick, each run half a thickness
// past their joint. Alike, that overlap cannot be seen (and is how ha-home-studio builds them). Where it would be
// (an opening near the joint, or faces that differ: a wall split where others meet it, #363, then edited) both
// end at the joint instead. For drawing and building only: the house is unchanged.
import type { Wall } from '../core/spec.ts';

/** How far past an opening's edge its casing reaches. */
const CASING = 0.06;
const look = (w: Wall) => JSON.stringify([w.material, w.facade ?? null, w.plinth ?? null, w.top ?? null, w.out ?? null, w.finish ?? null, w.bands ?? null]);

/** The walls, with the rects of those whose overlap would show ending at the joint. Others are the same objects. */
export function butted(walls: readonly Wall[]): Wall[] {
  const out = [...walls];
  const trim = (i: number, k: number, v: number) => { if (out[i] === walls[i]) out[i] = { ...walls[i], rect: [...walls[i].rect] }; out[i].rect[k] = v; };
  walls.forEach((a, i) => walls.forEach((b, k) => {
    if (i === k || !a.line || !b.line || a.horiz !== b.horiz || a.line[2] !== b.line[2]) return;
    const u = a.horiz ? 0 : 1, v = 1 - u;
    if (Math.abs(a.line[0][v] - b.line[0][v]) > 1e-4) return;
    const joint = Math.max(a.line[0][u], a.line[1][u]);
    if (Math.abs(joint - Math.min(b.line[0][u], b.line[1][u])) > 1e-4) return;
    const reach = a.line[2] / 2 + CASING;
    if (look(a) === look(b) && ![...a.ops, ...b.ops].some((o) => o.a < joint + reach && o.b > joint - reach)) return;
    trim(i, u + 2, joint);
    trim(k, u, joint);
  }));
  return out;
}
