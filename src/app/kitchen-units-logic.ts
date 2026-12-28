// A kitchen run's `units` (#860): from a count of equal fronts to a list of widths, to set each one, and one more
// unit in a list.
import type { UnitRow } from './component-logic.ts';

/** The narrowest a front may be (a filler aside), in metres (docs/format.md). */
export const LEAST_UNIT = 0.1;
const NEW_UNIT = 0.6;
const mm = (v: number) => Math.floor(v * 1000 + 1e-6) / 1000;

/** `count` equal widths (in whole millimetres, together no longer than the run), each within the 0.1 to 2 m a front
 *  may be. Without a count: fronts of about 60 cm. */
export function equalUnits(run: number, count?: unknown): number[] {
  const asked = typeof count === 'number' && count >= 1 ? Math.round(count) : Math.round(run / 0.6);
  const n = Math.max(Math.ceil(run / 2 - 1e-9), Math.min(Math.max(1, asked), Math.floor(run / 0.1 + 1e-9)), 1);
  const w = Math.floor((run / n) * 1000 + 1e-6) / 1000;
  return Array.from({ length: n }, () => w);
}

/** The run's length when the file says none (geom/furniture-built-in.ts). */
export const runLength = (type: string, size: unknown): number =>
  (Array.isArray(size) && typeof size[0] === 'number' ? size[0] : type === 'island' ? 1.8 : 2.4);

/** `rows` with one more door in a run `run` metres long. It goes where there is room; on a full run the widest unit
 *  is split in two, and when none is wide enough for that all share the length equally. Every unit keeps its kind,
 *  and a filler its width. Null when the units would get narrower than a front may be. */
export function addUnit(rows: readonly UnitRow[], run: number): UnitRow[] | null {
  const free = run - rows.reduce((sum, r) => sum + r.w, 0);
  if (free >= LEAST_UNIT - 1e-6) return [...rows, { w: mm(Math.min(NEW_UNIT, free)), kind: 'door' }];
  const fronts = rows.filter((r) => r.kind !== 'filler');
  const widest = fronts.reduce<UnitRow | null>((best, r) => (!best || r.w > best.w ? r : best), null);
  if (widest && widest.w >= 2 * LEAST_UNIT - 1e-6) {
    const half = mm(widest.w / 2), rest = Math.round((widest.w - half) * 1000) / 1000;
    return rows.flatMap((r): UnitRow[] => (r === widest ? [{ ...r, w: rest }, { w: half, kind: 'door' }] : [r]));
  }
  const fillers = rows.reduce((sum, r) => sum + (r.kind === 'filler' ? r.w : 0), 0);
  const w = mm((run - fillers) / (fronts.length + 1));
  return w < LEAST_UNIT - 1e-6 ? null : [...rows.map((r) => (r.kind === 'filler' ? r : { ...r, w })), { w, kind: 'door' }];
}
