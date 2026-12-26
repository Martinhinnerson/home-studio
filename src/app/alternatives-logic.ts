// Design alternatives in the editor (#388), the DOM-free part: the house one gives, what it changes in plain words, and
// the house beside it. Deciding whether it may be taken is core/adopt.ts. Pure: texts in, data out.
import { parse } from 'yaml';
import { takeOnto } from '../core/adopt.ts';
import { diffElements, type Alternative, type Change } from '../core/alternatives.ts';
import { compareAlts, metricsOf, type Costs } from '../core/compare-alts.ts';
import { showArea } from '../core/display-units.ts';
import { loadHouse } from '../core/index.ts';
import { quantities } from '../core/quantities.ts';
import type { House } from '../core/spec.ts';
import { clearanceCount, metres } from './fits-logic.ts';
import { diffHouse, type Altered } from './history-diff.ts';
import { changeWords, weight } from './history-words.ts';
import { lang, t } from './i18n.ts';
import { altHouseText } from './renovation-logic.ts';
import { describeDiff, type DiffWords } from './versions-words.ts';

/** What the person called it. The kept earlier house (`original-2026-12-25`) is named by its day. */
export function altTitle(a: Pick<Alternative, 'name' | 'title'>): string {
  if (a.title) return a.title;
  const kept = /^original-(\d{4}-\d\d-\d\d)(?:-(\d+))?$/.exec(a.name);
  return kept ? t('House before {date}', { date: kept[1]! }) + (kept[2] ? ` (${kept[2]})` : '') : a.name;
}

export interface Given {
  /** the house as this alternative would leave it; `asMade`: both changed the same things, so its own house as it was made */
  text: string; asMade: boolean;
  /** what was changed in both, when `asMade` */
  conflicts: Change[];
}
export function givenBy(a: Alternative, current: string): Given {
  const own = altHouseText(a), m = takeOnto(a, own, current);
  if (m.mode === 'conflict' || m.text === undefined) return { text: own, asMade: true, conflicts: m.conflicts.map((c) => ({ key: c.key, op: 'change' })) };
  return { text: m.text, asMade: false, conflicts: [] };
}

const none = { added: [], removed: [], changed: [] };
/** Changes (all between the two texts, or those given) as a person would say them. */
export function changesInWords(from: string, to: string, changes = diffElements(parse(from), parse(to))): DiffWords {
  return describeDiff({ changes, added: 0, changed: 0, removed: 0, alts: none, assets: none }, from, to);
}
export const allWords = (w: DiffWords): string[] => [...w.added.map((what) => t('Added: {what}', { what })), ...w.changed.map((what) => t('Changed: {what}', { what })), ...w.removed.map((what) => t('Removed: {what}', { what }))];

export interface Row { label: string; now: string; then: string; /** with its sign; '' when nothing differs or it cannot be said */ diff: string }
export interface Difference { words: string; change: Altered }
export interface Comparison {
  rows: Row[]; rooms: Row[]; sameRooms: number;
  /** things of the house, each with a place to go to */
  things: Difference[];
  /** settings, materials and the like: no place */
  other: string[];
  now: { raw: any; house: House }; then: { raw: any; house: House };
}

const signed = (d: number, show: (n: number) => string): string => (Math.abs(d) < 1e-6 ? '' : `${d > 0 ? '+' : '−'}${show(Math.abs(d))}`);
const area = (v: number) => showArea(v, (m) => `${m.toFixed(1)} m²`);
const money = (currency?: string) => (v: number) => `${Math.round(v).toLocaleString(lang)}${currency ? ` ${currency}` : ''}`;

export function compareWith(a: Alternative, current: string, then: string): Comparison {
  const read = (text: string) => { const l = loadHouse(text, { lenient: true }); return { raw: l.document.raw() as any, house: l.house }; };
  const now = read(current), alt = read(then), costs = a.costs as Costs | undefined;
  const m = [metricsOf(now.house, clearanceCount(current), costs), metricsOf(alt.house, clearanceCount(then), costs)] as const;
  const row = (label: string, x: number | null | undefined, y: number | null | undefined, show: (n: number) => string): Row => {
    const diff = x == null || y == null ? '' : signed(y - x, show);
    return { label, now: x == null ? '–' : show(x), then: y == null ? '–' : show(y), diff: /[1-9]/.test(diff) ? diff : '' };      // less than what is shown is no difference
  };
  const both = (label: string, f: (x: (typeof m)[number]) => number, show: (n: number) => string = String) => row(label, f(m[0]), f(m[1]), show);
  const rows = [
    both(t('Floor area'), (x) => x.area, area), both(t('Rooms'), (x) => x.roomCount),
    both(t('Wall length|sum'), (x) => x.wallLength, metres), both(t('Wall area'), (x) => x.wallArea, area),
    both(t('Doors'), (x) => x.openings.door), both(t('Windows'), (x) => x.openings.window),
    both(t('Things overlapping'), (x) => x.clearanceViolations),
  ];
  if (m[0].cost || m[1].cost) rows.push(row(t('Cost, at the alternative’s own rates'), m[0].cost?.total, m[1].cost?.total, money(costs?.currency)));
  const priced = [now, alt].map((h) => { try { return quantities(h.raw, h.house); } catch { return null; } });
  if (priced.some((q) => q?.totals.cost != null)) rows.push(row(t('Cost, at the prices in the house file'), priced[0]?.totals.cost, priced[1]?.totals.cost, money(priced[1]?.currency ?? priced[0]?.currency)));

  const roomName = (floor: string, key: string) => [...m[1].rooms, ...m[0].rooms].find((r) => r.floor === floor && r.key === key)?.name || key;
  const floors = new Set(m.flatMap((x) => x.rooms.map((r) => r.floor))), floorName = (id: string) => [...alt.house.floors, ...now.house.floors].find((f) => f.id === id)?.name ?? id;
  const all = compareAlts([{ name: 'now', metrics: m[0] }, { name: 'then', metrics: m[1] }]).rooms
    .map((r) => row(roomName(r.floor, r.key) + (floors.size > 1 ? ` · ${floorName(r.floor)}` : ''), r.areas[0], r.areas[1], area));
  const rooms = all.filter((r) => r.now !== r.then);

  const things = diffHouse(now.raw, alt.raw).sort((x, y) => weight(x) - weight(y)).map((change) => ({ words: changeWords(change), change }));
  // what diffHouse does not list: the house's own settings, a floor's settings, where a building stands
  const settings = diffElements(now.raw, alt.raw).filter((c) => /^top\/|\/floor$|^@buildings\//.test(c.key));
  return { rows, rooms, sameRooms: all.length - rooms.length, things, other: allWords(changesInWords(current, then, settings)), now, then: alt };
}
