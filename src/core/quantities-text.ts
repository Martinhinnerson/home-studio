// How quantities (core/quantities.ts) are written, the same for the `quantities` command and the editor's list (#795):
// money, amounts to buy, measures in the display units, and the CSV. Pure; no sums are done here.
import { areaText, areaValue, areaWord, lengthValue, lengthWord, lenText } from './display-units.ts';
import type { Line, Quantities } from './quantities.ts';

export const money = (n: number | null, cur?: string) => (n == null ? '-' : `${n.toFixed(2)}${cur ? ' ' + cur : ''}`);
/** An amount to buy, in the unit of `prices:`; '?' when it cannot be told. */
export const amount = (n: number | null, unit: string) => (n == null ? '?' : `${+n.toFixed(2)} ${unit === 'm2' ? 'm²' : unit}`);
/** The measure of a line as text: areas and lengths in the display units. */
export const measureText = (l: { measure: number; measureUnit: string }) => (l.measureUnit === 'm2' ? areaText(l.measure) : l.measureUnit === 'm' ? lenText(l.measure) : `${l.measure} pcs`);
/** Whether what to buy says more than what was measured: another unit, or waste on top. */
export const buyDiffers = (l: Pick<Line, 'qty' | 'unit' | 'measure' | 'measureUnit'>) => l.qty != null && (l.unit !== l.measureUnit || l.qty !== l.measure);

/** `safe`: a text that a spreadsheet would run as a formula (from a name: = + - @ first) gets a ' in front. */
const csvCell = (v: unknown, safe: boolean) => {
  let s = v == null ? '' : String(v);
  if (safe && typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows: unknown[][], safe: boolean) => rows.map((r) => r.map((v) => csvCell(v, safe)).join(',')).join('\n');

/** One row per line of every room, or with `shopping` one per line of the shopping list. */
export function quantitiesCsv(qs: { source: string; q: Quantities }[], shopping: boolean, o: { safe?: boolean } = {}): string {
  const safe = !!o.safe;
  if (shopping) {
    return csv([['source', 'kind', 'ref', 'name', 'need', 'unit', 'pack', 'packs', 'buy', 'price', 'cost', 'rooms'],
      ...qs.flatMap(({ source, q }) => q.shopping.map((s) => [source, s.kind, s.ref, s.name, s.need, s.unit, s.pack, s.packs, s.buy, s.price, s.cost, s.rooms.join('; ')]))], safe);
  }
  return csv([['source', 'floor', 'room', 'kind', 'ref', 'name', `measure (${areaWord()} / ${lengthWord() || 'ft-in'})`, 'measure_unit', 'qty', 'unit', 'price', 'cost'],
    ...qs.flatMap(({ source, q }) => q.rooms.flatMap((r) => r.lines.map((l) => [source, r.floor, r.name, l.kind, l.ref, l.name,
      l.measureUnit === 'm2' ? areaValue(l.measure) : l.measureUnit === 'm' ? lengthValue(l.measure) : l.measure, l.measureUnit, l.qty, l.unit, l.price, l.cost])))], safe);
}
