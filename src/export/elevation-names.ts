// Which way a wall's face looks, and what the face is called on a drawing (#719): a facade by the compass side it
// looks to ('North facade'), an inner face by its room and wall ('Kitchen, east wall'). Without a known north
// (site.geo) the sides are the plan's: top, bottom, left, right. No wall ids or places in the file. Pure.

import { arcPoint } from '../geom/arc.ts';
import { dirToSite } from '../core/frame.ts';
import { floorTitle } from '../core/outbuild.ts';
import { wallAxis } from '../core/electrical.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import type { Floor, House, P2, Side, Wall } from '../core/spec.ts';
import type { SheetWords } from './sheet-words.ts';

export type Face = 'inner' | 'outer' | 'left' | 'right';
export const facesOf = (w: Wall): Face[] => (w.outer ? ['inner', 'outer'] : ['left', 'right']);

export const COMPASS: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const PLAN: Record<Side, 'top' | 'right' | 'bottom' | 'left'> = { n: 'top', e: 'right', s: 'bottom', w: 'left' };
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]!;

/** The plan side nearest to a direction. */
export const sideOf = (n: P2): Side => (Object.keys(COMPASS) as Side[]).reduce((b, s) => (dot(COMPASS[s], n) > dot(COMPASS[b], n) + 1e-9 ? s : b), 'n' as Side);
/** The compass word of a direction given in site coordinates; null when the house does not say where north is. */
export function compassWord(house: House, v: P2): string | null {
  const geo = house.site.geo;
  if (!geo) return null;
  return DIRS[((Math.round((Math.atan2(v[0], v[1]) * 180 / Math.PI + geo.north) / 45) % 8) + 8) % 8]!;
}

/** The wall's `from` point and direction. */
export function fromDir(w: Wall): { from: P2; dir: P2; length: number; t: number } {
  const ax = wallAxis(w);
  if (w.line) {
    const [a, b] = w.line, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { from: a, dir: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], length: ax.length, t: ax.thickness };
  }
  // a curved wall (#476): unrolled along its arc, in the chord's direction
  return { from: ax.origin, dir: ax.u, length: w.arc ? w.arc.length : ax.length, t: ax.thickness };
}

/** The way a face looks, in the floor's own coordinates; null for an inner or outer face of a wall that has none. */
export function faceNormal(f: Floor, w: Wall, face: Face): P2 | null {
  const { from, dir, length } = fromDir(w), left: P2 = [-dir[1], dir[0]], right: P2 = [dir[1], -dir[0]];
  if (face === 'left') return left;
  if (face === 'right') return right;
  if (!w.outer) return null;
  // outwards: the wall's `out`, else away from the middle of the floor's outer walls
  let out: P2;
  if (w.out) out = dot(left, COMPASS[w.out]) >= 0 ? left : right;
  else {
    const outs = f.walls.filter((x) => x.outer).map((x) => x.rect);
    const c: P2 = [(Math.min(...outs.map((r) => r[0])) + Math.max(...outs.map((r) => r[2]))) / 2, (Math.min(...outs.map((r) => r[1])) + Math.max(...outs.map((r) => r[3]))) / 2];
    out = dot(left, [from[0] + dir[0] * length / 2 - c[0], from[1] + dir[1] * length / 2 - c[1]]) >= 0 ? left : right;
  }
  return face === 'outer' ? out : [-out[0], -out[1]];
}

/** The rooms on side `n` of a wall, at most the two along most of it, from left to right as seen facing `look`. */
function roomsAlong(rooms: { name: string; contains(p: P2): boolean }[], w: Wall, n: P2, look: P2): string[] {
  const { from, dir, length, t } = fromDir(w), off = t / 2 + 0.06, N = Math.max(4, Math.min(60, Math.ceil(length / 0.25)));
  const seen = new Map<string, { n: number; at: number }>(), right = dot(dir, [look[1], -look[0]]) >= 0 ? 1 : -1, left = dot([-dir[1], dir[0]], n) > 0;
  for (let i = 0; i < N; i++) {
    const s = (i + .5) / N * length;
    const p: P2 = w.arc ? arcPoint(w.arc, s, left ? off : -off) as P2 : [from[0] + dir[0] * s + n[0] * off, from[1] + dir[1] * s + n[1] * off];
    const r = rooms.find((x) => x.contains(p));
    if (r) { const e = seen.get(r.name) ?? { n: 0, at: s * right }; e.n++; seen.set(r.name, e); }
  }
  return [...seen].filter(([, e]) => e.n >= N * .1).sort((a, b) => b[1].n - a[1].n).slice(0, 2).sort((a, b) => a[1].at - b[1].at).map(([name]) => name);
}

export const faceKey = (src: string, face: Face): string => `${src}|${face}`;

/** What every wall face of the house is called, by faceKey: no two the same. */
export function faceNames(house: House, { say }: SheetWords): Map<string, string> {
  const drawn = house.floors.filter((f) => f.walls.length), cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const roomCount = new Map<string, number>();
  for (const f of drawn) for (const name of new Set(f.rooms.map((r) => r.name || r.key))) roomCount.set(name, (roomCount.get(name) ?? 0) + 1);
  const all: { key: string; name: string; more: string }[] = [];
  for (const f of drawn) {
    const title = floorTitle(f), on = drawn.length > 1 ? ` · ${title}` : '';
    const rooms = f.rooms.flatMap((r) => { try { const g = roomGeometry(r); return [{ name: r.name || r.key, contains: (p: P2) => g.contains(p) }]; } catch { return []; } });
    for (const w of f.walls) for (const face of facesOf(w)) {
      const n = faceNormal(f, w, face)!, site = dirToSite(f.frame, n) as P2;
      if (face === 'outer') {
        const dir = compassWord(house, site);
        all.push({ key: faceKey(w.src, face), name: say(dir ? `${cap(dir)} facade` : `Facade, ${PLAN[sideOf(n)]} side`) + on, more: roomsAlong(rooms, w, [-n[0], -n[1]], [-n[0], -n[1]]).join(', ') });
        continue;
      }
      // seen from the room, the wall is on the side its face looks away from
      const dir = compassWord(house, [-site[0], -site[1]]), wall = say(`${dir ?? PLAN[sideOf([-n[0], -n[1]])]} wall`), inside = roomsAlong(rooms, w, n, [-n[0], -n[1]]);
      const room = inside.join(' / ');
      all.push({ key: faceKey(w.src, face), name: room ? `${room}, ${wall}${inside.some((r) => roomCount.get(r)! > 1) ? on : ''}` : cap(wall) + on, more: '' });
    }
  }
  // two walls of one side: a facade also says the rooms behind it, then they are numbered
  const count = (k: (x: typeof all[number]) => string) => { const c = new Map<string, number>(); for (const x of all) c.set(k(x), (c.get(k(x)) ?? 0) + 1); return c; };
  const first = count((x) => x.name);
  for (const x of all) if (first.get(x.name)! > 1 && x.more) x.name += ` · ${x.more}`;
  const second = count((x) => x.name), used = new Map<string, number>();
  return new Map(all.map((x) => {
    if (second.get(x.name)! < 2) return [x.key, x.name];
    const i = (used.get(x.name) ?? 0) + 1;
    used.set(x.name, i);
    return [x.key, `${x.name} (${i})`];
  }));
}

/** Which way a section or an inner face is seen, for the title block. `v`: site coordinates. */
export function lookingText(house: House, v: P2, { say }: SheetWords): string {
  const dir = compassWord(house, v);
  return dir ? say('looking {side}', { side: say(dir) }) : say(`looking towards the ${PLAN[sideOf(v)]} of the plan`);
}
