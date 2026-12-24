// What stepping through the canvas with Tab goes through, and in which words a selection is announced (#482).
// No DOM and no editor here: canvas-keys.ts does the screen. Tested in test/canvas-order.test.ts.

export type StopKind = 'room' | 'wall' | 'opening' | 'structure' | 'item';

export interface Stop {
  /** as in refOf */
  ref: string;
  kind: StopKind;
  /** its middle, house metres */
  at: [number, number];
  /** the ref of the room a thing stands in */
  room?: string;
}

const KINDS: StopKind[] = ['room', 'wall', 'opening', 'structure', 'item'];
/** Things whose middles are within half a metre north to south read as one row. */
const row = (s: Stop) => Math.round(-s.at[1] * 2);
const byPlace = (a: Stop, b: Stop) => row(a) - row(b) || a.at[0] - b.at[0] || a.ref.localeCompare(b.ref, 'en', { numeric: true });

/** Rooms, walls, openings, stairs and the like, then the things: each in reading order (north first, then west),
 *  the things room by room in the rooms' order, those in no room last. */
export function readingOrder(stops: Stop[]): Stop[] {
  const rooms = new Map(stops.filter((s) => s.kind === 'room').sort(byPlace).map((s, i) => [s.ref, i]));
  const roomRank = (s: Stop) => (s.kind === 'item' ? rooms.get(s.room ?? '') ?? rooms.size : 0);
  return [...stops].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || roomRank(a) - roomRank(b) || byPlace(a, b));
}

/** The place Tab (back: Shift+Tab) goes to from `at` (-1: nowhere yet); null: out of the canvas. */
export function step(count: number, at: number, back: boolean): number | null {
  const next = at < 0 ? (back ? -1 : 0) : at + (back ? -1 : 1);
  return next >= 0 && next < count ? next : null;
}

/** "Table lamp, Lamp, Kitchen, Ground floor": the parts that say something, a kind the name already says left out. */
export function sentence(f: { name: string; kind?: string; extra?: string[]; room?: string; floor?: string }): string {
  const name = f.name.trim(), said = name.toLocaleLowerCase();
  const kind = f.kind && !said.includes(f.kind.toLocaleLowerCase()) ? f.kind : '';
  const room = f.room && f.room.toLocaleLowerCase() !== said ? f.room : '';
  return [name, kind, ...(f.extra ?? []), room, f.floor ?? ''].filter(Boolean).join(', ');
}
