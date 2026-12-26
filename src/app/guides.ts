// Construction guides (#211): endless helper lines parallel to a wall, at a distance from its face or
// centre line. Pure geometry in house metres, plus the session's list of guides. Guides are editor state:
// they are never written to the house file, never an undo step and never exported.
import { dist, project, r3, snapAxis, snapKey, wallFrame, wallLength, type P, type SnapCandidate, type SnapKind, type WallLine } from './snap.ts';
import { msg, t } from './i18n.ts';

/** What a guide's distance is measured from. */
export type GuideFrom = 'face' | 'centre';

export interface GuideSpec {
  /** The wall it was pulled from, as it was then: a guide stays put when the wall changes later. */
  wall: Pick<WallLine, 'src' | 'from' | 'to' | 'thickness'>;
  /** 1: left of the wall (seen from its `from`), -1: right. */
  side: 1 | -1;
  from: GuideFrom;
  /** metres, 0 or more */
  offset: number;
  /** `wall` is not a wall but a line without thickness (#376): the one square to a wall through its end
   *  (left of it is into the wall), or another guide as it was. */
  of?: 'end' | 'guide';
}
export interface Guide extends GuideSpec { id: string }

/** An endless line: a point on it and its unit direction. */
export interface Line { o: P; u: P }

const EPS = 1e-6;

/** The line parallel to a wall's centre line, `d` metres to its left (negative: right). */
export function parallel(w: { from: P; to: P }, d: number): Line {
  const len = dist(w.from, w.to) || 1e-9;
  const u: P = [(w.to[0] - w.from[0]) / len, (w.to[1] - w.from[1]) / len];
  return { o: [w.from[0] - u[1] * d, w.from[1] + u[0] * d], u };
}

export function guideLine(g: GuideSpec): Line {
  return parallel(g.wall, g.side * (g.offset + (g.from === 'face' ? g.wall.thickness / 2 : 0)));
}

/** Signed distance from the line (positive on its left) and the nearest point on it. */
export function toLine(p: P, l: Line): { d: number; foot: P } {
  const x = p[0] - l.o[0], y = p[1] - l.o[1], t = x * l.u[0] + y * l.u[1];
  return { d: -x * l.u[1] + y * l.u[0], foot: [l.o[0] + l.u[0] * t, l.o[1] + l.u[1] * t] };
}

/** Where two lines cross; null when they are parallel. */
export function cross(a: Line, b: Line): P | null {
  const den = a.u[0] * b.u[1] - a.u[1] * b.u[0];
  if (Math.abs(den) < EPS) return null;
  const s = ((b.o[0] - a.o[0]) * b.u[1] - (b.o[1] - a.o[1]) * b.u[0]) / den;
  return [a.o[0] + a.u[0] * s, a.o[1] + a.u[1] * s];
}

/** The guide a pointer at p pulls out of a wall: on the pointer's side, its distance rounded to `step`
 *  (0: to the millimetre). A pointer inside the wall gives distance 0, never a negative one. */
export function pull(p: P, wall: GuideSpec['wall'], from: GuideFrom, step = 0): GuideSpec {
  const { d } = project(p, wall);
  const raw = Math.max(0, Math.abs(d) - (from === 'face' ? wall.thickness / 2 : 0));
  return { wall, side: d < 0 ? -1 : 1, from, offset: r3(step > 0 ? Math.round(raw / step) * step : raw) };
}

/** The line square to a wall through the end nearest `t` metres along it, for guides square to the wall. */
export function squareBase(w: WallLine, t: number): Pick<GuideSpec, 'wall' | 'of'> {
  const L = wallLength(w), far = t > L / 2, { p, u } = wallFrame(w, far ? L : 0), k = far ? 1 : -1;
  const v: P = [-u[1] * k, u[0] * k];
  return { of: 'end', wall: { src: w.src, from: [p[0] - v[0], p[1] - v[1]], to: [p[0] + v[0], p[1] + v[1]], thickness: 0 } };
}

/** The line of a guide, for another guide pulled from it. */
export function guideBase(g: GuideSpec): Pick<GuideSpec, 'wall' | 'of'> {
  const { o, u } = guideLine(g), len = dist(g.wall.from, g.wall.to);
  return { of: 'guide', wall: { src: g.wall.src, from: o, to: [o[0] + u[0] * len, o[1] + u[1] * len], thickness: 0 } };
}

/** How far a wall dragged `k` metres along its normal `n` goes so that its centre line or a face lies on a
 *  guide that runs along it: the nearest within tol, or null. */
export function wallOnGuide(w: Pick<WallLine, 'from' | 'to' | 'thickness'>, n: P, k: number, guides: readonly Guide[], tol: number): { k: number; id: string } | null {
  let best: { k: number; id: string } | null = null, bd = tol;
  const L = dist(w.from, w.to), mid: P = [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2];
  for (const g of guides) {
    const l = guideLine(g);
    if (Math.abs(l.u[0] * n[0] + l.u[1] * n[1]) * L > 0.002) continue;       // not along the wall
    const { foot } = toLine(mid, l), at = (foot[0] - mid[0]) * n[0] + (foot[1] - mid[1]) * n[1];
    for (const c of [at, at - w.thickness / 2, at + w.thickness / 2]) if (Math.abs(c - k) < bd - EPS) { bd = Math.abs(c - k); best = { k: c, id: g.id }; }
  }
  return best;
}

/** Where a guide crosses a straight wall's centre line, in metres along it; a guide nearly along the wall doesn't. */
export function alongWall(g: GuideSpec, w: WallLine): number | null {
  if (w.arc) return null;
  const l = guideLine(g), c = parallel(w, 0), at = Math.abs(l.u[0] * c.u[1] - l.u[1] * c.u[0]) > 0.1 ? cross(l, c) : null;
  return at && project(at, w).t;
}

/** The guide nearest p within tol metres. */
export function guideAt<G extends GuideSpec>(p: P, guides: readonly G[], tol: number): G | null {
  let best: G | null = null, bd = tol;
  for (const g of guides) {
    const d = Math.abs(toLine(p, guideLine(g)).d);
    if (d <= bd) { bd = d; best = g; }
  }
  return best;
}

export interface GuideSnapOptions {
  /** reach in metres: the tool's screen pixels at this zoom */
  tolerance: number;
  walls?: readonly WallLine[];
  /** the snap step; along an east-west or north-south guide the point keeps to it */
  grid?: number;
  /** the last point drawn: lines square to the wall it stands on cross the guides too */
  anchor?: P;
  exclude?: readonly string[];
  previous?: Pick<SnapCandidate, 'target' | 'kind' | 'detail'> | null;
  hysteresis?: number;
  /** a crossing with a wall's face gives the crossing with its centre line, where a drawn wall joins it */
  toCentre?: boolean;
}

/** The snap candidates the guides add at p: on a guide, and where it crosses another guide, a wall (its
 *  centre line and faces) or the square line from the anchor's wall. For snapCandidates' `extra`.
 *  `distance` is to the line or crossing itself, before the grid or `toCentre` moves the point. */
export function guideCandidates(p: P, guides: readonly Guide[], o: GuideSnapOptions): SnapCandidate[] {
  if (!guides.length) return [];
  const out: SnapCandidate[] = [];
  const prev = o.previous ? snapKey(o.previous) : null, hyst = o.hysteresis ?? o.tolerance / 4;
  const add = (c: SnapCandidate, reach: number) => {
    if (c.distance <= reach + (snapKey(c) === prev ? hyst : 0) + EPS) out.push(c);
  };
  // a pointer in reach of two square lines is in reach of their crossing
  const crossReach = o.tolerance * Math.SQRT2;
  const crossing = (target: string, detail: string, at: P | null, point = at) => {
    if (at && point) add({ target, kind: 'guide-intersection', detail, distance: dist(p, at), point }, crossReach);
  };
  const walls = (o.walls ?? []).filter((w) => !o.exclude?.includes(w.src) && dist(w.from, w.to) > 1e-4);
  const squares = o.anchor ? walls.flatMap((w) => {
    const a = project(o.anchor!, w), { u } = parallel(w, 0);
    const on = Math.abs(a.d) <= w.thickness / 2 + EPS && a.t >= -EPS && a.t <= a.len + EPS;
    return on ? [{ src: w.src, line: { o: o.anchor!, u: [-u[1], u[0]] as P } }] : [];
  }) : [];
  guides.forEach((g, i) => {
    const l = guideLine(g), { d, foot } = toLine(p, l);
    add({ target: g.id, kind: 'guide', distance: Math.abs(d), point: onGrid(foot, l, o.grid ?? 0) }, o.tolerance);
    for (const h of guides.slice(i + 1)) crossing(`${g.id}|${h.id}`, 'guide', cross(l, guideLine(h)));
    for (const w of walls) {
      const centre = cross(l, parallel(w, 0));
      if (!centre) continue;
      for (const [detail, off] of [['line', 0], ['left', w.thickness / 2], ['right', -w.thickness / 2]] as const) {
        const at = cross(l, parallel(w, off))!, { t, len } = project(at, w), past = off ? w.thickness / 2 : 0;
        if (t >= -past - EPS && t <= len + past + EPS) crossing(`${g.id}|${w.src}`, detail, at, o.toCentre ? centre : at);
      }
    }
    for (const s of squares) crossing(`${g.id}|${s.src}`, 'square', cross(l, s.line));
  });
  return out;
}

/** A point on a level or upright line, moved along it to the grid. */
export function onGrid(p: P, l: Line, step: number): P {
  if (!(step > 0)) return p;
  if (Math.abs(l.u[1]) < EPS) return [r3(Math.round(p[0] / step) * step), p[1]];
  if (Math.abs(l.u[0]) < EPS) return [p[0], r3(Math.round(p[1] / step) * step)];
  return p;
}

/** A segment from a to p on a guide that is nearly level or upright: the point on the guide that makes it
 *  exactly so. Null when it isn't nearly so, or the guide runs along that axis. */
export function axisOnGuide(a: P, p: P, g: GuideSpec, deg = 8): P | null {
  const q = snapAxis(a, p, deg);
  if (q === p) return null;
  const at = cross(guideLine(g), { o: a, u: Math.abs(q[1] - a[1]) < 1e-9 ? [1, 0] : [0, 1] });
  return at && dist(at, p) <= dist(a, p) / 4 ? at : null;
}

/** The guides a candidate stands on. */
export function guidesOf(c: SnapCandidate | null | undefined): string[] {
  return c?.kind === 'guide' || c?.kind === 'guide-intersection' ? c.target.split('|').filter((id) => id.startsWith('guide-')) : [];
}

const SNAP_WORDS: Record<Exclude<SnapKind, 'guide-intersection'>, string> = {
  endpoint: msg('end|snap'), intersection: msg('crossing|snap'), midpoint: msg('middle|snap'), centre: msg('centre|snap'),
  perpendicular: msg('square to it|snap'), 'on-wall-line': msg('wall line|snap'), 'on-wall-face': msg('wall face|snap'),
  extension: msg('in line with|snap'), grid: msg('grid|snap'), guide: msg('guide|snap'),
};

/** How the active snap reads beside the pointer. */
export function snapName(c: SnapCandidate): string {
  if (c.kind !== 'guide-intersection') return t(SNAP_WORDS[c.kind]);
  return t('guide × ') + t({ guide: SNAP_WORDS.guide, square: msg('square to wall'), axis: msg('axis|snap') }[c.detail ?? ''] ?? 'wall');
}

const same = (a: Line, b: Line) => Math.abs(a.u[0] * b.u[1] - a.u[1] * b.u[0]) < EPS && Math.abs(toLine(b.o, a).d) < 5e-4;

/** The guides of an editing session, by floor id. */
export class GuideSet {
  private floors = new Map<string, Guide[]>();
  private last = 0;

  list(floor: string): readonly Guide[] { return this.floors.get(floor) ?? []; }
  get count(): number { return [...this.floors.values()].reduce((n, l) => n + l.length, 0); }

  /** Add a guide; the one already on that line, if there is one. */
  add(floor: string, spec: GuideSpec): Guide {
    const line = guideLine(spec), old = this.list(floor).find((g) => same(guideLine(g), line));
    if (old) return old;
    const g: Guide = { ...spec, id: `guide-${++this.last}` };
    this.floors.set(floor, [...this.list(floor), g]);
    return g;
  }
  update(floor: string, id: string, spec: GuideSpec): void {
    this.floors.set(floor, this.list(floor).map((g) => (g.id === id ? { ...spec, id } : g)));
  }
  remove(floor: string, id: string): void {
    this.floors.set(floor, this.list(floor).filter((g) => g.id !== id));
  }
  clear(): void { this.floors.clear(); }
}
