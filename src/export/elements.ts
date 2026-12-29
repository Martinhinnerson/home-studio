// The building elements the viewer can show information about (doors, windows, room floors), and
// the walls for its see-through walls and wall editing. Built from the building data each floor
// records (BimFloor). Port of ha-home-studio builder/home_studio_ha/elements.py: same ids, names and keys.
//
// Element ids are stable as long as the house keeps its names and walls:
//   door:<name>                     e.g. door:front-door
//   door:<building>:<name>          a detached building's door whose name another building's door has (#609)
//   window:<floor>:<room>:<dir><n>  e.g. window:ground:kitchen:n1 (dir n/s/e/w: the way it looks out;
//                                   n counts west->east or south->north; room "outside" when none)
//   floor:<floor>:<room>            a room's floor
// What people add to an element (manufacturer, links, notes, build-up) is in the register, keyed by
// the same id.

import type { BimFloor, BimWall } from '../geom/scene.ts';
import type { House } from '../core/spec.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { doorBaseId, slug } from '../core/element-ids.ts';

type Dir = 'n' | 's' | 'e' | 'w';
type Rect = [number, number, number, number];
type BimRoom = BimFloor['rooms'][number];

const DIR_NAME: Record<Dir, string> = { n: 'north', s: 'south', e: 'east', w: 'west' };

interface Words {
  window: string;
  floor: string;
  outside: string;
  dirs: Record<Dir, string>;
  letters: Record<Dir, string>;
}

// Names and id letters in the house's language (house file `language`). Ids use the same words, so a
// house keeps the ids its register was written with.
const WORDS: Record<string, Words> = {
  en: { window: 'Window', floor: 'Floor', outside: 'outside', dirs: DIR_NAME,
        letters: { n: 'n', s: 's', e: 'e', w: 'w' } },
  sv: { window: 'Fönster', floor: 'Golv', outside: 'ute', dirs: { n: 'norr', s: 'söder', e: 'öster', w: 'väster' },
        letters: { n: 'n', s: 's', e: 'o', w: 'v' } },
};

/** Python's round(x, n): to n decimals, exact halves to even. */
export function pyRound(x: number, n = 0): number {
  if (!Number.isFinite(x)) return x;
  // x's exact value as M / 2^e, so the nearest decimal is found exactly (toFixed differs between engines)
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  const hi = dv.getUint32(0), lo = dv.getUint32(4), bexp = (hi >>> 20) & 0x7ff;
  let M = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (bexp) M |= 1n << 52n;
  let e = 1075 - (bexp || 1);                          // x = ±M · 2^-e
  if (hi >>> 31) M = -M;
  let num = M * 10n ** BigInt(n), den = 1n;            // x · 10^n = num / 2^e
  if (e < 0) { num <<= BigInt(-e); e = 0; }
  den <<= BigInt(e);
  let q = num / den, r = num - q * den;                // truncated towards zero
  if (r < 0n) { q -= 1n; r += den; }                   // floor
  const twice = 2n * r;
  if (twice > den || (twice === den && q % 2n !== 0n)) q += 1n;   // nearest, exact halves to even
  const out = Number(q) / 10 ** n;
  return Object.is(out, -0) ? 0 : out;
}

export { slug };

function roomAt(rooms: BimRoom[], x: number, y: number): BimRoom | null {
  for (const r of rooms)
    for (const [x0, y0, x1, y1] of r.rects)
      if (x0 - 1e-3 <= x && x <= x1 + 1e-3 && y0 - 1e-3 <= y && y <= y1 + 1e-3) return r;
  return null;
}

const r3 = (v: number) => pyRound(v, 3);

interface Win { room: BimRoom | null; dir: Dir; pos: number; box: number[]; sill: number; head: number; width: number; depth: number; src: string | null }

/** The elements of every floor ({key: bim}, in floor order), a list of plain objects for twin.json. */
/** Writes each room floor's `size.area` as the floor inside the walls (#712); it is made from the outline otherwise. */
export function insideAreas(elements: Record<string, unknown>[], house: House): Record<string, unknown>[] {
  for (const e of elements) {
    if (e.kind !== 'floor') continue;
    const f = house.floors.find((x) => x.id === e.floor), room = f?.rooms.find((r) => r.key === e.room);
    const inside = f && room && insideOrNull(f, room);
    if (inside) e.size = { area: pyRound(inside.area, 2) };
  }
  return elements;
}

export function makeElements(floors: Record<string, BimFloor>, language = 'en'): Record<string, unknown>[] {
  const W = WORDS[language] ?? WORDS.en;
  const out: Record<string, unknown>[] = [];
  for (const [fk, f] of Object.entries(floors)) {
    const z = f.z, usual: [number, number] = [f.sill ?? 0.9, f.head ?? 2.1];
    const rooms = f.rooms ?? [];
    const wins: Win[] = [];
    const side = (pts: ((d: number) => [number, number])[]): BimRoom | null => {
      for (const dist of [0.12, 0.3, 0.6, 0.9])
        for (const p of pts) {
          const r = roomAt(rooms, ...p(dist));
          if (r) return r;
        }
      return null;
    };
    for (const w of f.walls ?? []) {
      if (w.kind !== 'wall' || (w.angle !== undefined && w.angle !== null)) continue;   // walls at an angle: no tap boxes yet
      const [xa, ya, xb, yb] = w.rect;
      for (const [i, [a, b, kind]] of (w.ops ?? []).entries()) {
        if (kind !== 'window') continue;
        const [sill, head] = w.op_heights?.[i] ?? usual;
        const m = (a + b) / 2, us = [m, a + 0.1, b - 0.1];
        let room: BimRoom | null, d: Dir, box: number[];
        if (w.horiz) {
          const s_ = side(us.map((u) => (dd: number): [number, number] => [u, ya - dd]));
          const n_ = side(us.map((u) => (dd: number): [number, number] => [u, yb + dd]));
          [room, d] = s_ && !n_ ? [s_, 'n'] : n_ && !s_ ? [n_, 's'] : [s_ ?? n_, 'n'];
          box = [a, ya, z + sill, b, yb, z + head];
        } else {
          const w_ = side(us.map((u) => (dd: number): [number, number] => [xa - dd, u]));
          const e_ = side(us.map((u) => (dd: number): [number, number] => [xb + dd, u]));
          [room, d] = w_ && !e_ ? [w_, 'e'] : e_ && !w_ ? [e_, 'w'] : [w_ ?? e_, 'e'];
          box = [xa, a, z + sill, xb, b, z + head];
        }
        wins.push({ room, dir: d, pos: m, box, sill, head, width: b - a, depth: w.horiz ? yb - ya : xb - xa, src: w.src ?? null });
      }
    }
    const key = (v: Win) => v.room ? v.room.key : '';
    wins.sort((p, q) => key(p) < key(q) ? -1 : key(p) > key(q) ? 1 : p.dir < q.dir ? -1 : p.dir > q.dir ? 1 : p.pos - q.pos);
    const seen = new Map<string, number>();
    for (const wi of wins) {
      const rk = wi.room ? wi.room.key : W.outside;
      const k = rk + '\u0000' + wi.dir;
      const n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      const label = wi.room ? wi.room.label + ' ' : '';
      out.push({
        id: `window:${fk}:${slug(rk)}:${W.letters[wi.dir]}${n}`, kind: 'window', floor: fk,
        name: `${W.window} ${label}${W.dirs[wi.dir]}${n === 1 ? '' : ' ' + n}`,
        room: wi.room ? wi.room.key : null, box: wi.box.map(r3),
        size: { width: r3(wi.width), height: r3(wi.head - wi.sill), sill: wi.sill, wall: r3(wi.depth) },
        src: wi.src,
      });
    }
    for (const d of f.doors ?? []) {
      const [hx, hy] = d.hinge;
      let room: BimRoom | null = null;
      for (const [ox, oy] of [[0.2, 0.2], [-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2]]) {
        room = roomAt(rooms, hx + ox, hy + oy);
        if (room) break;
      }
      const name = d.name;
      out.push({
        id: d.element ?? doorBaseId(name, language),   // element: a detached building's own id where the name clashes (#609)
        kind: 'door', floor: fk, name,
        object: d.object ?? name, room: room ? room.key : null, entity: d.entity ?? null,
        size: { width: r3(d.width), height: d.height ?? f.door_h ?? 2.05 }, outer: d.outer ?? false,
        src: d.src ?? null,
      });
    }
    for (const r of rooms) {
      const pts = r.points;
      let area: number;
      if (pts && pts.length) {
        let s = 0;
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length];
          s += a[0] * b[1] - b[0] * a[1];
        }
        area = Math.abs(s) / 2;
      } else area = r.rects.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
      out.push({
        id: `floor:${fk}:${slug(r.key)}`, kind: 'floor', floor: fk, name: W.floor + ' ' + r.label,
        room: r.key, z, rects: r.rects.map((rc) => rc.map(r3)),
        size: { area: pyRound(area, 2) }, src: r.src ?? null,
      });
    }
  }
  const count = new Map<string, number>();
  for (const e of out) count.set(e.id as string, (count.get(e.id as string) ?? 0) + 1);
  const dup = [...count].filter(([, n]) => n > 1).map(([id]) => id).sort();
  if (dup.length) throw new Error('elements with the same id (door names are unique within a building, room keys within a floor: rename the clashing door or room): ' + dup.join(', '));
  return out;
}

/** The walls per floor for the viewer's see-through walls and its wall editing:
 *  {floor: [{rect, outer, out, z, h, horiz, src, skin, line ...}]} (src: the house file's wall; skin:
 *  its façade; line: [from, to, thickness], the house file's centre line, on a straight wall).
 *  outer: looking straight out from one of its faces, no other wall comes (the outside is there);
 *  out: that face (n/s/e/w). Façade skins are always outer. A wall's finish travels with it. */
export function makeWalls(floors: Record<string, BimFloor>): Record<string, Record<string, unknown>[]> {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const [fk, f] of Object.entries(floors)) {
    const z = f.z, h = f.ceiling || 2.6;
    const rects = (f.walls ?? []).filter((w) => w.kind === 'wall' || w.kind === 'skin');
    const blocked = (px: number, py: number, dx: number, dy: number, me: BimWall): boolean => {
      for (const w of rects) {
        if (w === me) continue;
        const [x0, y0, x1, y1] = w.rect;
        if (dx && y0 <= py && py <= y1 && (dx > 0 ? x0 > px : x1 < px)) return true;
        if (dy && x0 <= px && px <= x1 && (dy > 0 ? y0 > py : y1 < py)) return true;
      }
      return false;
    };
    const ws: Record<string, unknown>[] = [];
    for (const w of rects) {
      const [x0, y0, x1, y1] = w.rect;
      const free: Record<Dir, number> = { n: 0, s: 0, e: 0, w: 0 };
      for (const t of [0.25, 0.5, 0.75]) {
        if (w.horiz) {
          const u = x0 + (x1 - x0) * t;
          free.n += +!blocked(u, y1, 0, 1, w);
          free.s += +!blocked(u, y0, 0, -1, w);
        } else {
          const u = y0 + (y1 - y0) * t;
          free.e += +!blocked(x1, u, 1, 0, w);
          free.w += +!blocked(x0, u, -1, 0, w);
        }
      }
      const best = Math.max(...Object.values(free));
      let o: string | null = best ? (Object.keys(free) as Dir[]).find((k) => free[k] === best)! : null;
      if (w.kind === 'skin') o = w.side || o;
      const e: Record<string, unknown> = { rect: ([x0, y0, x1, y1] as Rect).map(r3), outer: Boolean(o), z, h: w.height ?? h, horiz: Boolean(w.horiz) };
      if (o) e.out = o;
      if (w.src) e.src = w.src;                     // the house file's wall (the viewer's wall editing)
      if (w.kind === 'skin') {
        e.skin = true;
        // its look, for the viewer's preview of a moved wall: the façade's material from the floor
        // up, and the plinth's below it (down to z0, the garden)
        e.mat = w.mat ?? null;
        e.z0 = w.z0 ?? 0;
        if ((w.z0 || 0) < 0 && w.plinth) e.plinth = w.plinth;
      }
      if (w.line) {
        e.line = w.line;
        e.ops = (w.ops ?? []).map((op) => [r3(op[0]), r3(op[1]), op[2]]);
        e.mat = w.mat ?? null;
        if (w.finish && Object.keys(w.finish).length) e.finish = w.finish;   // its faces' colours, by side (n/s/e/w)
        e.sill = f.sill ?? 0.9;
        e.head = f.head ?? 2.1;
        e.door_h = f.door_h ?? 2.1;
      }
      if (w.kind === 'wall' && w.bands) e.bands = w.bands;   // finish bands per face; `finish` stays as it was
      if (w.kind === 'wall' && w.arc) {               // a curved wall (#476): its arc, ops along it; origin/angle/length are its chord's
        e.arc = w.arc;
        e.origin = w.origin; e.angle = w.angle; e.length = w.length; e.thickness = w.thickness;
        e.ops = (w.ops ?? []).map((op) => [r3(op[0]), r3(op[1]), op[2]]);
      }
      ws.push(e);
    }
    out[fk] = ws;
  }
  return out;
}
