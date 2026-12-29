// What the editor's Quantities panel (#795) shows: core/quantities.ts's numbers as rows of text in the editor's
// language and display units, and what each row selects. No sums are done here, and no DOM.
import { areaText, lenText, showLength } from '../core/display-units.ts';
import { quantities, type Line, type LineKind, type Quantities, type ShoppingLine } from '../core/quantities.ts';
import { amount, buyDiffers, money, quantitiesCsv } from '../core/quantities-text.ts';
import type { House } from '../core/spec.ts';
import { materialName } from './inherited-field.ts';
import { t } from './i18n.ts';
import { itemWord } from './words.ts';

export type Part = 'rooms' | 'shopping';
export type Pick = { kind: 'room'; floor: string; key: string } | { kind: 'items'; type: string; floor?: string; key?: string };
export interface Row {
  label: string; value: string; details: string[]; cost: string; pick?: Pick;
}
export interface Section { title: string; where: string; summary: string[]; cost: string; rows: Row[]; pick?: Pick }
export interface QList {
  part: Part; sections: Section[]; total: { summary: string[]; cost: string }; priced: boolean;
  /** Said above the list: no prices, and the notes of the command line. */
  notes: string[];
}
/** A room of the house, for the filter. `id`: floor/key. */
export const roomChoices = (h: House): { id: string; name: string }[] => {
  const several = h.floors.filter((f) => f.rooms.length).length > 1;
  return h.floors.flatMap((f) => f.rooms.map((r) => ({ id: `${f.id}/${r.key}`, name: several ? `${r.name || r.key} (${f.name || f.id})` : r.name || r.key })));
};

/** The quantities the list and the CSV are made from: a `room` (floor/key) narrows By room, never the shopping list. */
export const listQuantities = (raw: unknown, h: House, part: Part, room: string): Quantities =>
  quantities(raw, h, part === 'rooms' && room ? { rooms: [room] } : {});

const kindWord = (k: LineKind) => (k === 'floor' ? t('Floor|surface') : k === 'wall' ? t('Wall|surface') : k === 'ceiling' ? t('Ceiling|surface') : k === 'skirting' ? t('Skirting') : k === 'corner' ? t('Corner boards') : '');

/** A line's name: the price's own `name`, else what the editor calls the material or the thing. */
function lineName(raw: any, l: { kind: LineKind; ref: string; name: string }): string {
  if (l.ref === 'ceiling' || l.kind === 'skirting') return l.name === 'Ceiling' || l.name === 'Skirting' ? '' : l.name;
  if (l.name !== l.ref) return l.name;
  const board = l.kind === 'corner' && /^(.*) (\d+) mm$/.exec(l.ref);
  if (board) return `${materialName(raw, board[1]!)}, ${showLength(Number(board[2]) / 1000, () => `${board[2]} mm`)}`;
  return l.kind === 'item' ? itemWord(l.ref) : materialName(raw, l.ref);
}
const label = (raw: any, l: { kind: LineKind; ref: string; name: string }) => [kindWord(l.kind), lineName(raw, l)].filter(Boolean).join(': ');

/** The command line's notes, in the editor's language. */
function noteText(note: string): string {
  let m: RegExpExecArray | null;
  if (note === 'prices has no currency') return t('The prices have no currency.');
  if (note === 'litres only for surfaces') return t('Litres only for surfaces.');
  if (note === 'paint in litres needs a coverage (m² per litre)') return t('Paint in litres needs a coverage (m² per litre).');
  if ((m = /^unknown unit '(.*)'$/.exec(note))) return t('Unknown unit “{unit}”.', { unit: m[1]! });
  if ((m = /^'(.*)' does not fit a (\w+)$/.exec(note))) return t('The unit “{unit}” does not fit here.', { unit: m[1]! });
  if ((m = /^no room '(.*)'$/.exec(note))) return t('No room “{room}”.', { room: m[1]! });
  return note;
}

const pieces = (n: number) => t('{n} pcs', { n });
/** An amount in the unit of `prices:` (the command line's), pieces in the editor's word. */
const toBuy = (n: number | null, unit: string) => (unit === 'pcs' && n != null ? pieces(+n.toFixed(2)) : amount(n, unit));
const unitWord = (unit: string) => (unit === 'm2' ? 'm²' : unit === 'pcs' ? t('pc|unit') : unit);
const measure = (l: Line) => (l.measureUnit === 'm2' ? areaText(l.measure) : l.measureUnit === 'm' ? lenText(l.measure) : pieces(l.measure));
const rooms = (names: string[]) => names.map((n) => (n === '(outside rooms)' ? t('(outside rooms)') : n)).join(', ');

export function quantitiesList(raw: any, h: House, part: Part, room = ''): QList {
  const q = listQuantities(raw, h, part, room), priced = !!raw?.prices;
  const cost = (n: number | null) => (!priced ? '' : n == null ? t('no price') : money(n, q.currency));
  const notes = [...(priced ? [] : [t('This house has no prices, so only quantities are shown.')]), ...q.notes.map(noteText)];
  const unpriced = part === 'shopping' ? q.shopping.some((l) => l.cost == null) : q.rooms.some((r) => r.lines.some((l) => l.cost == null));
  if (priced && unpriced) notes.push(t('What has no price is not in the total.'));
  if (part === 'shopping') {
    const row = (s: ShoppingLine): Row => {
      // nothing said about it in `prices:`: the need is a plain area or length, in the units shown
      const plain = s.price == null && s.pack == null && s.need != null && (s.unit === 'm2' || s.unit === 'm');
      const value = plain ? (s.unit === 'm2' ? areaText(s.need!) : lenText(s.need!)) : toBuy(s.buy, s.unit);
      const details = [
        ...(!plain && s.packs != null ? [t('need {need}, {packs} × {pack}', { need: toBuy(s.need, s.unit), packs: s.packs, pack: toBuy(s.pack, s.unit) })] : []),
        ...(s.price != null ? [`@ ${s.price}/${unitWord(s.unit)}`] : []),
        rooms(s.rooms),
      ];
      return { label: label(raw, s), value, details, cost: cost(s.cost), ...(s.kind === 'item' ? { pick: { kind: 'items' as const, type: s.ref } } : {}) };
    };
    // the unit's own notes are on the lines of the rooms
    for (const n of new Set(q.rooms.flatMap((r) => r.lines.flatMap((l) => (l.note ? [l.note] : []))))) notes.push(noteText(n));
    return { part, priced, notes, sections: [{ title: '', where: '', summary: [], cost: '', rows: q.shopping.map(row) }], total: { summary: [], cost: cost(q.shoppingCost) } };
  }
  const summary = (r: { floorArea: number; wallArea: number; ceilingArea: number; skirtingLength: number }) => [
    `${t('Floor|surface')} ${areaText(r.floorArea)}`, `${t('Walls')} ${areaText(r.wallArea)}`, `${t('Ceiling|surface')} ${areaText(r.ceilingArea)}`, `${t('Skirting')} ${lenText(r.skirtingLength)}`,
  ];
  const sections: Section[] = q.rooms.map((r) => ({
    title: r.key ? r.name : t('(outside rooms)'), where: h.floors.length > 1 ? h.floors.find((f) => f.id === r.floor)?.name || r.floor : '',
    summary: r.key ? summary(r) : [], cost: cost(r.cost), ...(r.key ? { pick: { kind: 'room' as const, floor: r.floor, key: r.key } } : {}),
    rows: r.lines.map((l) => ({
      label: label(raw, l), value: measure(l), cost: cost(l.cost),
      details: [
        ...(buyDiffers(l) ? [t('to buy {amount}', { amount: toBuy(l.qty, l.unit) })] : []),
        ...(l.price != null ? [`@ ${l.price}/${unitWord(l.unit)}`] : []),
        ...(l.note ? [noteText(l.note)] : []),
      ],
      ...(l.kind === 'item' ? { pick: { kind: 'items' as const, type: l.ref, floor: r.floor, key: r.key } } : {}),
    })),
  }));
  return { part, priced, notes, sections, total: { summary: summary(q.totals), cost: cost(q.totals.cost) } };
}

/** The list as plain text, as it is shown: for the clipboard. */
export function listText(list: QList, heading: string): string {
  const line = (r: Row) => `  ${[r.label, r.value, ...r.details, r.cost].filter(Boolean).join('  ')}`;
  return [
    heading, ...list.notes,
    ...list.sections.flatMap((s) => [
      ...(s.title ? ['', `${[s.title, s.where && `(${s.where})`].filter(Boolean).join(' ')}: ${[...s.summary, s.cost].filter(Boolean).join(', ')}`] : ['']),
      ...s.rows.map(line),
    ]),
    '', `${t('Total|sum')}: ${[...list.total.summary, list.total.cost].filter(Boolean).join(', ')}`,
  ].join('\n');
}

/** The rows of `quantities --csv` (`--shopping`, `--room`), safe to open in a spreadsheet. */
export const listCsv = (raw: unknown, h: House, part: Part, room: string, source: string): string =>
  quantitiesCsv([{ source, q: listQuantities(raw, h, part, room) }], part === 'shopping', { safe: true });
