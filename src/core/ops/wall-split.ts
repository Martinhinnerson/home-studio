// Walls split where another wall meets them (#363): wall.add with `split` and wall.split-joints. Each cut is
// splitWall, so ids, openings, finishes and HA bindings stay as it keeps them. A joint inside a door or a
// window, and a wall whose confirmed measurements would change, are left whole and reported.
import { certaintyCheck, type Unlock } from '../certainty.ts';
import { HouseDocument } from '../document.ts';
import { defaultOpeningWidth } from '../normalize.ts';
import type { P2 } from '../spec.ts';
import { analyzeWalls, nearestOnSeg, runOf, type WallGraph } from '../../geom/wall-graph.ts';
import { arcPoint } from '../../geom/arc.ts';
import { arcOfWall, openingSrc, splitWall, wallSrc, type Pin } from '../edit-ops.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
/** A cut this near a wall's end, or another cut, is that one. */
const NEAR = 0.05;

export interface Cut { wall: string; at: P2; new: string }
export interface Whole { wall: string; at: P2; why: string }
export interface SplitResult { split: Cut[]; skipped: Whole[]; pins: Pin[] }

/** Metres from the wall's `from`, and the corner itself: the same one for every wall that is cut there. */
interface Joint { u: number; corner: P2 }
/** Where other walls meet wall `wi`: a wall ending on it or crossing it. With `only`, just the joints one of
 *  those walls takes part in. */
function joints(g: WallGraph, wi: number, only?: Set<number>): Joint[] {
  const s = g.segments[wi];
  const skew = (k: number) => Math.abs(s.dir[0] * g.segments[k].dir[1] - s.dir[1] * g.segments[k].dir[0]) > 0.1;
  const counts = (k: number) => !only || only.has(wi) || only.has(k);
  const at = [
    ...g.tJunctions.filter((t) => t.host.index === wi && skew(t.stem.index) && counts(t.stem.index)).map((t): Joint => ({ u: t.hostOffset, corner: t.at })),
    ...g.crossings.flatMap((c): Joint[] => {
      const other = c.walls[0].index === wi ? c.walls[1] : c.walls[1].index === wi ? c.walls[0] : null;
      return other && counts(other.index) ? [{ u: nearestOnSeg(s, c.at).u, corner: c.at }] : [];
    }),
  ].map((j) => ({ ...j, u: r3(j.u) })).sort((a, b) => a.u - b.u);
  return at.filter(({ u }, i) => u > NEAR && u < runOf(s) - NEAR && !(i && u - at[i - 1]!.u <= NEAR));
}

/** Cuts wall `wi` at each of `at` (the last first, so the earlier ones keep their places). */
function cut(doc: HouseDocument, fi: number, wi: number, at: Joint[], out: SplitResult) {
  for (const { u, corner } of [...at].reverse()) {
    const raw = doc.raw(), w = raw.floors[fi].walls[wi];
    const [a, b]: P2[] = Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const arc = arcOfWall(w), on = arc && arcPoint(arc, u);
    const point: P2 = on ? [r3(on[0]), r3(on[1])] : [r3(a[0] + (b[0] - a[0]) * u / L), r3(a[1] + (b[1] - a[1]) * u / L)];
    const openings: any[] = Array.isArray(w) ? [] : w.openings ?? [];
    const j = openings.findIndex((o) => {
      const width = Array.isArray(o.points) ? Math.max(...o.points.map((p: number[]) => +p[0])) : o.width ?? defaultOpeningWidth(raw, raw.floors[fi], o.type ?? 'window');
      return +o.offset < u - 1e-6 && +o.offset + +width > u + 1e-6;
    });
    if (j >= 0) {
      out.skipped.push({ wall: wallSrc(raw, { fi, wi }), at: point, why: `the joint is inside the ${openings[j].type ?? 'window'} ${openingSrc(raw, { fi, wi, j })}` });
      continue;
    }
    const r = splitWall(doc, { fi, wi }, u, corner);
    out.split.push({ wall: r.change.id, at: r.change.at, new: r.change.new });
    out.pins.push(...r.pins);
  }
}

/** Splits each wall of `wis` at its joints (with `only`: the joints those walls make). */
export function splitJoints(doc: HouseDocument, fi: number, wis: number[], unlocks: Unlock[], only?: Set<number>): SplitResult {
  const out: SplitResult = { split: [], skipped: [], pins: [] };
  const g = analyzeWalls(doc.house().floors[fi].walls);
  for (const wi of wis) {
    const at = joints(g, wi, only);
    if (!at.length) continue;
    // tried on a copy first: a measurement a person confirmed changes only with their unlock (#362)
    const trial = HouseDocument.parse(doc.toString()), tried: SplitResult = { split: [], skipped: [], pins: [] };
    cut(trial, fi, wi, at, tried);
    const hit = tried.split.length ? certaintyCheck(doc.raw(), trial.raw(), unlocks).violations : [];
    if (hit.length) {
      const why = `confirmed ${hit.map((v) => `${v.id}:${v.quantity}`).join(', ')} would change: unlock to split`;
      for (const c of tried.split) out.skipped.push({ wall: wallSrc(doc.raw(), { fi, wi }), at: c.at, why });
      out.skipped.push(...tried.skipped);
    } else cut(doc, fi, wi, at, out);
  }
  return out;
}
