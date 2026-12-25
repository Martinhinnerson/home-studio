// What the measurement route accepts (#588): log entries of the known kinds, rebuilt from their known keys only.
import { SOURCES, type Entry } from '../core/measure-session.ts';
import { cleanPlace, type Place } from '../core/measure-places.ts';
import { SPAN_KEYS } from '../core/measure-spans.ts';

const WHATS = ['wall.length', 'opening.width', 'opening.sill', 'opening.height', 'room.width', 'floor.ceiling'];
const str = (v: unknown, max = 300): v is string => typeof v === 'string' && v.length <= max;

export function cleanEntries(list: unknown): Entry[] | null {
  if (!Array.isArray(list) || !list.length || list.length > 2000) return null;
  const out: Entry[] = [];
  for (const e of list as any[]) {
    if (!e || typeof e !== 'object' || !WHATS.includes(e.k === 'applied' ? 'wall.length' : e.what)) return null;
    const where = e.place === undefined ? undefined : cleanPlace(e.place);
    if (where === null) return null;
    const place: { place?: Place } = where ? { place: where } : {};
    if (e.k === 'target' && str(e.id) && str(e.floor) && str(e.label, 600)) out.push({ k: 'target', id: e.id, what: e.what, floor: e.floor, label: e.label, ...place });
    else if (e.k === 'measure' && str(e.target) && Number.isFinite(e.value) && ['m', 'cm', 'mm', 'ft', 'in'].includes(e.unit) && str(e.input) && SOURCES.includes(e.source) && str(e.taken_at, 40) && (e.span === undefined || SPAN_KEYS.includes(e.span)))
      out.push({ k: 'measure', target: e.target, what: e.what, value: e.value, unit: e.unit, input: e.input, ...(e.span ? { span: e.span } : {}), source: e.source, taken_at: e.taken_at, ...place });
    else if (e.k === 'skip' && str(e.target) && str(e.at, 40)) out.push({ k: 'skip', target: e.target, what: e.what, at: e.at, ...place });
    else if (e.k === 'drop' && str(e.target) && str(e.at, 40) && (e.of === undefined || str(e.of, 40))) out.push({ k: 'drop', target: e.target, what: e.what, ...(e.of ? { of: e.of } : {}), at: e.at });
    else if (e.k === 'moved' && str(e.target) && str(e.of, 40) && str(e.at, 40) && where) out.push({ k: 'moved', target: e.target, what: e.what, of: e.of, place: where, at: e.at });
    else if (e.k === 'applied' && str(e.target) && str(e.at, 40)) out.push({ k: 'applied', target: e.target, at: e.at, ...place });
    else return null;
  }
  return out;
}
