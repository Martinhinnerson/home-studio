// Plans for the openings in traced walls (#612): the same rooms drawn with doors hanging either way, windows of two,
// three and four lines, sliding doors and plain openings; and the counting of what is found, missed and wrong.
import { TRACE_LIKELY, type PlanTrace, type TracedOpening } from '../../../src/core/trace-plan.ts';
import type { Drawn, Gap, P, Plan } from './draw.ts';

const E = 0.3, I = 0.12;
/** 12 x 9 m; `lines` sets how every window is drawn. */
export function openingPlan(lines: 2 | 3 | 4 = 3, inset = false): Plan {
  const win = (at: number, w: number): Gap => ({ at, w, as: 'window', lines, inset });
  const door = (at: number, w: number, hinge: 'start' | 'end', side: 1 | -1): Gap => ({ at, w, as: 'door', hinge, side });
  return { size: [12, 9], furniture: 'none', rooms: [{ at: [2, 2.2], name: 'KITCHEN' }, { at: [8, 2], name: 'LIVING' }, { at: [2, 6.8], name: 'BED' }, { at: [9, 7.5], name: 'HALL' }], walls: [
    { from: [0, 0], to: [12, 0], t: E, gaps: [win(1.3, 1.4), win(5.5, 1), win(8.6, 2.2)] },
    { from: [0, 9], to: [12, 9], t: E, gaps: [win(1.5, 1.2), door(5, 1, 'start', -1), { at: 8, w: 2.4, as: 'sliding' }] },
    { from: [0, 0], to: [0, 9], t: E, gaps: [win(1.5, 1.2), win(6, 1.6)] },
    { from: [12, 0], to: [12, 9], t: E, gaps: [door(1.5, 0.9, 'end', -1), win(5.5, 1.8)] },
    { from: [4.5, 0], to: [4.5, 9], t: I, gaps: [door(1, 0.9, 'start', 1), door(3.2, 0.9, 'end', 1), door(5.8, 0.8, 'start', -1), door(7.4, 0.8, 'end', -1)] },
    { from: [0, 4.6], to: [4.5, 4.6], t: I, gaps: [door(1.6, 0.9, 'end', 1)] },
    { from: [4.5, 5.4], to: [12, 5.4], t: I, gaps: [{ at: 1.2, w: 1.6, as: 'open' }, { at: 4.6, w: 0.9, as: 'open' }] },
  ] };
}

export interface OpeningCount { openings: number; found: number; missed: number; wrong: number; kind: number; hinge: number; hinges: number }
/** Found: an opening suggested over a drawn one (middle within 15 cm, width within 20 cm). `wrong`: suggested where
 *  nothing is drawn, or with another kind than expected (those also count in `kind`). Expected: what is drawn, and a
 *  door for an empty gap a door wide. `hinge`: doors with a named hinge or side that is the drawn one; `hinges`: named at all. */
export function compareOpenings(truth: Drawn['openings'], trace: PlanTrace, mpp: number): OpeningCount {
  // as suggested: only where both walls are taken at first
  const got = (trace.openings ?? []).filter((o) => o.walls.every((i) => trace.walls[i]!.confidence >= TRACE_LIKELY));
  const mid = (o: TracedOpening): P => [(o.from[0] + o.to[0]) / 2, (o.from[1] + o.to[1]) / 2];
  const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]) * mpp;
  const used = new Set<TracedOpening>(), n = { openings: truth.length, found: 0, missed: 0, wrong: 0, kind: 0, hinge: 0, hinges: 0 };
  for (const t of truth) {
    const o = got.find((g) => !used.has(g) && dist(mid(g), t.at) < 0.15 && Math.abs(dist(g.from, g.to) - t.width * mpp) < 0.2);
    if (!o) { n.missed++; continue; }
    used.add(o);
    if (o.kind !== (t.kind === 'open' && t.width * mpp <= 1.15 ? 'door' : t.kind)) { n.wrong++; n.kind++; continue; }
    n.found++;
    if (!o.hinge) continue;
    n.hinges++;
    // the leaf tip lies off the wall on the drawn side, the hinge at the drawn jamb
    if (t.hinge && dist(o.hinge, t.hinge) < 0.2 && dist(o.swing!, t.tip!) < 0.25) n.hinge++;
  }
  n.wrong += got.length - used.size;
  return n;
}
