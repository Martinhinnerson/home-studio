// Plain-language names for walls, openings and places, for the messages people read (toasts, CLI text).
// The exact refs and coordinates go in an error's `detail` for agents (OpError.detail).
import { formatLength } from './units.ts';
import { showLength } from './display-units.ts';

type P2 = [number, number];
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** A length for people, in the units they chose: "12 m", "35 cm", 39' 4". */
export const len = (m: number) => showLength(m, (v) => formatLength(v, { unit: 'auto', decimals: 2 }));

function wallLine(w: any): [P2, P2] | null {
  const a = Array.isArray(w) ? [w[0], w[1]] : w?.from, b = Array.isArray(w) ? [w[2], w[3]] : w?.to;
  return Array.isArray(a) && Array.isArray(b) && [a[0], a[1], b[0], b[1]].every(num) ? [[a[0], a[1]], [b[0], b[1]]] : null;
}

function roomBox(r: any): [number, number, number, number] | null {
  const pts: P2[] = Array.isArray(r?.rects) ? r.rects.flatMap((q: number[]) => [[q[0], q[1]], [q[2], q[3]]] as P2[])
    : Array.isArray(r?.points) ? r.points : [];
  const ok = pts.filter((p) => Array.isArray(p) && num(p[0]) && num(p[1]));
  if (!ok.length) return null;
  const xs = ok.map((p) => p[0]), ys = ok.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const floorLabel = (raw: any, fi: number) => {
  const f = raw?.floors?.[fi];
  return String(f?.name ?? f?.id ?? 'this floor');
};
export const roomLabel = (r: any) => String(r?.name ?? r?.key ?? 'a room');

/** Where a wall is, in words: the room it bounds, the side of it, and the stretch it covers. A wall between two rooms is
 *  named after `from` (an index in rooms) when it bounds that one, else after the first it bounds. */
export function wallPlace(raw: any, fi: number, wi: number, from?: number) {
  const fl = raw?.floors?.[fi];
  const l = wallLine(fl?.walls?.[wi]);
  if (!l) return { where: `a wall on ${floorLabel(raw, fi)}`, side: undefined as string | undefined, room: undefined as string | undefined, span: undefined as string | undefined, ref: 'a wall' };
  const [a, b] = l, mid: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const horiz = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), vert = Math.abs(b[1] - a[1]) >= Math.abs(b[0] - a[0]);
  const straight = horiz !== vert;
  let box: [number, number, number, number] | null = null, room: string | undefined;
  const rooms: any[] = fl?.rooms ?? [], own = from === undefined ? undefined : rooms[from];
  for (const r of own ? [own, ...rooms] : rooms) {
    const q = roomBox(r);
    if (q && mid[0] >= q[0] - 0.3 && mid[0] <= q[2] + 0.3 && mid[1] >= q[1] - 0.3 && mid[1] <= q[3] + 0.3) { box = q; room = roomLabel(r); break; }
  }
  if (!box) {
    const all = (fl?.walls ?? []).map(wallLine).filter(Boolean).flat() as P2[];
    if (all.length) box = [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))];
  }
  let side: string | undefined;
  if (straight && box) {
    const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
    side = horiz ? (mid[1] >= cy ? 'north' : 'south') : (mid[0] >= cx ? 'east' : 'west');
  }
  const of = room ?? `the ${floorLabel(raw, fi)} floor`;
  const lo = horiz ? Math.min(a[0], b[0]) : Math.min(a[1], b[1]), hi = horiz ? Math.max(a[0], b[0]) : Math.max(a[1], b[1]);
  const span = straight ? `between ${len(lo)} and ${len(hi)} along the ${side ?? (horiz ? 'east-west' : 'north-south')} side of ${of}` : undefined;
  const ref = side ? `the ${side} wall of ${of}` : `a wall of ${of}`;
  return { where: ref, side, room, span, ref };
}

export const wallRef = (raw: any, fi: number, wi: number) => wallPlace(raw, fi, wi).ref;
export const wallSpan = (raw: any, fi: number, wi: number) => { const p = wallPlace(raw, fi, wi); return p.span ?? p.where; };

const KIND: Record<string, string> = { door: 'door', window: 'window', open: 'opening', hole: 'opening' };
/** "the window in the north wall of Living room" */
export function openingRef(raw: any, fi: number, wi: number, j: number) {
  const w = raw?.floors?.[fi]?.walls?.[wi];
  const o = Array.isArray(w) ? undefined : w?.openings?.[j];
  const kind = KIND[String(o?.type ?? o?.kind)] ?? 'opening';
  return `the ${kind} in ${wallRef(raw, fi, wi)}`;
}
