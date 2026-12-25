// The words of "Why did this change?" (#284): a WhyAnswer (src/core/why-answer.ts) as short sentences. A recorded cause is
// said as a fact, a guess always says that it is one and from what, and what is not known says why. Pure, no DOM: a
// sentence is a list of text and of parts a person can choose (a thing, a moment).
import { formatInstant, utcOffset } from '../core/playback.ts';
import type { WhyAnswer, WhyChange, WhyStep } from '../core/why-answer.ts';
import { lang, t } from './i18n.ts';

export type Part = string | { entity: string; text: string } | { ms: number; text: string };
export type Sentence = Part[];
export interface WhyRow { kind: WhyChange['kind'] | 'gap'; tag: string; head: Sentence; lines: Sentence[] }

const OPENS = new Set(['door', 'window', 'opening', 'garage_door']);
const SENSES = new Set(['binary_sensor', 'sensor', 'person', 'device_tracker', 'event']);
const LOST = new Set(['unavailable', 'unknown']);

export function stateWord(state: string | undefined, deviceClass?: string, unit?: string): string {
  if (state === undefined || state === 'unknown') return t('unknown|state');
  if (state === 'unavailable') return t('not answering|state');
  if (deviceClass && OPENS.has(deviceClass) && (state === 'on' || state === 'off')) return state === 'on' ? t('open|state') : t('closed|state');
  if (state === 'on') return t('on|state');
  if (state === 'off') return t('off|state');
  if (state === 'open') return t('open|state');
  if (state === 'closed') return t('closed|state');
  return unit ? `${state} ${unit}` : state.replace(/_/g, ' ');
}

/** A sentence with choosable parts in it: `parts` fill the placeholders of the already translated `text`. */
function join(make: (mark: (i: number) => string) => string, parts: Part[]): Sentence {
  return make((i) => `\u0001${i}\u0001`).split('\u0001').map((x, i) => (i % 2 ? parts[Number(x)]! : x)).filter((x) => x !== '');
}

/** The answer's moments in Home Assistant's time zone: the clock alone on the day asked about, else with the date, and
 *  with the offset when the clocks changed within the answer (the same hour can come twice). */
export function clock(a: WhyAnswer): (iso: string) => { ms: number; text: string } {
  const all = [a.to, ...a.changes.flatMap((c) => [c.at, ...c.causes.flatMap((s) => (s.at ? [s.at] : []))]), ...a.gaps.flatMap((g) => [g.start, g.end])].map((x) => Date.parse(x));
  const offsets = new Set(all.map((ms) => utcOffset(ms, a.timeZone)));
  const today = formatInstant(Date.parse(a.to), a.timeZone).slice(0, 10);
  return (iso) => {
    const ms = Date.parse(iso), [day, time, offset] = formatInstant(ms, a.timeZone).split(' ') as [string, string, string];
    return { ms, text: [day === today ? '' : day, time, offsets.size > 1 ? offset : ''].filter(Boolean).join(' ') };
  };
}

function step(s: WhyStep, first: boolean, when: ReturnType<typeof clock>): Sentence {
  const name = s.name ?? '';
  const thing: Part = s.entity ? { entity: s.entity, text: name } : name;
  switch (s.what) {
    case 'person': return [name ? (first ? t('Done from the Home Assistant account of {name}.', { name }) : t('That was done from the Home Assistant account of {name}.', { name }))
      : first ? t('Done from a Home Assistant account that is not linked to a person.') : t('That was done from a Home Assistant account that is not linked to a person.')];
    case 'automation': return [first ? t('The automation “{name}” did it.', { name }) : t('It was started by the automation “{name}”.', { name })];
    case 'script': return [first ? t('The script “{name}” did it.', { name }) : t('It was started by the script “{name}”.', { name })];
    case 'change': return join((m) => (first ? t('It followed {name}, which changed to {state} at {time}.', { name: m(0), state: stateWord(s.to, s.deviceClass), time: m(1) })
      : t('It started because {name} changed to {state} at {time}.', { name: m(0), state: stateWord(s.to, s.deviceClass), time: m(1) })), [thing, when(s.at!)]);
    case 'trigger': return join((m) => (first ? t('It was caused by {name}.', { name: m(0) }) : t('It was started by {name}.', { name: m(0) })), [thing]);
    case 'started': return [t('Home Assistant says it was started by: {text}', { text: name })];
    case 'service': return [t('Home Assistant was told to run {service}. Who asked is not recorded.', { service: name })];
    default: return [t('Home Assistant recorded: {text}', { text: name })];
  }
}

function lines(a: WhyAnswer, c: WhyChange, when: ReturnType<typeof clock>): Sentence[] {
  if (c.kind === 'recorded') {
    const out = c.causes.map((s, i) => step(s, i === 0, when));
    if (c.end === 'trace-gone') {
      const started = c.causes.some((s) => s.what === 'trigger' || s.what === 'started');
      out.push([a.sources.traces === 'denied' ? t('The details of that run could not be read: the saved token has no administrator access.')
        : started ? t('The details of that run are no longer kept, so its steps are not known.') : t('The details of that run are no longer kept, so what started it is not known.')]);
    }
    if (c.end === 'parent-gone') out.push([t('What came before that is no longer recorded.')]);
    return out;
  }
  if (c.kind === 'probable') {
    return [...c.guesses.map((g) => join((m) => t('{name} changed to {state} {seconds} s before, in the same room.', { name: m(0), state: stateWord(g.to, g.deviceClass), seconds: (g.before / 1000).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }), [{ entity: g.entity, text: g.name }])),
      [t('This is a guess from the time and the room. Home Assistant recorded no cause.')]];
  }
  if (c.gap) return [join((m) => t('Home Assistant was not running from {start} to {end}. This was recorded right after, so it may have happened then.', { start: m(0), end: m(1) }), [when(c.gap.start), when(c.gap.end)])];
  if (LOST.has(c.to)) return [[t('It stopped answering. Why is not recorded.')]];
  if (c.from !== undefined && LOST.has(c.from)) return [[t('It answered again after not answering.')]];
  if (c.end === 'parent-gone') return [[t('Something in Home Assistant caused it, but what is no longer recorded.')]];
  if (a.sources.logbook === 'denied') return [[t('The saved token may not read the logbook, so the cause is not known.')]];
  if (a.sources.logbook === 'unsupported') return [[t('This Home Assistant has no logbook, so the cause is not known.')]];
  if (a.sources.logbook === 'unavailable') return [[t('The logbook could not be read, so the cause is not known.')]];
  if (SENSES.has(a.entity.slice(0, a.entity.indexOf('.')))) return [[t('The sensor reported it. Home Assistant does not record who or what set it off.')]];
  return [[t('Home Assistant recorded no person and no automation. A wall switch, the device itself or its own app looks like this.')],
    ...(a.sources.rooms === 'read' ? [] : [[t('Other things in the room were not compared: this house is not saved where the editor runs.')]])];
}

/** The changes, newest first, with the times nothing was recorded between them. */
export function whyRows(a: WhyAnswer): WhyRow[] {
  const when = clock(a);
  const rows = a.changes.map((c): WhyRow & { ms: number } => ({
    ms: Date.parse(c.at), kind: c.kind, tag: c.kind === 'recorded' ? t('Recorded') : c.kind === 'probable' ? t('Only probable') : t('Not known'),
    head: join((m) => t('{time} changed to {state}', { time: m(0), state: stateWord(c.to, a.deviceClass, a.unit) }), [when(c.at)]), lines: lines(a, c, when),
  }));
  const oldest = rows.at(-1)?.ms ?? -Infinity, said = new Set(a.changes.flatMap((c) => (c.gap ? [c.gap.start] : [])));
  for (const g of a.gaps) if (!said.has(g.start) && Date.parse(g.end) > oldest) rows.push({ ms: Date.parse(g.end), kind: 'gap', tag: t('Not recorded'),
    head: join((m) => t('{start} to {end}', { start: m(0), end: m(1) }), [when(g.start), when(g.end)]), lines: [[t('Home Assistant was not running, so changes then are missing.')]] });
  return rows.sort((x, y) => y.ms - x.ms).map(({ ms: _, ...r }) => r);
}

/** What to say instead of, or after, the list. */
export function whyNote(a: WhyAnswer): string | null {
  if (a.sources.history === 'denied') return t('The saved token may not read the history.');
  if (a.sources.history !== 'read' && !a.changes.length) return t('The history could not be read.');
  if (a.changes.length) return a.more ? t('Earlier changes are not listed. Move the time back to see them.') : null;
  if (a.steady === null) return t('Nothing is recorded here. Home Assistant keeps history for a limited time, normally ten days, and can be set to leave things out.');
  return t('No change in the seven days before. It was {state}.', { state: stateWord(a.steady, a.deviceClass, a.unit) });
}
