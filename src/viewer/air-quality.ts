// The air quality layer (#970): CO₂, fine dust, VOC and humidity of each room, by the room's own sensors. The
// limits and where they come from: src/core/air-limits.ts. Where there is none for a unit, the value is shown and not judged.

import { AIR, judge, plainUnit, QUANTITIES, type Quantity } from '../core/air-limits.ts';
import { freshness, updatedAt } from './layers.ts';
import { classOf, joined, numberOf, unitOf, worse, type LiveInput, type LiveLayer, type LivePicture, type LiveRoom, type LiveTag, type Tone } from './live-picture.ts';

/** The sensors of each area in name order, worked out once for a registry: a home has thousands of entities. */
const sorted = new WeakMap<object, Map<string, string[]>>();
function areaSensors({ entities, devices = {} }: LiveInput['registry']): Map<string, string[]> {
  if (!entities) return new Map();
  let out = sorted.get(entities);
  if (out) return out;
  sorted.set(entities, out = new Map());
  for (const e of Object.keys(entities).sort()) {
    const x = entities[e];
    if (!e.startsWith('sensor.') || x?.hidden || x?.hidden_by || x?.entity_category) continue;
    const area = x?.area_id ?? devices[x?.device_id]?.area_id;
    if (area) out.set(area, [...(out.get(area) ?? []), e]);
  }
  return out;
}

/** The sensors of a room: its own, else its Home Assistant area's humidity sensor or the first sensor of the right class
 *  in that area (only the card knows the areas' entities). */
export function airSensors(r: LiveRoom, i: Pick<LiveInput, 'states' | 'registry'>): Partial<Record<Quantity, string>> {
  const out: Partial<Record<Quantity, string>> = {};
  for (const q of QUANTITIES) if (r[q]) out[q] = r[q]!;
  if (!r.area) return out;
  const own = i.registry.areas?.[r.area]?.humidity_entity_id;
  if (!out.humidity && typeof own === 'string') out.humidity = own;
  for (const e of areaSensors(i.registry).get(r.area) ?? []) {
    const c = classOf(i.states[e]), q = QUANTITIES.find((k) => k !== 'humidity' && AIR[k].classes.includes(c));
    if (q && !out[q]) out[q] = e;
  }
  return out;
}

const WORD: Partial<Record<Tone, string>> = { good: 'Good', raised: 'Elevated', poor: 'Poor' };

function read(i: LiveInput): LivePicture {
  const { t, num, ago } = i.words, tags: LiveTag[] = [], tints: LivePicture['tints'] = [];
  let unrated = false;
  for (const r of i.house.rooms) {
    const said: { q: Quantity; tone: Tone | null; text: string; word: string; at: string | null; value: boolean }[] = [];
    for (const [q, e] of Object.entries(airSensors(r, i)) as [Quantity, string][]) {
      const raw = i.states[e], f = freshness(raw, i.fresh), v = f === 'ok' || f === 'stale' ? numberOf(raw) : null, unit = unitOf(raw), name = t(AIR[q].name), at = updatedAt(raw);
      if (v === null) { said.push({ q, tone: null, text: name, word: t(f === 'unavailable' ? 'unavailable' : 'unknown'), at, value: false }); continue; }
      const tone = judge(q, v, unit), text = `${name} ${num(v, unit === 'ppb' || Math.abs(v) >= 100 ? 0 : AIR[q].decimals)}${unit ? ` ${plainUnit(unit)}` : ''}`;
      if (f === 'stale') { said.push({ q, tone: null, text, word: t('old reading'), at, value: true }); continue; }
      if (!tone) unrated = true;
      const word = !unit ? t('no unit') : tone === 'raised' && q === 'humidity' ? t(v < AIR.humidity.low! ? 'Dry' : 'Damp') : tone ? t(WORD[tone]!) : t('not rated');
      said.push({ q, tone, text, word, at, value: true });
    }
    if (!said.length) continue;                                   // no sensor: nothing is said of the room
    const tone = said.reduce<Tone>((a, s) => (s.tone ? worse(a, s.tone) : a), 'none');
    // the worst first, then what has a value
    const first = said.find((s) => tone !== 'none' && s.tone === tone) ?? said.find((s) => s.value) ?? said[0]!;
    const others = said.filter((s) => s !== first).map((s) => (s.tone && s.tone !== 'good' || !s.value || !s.tone ? `${s.text} ${s.word}` : s.text));
    if (tone !== 'none') tints.push({ room: r.key, floor: r.floor, tone });
    // each with its own time where they differ: one that is fresh says nothing of one that is not
    const when = ago(first.at), rest = said.filter((s) => s !== first).map((s) => ago(s.at));
    tags.push({ key: `${r.floor}/${r.key}`, room: r.key, floor: r.floor, tone, title: r.label, text: joined(first.text, first.word),
      small: joined(when, ...others.map((o, k) => (rest[k] && rest[k] !== when ? `${o} (${rest[k]})` : o))) });
  }
  const line = (q: Quantity) => {
    const s = AIR[q], [a, b] = s.limits, unit = Object.keys(s.units).find((u) => s.units[u] === 1)!;
    return `${t(s.name)}: ${s.low !== undefined ? t('good from {a} to {b} {unit}', { a: num(s.low), b: num(a), unit }) : t('good up to {a}, poor above {b} {unit}', { a: num(a, 1), b: num(b!, 1), unit })}`;
  };
  const used = new Set(i.house.rooms.flatMap((r) => Object.keys(airSensors(r, i))));
  return {
    tags, tints,
    legend: (['good', 'raised', 'poor'] as const).map((tone) => ({ tone, text: t(WORD[tone]!) })),
    notes: [...QUANTITIES.filter((q) => used.has(q)).map(line), ...(unrated ? [t('A value whose unit has no known limits is shown, not rated.')] : []), t('A room is coloured by its own sensors only. Rooms without one stay plain.')],
  };
}

export const airQuality: LiveLayer = {
  has: (i) => i.house.rooms.some((r) => Object.keys(airSensors(r, i)).length > 0),
  read,
};
