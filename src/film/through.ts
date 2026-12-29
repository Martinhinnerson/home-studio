// Where a film's camera goes through things (#936): the way between two views is a straight line, also through a stair or a
// sideboard, and there the film shows the inside of it. Found before anything is drawn, by what `photo` asks of its one
// camera (photo/stand.ts); here it is a warning only. Pure.
import type { House } from '../core/spec.ts';
import { stuckIn, type Stuck } from '../geom/camera-place.ts';
import type { V3 } from '../geom/mesh.ts';
import { aroundModel, stuckInPhoto } from '../photo/stand.ts';
import type { Stage } from './lights.ts';
import type { Moment, Scene } from './plan.ts';

/** Seconds from one look to the next, and the metres that make it sooner: an inner wall is hardly thicker. */
const OFTEN = 0.25, STEP = 0.12;
/** One stretch inside one thing; seconds into the walk. */
export interface Through { from: number; to: number; what: string }

export function goesThrough(house: House, stages: readonly Pick<Stage, 'nodes' | 'g'>[], scenes: readonly Scene[], moments: readonly Moment[]): Through[] {
  const out: Through[] = [], sceneOf = new Map(scenes.flatMap((s, k) => s.moments.map((i) => [i, k] as const)));
  const ask = scenes.map((s, k): ((eye: V3) => Stuck | null) => {
    const { nodes, g } = stages[k]!; if (!s.open) return stuckInPhoto(house, nodes, g);
    const around = { ...aroundModel(g), open: true }; return (eye) => stuckIn(house, nodes, eye, around);
  });
  const place = (i: number): V3 => moments[i]!.camera.position;
  let now: Through | null = null, asked = { at: '', found: null as string | null }, t = 0, p: V3 = [0, 0, 0];
  for (const [i, m] of moments.entries()) {
    const k = sceneOf.get(i)!, was = moments[i - 1], cut = was?.take !== m.take;
    if (cut) now = null;
    // between frames that are far apart too: another number of frames a second must not find other things
    const n = cut ? 1 : Math.max(1, Math.ceil(Math.hypot(...place(i).map((v, c) => v - place(i - 1)[c]!)) / STEP));
    for (let j = 1; j <= n; j++) {
      const f = j / n, eye = (cut ? place(i) : place(i).map((v, c) => place(i - 1)[c]! * (1 - f) + v * f)) as V3, at = cut ? m.t : was!.t * (1 - f) + m.t * f;
      if (!cut && i < moments.length - 1 && at - t < OFTEN && Math.hypot(...eye.map((v, c) => v - p[c]!)) < STEP - 1e-6) continue;
      t = at; p = eye;
      const key = JSON.stringify([k, eye]); if (asked.at !== key) asked = { at: key, found: ask[k]!(eye)?.what ?? null };
      if (!asked.found) now = null; else if (now && now.what === asked.found) now.to = at; else out.push(now = { from: at, to: at, what: asked.found });
    }
  }
  return out;
}

const s1 = (v: number) => String(Math.round(v * 10) / 10);
/** `start`: the seconds of the title card before the walk. */
export const throughText = (t: Through, start = 0): string => `at ${s1(t.from + start)}${s1(t.to + start) === s1(t.from + start) ? '' : ` to ${s1(t.to + start)}`} s the camera goes through ${t.what}`;
