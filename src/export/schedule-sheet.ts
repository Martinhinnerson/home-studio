// The schedules (src/core/schedules.ts) as a person reads them on a drawing (#718, #719): in the sheet's language,
// openings by the code drawn on the plan (G-D1), materials, types and models by their names. The figures and their
// marks are core's, untouched. Pure.

import type { House } from '../core/spec.ts';
import type { Cell, Column, Schedule } from '../core/schedules.ts';
import { areaWord, lengthWord } from '../core/display-units.ts';
import { wallIds } from '../cli/render-marks.ts';
import type { SheetWords } from './sheet-words.ts';
import { itemType, materialName, modelName, styleName } from './thing-names.ts';

const KIND: Record<string, string> = { door: 'Door', window: 'Window', open: 'Opening' };

/** `codes`: houseCodes (drawing.ts), by wall and place along it. */
export function readableSchedule(s: Schedule, house: House, raw: unknown, codes: Map<string, string>, words: SheetWords): Schedule {
  const { say } = words, context = s.id === 'finishes' ? '|finish' : '';
  const label = (c: Column): Column => {
    const unit = [areaWord(), lengthWord()].find((u) => u && c.label.endsWith(' ' + u)), bare = unit ? c.label.slice(0, -unit.length - 1) : c.label;
    const key = context && /^(Floor|Wall|Floor net)$/.test(bare) ? bare + context : s.id === 'areas' && /^(Footprint|Gross area)$/.test(bare) ? bare + '|measured' : bare;
    return { ...c, label: say(key) + (unit ? ' ' + unit : '') };
  };
  const put = (c: Cell, v: string | number): Cell => ({ ...c, v });
  const material = (v: string | number) => (v === '—' || v === '' ? v : String(v).split(', ').map((id) => materialName(house, id, words)).join(', '));
  const total = (v: string | number): string | number => {
    const rooms = /^(\d+) rooms$/.exec(String(v)), kinds = /^(\d+) doors, (\d+) windows, (\d+) open$/.exec(String(v));
    return rooms ? say('{n} rooms', { n: rooms[1]! }) : kinds ? say('{doors} doors, {windows} windows, {open} open', { doors: kinds[1]!, windows: kinds[2]!, open: kinds[3]! }) : v === 'Total' ? say('Total') : v;
  };
  const totals = s.totals?.map((c) => put(c, total(c.v)));
  const named = { ...s, title: say(s.id === 'areas' ? 'Areas|house' : s.title), columns: s.columns.map(label), ...(totals ? { totals } : {}) };
  if (s.id === 'rooms') return { ...named, rows: s.rows.map((r) => r.map((c, i) => (i >= 5 ? put(c, material(c.v)) : c))) };
  if (s.id === 'areas') return { ...named, rows: s.rows.map(([b, ...r]) => [put(b!, b!.v === 'Main house' ? say('Main house') : b!.v), ...r]) };
  if (s.id === 'finishes') return { ...named, rows: s.rows.map((r) => r.map((c, i) => (i ? c : put(c, material(c.v))))) };
  // a box with a model is what the model shows: 'Box' says nothing
  if (s.id === 'items') return { ...named, rows: s.rows.map(([type, model, n, rooms]) => {
    const shown = model!.v === '—' ? '—' : modelName(house, String(model!.v), words), box = type!.v === 'box' && shown !== '—';
    return [put(type!, box ? shown : words.name(itemType(String(type!.v)))), put(model!, box ? '—' : shown), n!,
    put(rooms!, String(rooms!.v).replace('(no room)', say('(no room)')).replace('(outdoors)', say('(outdoors)')))]; }) };
  // openings: the code on the plan in place of the id; the wall's place in the file is left out
  const mark = new Map<string, string>();
  for (const f of house.floors) for (const w of f.walls) wallIds(raw, f.id, w).openings.forEach((o, i) => { const code = codes.get(`${w.src}:${i}`); if (code) mark.set(o.src, code); });
  const swing = (v: string): string => {
    const into = /^\w, (\d+°)(?: into (.+))?$/.exec(v), slides = /^slides, on the \w side(?: \((.+)\))?$/.exec(v);
    if (into) return into[2] ? say('{angle}, into {room}', { angle: into[1]!, room: into[2] }) : into[1]!;
    if (slides) return slides[1] ? say('slides, on the side of {room}', { room: slides[1] }) : say('slides');
    return v === 'slides into the wall' ? say('slides into the wall') : v;
  };
  const wall = s.columns.findIndex((c) => c.label === 'Wall'), keep = <T,>(row: T[]) => row.filter((_, i) => i !== wall);
  return { ...named, columns: keep([{ label: say('Mark') }, ...named.columns.slice(1)]), ...(totals ? { totals: keep(totals) } : {}), rows: s.rows.map((r) => keep(r.map((c, i) =>
    i === 0 ? put(c, mark.get(c.ref ?? '') ?? '—') : i === 2 ? put(c, say(KIND[String(c.v)] ?? String(c.v))) : i === 3 ? put(c, styleName(house, String(c.v), words)) : i === r.length - 1 ? put(c, swing(String(c.v))) : c))) };
}
