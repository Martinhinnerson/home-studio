// Trying an automation draft out in the house (#429, over K9 #286), without a page: the places a draft can name in
// plain words, what a typed name means, ready-made starts, the made-up events that try a trigger, and the report as
// lines a person reads with what each line does to the simulated house. The rule itself is core's: resolveDraft
// makes it and simulate runs it. Nothing here contacts Home Assistant.

import { draftRefs, findPlace, seconds, SWITCHABLE, type Draft, type ModelIndex, type Problem, type Resolved, type Thing } from '../core/automation-draft.ts';
import { checkCondition, fmt, sunClock, type SimInput, type SimReport } from '../core/automation-sim.ts';
import { sunHhmm, type Period } from '../core/sun-day.ts';
import { msg, t, tn } from './i18n.ts';

export type Field = 'motion' | 'contact' | 'button' | 'dark' | 'target';
export interface Entry { id: string; label: string }

const domain = (e: string) => e.slice(0, e.indexOf('.'));
const nice = (entity: string) => entity.replace(/^[a-z_]+\./, '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** A name the model made up from where the thing stands in the file (an id), not one somebody gave it. */
const unnamed = (x: Thing) => x.name === x.id || /(\.walls\[|\[\d+\]|:[a-z]+:\d+$)/.test(x.name);
const isMotion = (x: Thing) => x.type === 'motion' || x.entities.some((e) => /^binary_sensor\..*(motion|occupancy|presence)/.test(e));
const isLux = (e: string) => /^sensor\..*(illuminance|lux|light_level)/.test(e);
const isPlace = (x: Thing) => x.kind === 'room' || x.kind === 'floor';
const switchable = (x: Thing) => x.type === 'lamp' || x.entities.some((e) => SWITCHABLE.includes(domain(e)));

function roomOf(ix: ModelIndex, x: Thing): Thing | undefined {
  let p = x.parent ? ix.things.get(x.parent) : undefined;
  for (let i = 0; p && p.kind !== 'room' && p.kind !== 'floor' && i < 6; i++) p = p.parent ? ix.things.get(p.parent) : undefined;
  return p;
}

/** Every place and thing a draft can name, each with words of its own (never an id). */
export function catalogue(ix: ModelIndex): Map<string, string> {
  const base = new Map<string, { name: string; where: string }>();
  for (const x of ix.things.values()) {
    if (x.kind === 'building') continue;
    const where = x.kind === 'floor' ? '' : roomOf(ix, x)?.name ?? '';
    let name = x.name;
    if (x.type === 'motion') name = t('Motion sensor');
    else if (unnamed(x)) name = x.entities[0] ? nice(x.entities[0]) : x.kind === 'opening' ? (x.type === 'door' ? t('Door') : t('Window')) : x.type === 'lamp' ? t('Lamp') : t('Thing');
    base.set(x.id, { name, where: where === name ? '' : where });
  }
  const count = new Map<string, number>();
  for (const v of base.values()) count.set(v.name, (count.get(v.name) ?? 0) + 1);
  const out = new Map<string, string>(), used = new Map<string, number>();
  for (const [id, v] of base) {
    let label = v.where && (count.get(v.name)! > 1 || ix.things.get(id)!.type === 'motion') ? `${v.name} (${v.where})` : v.name;
    const n = (used.get(label) ?? 0) + 1;
    used.set(label, n);
    if (n > 1) label = `${label} ${n}`;
    out.set(id, label);
  }
  return out;
}

/** What a field can name. */
export function choices(ix: ModelIndex, cat: Map<string, string>, field: Field): Entry[] {
  const inside = (x: Thing, ok: (y: Thing) => boolean) => ix.inside(x.id).some(ok);
  const fits: Record<Field, (x: Thing) => boolean> = {
    motion: (x) => (isPlace(x) ? inside(x, (y) => isMotion(y) && y.entities.length > 0) : isMotion(x) && x.entities.length > 0),
    contact: (x) => (isPlace(x) ? inside(x, (y) => y.kind === 'opening' && y.entities.length > 0) : x.entities.some((e) => /^(binary_sensor|cover|lock)\./.test(e)) && !isMotion(x)),
    button: (x) => !isPlace(x) && x.entities.some((e) => /^(event|binary_sensor|input_boolean|switch)\./.test(e)) && !isMotion(x) && x.kind === 'item',
    dark: (x) => (isPlace(x) ? inside(x, (y) => y.entities.some(isLux)) : x.entities.some((e) => domain(e) === 'sensor')),
    target: (x) => (isPlace(x) ? inside(x, (y) => y.type === 'lamp' && y.entities.length > 0) : switchable(x) && x.entities.length > 0),
  };
  const order = (x: Thing) => (x.kind === 'room' ? 0 : x.kind === 'floor' ? 1 : 2);
  return [...ix.things.values()].filter((x) => x.kind !== 'building' && fits[field](x))
    .sort((a, b) => order(a) - order(b) || cat.get(a.id)!.localeCompare(cat.get(b.id)!)).map((x) => ({ id: x.id, label: cat.get(x.id)! }));
}

/** Why a thing or place of the house cannot be chosen for a field, in words; null when it can. */
export function whyNot(ix: ModelIndex, cat: Map<string, string>, field: Field, id: string): string | null {
  if (choices(ix, cat, field).some((e) => e.id === id)) return null;
  const x = ix.things.get(id), name = cat.get(id) ?? '';
  if (!x) return t('That is not in the house.');
  if (isPlace(x)) {
    switch (field) {
      case 'motion': return t('{name} has no motion sensor linked to Home Assistant.', { name });
      case 'contact': return t('{name} has no door or window linked to Home Assistant.', { name });
      case 'button': return t('{name} is a room. Choose a button.', { name });
      case 'dark': return t('{name} has no light level sensor linked to Home Assistant.', { name });
      default: return t('{name} has no lamp linked to Home Assistant.', { name });
    }
  }
  if (!x.entities.length) return t('{name} is not linked to Home Assistant. Link it under Properties first.', { name });
  switch (field) {
    case 'motion': return t('{name} does not sense motion.', { name });
    case 'contact': return t('{name} does not tell when it opens or closes.', { name });
    case 'button': return t('{name} is not a button.', { name });
    case 'dark': return t('{name} does not measure light.', { name });
    default: return t('{name} cannot be turned on or off by a draft. Lights, switches, fans and media players can.', { name });
  }
}

/** The things that would fit a field if they were linked: shown beside it, so nobody wonders where they went. */
export function unlinked(ix: ModelIndex, cat: Map<string, string>, field: Field): Entry[] {
  const kind: Record<Field, (x: Thing) => boolean> = {
    motion: (x) => x.type === 'motion', contact: (x) => x.kind === 'opening' && x.type !== 'open', button: (x) => x.type === 'device', dark: () => false, target: (x) => x.type === 'lamp',
  };
  return [...ix.things.values()].filter((x) => !x.entities.length && kind[field](x)).map((x) => ({ id: x.id, label: cat.get(x.id)! })).sort((a, b) => a.label.localeCompare(b.label));
}

/** What a draft names, so that something removed later is still called what it was. */
export function keepNames(d: Draft, ix: ModelIndex, cat: Map<string, string>): void {
  const names: Record<string, string> = {};
  for (const { ref } of draftRefs(d)) {
    const x = ix.things.get(ref), name = x ? (unnamed(x) || x.type === 'motion' ? cat.get(ref)! : x.name) : d.names?.[ref];
    if (name) names[ref] = name;
  }
  if (Object.keys(names).length) d.names = names; else delete d.names;
}

/** A draft started from one thing or place: what it can start, or what it can switch. A reason when it can do neither. */
export function startFrom(ix: ModelIndex, cat: Map<string, string>, id: string): { draft: Draft } | { why: string } {
  const x = ix.things.get(id), can = (f: Field) => choices(ix, cat, f).some((e) => e.id === id);
  const make = (trigger: Record<string, unknown>, action: Record<string, unknown>, title: string) => ({ draft: { ...emptyDraft(), title, name: slug(title), trigger: [trigger], actions: [action] } });
  if (!x) return { why: t('That is not in the house.') };
  const name = cat.get(id)!, room = x.parent && choices(ix, cat, 'target').some((e) => e.id === x.parent) ? x.parent : '';
  if (isPlace(x)) {
    if (!can('motion') && !can('target')) return { why: whyNot(ix, cat, 'target', id)! };
    return make({ motion: can('motion') ? id : '' }, { turn_on: can('target') ? id : '', ...(can('motion') && can('target') ? { for: '5m' } : {}) }, t('Automation: {name}', { name }));
  }
  const title = t('Automation: {name}', { name });
  if (can('motion')) return make({ motion: id }, { turn_on: room, for: '5m' }, title);
  if (x.type === 'lamp' && can('target')) return make({ motion: choices(ix, cat, 'motion').some((e) => e.id === x.parent) ? x.parent : '' }, { turn_on: id }, title);
  if (x.kind === 'opening' && can('contact')) return make({ opened: id }, { turn_on: room }, title);
  if (can('target')) return make({ motion: '' }, { turn_on: id }, title);
  if (can('button')) return make({ pressed: id }, { turn_on: room }, title);
  if (can('contact')) return make({ opened: id }, { turn_on: room }, title);
  return { why: x.entities.length ? t('{name} can neither start an automation nor be switched by one.', { name }) : whyNot(ix, cat, 'target', id)! };
}

/** `no`: it is in the house but cannot be chosen here, and why. */
export type Picked = { id: string } | { ask: Entry[] } | { none: Entry[] } | { no: string };

/** What a typed name means for a field: one thing, a question (several), or nothing (with what is close). */
export function pick(ix: ModelIndex, cat: Map<string, string>, field: Field, text: string): Picked {
  const low = text.trim().toLowerCase();
  const list = choices(ix, cat, field);
  const entry = (id: string) => ({ id, label: cat.get(id)! });
  const exact = list.filter((e) => e.label.toLowerCase() === low);
  if (exact.length === 1) return { id: exact[0]!.id };
  const named = list.filter((e) => ix.things.get(e.id)!.name.toLowerCase() === low);
  if (named.length === 1) return { id: named[0]!.id };
  if (named.length > 1) return { ask: named };
  const found = findPlace(ix, text);
  const only = (id: string): Picked => { const no = whyNot(ix, cat, field, id); return no ? { no } : { id }; };
  if ('id' in found) return cat.has(found.id) ? only(found.id) : { none: [] };
  const labelled = [...cat].filter(([, l]) => l.toLowerCase() === low);
  if (labelled.length === 1) return only(labelled[0]![0]);
  if (found.error === 'ambiguous') {
    const fits = found.candidates.filter((id) => list.some((e) => e.id === id));
    return fits.length > 1 ? { ask: fits.map(entry) } : only(fits[0] ?? found.candidates[0]!);
  }
  const near = low ? list.filter((e) => e.label.toLowerCase().includes(low)).slice(0, 6) : [];
  return near.length ? { ask: near } : { none: list.slice(0, 6) };
}

export const slug = (title: string): string => title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'automation';

export const emptyDraft = (): Draft => ({ format: 'home-studio-automation', version: 1, name: 'automation', trigger: [{ motion: '' }], conditions: [], actions: [{ turn_on: '' }] });

/** Ready-made starts, from what this house has. */
export function examples(ix: ModelIndex, cat: Map<string, string>): { label: string; draft: Draft }[] {
  const out: { label: string; draft: Draft }[] = [];
  const make = (label: string, trigger: Record<string, unknown>, target: string, conditions: Record<string, unknown>[] = [], wait?: string) =>
    out.push({ label, draft: { ...emptyDraft(), title: label, name: slug(label), trigger: [trigger], conditions, actions: [{ turn_on: target, ...(wait ? { for: wait } : {}) }] } });
  const rooms = choices(ix, cat, 'target').filter((e) => ix.things.get(e.id)!.kind === 'room');
  const motion = new Set(choices(ix, cat, 'motion').map((e) => e.id));
  const room = rooms.find((e) => motion.has(e.id));
  if (room) make(t('Lights on motion: {place}', { place: room.label }), { motion: room.id }, room.id, [], '5m');
  const door = choices(ix, cat, 'contact').find((e) => ix.things.get(e.id)!.type === 'door');
  if (door && rooms.length) {
    const near = ix.things.get(door.id)!.parent, target = rooms.find((r) => r.id === near) ?? rooms[0]!;
    make(t('Lights when a door opens: {place}', { place: door.label }), { opened: door.id }, target.id, [{ between: ['sunset', 'sunrise'] }], '5m');
  }
  if (rooms[0]) make(t('Lights at sunset: {place}', { place: rooms[0].label }), { sun: 'sunset' }, rooms[0].id, [{ someone_home: true }]);
  return out;
}

/** What is wrong, in words. `name` is what the reference is called. */
export function problemText(p: Problem, name: string): string {
  switch (p.code) {
    case 'sun-missing': return p.sun === 'sunset' ? t('At the house the sun does not set on some days of the year. On those days nothing that waits for sunset happens.') : t('At the house the sun does not rise on some days of the year. On those days nothing that waits for sunrise happens.');
    case 'sun-season': {
      const period = p.period!, set = period.sun === 'sunset', time = sunHhmm(period.clock);
      // the sun is late when it passes the clock time: after it for one reading, before it for the other
      const late = p.at.startsWith('conditions') && period.wraps !== period.starts;
      const when = late ? (set ? t('Part of the year the sun sets after {time}.', { time }) : t('Part of the year the sun rises after {time}.', { time }))
        : set ? t('Part of the year the sun sets before {time}.', { time }) : t('Part of the year the sun rises before {time}.', { time });
      return `${when} ${period.wraps ? t('Then this period lasts the whole day.') : t('Then this period is empty, so nothing happens.')}`;
    }
    case 'removed': return t('{name} is no longer in the house.', { name });
    case 'unbound': return p.severity === 'warning' ? t('{name} has no Home Assistant entity, so it is left out.', { name }) : t('{name}: nothing here has a Home Assistant entity.', { name });
    case 'empty': return t('{name} has nothing that fits.', { name });
    case 'no-sensor': return t('{name} has no light level sensor.', { name });
    case 'never': return p.at.startsWith('trigger') ? t('This never happens while the conditions hold, so it never does anything.') : t('These conditions can never all hold at once, so nothing ever happens.');
    case 'unsupported': return p.severity === 'warning' ? t('{name}: some of it cannot be used this way.', { name }) : t('{name} cannot be used this way.', { name });
    default: return t('Something is missing or has a value that does not work.');
  }
}

// ---- what it does, in one sentence ---------------------------------------------------------------------

/** "5 minutes", "1 hour 30 minutes", in the editor's language. */
export function duration(v: unknown): string {
  const all = Math.abs(Math.round(seconds(v)));
  if (!Number.isFinite(all)) return '…';
  const h = Math.floor(all / 3600), m = Math.floor(all / 60) % 60, s = all % 60;
  return [h ? tn(h, '{n} hour', '{n} hours') : '', m ? tn(m, '{n} minute', '{n} minutes') : '', s ? tn(s, '{n} second', '{n} seconds') : ''].filter(Boolean).join(' ') || '…';
}
const joined = (parts: string[], last: string) => (parts.length < 2 ? parts.join('') : parts.slice(0, -1).join(', ') + last + parts.at(-1));

function triggerText(s: Record<string, any>, place: (ref: string) => string, room: (ref: string) => boolean): string {
  const time = s.for === undefined ? '' : duration(s.for);
  const say = (ref: string, inRoom: string, thing: string) => t(room(ref) ? inRoom : thing, { name: place(ref), time });
  if (s.sun) {
    const off = s.offset === undefined ? 0 : seconds(s.offset), v = { time: duration(s.offset) };
    if (!off) return s.sun === 'sunset' ? t('the sun sets') : t('the sun rises');
    return s.sun === 'sunset' ? (off < 0 ? t('it is {time} before sunset', v) : t('it is {time} after sunset', v)) : off < 0 ? t('it is {time} before sunrise', v) : t('it is {time} after sunrise', v);
  }
  if (s.time !== undefined) return t('the clock says {time}', { time: s.time || '…' });
  if (s.motion !== undefined) return say(s.motion, msg('there is motion in {name}'), msg('{name} sees motion'));
  if (s.occupied !== undefined) return time ? say(s.occupied, msg('there has been motion in {name} for {time}'), msg('{name} has seen motion for {time}')) : say(s.occupied, msg('there is motion in {name}'), msg('{name} sees motion'));
  if (s.vacant !== undefined) return time ? say(s.vacant, msg('there has been no motion in {name} for {time}'), msg('{name} has seen no motion for {time}')) : say(s.vacant, msg('the motion in {name} stops'), msg('{name} no longer sees motion'));
  if (s.opened !== undefined) return time ? say(s.opened, msg('a door or window in {name} has been open for {time}'), msg('{name} has been open for {time}')) : say(s.opened, msg('a door or window in {name} opens'), msg('{name} opens'));
  if (s.closed !== undefined) return time ? say(s.closed, msg('a door or window in {name} has been closed for {time}'), msg('{name} has been closed for {time}')) : say(s.closed, msg('a door or window in {name} closes'), msg('{name} closes'));
  return t('{name} is pressed', { name: place(s.pressed ?? '') });
}

function actionText(s: Record<string, any>, place: (ref: string) => string, room: (ref: string) => boolean): string {
  const verb = s.turn_off !== undefined ? 'turn_off' : s.toggle !== undefined ? 'toggle' : 'turn_on';
  const what = joined(([s[verb]].flat() as string[]).map((ref) => (ref && room(ref) ? t(s.only === 'any' ? msg('what can be switched in {name}') : msg('the lamps in {name}'), { name: place(ref) }) : place(ref))), t(' and '));
  const base = verb === 'turn_off' ? t('turn off {what}', { what }) : verb === 'toggle' ? t('switch {what} the other way', { what })
    : s.brightness !== undefined ? t('turn on {what} at {pct}%', { what, pct: s.brightness }) : t('turn on {what}', { what });
  return s.for === undefined ? base : base + (verb === 'turn_off' ? t(', and on again after {time}', { time: duration(s.for) }) : t(', and off again after {time}', { time: duration(s.for) }));
}

/** What a draft does, in a sentence. A gap ("…") stands where nothing is chosen yet. `name`: a reference's words. */
export function sentence(d: Draft, ix: ModelIndex, name: (ref: string) => string, periods: (Period | undefined)[] = []): string {
  const place = (ref: string) => (ref ? name(ref) : '…'), room = (ref: string) => { if (!ref) return true; const x = ix.things.get(ref); return x ? isPlace(x) : /\/|^floor:/.test(ref); };
  const when = joined(d.trigger.map((s) => triggerText(s, place, room)), t(' or ')), only = joined(d.conditions.map((c, i) => conditionText(c, place, periods[i])), t(' and '));
  const act = joined(d.actions.map((s) => actionText(s, place, room)), t(' and '));
  const main = only ? t('When {when}, and only if {only}: {act}.', { when, only, act }) : t('When {when}: {act}.', { when, act });
  if (!d.actions.some((a) => a.for !== undefined)) return main;
  return main + ' ' + (d.mode === 'single' ? t('If it happens again while waiting, nothing changes.') : t('If it happens again while waiting, the wait starts over.'));
}

// ---- trying it out -----------------------------------------------------------------------------------

export interface Situation {
  date: string; minutes: number;                      // the panel's "Sun and time"
  sunrise: string; sunset: string;
  home: boolean;
  lux: number;
  /** Which trigger to try (they are alternatives). */
  trigger: number;
}

const stamp = (date: string, minutes: number) => Date.parse(`${date}T00:00:00Z`) / 1000 + minutes * 60;
const clockSec = (s: string) => Number(s.slice(0, 2)) * 3600 + Number(s.slice(3, 5)) * 60;

/** Where the try-out's sunrise and sunset come from, in words. `located`: the house has a position. */
export function sunLine(date: string, day: { sunrise: string; sunset: string }, located: boolean): string {
  const times = day.sunrise !== 'none' && day.sunset !== 'none' ? t('sunrise {rise} and sunset {set}', { rise: day.sunrise, set: day.sunset })
    : day.sunset !== 'none' ? t('no sunrise and sunset {set}', { set: day.sunset }) : day.sunrise !== 'none' ? t('sunrise {rise} and no sunset', { rise: day.sunrise }) : t('no sunrise or sunset');
  return located ? t('Sun at the house on {date}: {times}.', { date, times })
    : t('The house has no latitude and longitude, so the try-out assumes it is at 50° N. On {date}: {times}.', { date, times });
}

/** The made-up events that set the chosen trigger off, at the panel's time (a clock or sun trigger: at its own). */
export function scenario(rule: Record<string, any>, s: Situation): SimInput {
  const triggers = rule.triggers as any[], tr = triggers[Math.min(s.trigger, triggers.length - 1)];
  const states: Record<string, string | number> = { 'zone.home': s.home ? 1 : 0 };
  for (const c of rule.conditions as any[]) if (c.condition === 'numeric_state') for (const e of [c.entity_id].flat()) if (e !== 'zone.home') states[e] = s.lux;
  const longest = (rule.actions as any[]).reduce((sum, a) => sum + (a.delay !== undefined ? seconds(a.delay) : 0), 0);
  const wait = tr.for ? seconds(tr.for) : 0;
  let at = stamp(s.date, s.minutes), start = at;
  const events: SimInput['events'] = [];
  if (tr.trigger === 'state') {
    const entity = tr.entity_id[0] as string;
    const to = tr.to === undefined ? 'pressed' : String(tr.to);
    const back = to === 'on' ? 'off' : to === 'off' ? 'on' : to === 'open' ? 'closed' : to === 'closed' ? 'open' : to === 'locked' ? 'unlocked' : to === 'unlocked' ? 'locked' : 'idle';
    states[entity] = back;
    events.push({ at: fmt(at), entity_id: entity, state: to });
    // a sensor lets go a minute later (after any "for"); "no motion" and "closed" stay as they are
    if (to === 'on' || to === 'open' || to === 'unlocked') events.push({ at: fmt(at + wait + 60), entity_id: entity, state: back });
  } else {
    const sun = tr.event === 'sunrise' ? s.sunrise : s.sunset;
    // a day without that sunrise or sunset: nothing fires, the day is run through
    const base = tr.trigger === 'time' ? clockSec(tr.at) : sun === 'none' ? NaN : clockSec(sun) + (tr.offset ? seconds(tr.offset) : 0);
    if (Number.isFinite(base)) { at = stamp(s.date, 0) + base; start = at - 60; }
    else { start = stamp(s.date, 0); at = start + 86400 - 600; }
  }
  return { start: fmt(start), until: fmt(at + wait + longest + 300), sun: { sunrise: s.sunrise, sunset: s.sunset }, states, events };
}

export interface Switch { entity: string; on: boolean; brightness?: number }
export interface Line { at: string; kind: 'event' | 'trigger' | 'blocked' | 'call' | 'wait'; text: string; switches: Switch[] }

const hm = (at: string) => at.slice(11, 19).replace(/:00$/, '');

/** A condition of the draft in words (`name` gives a reference's words). */
export function conditionText(c: Record<string, any>, name: (ref: string) => string, period?: Period): string {
  const end = (x: string) => (x === 'sunset' ? t('sunset') : x === 'sunrise' ? t('sunrise') : x);
  if (c.between) {
    const v = { from: end(c.between[0]), to: end(c.between[1]) };
    if (period?.season && !period.wraps) return t('it is after {from} and before {to} on the same day', v);
    // past midnight where the two ends alone do not suggest it
    const surprising = period?.wraps && (period.sun === 'sunset' ? period.starts && period.clock > 12 * 3600 : !period.starts && period.clock < 12 * 3600);
    return surprising ? t('it is between {from} and {to} the next day', v) : t('it is between {from} and {to}', v);
  }
  if (c.dark !== undefined) return t('{name} is darker than {lux} lx', { name: name(c.sensor ?? c.dark), lux: c.below || '…' });
  return c.nobody_home ? t('nobody is home') : t('someone is home');
}

/** The report in time order, in words, with what each line switches. `names`: entity → words. */
export function timeline(report: SimReport, input: SimInput, r: Resolved, draft: Draft, names: (entity: string) => string, ref: (id: string) => string): Line[] {
  const out: Line[] = [];
  const line = (at: string, kind: Line['kind'], text: string, switches: Switch[] = []) => out.push({ at, kind, text: `${hm(at)}  ${text}`, switches });
  const state = new Map(Object.entries(input.states ?? {}).map(([k, v]) => [k, String(v)]));
  const sunAt = sunClock(input.sun);
  const words = (v: string) => (v === 'on' ? t('on') : v === 'off' ? t('off') : v === 'open' ? t('open') : v === 'closed' ? t('closed') : v === 'pressed' ? t('pressed') : v);
  for (const s of report.steps) {
    if (s.kind === 'event') {
      const e = s.entities![0]!, to = s.text.slice(s.text.lastIndexOf('→') + 1).trim();
      state.set(e, to);
      line(s.at, 'event', `${names(e)}: ${words(to)}`, [{ entity: e, on: to === 'on' || to === 'open' }]);
    } else if (s.kind === 'trigger') line(s.at, 'trigger', (r.automation.conditions as any[]).length ? t('The automation starts: the conditions hold.') : t('The automation starts.'));
    else if (s.kind === 'restart') line(s.at, 'trigger', t('Triggered again: the wait starts over.'));
    else if (s.kind === 'ignored') line(s.at, 'blocked', t('Triggered again while it runs: ignored.'));
    else if (s.kind === 'blocked') {
      const failed = (r.automation.conditions as any[]).flatMap((c, i) => (checkCondition(c, { t: Date.parse(s.at + 'Z') / 1000, states: state, ...sunAt(Date.parse(s.at + 'Z') / 1000) }).ok ? [] : [conditionText(draft.conditions[i]!, ref, r.periods[i])]));
      line(s.at, 'blocked', t('Nothing happens: not true that {what}.', { what: failed.join(t(' and ')) }));
    } else if (s.kind === 'call') {
      const service = /\.(turn_on|turn_off|toggle)\)$/.exec(s.text)![1]!, brightness = / at (\d+)% \(/.exec(s.text)?.[1];
      const switches = s.entities!.map((e) => {
        const on = service === 'turn_on' || (service === 'toggle' && state.get(e) !== 'on');
        state.set(e, on ? 'on' : 'off');
        return { entity: e, on, ...(on && brightness ? { brightness: Number(brightness) } : {}) };
      });
      const list = s.entities!.map(names).join(', ');
      line(s.at, 'call', switches.every((x) => x.on) ? (brightness ? t('Turns on {list} at {pct}%', { list, pct: brightness }) : t('Turns on {list}', { list }))
        : switches.every((x) => !x.on) ? t('Turns off {list}', { list }) : t('Toggles {list}', { list }), switches);
    } else if (s.kind === 'wait') {
      const until = /until (\d\d:\d\d(:\d\d)?)/.exec(s.text)![1]!;
      line(s.at, 'wait', t('Waits until {time}', { time: until.replace(/:00$/, '') }));
    }
  }
  return out;
}

/** One action of the generated rule beside what the try-out did: `at` null when it never came to it. */
export interface Compared { rule: string; at: string | null; same: boolean }

/** The rule's own actions, in order, against the last run of the try-out: same things, same way, same waits. */
export function compare(r: Resolved, lines: Line[], names: (entity: string) => string): Compared[] {
  const start = lines.map((l) => l.kind).lastIndexOf('trigger');
  const run = start < 0 ? [] : lines.slice(start + 1).filter((l) => l.kind === 'call' || l.kind === 'wait');
  return (r.automation.actions as any[]).map((a, i) => {
    const did = run[i], at = did ? hm(did.at) : null;
    if (a.delay !== undefined) return { rule: t('Wait {time}', { time: duration(a.delay) }), at, same: did?.kind === 'wait' };
    const list = (a.target.entity_id as string[]), what = list.map(names).join(', '), service = String(a.action).split('.')[1], pct = a.data?.brightness_pct as number | undefined;
    const same = did?.kind === 'call' && did.switches.map((x) => x.entity).join() === list.join()
      && did.switches.every((x) => service === 'toggle' || (x.on === (service === 'turn_on') && x.brightness === pct));
    return { rule: service === 'turn_off' ? t('Turn off {what}', { what }) : service === 'toggle' ? t('Switch {what} the other way', { what }) : pct ? t('Turn on {what} at {pct}%', { what, pct }) : t('Turn on {what}', { what }), at, same };
  });
}
