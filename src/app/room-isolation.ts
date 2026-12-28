// What "isolate room" hides (#345): everything but the room, the walls round and in it (their doors and windows
// go with them) and what stands in it. Pure (no DOM): test/room-isolation.test.ts. The view and the way back are
// in room-view.ts.
import type { WallArc } from '../core/spec.ts';
import { wallFrame, wallLength } from './snap.ts';
import { uidKey, uids } from '../core/normalize.ts';
import type { Path } from '../core/document.ts';
import type { Floor } from '../core/spec.ts';
import { floorWalls } from './edits.ts';
import { floorObjects, insidePoly, type P } from './selection-set.ts';

const LISTS = ['walls', 'rooms', 'stairs', 'voids', 'blocks', 'chimneys', 'balconies', 'furniture', 'devices', 'lamps', 'motion', 'leaks', 'power'];
const SITE_LISTS = ['outdoor', 'features', 'ramps', 'roofs'];
/** How far from a room's edge a wall's middle line may be, past half its thickness. */
const NEAR = 0.12;
/** A wall runs along an edge when they share at least this much of it: a corner touch is not enough. */
const SHARED = 0.15;

type Wall = { from: P; to: P; thickness: number; arc?: WallArc };

/** Does the wall bound the room: along one of its edges, or standing inside it? */
export function boundsRoom(w: Wall, polys: P[][]): boolean {
  const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1], length = Math.hypot(dx, dy);
  if (!length) return false;
  for (const poly of polys) for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    if (Math.abs(ux * dy - uy * dx) / length > 0.05) continue;                       // not parallel
    const off = (p: P) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux);
    if (Math.max(off(w.from), off(w.to)) > w.thickness / 2 + NEAR) continue;
    const along = (p: P) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
    const [s, e] = [along(w.from), along(w.to)].sort((p, q) => p - q);
    if (Math.min(e!, L) - Math.max(s!, 0) > Math.min(SHARED, L / 2)) return true;
  }
  // a partition standing in the room
  return [0.25, 0.5, 0.75].some((f) => polys.some((q) => insidePoly(wallFrame(w, wallLength(w) * f).p, q)));
}

const middle = (pts: P[]): P => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];

/** The room's outlines on its floor, or null when there is no such room. */
export function roomPolys(floor: Floor, src: string): P[][] | null {
  const r = floor.rooms.find((x) => x.src === src);
  if (!r) return null;
  return r.points?.length ? [r.points as P[]] : r.rects.map((q): P[] => [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]]);
}

/** The places in the house file of everything "isolate room" hides; floor is floor `fi`, normalized. */
export function outsideRoom(raw: any, floor: Floor, fi: number, src: string): Path[] | null {
  const polys = roomPolys(floor, src);
  if (!polys) return null;
  const objects = new Map(floorObjects(raw, floor, fi).map((o) => [o.ref, o]));
  const walls = new Map(floorWalls(raw, fi).map((w) => [w.src, w]));
  const ids = uids(raw), key = floor.rooms.find((r) => r.src === src)!.key;
  const out: Path[] = [];
  const inside = (p: P) => polys.some((q) => insidePoly(p, q));
  (raw.floors ?? []).forEach((f: any, i: number) => {
    for (const list of LISTS) (Array.isArray(f?.[list]) ? f[list] : []).forEach((entry: any, k: number) => {
      const path: Path = ['floors', i, list, k];
      if (i !== fi) return void out.push(path);
      const at = `${floor.id}.${list}[${k}]`;
      let keep = false;
      if (list === 'walls') { const w = walls.get(at); keep = !!w && boundsRoom(w, polys); }
      else if (list === 'rooms') keep = at === src;
      else {
        const o = objects.get(ids.get(uidKey(String(floor.id), list, k)) ?? at) ?? objects.get(at);
        // a sensor without a place of its own stands in the room it names
        if (list === 'motion' && !Array.isArray(entry?.at)) keep = entry?.room === key;
        else if (o) keep = o.polys.some((q) => inside(middle(q))) || inside(o.centre)
          || ((list === 'stairs' || list === 'voids') && o.polys.some((q) => q.some((p) => inside(middle([p, o.centre])))));
      }
      if (!keep) out.push(path);
    });
  });
  for (const list of SITE_LISTS) (Array.isArray(raw.site?.[list]) ? raw.site[list] : []).forEach((_: unknown, k: number) => out.push(['site', list, k]));
  if (raw.site?.roof && typeof raw.site.roof === 'object') out.push(['site', 'roof']);
  return out;
}

/** Rooms the action search offers to isolate (#345): after "isolate" (or "isolera"), those whose name starts with
 *  the rest; without the word, only a room named exactly. `asked`: the word was there, so nothing else is searched. */
export function roomsToIsolate<T extends { name: string }>(text: string, rooms: T[]): { asked: boolean; rooms: T[] } {
  const said = text.trim().toLocaleLowerCase();
  const verb = /^(isolate( room)?|isolera( rum(met)?)?|visa bara( rummet)?)(\s+|$)/.exec(said);
  const rest = verb ? said.slice(verb[0].length).trim() : said;
  const hit = rooms.filter((r) => (verb ? r.name.toLocaleLowerCase().startsWith(rest) : r.name.toLocaleLowerCase() === rest));
  return { asked: !!verb, rooms: hit };
}
