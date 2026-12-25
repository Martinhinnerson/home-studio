// K9 · Spatial automation drafts (#286). An automation is drafted by place, not by entity id: the trigger is a
// thing in the model (a room's motion sensors, a door contact, a button, the sun or a clock time), the conditions
// are a time window, a room's light level or someone being home, and the targets are things, rooms or floors
// ("the lamps in the Hall"). A draft is YAML that names model ids; `resolveDraft` turns it into a normal Home
// Assistant automation with the entity ids the model binds, and says what does not resolve: a reference the model
// no longer has (removed), a thing without an entity (unbound), an action Studio does not offer (unsupported).
//
// Pure and read-only: a normalized house and its raw document go in, plain data comes out. Nothing here reads or
// writes files or talks to Home Assistant; installing is a separate, reviewed step (cli/automation.ts).
import { stringify } from 'yaml';
import type { House } from './spec.ts';
import { modelFromHouse } from './home-graph-model.ts';
import type { ModelNode } from './home-graph.ts';
import { sha256Hex } from './sha256.ts';
import { neverActs } from './automation-never.ts';
import { sunHhmm, sunPeriod, sunSite, yearSun, type Period, type SunDay } from './sun-day.ts';
import type { Zone } from './solar.ts';

export const DRAFT_FORMAT = 'home-studio-automation';
export const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export type TriggerSpec = Record<string, any>;
export type ConditionSpec = Record<string, any>;
export type ActionSpec = Record<string, any>;
export interface Draft {
  format: string; version: number; name: string; title?: string;
  trigger: TriggerSpec[]; conditions: ConditionSpec[]; actions: ActionSpec[];
  mode?: 'restart' | 'single';
  /** What each reference was called when it was drafted: a removed one is still named. */
  names?: Record<string, string>;
}

export type Severity = 'error' | 'warning';
export type ProblemCode = 'invalid' | 'not-found' | 'ambiguous' | 'removed' | 'unbound' | 'unsupported' | 'empty' | 'no-sensor' | 'never' | 'sun-season' | 'sun-missing';
export interface Problem { severity: Severity; code: ProblemCode; at: string; ref?: string; message: string;
  /** sun-season: the period as read; sun-missing: which sun event. */
  period?: Period; sun?: 'sunrise' | 'sunset' }

export const TRIGGERS = ['motion', 'occupied', 'vacant', 'opened', 'closed', 'pressed', 'sun', 'time'] as const;
export const CONDITIONS = ['between', 'dark', 'someone_home', 'nobody_home'] as const;
export const ACTIONS = ['turn_on', 'turn_off', 'toggle'] as const;
/** Domains whose turn_on/turn_off/toggle a draft may call. */
export const SWITCHABLE = ['light', 'switch', 'fan', 'input_boolean', 'media_player'];

// ---- durations and clock times ----------------------------------------------------------------------

/** Seconds of "5m", "30s", "1h30m", "90" (seconds) or "00:05:00"; NaN when not a duration. */
export function seconds(v: unknown): number {
  if (typeof v === 'number') return v >= 0 ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const s = v.trim();
  const neg = s.startsWith('-'), t = neg || s.startsWith('+') ? s.slice(1) : s;
  let n = NaN;
  const hms = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (hms) n = +hms[1] * 3600 + +hms[2] * 60 + +(hms[3] ?? 0);
  else if (/^\d+(\.\d+)?$/.test(t)) n = +t;
  else if (/^(\d+(\.\d+)?(h|m|min|s))+$/.test(t)) {
    n = 0;
    for (const [, x, u] of t.matchAll(/(\d+(?:\.\d+)?)(h|min|m|s)/g)) n += +x * (u === 'h' ? 3600 : u === 's' ? 1 : 60);
  }
  return neg ? -n : n;
}
export const hhmmss = (sec: number) => {
  const a = Math.abs(Math.round(sec)), p = (x: number) => String(x).padStart(2, '0');
  return `${sec < 0 ? '-' : ''}${p(Math.floor(a / 3600))}:${p(Math.floor(a / 60) % 60)}:${p(a % 60)}`;
};
/** "5 minutes", "1 hour 30 minutes", "45 seconds". */
export function spoken(sec: number): string {
  const a = Math.abs(Math.round(sec)), h = Math.floor(a / 3600), m = Math.floor(a / 60) % 60, s = a % 60;
  const part = (n: number, w: string) => (n ? `${n} ${w}${n === 1 ? '' : 's'}` : '');
  return [part(h, 'hour'), part(m, 'minute'), part(s, 'second')].filter(Boolean).join(' ') || '0 seconds';
}
const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
/** Seconds after midnight of "HH:MM[:SS]", or NaN. */
export const clock = (v: unknown) => { const m = typeof v === 'string' ? CLOCK.exec(v.trim()) : null; return m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0) : NaN; };
const hhmm = (sec: number) => hhmmss(sec).slice(0, 5);

// ---- the model as a draft sees it --------------------------------------------------------------------

export interface Thing { id: string; kind: ModelNode['kind']; type?: string; name: string; parent?: string; entities: string[] }
export interface ModelIndex { things: Map<string, Thing>; /** every thing below `id` (items and openings of a room, floor or building) */ inside(id: string): Thing[]; nameOf(entity: string): string | undefined }

export function modelIndex(house: House, raw: any): ModelIndex {
  const nodes = modelFromHouse(house, raw, 'automation').nodes;
  const things = new Map<string, Thing>();
  for (const n of nodes) {
    const ents = (n.entities ?? []).filter((e) => !e.role).map((e) => e.entity);
    things.set(n.id, { id: n.id, kind: n.kind, type: n.type, name: n.name ?? n.id, parent: n.parent, entities: ents });
  }
  // a floor's motion entries have no name of their own: "Hall motion sensor", "Hall motion sensor 2"
  const seen = new Map<string, number>();
  for (const t of things.values()) if (t.type === 'motion' && t.kind === 'item') {
    const room = things.get(t.parent ?? '')?.name ?? 'Unplaced', n = (seen.get(room) ?? 0) + 1;
    seen.set(room, n); t.name = `${room} motion sensor${n > 1 ? ` ${n}` : ''}`;
  }
  const chain = (t: Thing) => { const out: string[] = []; let p = t.parent; for (let i = 0; p && i < 8; i++) { out.push(p); p = things.get(p)?.parent; } return out; };
  const below = new Map<string, Thing[]>();
  for (const t of things.values()) if (t.kind === 'item' || t.kind === 'opening') for (const up of chain(t)) below.set(up, [...(below.get(up) ?? []), t]);
  const byEntity = new Map<string, string>();
  for (const t of things.values()) for (const e of t.entities) if (!byEntity.has(e)) byEntity.set(e, t.name);
  return { things, inside: (id) => below.get(id) ?? [], nameOf: (e) => byEntity.get(e) };
}

/** A place or thing as a person names it (an id, a room key or name, a thing's name, an opening's own id) → its model id. */
export function findPlace(ix: ModelIndex, text: string): { id: string } | { error: 'not-found' | 'ambiguous'; candidates: string[] } {
  const t = text.trim();
  if (ix.things.has(t)) return { id: t };
  if (ix.things.has('floor:' + t)) return { id: 'floor:' + t };
  const low = t.toLowerCase().replace(/^the\s+/, '');
  const all = [...ix.things.values()].filter((x) => x.kind !== 'building');
  for (const test of [
    (x: Thing) => x.kind === 'room' && x.id.split('/')[1] === t,
    (x: Thing) => x.kind === 'opening' && x.id.endsWith('.' + t),
    (x: Thing) => x.name.toLowerCase() === low,
  ]) {
    const hits = all.filter(test);
    if (hits.length === 1) return { id: hits[0].id };
    if (hits.length > 1) return { error: 'ambiguous', candidates: hits.map((x) => x.id) };
  }
  const near = all.filter((x) => x.name.toLowerCase().includes(low) || x.id.toLowerCase().includes(low)).map((x) => x.id).slice(0, 8);
  return { error: 'not-found', candidates: near };
}

// ---- reading a draft ---------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
/** The one key of a spec that names its kind, e.g. `motion` in {motion: ground/hall}. */
const kindOf = (spec: Record<string, any>, kinds: readonly string[]) => Object.keys(spec).find((k) => kinds.includes(k));
const ACTION_KEYS = new Set(['only', 'for', 'brightness']);
const OPTION_KEYS: Record<string, string[]> = { occupied: ['for'], vacant: ['for'], opened: ['for'], closed: ['for'], sun: ['offset'], dark: ['below', 'sensor'] };

/** A draft from parsed YAML or JSON, with what is malformed in it. Never throws. */
export function readDraft(v: unknown, name?: string): { draft: Draft; problems: Problem[] } {
  const problems: Problem[] = [];
  const bad = (at: string, message: string) => problems.push({ severity: 'error', code: 'invalid', at, message });
  const o = isObj(v) ? v : {};
  if (!isObj(v)) bad('draft', 'a draft is a mapping with trigger, conditions and actions');
  if (o.format !== undefined && o.format !== DRAFT_FORMAT) bad('format', `format must be ${DRAFT_FORMAT}`);
  if (o.version !== undefined && o.version !== 1) bad('version', 'this program reads version 1 drafts');
  const draft: Draft = {
    format: DRAFT_FORMAT, version: 1, name: String(o.name ?? name ?? ''),
    ...(o.title !== undefined ? { title: String(o.title) } : {}),
    trigger: list(o.trigger) as TriggerSpec[], conditions: list(o.conditions) as ConditionSpec[], actions: list(o.actions) as ActionSpec[],
    ...(o.mode !== undefined ? { mode: o.mode } : {}),
    ...(isObj(o.names) ? { names: Object.fromEntries(Object.entries(o.names).map(([k, x]) => [k, String(x)])) } : {}),
  };
  if (!NAME_RE.test(draft.name)) bad('name', 'a name is lower case letters, digits and -, up to 64 characters');
  if (draft.mode !== undefined && draft.mode !== 'restart' && draft.mode !== 'single') bad('mode', 'mode is restart or single');
  const known = new Set(['format', 'version', 'name', 'title', 'trigger', 'conditions', 'actions', 'mode', 'names']);
  for (const k of Object.keys(o)) if (!known.has(k)) bad(k, `unknown key '${k}'. A draft takes: ${[...known].join(', ')}`);
  if (!draft.trigger.length) bad('trigger', 'a draft needs at least one trigger');
  if (!draft.actions.length) bad('actions', 'a draft needs at least one action');
  draft.trigger.forEach((s, i) => {
    const at = `trigger[${i}]`;
    if (!isObj(s)) return bad(at, `a trigger is a mapping such as {motion: <room>}; one of: ${TRIGGERS.join(', ')}`);
    const k = kindOf(s, TRIGGERS);
    if (!k) return problems.push({ severity: 'error', code: 'unsupported', at, message: `unsupported trigger '${Object.keys(s)[0] ?? ''}'. Supported: ${TRIGGERS.join(', ')}` });
    for (const x of Object.keys(s)) if (x !== k && !(OPTION_KEYS[k] ?? []).includes(x)) bad(at, `${k} takes no '${x}'`);
    if (s.for !== undefined && !(seconds(s.for) > 0)) bad(at, 'for is a duration such as 5m or 30s');
    if (k === 'sun' && s.sun !== 'sunset' && s.sun !== 'sunrise') bad(at, 'sun is sunset or sunrise');
    if (k === 'sun' && s.offset !== undefined && !Number.isFinite(seconds(s.offset))) bad(at, 'offset is a duration such as -30m');
    if (k === 'time' && !Number.isFinite(clock(s.time))) bad(at, 'time is HH:MM');
    if (k !== 'sun' && k !== 'time' && typeof s[k] !== 'string') bad(at, `${k} names a place or thing`);
  });
  draft.conditions.forEach((s, i) => {
    const at = `conditions[${i}]`;
    const word = s as unknown;
    if (word === 'someone_home' || word === 'nobody_home') { draft.conditions[i] = { [word]: true }; return; }
    if (!isObj(s)) return bad(at, `a condition is a mapping; one of: ${CONDITIONS.join(', ')}`);
    const k = kindOf(s, CONDITIONS);
    if (!k) return problems.push({ severity: 'error', code: 'unsupported', at, message: `unsupported condition '${Object.keys(s)[0] ?? ''}'. Supported: ${CONDITIONS.join(', ')}` });
    for (const x of Object.keys(s)) if (x !== k && !(OPTION_KEYS[k] ?? []).includes(x)) bad(at, `${k} takes no '${x}'`);
    if (k === 'between') {
      const w = s.between;
      if (!Array.isArray(w) || w.length !== 2 || !w.every((x) => x === 'sunset' || x === 'sunrise' || Number.isFinite(clock(x)))) bad(at, 'between is [from, to], each sunset, sunrise or HH:MM');
      else if (w[0] === w[1]) bad(at, 'between needs two different ends');
    }
    if (k === 'dark') {
      if (typeof s.dark !== 'string') bad(at, 'dark names a room or a light sensor');
      if (typeof s.below !== 'number' || !(s.below > 0)) bad(at, 'dark needs below: a light level in lux');
      if (s.sensor !== undefined && typeof s.sensor !== 'string') bad(at, 'sensor names a thing');
    }
  });
  draft.actions.forEach((s, i) => {
    const at = `actions[${i}]`;
    if (!isObj(s)) return bad(at, `an action is a mapping such as {turn_on: <room>}; one of: ${ACTIONS.join(', ')}`);
    const k = kindOf(s, ACTIONS);
    if (!k) {
      const what = Object.keys(s).find((x) => !ACTION_KEYS.has(x)) ?? '';
      return problems.push({ severity: 'error', code: 'unsupported', at, message: `unsupported action '${what}'. A draft can ${ACTIONS.join(', ')} lamps and switches` });
    }
    for (const x of Object.keys(s)) if (x !== k && !ACTION_KEYS.has(x)) bad(at, `unknown key '${x}'; an action takes only, for, brightness`);
    const targets = list(s[k]);
    if (!targets.length || !targets.every((x) => typeof x === 'string')) bad(at, `${k} names things, rooms or floors`);
    if (s.only !== undefined && s.only !== 'lamp' && s.only !== 'any') bad(at, 'only is lamp or any');
    if (s.for !== undefined && !(seconds(s.for) > 0)) bad(at, 'for is a duration such as 5m');
    if (s.for !== undefined && k === 'toggle') bad(at, 'toggle takes no for');
    if (s.brightness !== undefined && !(typeof s.brightness === 'number' && s.brightness >= 1 && s.brightness <= 100)) bad(at, 'brightness is 1 to 100 (%)');
    if (s.brightness !== undefined && k !== 'turn_on') bad(at, 'brightness goes with turn_on');
  });
  return { draft, problems };
}

/** Every model reference in a draft, with where. */
export function draftRefs(d: Draft): { at: string; ref: string; set: (id: string) => void }[] {
  const out: { at: string; ref: string; set: (id: string) => void }[] = [];
  d.trigger.forEach((s, i) => { const k = isObj(s) && kindOf(s, TRIGGERS); if (k && k !== 'sun' && k !== 'time' && typeof s[k] === 'string') out.push({ at: `trigger[${i}]`, ref: s[k], set: (id) => { s[k] = id; } }); });
  d.conditions.forEach((s, i) => {
    if (!isObj(s)) return;
    if (typeof s.dark === 'string') out.push({ at: `conditions[${i}]`, ref: s.dark, set: (id) => { s.dark = id; } });
    if (typeof s.sensor === 'string') out.push({ at: `conditions[${i}]`, ref: s.sensor, set: (id) => { s.sensor = id; } });
  });
  d.actions.forEach((s, i) => {
    const k = isObj(s) && kindOf(s, ACTIONS);
    if (!k) return;
    const many = Array.isArray(s[k]);
    list(s[k]).forEach((r, j) => { if (typeof r === 'string') out.push({ at: `actions[${i}]`, ref: r, set: (id) => { if (many) s[k][j] = id; else s[k] = id; } }); });
  });
  return out;
}

/** The draft with each reference turned into its model id (names, keys allowed) and `names` filled in. Changes `d`. */
export function canonicalize(d: Draft, ix: ModelIndex): Problem[] {
  const problems: Problem[] = [];
  const names: Record<string, string> = { ...(d.names ?? {}) };
  for (const r of draftRefs(d)) {
    const hit = findPlace(ix, r.ref);
    if ('id' in hit) { r.set(hit.id); names[hit.id] = ix.things.get(hit.id)!.name; continue; }
    if (names[r.ref]) continue;   // removed since it was drafted: resolve says so
    problems.push({ severity: 'error', code: hit.error, at: r.at, ref: r.ref,
      message: hit.error === 'ambiguous' ? `'${r.ref}' could be ${hit.candidates.join(', ')}` : `no place or thing '${r.ref}' in the model${hit.candidates.length ? `. Close: ${hit.candidates.join(', ')}` : ''}` });
  }
  d.names = Object.fromEntries(Object.entries(names).sort(([a], [b]) => (a < b ? -1 : 1)));
  return problems;
}

// ---- resolving ---------------------------------------------------------------------------------------

export interface ResolvedTarget { ref: string; label: string; entities: string[]; things: string[] }
export interface Resolved {
  name: string; title: string;
  /** Home Assistant automation config (the YAML an `automations.yaml` entry holds). */
  automation: Record<string, any>;
  problems: Problem[];
  /** Plain-language description of what it does. */
  explain: string;
  /** Entity id → the model thing's name, for reports. */
  names: Record<string, string>;
  /** Stable hash of the automation: a review names it, and install refuses any other. */
  review: string;
  ok: boolean;
  /** How each `between` with a sun end is read, by its place in the conditions. */
  periods: (Period | undefined)[];
}

const article = (place: Thing) => `the ${place.name}`;
const placeWord = (t: Thing) => (t.kind === 'floor' ? 'on' : 'in');
const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const domain = (e: string) => e.slice(0, e.indexOf('.'));
const isMotion = (t: Thing) => t.type === 'motion' || t.entities.some((e) => /^binary_sensor\..*(motion|occupancy|presence)/.test(e));
const isLight = (e: string) => /^sensor\..*(illuminance|lux|light_level)/.test(e);
const isLamp = (t: Thing) => t.type === 'lamp';

export function resolveDraft(house: House, raw: any, draft: Draft, ix = modelIndex(house, raw), zone?: Zone): Resolved {
  const d: Draft = JSON.parse(JSON.stringify(draft));
  const problems: Problem[] = readDraft(d, d.name).problems;
  const names: Record<string, string> = {};
  const say = (severity: Severity, code: ProblemCode, at: string, message: string, ref?: string) => problems.push({ severity, code, at, message, ...(ref ? { ref } : {}) });
  const label = (e: string) => { const n = ix.nameOf(e); if (n) names[e] = n; return n ?? e; };

  /** A reference that must exist; flags a removed one with the name it had. */
  const thing = (ref: string, at: string): Thing | null => {
    const t = ix.things.get(ref);
    if (t) return t;
    const was = d.names?.[ref];
    say('error', 'removed', at, was ? `'${was}' (${ref}) is no longer in the model` : `'${ref}' is not in the model`, ref);
    return null;
  };
  const placeOrThing = (t: Thing) => (t.kind === 'room' || t.kind === 'floor' || t.kind === 'building');
  /** Things of a place picked by `pick` with their entities; unbound ones are named. */
  const gather = (t: Thing, at: string, pick: (x: Thing) => boolean, what: string): { entities: string[]; things: Thing[] } => {
    const things = placeOrThing(t) ? ix.inside(t.id).filter(pick) : [t];
    const bound = things.filter((x) => x.entities.length);
    for (const x of things) if (!x.entities.length) say('warning', 'unbound', at, `${x.name} (${x.id}) has no Home Assistant entity; it is left out`, x.id);
    if (!things.length) say('error', 'empty', at, `${article(t)} has no ${what}`, t.id);
    else if (!bound.length) say('error', 'unbound', at, `no ${what} ${placeWord(t)} ${article(t)} is bound to an entity`, t.id);
    return { entities: [...new Set(bound.flatMap((x) => x.entities))], things: bound };
  };

  // triggers
  const triggers: Record<string, any>[] = [], whenText: string[] = [];
  d.trigger.forEach((s, i) => {
    const at = `trigger[${i}]`, k = isObj(s) ? kindOf(s, TRIGGERS) : undefined;
    if (!k) return;
    if (k === 'sun') {
      const off = s.offset === undefined ? 0 : seconds(s.offset);
      triggers.push({ trigger: 'sun', event: s.sun, ...(off ? { offset: hhmmss(off) } : {}) });
      whenText.push(off ? `${spoken(off)} ${off < 0 ? 'before' : 'after'} ${s.sun}` : `at ${s.sun}`);
      return;
    }
    if (k === 'time') { triggers.push({ trigger: 'time', at: hhmmss(clock(s.time)) }); whenText.push(`at ${hhmm(clock(s.time))}`); return; }
    const t = typeof s[k] === 'string' ? thing(s[k], at) : null;
    if (!t) return;
    const forSec = s.for === undefined ? 0 : seconds(s.for);
    const forPart = forSec > 0 ? { for: hhmmss(forSec) } : {};
    if (k === 'motion' || k === 'occupied' || k === 'vacant') {
      const g = gather(t, at, isMotion, 'motion sensor');
      if (!g.entities.length) return;
      triggers.push({ trigger: 'state', entity_id: g.entities, to: k === 'vacant' ? 'off' : 'on', ...forPart });
      const where = placeOrThing(t) ? `${placeWord(t)} ${article(t)}` : `at ${t.name}`;
      const subject = placeOrThing(t) ? article(t) : `the ${t.name}`;
      whenText.push(k === 'motion' ? `motion is detected ${where}` : k === 'occupied' ? `${subject} is occupied${forSec ? ` for ${spoken(forSec)}` : ''}`
        : `there has been no motion ${where}${forSec ? ` for ${spoken(forSec)}` : ''}`);
      return;
    }
    if (k === 'opened' || k === 'closed') {
      const g = gather(t, at, (x) => x.kind === 'opening' || x.entities.some((e) => /^(binary_sensor|cover|lock)\./.test(e)), 'door or window sensor');
      if (!g.entities.length) return;
      const doms = new Set(g.entities.map(domain));
      if (doms.size > 1) say('warning', 'unsupported', at, `${t.name} mixes ${[...doms].join(' and ')} entities; only the ${[...doms][0]} ones are used`);
      const dom = [...doms][0], ents = g.entities.filter((e) => domain(e) === dom);
      const to = dom === 'cover' ? (k === 'opened' ? 'open' : 'closed') : dom === 'lock' ? (k === 'opened' ? 'unlocked' : 'locked') : k === 'opened' ? 'on' : 'off';
      triggers.push({ trigger: 'state', entity_id: ents, to, ...forPart });
      const what = placeOrThing(t) ? `a door or window ${placeWord(t)} ${article(t)}` : `the ${t.name}`;
      whenText.push(`${what} ${k === 'opened' ? 'opens' : 'closes'}${forSec ? ` and stays ${k === 'opened' ? 'open' : 'closed'} for ${spoken(forSec)}` : ''}`);
      return;
    }
    // pressed
    if (placeOrThing(t)) { say('error', 'unsupported', at, `pressed names a button, not ${article(t)}`, t.id); return; }
    if (!t.entities.length) { say('error', 'unbound', at, `${t.name} (${t.id}) has no Home Assistant entity`, t.id); return; }
    const e = t.entities[0], dom = domain(e);
    triggers.push({ trigger: 'state', entity_id: [e], ...(dom === 'binary_sensor' || dom === 'switch' || dom === 'input_boolean' ? { to: 'on' } : { not_to: ['unavailable', 'unknown'] }) });
    whenText.push(`the ${t.name} is pressed`);
  });

  // the house's sun over a year, when it has a position: it decides how a period is read and what to warn about
  const place = sunSite(house.site, zone), year = place && yearSun(place);
  const periods: (Period | undefined)[] = [];
  const noSun = (sun: 'sunrise' | 'sunset', at: string) => {
    if (!year?.some((x) => !Number.isFinite(x[sun]))) return;
    problems.push({ severity: 'warning', code: 'sun-missing', at, sun, message: `at the house the sun does not ${sun === 'sunset' ? 'set' : 'rise'} on some days of the year; on those days nothing that waits for ${sun} happens` });
  };
  d.trigger.forEach((s, i) => { if (isObj(s) && (s.sun === 'sunset' || s.sun === 'sunrise')) noSun(s.sun, `trigger[${i}]`); });

  // conditions
  const conditions: Record<string, any>[] = [], ifText: string[] = [];
  d.conditions.forEach((s, i) => {
    const at = `conditions[${i}]`, k = isObj(s) ? kindOf(s, CONDITIONS) : undefined;
    if (!k) return;
    if (k === 'someone_home' || k === 'nobody_home') {
      conditions.push(k === 'someone_home' ? { condition: 'numeric_state', entity_id: 'zone.home', above: 0 } : { condition: 'numeric_state', entity_id: 'zone.home', below: 1 });
      ifText.push(k === 'someone_home' ? 'someone is home' : 'nobody is home');
      return;
    }
    if (k === 'between') {
      const [a, b] = s.between as string[];
      if (!Array.isArray(s.between)) return;
      const p = sunPeriod(a, b, clock, year) ?? undefined;
      const c = betweenCondition(a, b, year);
      periods[i] = p;
      for (const end of new Set([a, b])) if (end === 'sunset' || end === 'sunrise') noSun(end, at);
      if (p?.season) problems.push({ severity: 'warning', code: 'sun-season', at, period: p, message: seasonText(a, b, p, !!year) });
      if (c) { conditions.push(c); ifText.push(periodText(a, b, p)); }
      return;
    }
    // dark
    const room = typeof s.dark === 'string' ? thing(s.dark, at) : null;
    const sensor = typeof s.sensor === 'string' ? thing(s.sensor, at) : null;
    if (!room || (s.sensor !== undefined && !sensor)) return;
    const from = sensor ?? room;
    const ents = (placeOrThing(from) ? ix.inside(from.id) : [from]).flatMap((x) => x.entities).filter((e) => isLight(e) || (!placeOrThing(from) && /^sensor\./.test(e)));
    if (!ents.length) { say('error', 'no-sensor', at, `no light sensor ${placeWord(from)} ${article(from)}: bind one (an entity like sensor.<room>_illuminance) or name it with sensor`, from.id); return; }
    if (typeof s.below !== 'number') return;
    conditions.push({ condition: 'numeric_state', entity_id: ents.length === 1 ? ents[0] : ents, below: s.below });
    ents.forEach(label);
    ifText.push(`${placeOrThing(room) ? article(room) : `the ${room.name}`} is darker than ${s.below} lx`);
  });

  // actions
  const actions: Record<string, any>[] = [], doText: string[] = [];
  let timed = false;
  d.actions.forEach((s, i) => {
    const at = `actions[${i}]`, k = isObj(s) ? kindOf(s, ACTIONS) : undefined;
    if (!k) return;
    const targets: ResolvedTarget[] = [];
    for (const ref of list(s[k]) as string[]) {
      if (typeof ref !== 'string') continue;
      const t = thing(ref, at);
      if (!t) continue;
      const only = s.only ?? 'lamp';
      const pick = (x: Thing) => (only === 'lamp' ? isLamp(x) : x.kind === 'item' && (isLamp(x) || x.entities.some((e) => SWITCHABLE.includes(domain(e)))));
      const g = gather(t, at, pick, only === 'lamp' ? 'lamps' : 'switchable things');
      const ok: string[] = [];
      for (const e of g.entities) {
        if (SWITCHABLE.includes(domain(e))) ok.push(e);
        else say(placeOrThing(t) ? 'warning' : 'error', 'unsupported', at, `${label(e)} (${e}) cannot be ${k === 'toggle' ? 'toggled' : `turned ${k === 'turn_on' ? 'on' : 'off'}`}: a draft switches ${SWITCHABLE.join(', ')}`, e);
      }
      if (s.brightness !== undefined && ok.some((e) => domain(e) !== 'light')) say('warning', 'unsupported', at, `brightness applies to lights only; ${ok.filter((e) => domain(e) !== 'light').join(', ')} are only turned on`);
      ok.forEach(label);
      targets.push({ ref, label: placeOrThing(t) ? `${only === 'lamp' ? 'lamps' : 'things'} ${placeWord(t)} ${article(t)}` : t.name, entities: ok, things: g.things.map((x) => x.id) });
    }
    const ents = [...new Set(targets.flatMap((x) => x.entities))];
    if (!ents.length) { if (!problems.some((p) => p.at === at && p.severity === 'error')) say('error', 'empty', at, 'nothing to switch'); return; }
    const call = (service: string, data?: Record<string, any>) => {
      const byDom = new Map<string, string[]>();
      for (const e of ents) byDom.set(domain(e), [...(byDom.get(domain(e)) ?? []), e]);
      for (const [dom, es] of byDom) actions.push({ action: `${dom}.${service}`, target: { entity_id: es }, ...(data && dom === 'light' ? { data } : {}) });
    };
    call(k, s.brightness !== undefined ? { brightness_pct: s.brightness } : undefined);
    const verb = k === 'turn_on' ? 'turn on' : k === 'turn_off' ? 'turn off' : 'toggle';
    const what = targets.map((x) => (placeOrThing(ix.things.get(x.ref)!) ? `the ${x.entities.length} ${x.label.replace(/^lamps/, x.entities.length === 1 ? 'lamp' : 'lamps')}` : `the ${x.label}`));
    let line = `${verb} ${andList(what)}${s.brightness !== undefined ? ` at ${s.brightness}% brightness` : ''}`;
    if (s.for !== undefined) {
      const sec = seconds(s.for);
      timed = true;
      actions.push({ delay: hhmmss(sec) });
      call(k === 'turn_on' ? 'turn_off' : 'turn_on');
      line += ` for ${spoken(sec)}, then turn ${ents.length === 1 ? 'it' : 'them'} ${k === 'turn_on' ? 'off' : 'on'} again`;
    }
    doText.push(line);
  });

  // a rule that can never act, whatever happens (each trigger made one HA trigger, so the places agree)
  if (triggers.length === d.trigger.length && conditions.length === d.conditions.length) {
    for (const at of neverActs({ triggers, conditions }, year)) {
      say('warning', 'never', at, at.startsWith('trigger') ? 'this never gets past the conditions, at any time of the year' : 'the conditions can never all hold at once, so nothing happens');
    }
  }

  const mode = d.mode ?? (timed ? 'restart' : 'single');
  const title = d.title || d.name;
  let explain = `When ${andList(whenText).replace(/ and /g, ' or ') || '(no trigger)'}${ifText.length ? `, if ${andList(ifText)}` : ''}: ${doText.length ? andList(doText) : '(nothing)'}.`;
  if (timed) explain += mode === 'restart' ? ' A new trigger while it waits starts the wait again.' : ' A new trigger while it waits is ignored.';
  const errors = problems.filter((p) => p.severity === 'error');
  if (problems.length) explain += `\n${errors.length ? 'Not ready' : 'Note'}: ${problems.map((p) => p.message).join('; ')}.`;
  const automation = {
    id: `home_studio_${d.name.replace(/-/g, '_')}`,
    alias: title,
    description: `${explain.split('\n')[0]} Drafted in home-studio (${d.name}).`,
    mode,
    triggers, conditions, actions,
  };
  for (const tr of triggers) for (const e of list(tr.entity_id) as string[]) label(e);
  const review = sha256Hex(JSON.stringify(automation)).slice(0, 12);
  return { name: d.name, title, automation, problems, explain, names, review, ok: !errors.length, periods };
}

/** A time window as a Home Assistant condition. A window that crosses midnight ("sunset to 06:00") is an `or`.
 *  With a sun end, `year` (the house's sun) decides whether it does; see sun-day.ts. */
export function betweenCondition(a: string, b: string, year?: SunDay[]): Record<string, any> | null {
  const isSun = (x: string) => x === 'sunset' || x === 'sunrise';
  if (!isSun(a) && !isSun(b)) return { condition: 'time', after: hhmmss(clock(a)), before: hhmmss(clock(b)) };   // HA wraps midnight itself
  const after = isSun(a) ? { condition: 'sun', after: a } : { condition: 'time', after: hhmmss(clock(a)) };
  const before = isSun(b) ? { condition: 'sun', before: b } : { condition: 'time', before: hhmmss(clock(b)) };
  const { wraps } = sunPeriod(a, b, clock, year)!;
  if (isSun(a) && isSun(b) && !wraps) return { condition: 'sun', after: a, before: b };
  return wraps ? { condition: 'or', conditions: [after, before] } : { condition: 'and', conditions: [after, before] };
}

const endText = (x: string) => (x.includes(':') ? hhmm(clock(x)) : x);
/** The period in the sentence: said so when it is not what the two ends alone suggest. */
function periodText(a: string, b: string, p: Period | undefined): string {
  const from = endText(a), to = endText(b);
  if (p?.season && !p.wraps) return `it is after ${from} and before ${to} on the same day`;
  const surprising = p?.wraps && (p.sun === 'sunset' ? p.starts && p.clock > 12 * 3600 : !p.starts && p.clock < 12 * 3600);
  return `it is between ${from} and ${to}${surprising ? ' the next day' : ''}`;
}
function seasonText(a: string, b: string, p: Period, known: boolean): string {
  const late = p.starts !== p.wraps;   // where the sun stands to the clock time when the reading goes wrong
  return `'${endText(a)} to ${endText(b)}' is read as ${p.wraps ? 'running past midnight' : 'within one day'}. ${known ? `At the house ${p.sun} comes` : `Where ${p.sun} comes`} ${late ? 'after' : 'before'} ${sunHhmm(p.clock)}${known ? ' for part of the year' : ''}, and then ${p.wraps ? 'the period covers the whole day' : 'the period is empty, so nothing happens'}${known ? '' : ' (the house has no latitude and longitude, so it may or may not)'}`;
}

/** The Home Assistant YAML of a resolved draft (YAML 1.1 quoting, as HA reads it). */
export function automationYaml(r: Resolved): string {
  return stringify([r.automation], { version: '1.1', lineWidth: 0 });
}

/** The draft as its file holds it. */
export function draftYaml(d: Draft): string {
  const { format, version, name, title, mode, trigger, conditions, actions, names } = d;
  const body = { format, version, name, ...(title ? { title } : {}), ...(mode ? { mode } : {}), trigger, ...(conditions.length ? { conditions } : {}), actions, ...(names && Object.keys(names).length ? { names } : {}) };
  return `# Automation draft (home-studio #286): model ids, not entity ids. \`home-studio automation <house> resolve ${name}\` makes the HA rule.\n${stringify(body, { lineWidth: 0 })}`;
}
