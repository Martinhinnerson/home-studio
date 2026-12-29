// What differs between two texts of a house, one line for each thing (#811): "Moved Sofa: 0.40 m · Living room, Ground
// floor". The words are those of History (history-words.ts), the matching that of the merge (core/alternatives.ts), so
// what is listed is what a merge takes. Pure, for the command line (`ha draft merge`) and the editor's dialogs.
import { parse } from 'yaml';
import { diffElements, elements, floorOfKey, isIn, wallOfKey, type Change, type Element } from '../core/alternatives.ts';
import { areaText, showLength } from '../core/display-units.ts';
import { normalize } from '../core/normalize.ts';
import { roomAt } from '../core/sun-study.ts';
import { roomGeometry } from '../geom/room-geometry.ts';
import type { Floor, House } from '../core/spec.ts';
import { changeWords } from './history-words.ts';
import type { Altered } from './history-diff.ts';
import { msg, t } from './i18n.ts';
import { TOP } from './versions-words.ts';

export interface ListedChange {
  /** the merge's name for the thing: "ground/furniture/sofa" */
  key: string;
  op: 'added' | 'changed' | 'removed';
  /** "Moved Sofa" */
  words: string;
  /** what of it, with units: "0.40 m", "Width 0.80 m → 0.90 m" */
  details: string[];
  /** "Living room, Ground floor"; empty when it is not in one place */
  where: string;
}
export interface ChangeList { changes: ListedChange[]; /** things that only got an id: nothing a person changed */ ids: number }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pt = (v: unknown): [number, number] | null => (Array.isArray(v) && isNum(v[0]) && isNum(v[1]) ? [v[0], v[1]] : null);

const LENGTHS: Record<string, string> = {
  width: msg('Width'), height: msg('Height'), depth: msg('Depth'), length: msg('Length'), thickness: msg('Thickness'), sill: msg('Sill'), head: msg('Head'),
};
const TEXTS: Record<string, string> = { name: msg('Name'), type: msg('Type'), entity: msg('Entity'), material: msg('Material'), floor: msg('Floor finish'), ceiling: msg('Ceiling finish') };

const arrow = (label: string, a: string, b: string) => `${t(label)} ${a} → ${b}`;
const size = (v: unknown) => (Array.isArray(v) && v.length && v.every(isNum) ? v.map((x) => showLength(x)).join(' × ') : null);
const wallLength = (w: any) => { const a = pt(w?.from), b = pt(w?.to); return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : null; };
const area = (r: any) => { try { return Array.isArray(r?.rects) || Array.isArray(r?.points) ? roomGeometry(r).area : null; } catch { return null; } };
const centre = (v: any): [number, number] | null => pt(v?.at)
  ?? (Array.isArray(v?.rect) && v.rect.length >= 4 && v.rect.every(isNum) ? [(v.rect[0] + v.rect[2]) / 2, (v.rect[1] + v.rect[3]) / 2] : null);

/** What differs between two states of one thing. A field without words of its own is "Other settings", once. */
function detailsOf(a: any, b: any): string[] {
  if (!isObj(a) || !isObj(b)) return [];
  const out: string[] = [], shifts = new Set<string>(), done = new Set<string>(['openings', 'id', 'uid']);
  const put = (text: string | null | false, ...fields: string[]) => { if (text) { out.push(text); fields.forEach((f) => done.add(f)); } };
  const shift = (m: number, ...fields: string[]) => { const text = showLength(m); shifts.add(text); put(text, ...fields); };
  const p = centre(a), q = centre(b), l = wallLength(a), m = wallLength(b);
  if (p && q && (p[0] !== q[0] || p[1] !== q[1])) shift(Math.hypot(q[0] - p[0], q[1] - p[1]), 'at', 'rect');
  if (l !== null && m !== null && !(same(a.from, b.from) && same(a.to, b.to))) {
    if (Math.abs(l - m) > 5e-4) put(arrow(msg('Length'), showLength(l), showLength(m)), 'from', 'to');
    else { const c = pt(a.from)!, d = pt(b.from)!; shift(Math.hypot(d[0] - c[0], d[1] - c[1]), 'from', 'to'); }
  }
  if (isNum(a.offset) && isNum(b.offset) && a.offset !== b.offset) shift(Math.abs(b.offset - a.offset), 'offset');
  const x = area(a), y = area(b);
  if (x !== null && y !== null && (!same(a.rects, b.rects) || !same(a.points, b.points))) put(Math.abs(x - y) > 5e-3 ? arrow(msg('Area'), areaText(x), areaText(y)) : t('Another shape'), 'rects', 'points');
  if (!same(a.size, b.size) && size(a.size) && size(b.size)) put(arrow(msg('Size'), size(a.size)!, size(b.size)!), 'size');
  for (const [k, label] of Object.entries(LENGTHS)) {
    if (same(a[k], b[k]) || !(isNum(a[k]) || isNum(b[k]))) continue;
    const say = (v: unknown) => (isNum(v) ? showLength(v) : t('not set'));
    if ([a[k], b[k]].every((v) => v === undefined || isNum(v))) put(arrow(label, say(a[k]), say(b[k])), k);
  }
  for (const [k, label] of Object.entries(TEXTS)) {
    const plain = (v: unknown) => v === undefined || typeof v === 'string';
    if (!same(a[k], b[k]) && plain(a[k]) && plain(b[k])) put(arrow(label, a[k] ?? t('not set'), b[k] ?? t('not set')), k);
  }
  const mark = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !done.has(k) && !same(a[k], b[k]));
  if (mark.includes('confirmed') || mark.includes('guessed')) out.push(t('Which measurements are confirmed'));
  if (mark.some((k) => k !== 'confirmed' && k !== 'guessed')) out.push(t('Other settings'));
  // beside other changes the sentence does not say "Moved", so the distance does
  return out.length > 1 ? out.map((x) => (shifts.has(x) ? t('moved {distance}', { distance: x }) : x)) : out;
}

interface Side { raw: any; house: House | null; things: Map<string, Element> }
const readSide = (text: string, ref?: any): Side => {
  const raw = parse(text) ?? {};
  return { raw, house: (() => { try { return normalize(raw); } catch { return null; } })(), things: elements(raw, ref) };
};

function whereOf(s: Side, key: string): string {
  const e = s.things.get(key), list = key.split('/')[1];
  if (!e || e.path[0] !== 'floors' || list === 'floor') return '';
  const rawFloor = s.raw.floors[e.path[1] as number], floor = String(rawFloor?.name ?? rawFloor?.id ?? '');
  const f = s.house?.floors.find((x) => x.id === String(rawFloor?.id));
  const rooms = f && list !== 'rooms' ? roomsOf(f, rawFloor, e) : [];
  return [...(rooms.length ? [rooms.join(' / ')] : []), ...(floor ? [floor] : [])].join(', ');
}
/** The room a thing stands in; for a wall or what is in it, the rooms on its two sides. */
function roomsOf(f: Floor, rawFloor: any, e: Element): string[] {
  const at = (p: [number, number]) => { try { return roomAt(f, p); } catch { return null; } };
  if (e.path[2] !== 'walls') { const c = centre(e.value), r = c && at(c); return r ? [r] : []; }
  const w = rawFloor.walls?.[e.path[3] as number], v = Array.isArray(w) ? { from: [w[0], w[1]], to: [w[2], w[3]] } : w, a = pt(v?.from), b = pt(v?.to), l = wallLength(v);
  if (!a || !b || !l) return [];
  const [dx, dy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], along = e.path.length > 4 && isNum(e.value?.offset) ? e.value.offset + (isNum(e.value.width) ? e.value.width / 2 : 0.4) : l / 2;
  return [...new Set([0.4, -0.4].map((side) => at([a[0] + dx * along - dy * side, a[1] + dy * along + dx * side])).filter((r): r is string => !!r))];
}

function listed(c: Change, was: Side, is: Side): ListedChange {
  const a = was.things.get(c.key), b = is.things.get(c.key), op = ({ add: 'added', change: 'changed', remove: 'removed' } as const)[c.op], parts = c.key.split('/');
  const details = detailsOf(a?.value, b?.value), base = { key: c.key, op };
  if (parts[0] === 'top') return { ...base, words: t(TOP[parts[1]!] ?? msg('Other settings')), details: details.filter((d) => d !== t('Other settings')), where: '' };
  if (parts[1] === 'floor') {
    const name = String((b ?? a)?.value?.name ?? floorOfKey(c.key));
    return { ...base, words: op === 'changed' ? t('Settings of the floor “{name}”', { name }) : op === 'added' ? t('Added {what}', { what: name }) : t('Removed {what}', { what: name }), details, where: '' };
  }
  const list = wallOfKey(c.key) ? 'openings' : parts[1]!, level = floorOfKey(c.key) ?? 'site';
  const thing = (e: Element) => ({ level, list, src: '', raw: e.value });
  const alt: Altered = { kind: op === 'changed' ? 'altered' : op, ...(a ? { before: thing(a) } : {}), ...(b ? { after: thing(b) } : {}) };
  const own = op === 'removed' ? was : is;
  return { ...base, words: changeWords(alt), details, where: whereOf(own, c.key) };
}

/** Everything `after` changes against `before` (two house texts). Throws when either is not YAML. */
export function changeList(before: string, after: string): ChangeList {
  const was = readSide(before), is = readSide(after, was.raw), all = diffElements(was.raw, is.raw);
  return { changes: all.filter((c) => !c.ids).map((c) => listed(c, was, is)), ids: all.filter((c) => c.ids).length };
}

/** What one side did to the thing of a conflict, or to what is in it; empty when it is as it was. */
export const changesAt = (list: ChangeList, key: string): ListedChange[] => {
  const own = list.changes.filter((c) => c.key === key);
  return own.length ? own : list.changes.filter((c) => isIn(c.key, key));
};

/** One change as a line: "Moved Sofa: 0.40 m · Living room, Ground floor". */
export const changeLine = (c: ListedChange): string => `${c.words}${c.details.length ? `: ${c.details.join(', ')}` : ''}${c.where ? ` · ${c.where}` : ''}`;

/** The lines under Changed, Added and Removed, those with something in them. */
export function changeGroups(l: ChangeList): { title: string; op: ListedChange['op']; lines: string[] }[] {
  const titles = [['changed', t('Changed')], ['added', t('Added')], ['removed', t('Removed')]] as const;
  return titles.map(([op, title]) => ({ title, op, lines: l.changes.filter((c) => c.op === op).map(changeLine) })).filter((g) => g.lines.length);
}
