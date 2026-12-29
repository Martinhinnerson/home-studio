// Schedules (#408): rooms, finishes, openings and items of a house as tables, each value with its certainty mark
// (✓ confirmed, ~ guessed, none unmarked; #362). Pure: a raw house and its normalized House go in; plain tables come
// out, and `toCsv` / `toHtml` write them. A cell with several sources (a finish area over many walls) takes the
// weakest mark of what it is made of.
import { csvCell } from './csv.ts';
import { floorTitle } from './outbuild.ts';
import { freeWidth } from '../geom/door-forms.ts';
import { styleText } from '../geom/opening-styles.ts';
import { lenText } from './display-units.ts';
import { leafHeight } from '../geom/openings.ts';
import type { House, Item, Room, Wall } from './spec.ts';
import { markedElements, markOf, measureElement, MARK_SIGN, type MarkedElement } from './certainty.ts';
import type { Mark } from './certainty-format.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import { roomInside } from '../geom/room-inside.ts';
import { ceilingArea } from './ceiling-area.ts';
import { areaTotals } from '../geom/area-totals.ts';
import { imperial, areaValue, areaWord, lengthValue, lengthWord } from './display-units.ts';
import { wallTop } from './wall-top.ts';
import { plannedHouse } from './part-states.ts';

export type ScheduleId = 'rooms' | 'finishes' | 'openings' | 'items' | 'areas';
export const SCHEDULE_IDS: ScheduleId[] = ['rooms', 'finishes', 'openings', 'items', 'areas'];
/** `ref`: the place in the file of what the row is about (an opening's), for a reader that names it otherwise (#719). */
export interface Cell { v: string | number; mark?: Mark; ref?: string }
/** `q`: a column of lengths or areas, headed with its unit in the units shown (#496): label "Area" is "Area m²" or "Area ft²". */
export interface Column { label: string; num?: boolean; q?: 'len' | 'area' }
export interface Schedule { id: ScheduleId; title: string; columns: Column[]; rows: Cell[][]; totals?: Cell[]; note?: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
/** A schedule with its length and area columns in the units shown: headed with the unit, values converted. Metres: as built. */
function unitised(s: Schedule): Schedule {
  const withWord = (label: string, w: string) => (w ? `${label} ${w}` : label);
  const columns = s.columns.map((x) => (x.q ? { ...x, label: withWord(x.label, x.q === 'area' ? areaWord() : lengthWord()) } : x));
  const conv = (row: Cell[]) => row.map((x, i) => {
    const q = s.columns[i].q;
    if (!q || typeof x.v !== 'number') return x;
    if (q === 'area') return imperial() ? { ...x, v: areaValue(x.v) } : x;
    return lengthWord() === 'm' ? x : { ...x, v: lengthValue(x.v) };
  });
  return { ...s, columns, rows: s.rows.map(conv), ...(s.totals ? { totals: conv(s.totals) } : {}) };
}
const RANK: Record<Mark, number> = { unmarked: 0, guessed: 1, confirmed: 2 };
/** The weakest mark of several (none at all: unmarked). */
export const weakest = (marks: Mark[]): Mark => marks.reduce<Mark>((a, m) => (RANK[m] < RANK[a] ? m : a), marks.length ? 'confirmed' : 'unmarked');
const c = (v: string | number, mark?: Mark): Cell => ({ v, ...(mark && mark !== 'unmarked' ? { mark } : {}) });
const markIn = (el: MarkedElement | undefined, qs: string[]): Mark => (el ? weakest(qs.map((q) => markOf(el, q))) : 'unmarked');
const uniq = <T,>(a: T[]) => [...new Set(a)];

interface Ctx {
  h: House;
  at: Map<string, MarkedElement>;                 // by place in the house `h`, and an opening by its wall's place in the file: "0/walls/2", "0/rooms/1", "0/walls/2/openings/0", "0/furniture/3", "site/outdoor/0"
  roomsOf: (fi: number) => { room: Room; label: string; geo: ReturnType<typeof roomGeometry> | null }[];
}
const pathKey = (...p: (string | number)[]) => p.join('/');

function context(raw: any, h: House): Ctx {
  const at = new Map<string, MarkedElement>();
  const own = new Map(markedElements(raw).map((el) => [el.path.slice(el.path[0] === 'floors' ? 1 : 0).join('/'), el] as const));
  for (const [k, el] of own) if (!/^(\d+\/\w+|site\/outdoor)\/\d+$/.test(k)) at.set(k, el);      // the openings of a wall by its place in the file
  const place = (k: string, x: { src: string }, i: number) => { const el = own.get(`${k}/${/\[(\d+)\]$/.exec(x.src)?.[1] ?? i}`); if (el) at.set(`${k}/${i}`, el); };
  h.floors.forEach((f, fi) => { for (const l of ['walls', 'rooms', 'furniture', 'devices', 'lamps'] as const) (f[l] as { src: string }[]).forEach((x, i) => place(`${fi}/${l}`, x, i)); });
  (h.site.outdoor ?? []).forEach((x, i) => place('site/outdoor', x as { src: string }, i));
  const cache = new Map<number, ReturnType<Ctx['roomsOf']>>();
  const roomsOf = (fi: number) => {
    if (!cache.has(fi)) cache.set(fi, h.floors[fi].rooms.map((room) => {
      let geo: ReturnType<typeof roomGeometry> | null = null;
      try { geo = roomGeometry({ rects: room.rects, points: room.points }); } catch { /* an unusable outline: no area */ }
      return { room, label: room.name || room.key, geo };
    }));
    return cache.get(fi)!;
  };
  return { h, at, roomsOf };
}

/** A wall's centre line and thickness (straight or angled). */
function axis(w: Wall): { a: [number, number]; u: [number, number]; len: number; t: number } {
  if (w.line) {
    const [a, b, t] = w.line, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { a, u: [(b[0] - a[0]) / len, (b[1] - a[1]) / len], len, t };
  }
  const ang = ((w.angle ?? 0) * Math.PI) / 180;
  return { a: w.origin ?? [w.rect[0], w.rect[1]], u: [Math.cos(ang), Math.sin(ang)], len: w.length ?? 0, t: w.thickness ?? 0.1 };
}
const sideOf = (w: Wall, left: boolean, u: [number, number]): 'n' | 's' | 'e' | 'w' => {
  if (w.angle !== undefined && !w.line) return left ? 'n' : 's';
  if (w.horiz) return (left ? u[0] >= 0 : u[0] < 0) ? 'n' : 's';
  return (left ? u[1] >= 0 : u[1] < 0) ? 'w' : 'e';   // a north-south wall going +y: its left is -x (west)
};
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

interface FaceStat { room: string; floorIdx: number; material: string; area: number; mark: Mark }

/** Per room and face material: the wall area facing the room, net of openings, with the weakest mark of its walls.
 *  Walls are sampled along their length and each side asked which room it faces. */
function wallFaces(cx: Ctx, fi: number): FaceStat[] {
  const f = cx.h.floors[fi], rooms = cx.roomsOf(fi), out = new Map<string, FaceStat>(), step = 0.05;
  f.walls.forEach((w, wi) => {
    const { a, u, len, t } = axis(w);
    if (len <= 0) return;
    const nrm: [number, number] = [-u[1], u[0]];
    const mark = weakest([markIn(cx.at.get(pathKey(fi, 'walls', wi)), ['length', 'height'])]);
    const H = wallTop(w, f), n = Math.max(1, Math.ceil(len / step)), dl = len / n;
    const sillHead = (o: Wall['ops'][number]) => [o.sill ?? (o.kind === 'window' ? f.sill : 0), (o.kind === 'window' ? o.head ?? f.head : o.kind === 'door' ? leafHeight(o.head, f) : o.head ?? f.door_height)];
    for (let k = 0; k < n; k++) {
      const s = (k + 0.5) * dl;
      const p: [number, number] = [a[0] + u[0] * s, a[1] + u[1] * s];
      const world = w.angle !== undefined ? s : (w.horiz ? p[0] : p[1]);   // opening and band ends are on the wall's own axis (angled: from its start)
      const here = w.ops.filter((o) => world >= o.a && world <= o.b).map(sillHead);
      const cut = here.reduce((m, [sl, hd]) => Math.max(m, Math.max(0, hd - sl)), 0);
      for (const left of [true, false]) {
        const d = (t / 2 + 0.06) * (left ? 1 : -1), q: [number, number] = [p[0] + nrm[0] * d, p[1] + nrm[1] * d];
        const room = rooms.find((r) => r.geo && roomInside(f, r.room).contains(q));
        if (!room) continue;
        const side = sideOf(w, left, u);
        let rest = Math.max(0, H - cut) * dl;
        for (const b of w.bands?.[side] ?? []) {
          if (world < (b.a ?? -Infinity) || world > (b.b ?? Infinity)) continue;
          let z = overlap(b.z0 ?? 0, b.z1 ?? H, 0, H);
          for (const [sl, hd] of here) z -= overlap(b.z0 ?? 0, b.z1 ?? H, sl, hd);
          z = Math.max(0, z) * dl; rest -= z;
          add(out, room.label, fi, b.material, z, mark);
        }
        add(out, room.label, fi, w.finish?.[side] ?? w.material, Math.max(0, rest), mark);
      }
    }
  });
  return [...out.values()].filter((x) => x.area > 0.0005);
}
function add(out: Map<string, FaceStat>, room: string, floorIdx: number, material: string, area: number, mark: Mark) {
  if (area <= 0) return;
  const key = `${floorIdx}|${room}|${material}`, e = out.get(key);
  if (e) { e.area += area; e.mark = weakest([e.mark, mark]); } else out.set(key, { room, floorIdx, material, area, mark });
}

export function roomsSchedule(raw: any, h: House, cx = context(raw, h)): Schedule {
  const rows: Cell[][] = [];
  let area = 0, perim = 0, allMarks: Mark[] = [];
  const lids = h.floors.some((f) => f.rooms.some((r) => r.ceiling));      // a ceiling with a material (#892): one more column
  h.floors.forEach((f, fi) => {
    const faces = wallFaces(cx, fi);
    const fmark = markIn(cx.at.get(pathKey(fi)), ['height']);
    cx.roomsOf(fi).forEach(({ room, label, geo }, ri) => {
      const el = cx.at.get(pathKey(fi, 'rooms', ri));
      const mark = markIn(el, ['area']);
      const mine = faces.filter((x) => x.room === label).sort((p, q) => q.area - p.area);
      const inside = geo ? roomInside(f, room) : null, net = inside?.net ?? 0;   // inside the walls, less voids and hatches
      area += net; perim += inside?.perimeter ?? 0; allMarks.push(mark);
      rows.push([c(floorTitle(f)), c(label), c(geo ? r2(net) : '', mark), c(inside ? r2(inside.perimeter) : ''), c(f.height, fmark), c(room.floor ?? '—'),
        c(mine.length ? mine.map((x) => x.material).join(', ') : '—', weakest(mine.map((x) => x.mark))), ...(lids ? [c(room.ceiling || '—')] : [])]);
    });
  });
  return unitised({
    id: 'rooms', title: 'Room schedule',
    columns: [{ label: 'Floor' }, { label: 'Room' }, { label: 'Area', num: true, q: 'area' }, { label: 'Perimeter', num: true, q: 'len' }, { label: 'Ceiling', num: true, q: 'len' }, { label: 'Floor finish' }, { label: 'Wall finishes' }, ...(lids ? [{ label: 'Ceiling finish' }] : [])],
    rows, totals: [c('Total'), c(`${rows.length} rooms`), c(r2(area), weakest(allMarks)), c(r2(perim)), c(''), c(''), c(''), ...(lids ? [c('')] : [])],
    note: 'Area and perimeter are inside the walls. Area leaves out floor voids and hatches. Perimeter includes door spans. Ceiling height is the floor height.',
  });
}

export function finishesSchedule(raw: any, h: House, cx = context(raw, h)): Schedule {
  interface Acc { floor: number; open: number; lid: number; lm: Mark[]; wall: number; rooms: Set<string>; fm: Mark[]; wm: Mark[] }
  const acc = new Map<string, Acc>();
  const get = (m: string) => acc.get(m) ?? acc.set(m, { floor: 0, open: 0, lid: 0, lm: [], wall: 0, rooms: new Set(), fm: [], wm: [] }).get(m)!;
  h.floors.forEach((f, fi) => {
    for (const { room, label, geo } of cx.roomsOf(fi)) if (room.floor && geo) {
      const e = get(room.floor); const inside = roomInside(f, room); e.floor += inside.area; e.open += inside.open; e.rooms.add(label); e.fm.push(markIn(cx.at.get(pathKey(fi, 'rooms', cx.roomsOf(fi).findIndex((r) => r.room === room))), ['area']));
    }
    cx.roomsOf(fi).forEach(({ room, label, geo }, ri) => {
      if (!room.ceiling || !geo) return;
      const e = get(room.ceiling); e.lid += ceilingArea(h, f, room); e.rooms.add(label); e.lm.push(markIn(cx.at.get(pathKey(fi, 'rooms', ri)), ['area']));
    });
    for (const x of wallFaces(cx, fi)) { const e = get(x.material); e.wall += x.area; e.rooms.add(x.room); e.wm.push(x.mark); }
  });
  // `Floor m²` is the rooms inside the walls; where a void or hatch takes some of it (#475), one more column says what is left
  const cut = [...acc.values()].some((e) => e.open > 0.005), lids = [...acc.values()].some((e) => e.lid > 0);
  const rows = [...acc].sort((p, q) => q[1].floor + q[1].wall + q[1].lid - p[1].floor - p[1].wall - p[1].lid).map(([m, e]) =>
    [c(m), c(e.floor ? r2(e.floor) : '', weakest(e.fm)), c(e.wall ? r2(e.wall) : '', weakest(e.wm)), c([...e.rooms].join(', ')),
      ...(cut ? [c(e.floor ? r2(e.floor - e.open) : '', weakest(e.fm))] : []), ...(lids ? [c(e.lid ? r2(e.lid) : '', weakest(e.lm))] : [])]);
  const sum = (i: number) => r2(rows.reduce((s, r) => s + (typeof r[i].v === 'number' ? (r[i].v as number) : 0), 0));
  return unitised({
    id: 'finishes', title: 'Finishes schedule',
    columns: [{ label: 'Material' }, { label: 'Floor', num: true, q: 'area' }, { label: 'Wall', num: true, q: 'area' }, { label: 'Rooms' }, ...(cut ? [{ label: 'Floor net', num: true, q: 'area' as const }] : []), ...(lids ? [{ label: 'Ceiling area', num: true, q: 'area' as const }] : [])],
    rows, totals: [c('Total'), c(sum(1)), c(sum(2)), c(''), ...(cut ? [c(sum(4))] : []), ...(lids ? [c(sum(cut ? 5 : 4))] : [])],
    note: 'Wall area is the faces that look into a room, net of door and window openings. Outer faces are not counted.'
      + (cut ? ' Floor area is inside the walls; floor net also leaves out floor voids and hatches.' : '')
      + (lids ? ' Ceiling area follows a slope and leaves out stairs, voids and roof windows; plain ceilings are not listed.' : ''),
  });
}

/** A shaped window or passage, in the schedule's Style column (#884). */
const SHAPE_WORDS: Record<string, string> = { round: 'round', arch: 'arched', hex: 'six-sided', polygon: 'own shape' };

export function openingsSchedule(raw: any, h: House, cx = context(raw, h)): Schedule {
  const rows: Cell[][] = [];
  const counts = { door: 0, window: 0, open: 0 };
  h.floors.forEach((f, fi) => {
    f.walls.forEach((w, at) => {
      const wi = Number(/\[(\d+)\]$/.exec(w.src)?.[1] ?? at), there = w.ops.some((o) => o.src) ? new Set(w.ops.map((o) => o.src)) : null;
      const raws = (cx.at.get(pathKey(fi, 'walls', at)) ? (raw.floors[fi].walls[wi]?.openings ?? []) : []) as any[];
      const { a, u, t } = axis(w), nrm: [number, number] = [-u[1], u[0]];
      const wallEl = cx.at.get(pathKey(fi, 'walls', at));
      raws.forEach((_o, j) => {
        if (there && !there.has(`${w.src}.openings[${j}]`)) return;      // not in this state of the house (#935)
        const el = cx.at.get(pathKey(fi, 'walls', wi, 'openings', j));
        if (!el) return;
        const v = measureElement(raw, h, el), kind = (el.value.type ?? 'window') as 'door' | 'window' | 'open';
        const width = v.width[0], height = v.height[0], sill = v.sill[0], mid = v.offset[0] + width / 2;
        counts[kind]++;
        const p: [number, number] = [a[0] + u[0] * mid, a[1] + u[1] * mid];
        const near = (sg: number, d = t / 2 + 0.06) => cx.roomsOf(fi).find((r) => r.geo?.contains([p[0] + nrm[0] * sg * d, p[1] + nrm[1] * sg * d]))?.label;
        const rms = uniq([near(1), near(-1)].filter(Boolean) as string[]);
        const door = f.doors.find((d) => d.src === `${f.id}.walls[${wi}].openings[${j}]`);
        let swing = '';
        if (door) {
          const dir: [number, number] = door.opens_vec ?? ({ n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] } as Record<string, [number, number]>)[door.opens];
          const into = cx.roomsOf(fi).find((r) => r.geo?.contains([p[0] + dir[0] * (t / 2 + 0.3), p[1] + dir[1] * (t / 2 + 0.3)]))?.label;
          swing = door.form === 'folding' ? `folds, to the ${door.opens} side${into ? ` (${into})` : ''}` : door.form === 'pocket' ? 'slides into the wall'
            : door.form && door.form !== 'double' ? `slides, on the ${door.opens} side${into ? ` (${into})` : ''}`
            : `${door.opens}, ${Math.round(door.swing)}°${into ? ` into ${into}` : ''}`;
          // beside a side light, or folded up, the way through is narrower than the opening (#883)
          if (door.form === 'folding' || door.width < width - 0.01) swing += `, ${lenText(freeWidth(door), 2)} free`;
        }
        const m = (q: string) => markOf(el, q);
        rows.push([{ ...c(el.id), ref: `${w.src}.openings[${j}]` }, c(floorTitle(f)), c(kind), c(el.value.style != null ? styleText(el.value.style) : SHAPE_WORDS[el.value.shape] ?? '—'),
          c(`${lengthValue(width)} × ${lengthValue(height)}`, weakest([m('width'), m('height')])), c(kind === 'window' || sill > 0 ? r2(sill) : '', kind === 'door' ? undefined : m('sill')),
          c(wallEl?.id ?? w.src), c(rms.join(' / ') || '—'), c(swing)]);
      });
    });
  });
  return unitised({
    id: 'openings', title: 'Opening schedule',
    columns: [{ label: 'Id' }, { label: 'Floor' }, { label: 'Type' }, { label: 'Style' }, { label: 'Width × height', q: 'len' }, { label: 'Sill', num: true, q: 'len' }, { label: 'Wall' }, { label: 'Rooms' }, { label: 'Swing' }],
    rows, totals: [c('Total'), c(''), c(`${counts.door} doors, ${counts.window} windows, ${counts.open} open`), c(''), c(''), c(''), c(''), c(''), c('')],
    note: 'Sill is the height of the lower edge above the floor. Swing is the side the leaf opens to, its angle and the room it opens into.',
  });
}

export function itemsSchedule(raw: any, h: House, cx = context(raw, h)): Schedule {
  interface Acc { type: string; model: string; n: number; rooms: Map<string, number>; marks: Mark[] }
  const acc = new Map<string, Acc>();
  const place = (it: Item, el: MarkedElement | undefined, room: string) => {
    const model = it.model ?? '', key = `${it.type}|${model}`;
    const e = acc.get(key) ?? acc.set(key, { type: it.type, model, n: 0, rooms: new Map(), marks: [] }).get(key)!;
    e.n++; e.rooms.set(room, (e.rooms.get(room) ?? 0) + 1); e.marks.push(markIn(el, ['position']));
  };
  const centre = (it: Item): [number, number] | null => it.at?.length ? [it.at[0], it.at[1]] : it.rect ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : null;
  h.floors.forEach((f, fi) => {
    for (const lst of ['furniture', 'devices', 'lamps'] as const) f[lst].forEach((it, i) => {
      const p = centre(it);
      const room = p ? cx.roomsOf(fi).find((r) => r.geo?.contains(p))?.label ?? '(no room)' : '(no room)';
      place(it, cx.at.get(pathKey(fi, lst, i)), room);
    });
  });
  (h.site.outdoor ?? []).forEach((it, i) => place(it, cx.at.get(pathKey('site', 'outdoor', i)), '(outdoors)'));
  const rows = [...acc.values()].sort((a, b) => a.type.localeCompare(b.type) || a.model.localeCompare(b.model)).map((e) =>
    [c(e.type), c(e.model || '—'), c(e.n, weakest(e.marks)), c([...e.rooms].map(([r, n]) => (n > 1 ? `${r} ×${n}` : r)).join(', '))]);
  return {
    id: 'items', title: 'Item schedule',
    columns: [{ label: 'Type' }, { label: 'Model' }, { label: 'Count', num: true }, { label: 'Rooms' }],
    rows, totals: [c('Total'), c(''), c(rows.reduce((s, r) => s + (r[2].v as number), 0)), c('')],
    note: 'Furniture, devices, lamps and garden things, counted by type and model. The mark is the weakest of the positions.',
  };
}

/** The area totals per building (#882): living, secondary, footprint and gross area, after SS 21054. */
export function areasSchedule(_raw: any, h: House): Schedule {
  const all = areaTotals(h);
  const named = (what: 'secondary' | 'none') => all.flatMap((t) => t.rooms.filter((r) => (r.given ?? r.auto) === what).map((r) => r.name));
  const lists = [['Secondary', named('secondary')], ['Not counted', named('none')]].filter(([, l]) => l!.length).map(([k, l]) => ` ${k}: ${(l as string[]).join(', ')}.`).join('');
  return unitised({
    id: 'areas', title: 'Areas',
    columns: [{ label: 'Building' }, { label: 'Living area', num: true, q: 'area' }, { label: 'Secondary area', num: true, q: 'area' }, { label: 'Footprint', num: true, q: 'area' }, { label: 'Gross area', num: true, q: 'area' }],
    rows: all.map((t) => [c(t.building ?? 'Main house'), c(t.living), c(t.secondary), c(t.footprint), c(t.gross)]),
    note: `Estimated from the model after the Swedish standard SS 21054, not a certified measurement. Living and secondary area are inside the outer walls, inner walls and stairs included, where the ceiling is 1.9 m or higher and 0.6 m further.${lists}`,
  });
}

export function schedules(raw: any, h: House, which: ScheduleId[] = SCHEDULE_IDS): Schedule[] {
  h = plannedHouse(h);     // one state of the house (#935)
  const cx = context(raw, h);
  const make = { rooms: roomsSchedule, finishes: finishesSchedule, openings: openingsSchedule, items: itemsSchedule, areas: areasSchedule };
  return which.map((id) => make[id](raw, h, cx));
}

// ---- writers --------------------------------------------------------------------------------------

const show = (x: Cell) => (x.mark ? `${x.v}${MARK_SIGN[x.mark]}` : String(x.v));

/** One CSV: a `schedule` section column, then each schedule's columns (a header row per schedule), values as numbers
 *  and the marks in a closing `marks` column ("Area m²=✓; Wall m²=~"). */
export function toCsv(list: Schedule[], single = list.length === 1): string {
  const out: string[] = [];
  for (const s of list) {
    const head = [...(single ? [] : ['schedule']), ...s.columns.map((x) => x.label), 'marks'];
    out.push(head.map((v) => csvCell(v)).join(','));
    for (const r of [...s.rows, ...(s.totals ? [s.totals] : [])]) {
      const marks = r.map((x, i) => (x.mark ? `${s.columns[i].label}=${MARK_SIGN[x.mark]}` : '')).filter(Boolean).join('; ');
      out.push([...(single ? [] : [s.id]), ...r.map((x) => x.v), marks].map((v) => csvCell(v)).join(','));
    }
    if (!single) out.push('');
  }
  return out.join('\n') + '\n';
}

const esc = (s: string | number) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One printable page (A4): the house name and date, a table per schedule with totals, and the marks' legend. */
export function toHtml(list: Schedule[], house: string, date: string): string {
  const table = (s: Schedule) => `<section><h2>${esc(s.title)}</h2><table><thead><tr>${s.columns.map((x) => `<th${x.num ? ' class="n"' : ''}>${esc(x.label)}</th>`).join('')}</tr></thead><tbody>${
    s.rows.map((r) => `<tr>${r.map((x, i) => cell(x, s.columns[i].num)).join('')}</tr>`).join('') || `<tr><td colspan="${s.columns.length}" class="none">Nothing to list.</td></tr>`
  }</tbody>${s.totals ? `<tfoot><tr>${s.totals.map((x, i) => cell(x, s.columns[i].num)).join('')}</tr></tfoot>` : ''}</table>${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}</section>`;
  const cell = (x: Cell, num?: boolean) => `<td${num ? ' class="n"' : ''}>${esc(x.v)}${x.mark ? `<sup class="${x.mark}">${MARK_SIGN[x.mark]}</sup>` : ''}</td>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(house)} schedules</title>
<style>
@page { size: A4; margin: 14mm 12mm; }
* { box-sizing: border-box; }
body { font: 10pt/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1d2430; max-width: 190mm; margin: 0 auto; padding: 8mm 0; }
header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #1d2430; padding-bottom: 4pt; margin-bottom: 10pt; }
h1 { font-size: 18pt; margin: 0; } header span { color: #5b6573; }
h2 { font-size: 12pt; margin: 14pt 0 4pt; }
section { break-inside: avoid-page; }
table { width: 100%; border-collapse: collapse; font-size: 9pt; }
th { text-align: left; background: #eef1f5; border-bottom: 1px solid #1d2430; padding: 3pt 5pt; }
td { padding: 2.5pt 5pt; border-bottom: 1px solid #dde2e8; vertical-align: top; }
tr { break-inside: avoid; } tbody tr:nth-child(even) { background: #f8f9fb; }
th.n, td.n { text-align: right; font-variant-numeric: tabular-nums; }
tfoot td { font-weight: 600; border-top: 1px solid #1d2430; border-bottom: 0; }
sup { font-size: 7pt; margin-left: 1pt; } sup.confirmed { color: #1c7a43; } sup.guessed { color: #b26a00; }
.note, .legend { color: #5b6573; font-size: 8pt; margin: 3pt 0 0; } .none { color: #5b6573; }
footer { margin-top: 14pt; }
@media print { body { padding: 0; } }
</style></head><body>
<header><h1>${esc(house)}</h1><span>Schedules · ${esc(date)}</span></header>
${list.map(table).join('\n')}
<footer><p class="legend">Marks: <sup class="confirmed">✓</sup> confirmed (measured by a person), <sup class="guessed">~</sup> guessed (an estimate), no mark: not yet marked. A total shows the weakest mark of its parts.</p></footer>
</body></html>
`;
}
