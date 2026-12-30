// The water layer (#970): leak sensors dry or wet, taps and watering that run, valves open or closed, and how much
// water flows, each where it stands. It shows and never acts: no valve is turned from here.
//
// Leak sensors, taps and valves are reported when they change, so they are not called old by their age (security.ts says
// why); a flow is a number and is. The main valve and the main meter often stand nowhere in the house: the house file
// names them (`twin: {water: {valve, flow}}`) and the legend tells what they say.

import { freshness, updatedAt } from './layers.ts';
import { classOf, joined, nameOf, numberOf, since, unitOf, type LiveHouse, type LiveInput, type LiveLayer, type LivePicture, type LiveRow, type LiveTag, type Tone } from './live-picture.ts';
import { heard, unheard } from './security.ts';
import { plainUnit } from '../core/air-limits.ts';

interface Said { tone: Tone; sign?: string; word: string; at: string | null; quiet?: boolean }

const isGas = (i: Pick<LiveInput, 'states'>, e: string) => classOf(i.states[e]) === 'gas';
/** What stands in the house: valves (not a gas one) and sensors of the class volume_flow_rate. */
const placed = (h: LiveHouse, i: Pick<LiveInput, 'states'>) => ({
  valves: h.placed.filter((e) => e.startsWith('valve.') && !isGas(i, e)),
  flows: h.placed.filter((e) => e.startsWith('sensor.') && classOf(i.states[e]) === 'volume_flow_rate'),
});
/** A thing of kind `water` may be a valve, or a sensor of its flow: said once, as what it is. */
const taps = (h: LiveHouse) => h.taps.filter((e) => !e.startsWith('valve.') && !e.startsWith('sensor.'));

function read(i: LiveInput): LivePicture {
  const { t, num, ago } = i.words, tags: LiveTag[] = [], legend: LiveRow[] = [];
  const onOff = (e: string, on: [Tone, string], off: [Tone, string]): Said => {
    const raw = i.states[e], known = heard(raw, i.fresh), at = since(raw);
    return known ? { tone: 'none', sign: '?', word: t(unheard(known)), at } : ['on', 'open', 'wet'].includes(String(raw!.state)) ? { tone: on[0], word: t(on[1]), at } : { tone: off[0], word: t(off[1]), at, quiet: true };
  };
  const valve = (e: string): Said => {
    const s = String(i.states[e]?.state), x = onOff(e, ['active', 'open'], ['none', 'closed']);
    if (x.sign) return x;
    if (s === 'opening' || s === 'closing') return { ...x, tone: 'raised', word: t(s === 'opening' ? 'the valve is opening' : 'the valve is closing'), quiet: false };
    return s === 'open' || s === 'closed' ? { ...x, quiet: false } : { ...x, tone: 'none', sign: '?', word: t('unknown'), quiet: false };
  };
  const flow = (e: string): Said => {
    const raw = i.states[e], f = freshness(raw, i.fresh), v = f === 'ok' || f === 'stale' ? numberOf(raw) : null, unit = plainUnit(unitOf(raw)), at = updatedAt(raw);
    if (v === null) return { tone: 'none', sign: '?', word: t(f === 'unavailable' ? 'unavailable' : 'unknown'), at };
    const said = joined(`${num(v, v >= 100 ? 0 : v >= 1 ? 1 : 2)}${unit ? ` ${unit}` : ''}`, !unit && t('no unit'), f === 'stale' && t('old reading'));
    return { tone: v > 0 && f === 'ok' && unit ? 'active' : 'none', word: said, at };
  };
  const label = (e: string, title: string, s: Said) => { if (!tags.some((x) => x.entity === e)) tags.push({ key: e, entity: e, tone: s.tone, sign: s.sign, title, text: s.word, small: ago(s.at) }); };
  for (const e of i.house.leaks) {
    const s = onOff(e, ['poor', 'Wet!'], ['good', 'dry']);
    if (s.quiet) tags.push({ key: e, entity: e, tone: 'good', title: t('dry') });          // all well: no more than that
    else label(e, nameOf(e, i.states[e]), s);
  }
  for (const e of taps(i.house)) label(e, nameOf(e, i.states[e]), onOff(e, ['active', 'water runs'], ['none', 'off']));
  const own = placed(i.house, i), { valve: main, flow: meter } = i.house.water;
  for (const e of own.valves) label(e, nameOf(e, i.states[e]), valve(e));
  for (const e of own.flows) label(e, nameOf(e, i.states[e]), flow(e));
  // what is named and stands nowhere
  const listed = (name: string, s: Said) => legend.push({ tone: s.tone, sign: s.sign, text: `${t(name)}: ${s.word}`, small: ago(s.at) });
  if (main && !own.valves.includes(main)) listed('Main valve', valve(main));
  if (meter && !own.flows.includes(meter)) listed('Water flow', flow(meter));
  if (i.house.leaks.length) legend.push({ tone: 'good', text: t('Dry') }, { tone: 'poor', text: t('A leak sensor is wet') });
  if (own.valves.length || own.flows.length || taps(i.house).length || main || meter) legend.push({ tone: 'active', text: t('Water runs, or its valve is open') });
  legend.push({ tone: 'none', text: t('Off, closed or not known') });
  return { tags, tints: [], legend, notes: [t('This only shows. No valve is turned from here.')] };
}

export const water: LiveLayer = {
  has: (i) => { const p = placed(i.house, i); return !!(i.house.leaks.length || taps(i.house).length || p.valves.length || p.flows.length || i.house.water.valve || i.house.water.flow); },
  read,
};
