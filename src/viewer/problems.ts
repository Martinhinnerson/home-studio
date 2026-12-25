// The problems layer's facts and words (#395): which devices have something wrong, which of them share one cause, and
// the few sentences about it. Pure (no DOM, no three.js); problem-layer.ts draws it. The judgement is
// core/troubleshoot-causes.ts, the same as `troubleshoot` uses: nothing here adds or guesses a cause.
//
// One difference from the command: a browser's states carry no `last_reported`, so a sensor whose value has not
// changed looks silent. A device is therefore only marked as silent when everything it reports is that old and one of its
// readings normally moves all day (a temperature, not a battery level or a door contact).

import { analyse, meshParents, type Confidence, type TDevice, type TEntity, type TroubleInput } from '../core/troubleshoot-causes.ts';
import { groupByIncident, problemMarks, type ProblemInput, type ProblemMark, type States } from './layers.ts';

export type ProblemKind = 'unavailable' | 'stale' | 'battery';
export interface DeviceProblem {
  key: string;
  name: string;
  /** The entity the mark stands at (and a tap selects). */
  entity: string;
  /** The worst of what is wrong (the mark's shape). */
  kind: ProblemKind;
  unavailableSince: number | null;
  /** The time is only a lower bound of the outage (a restart of Home Assistant resets it). */
  sinceAtLeast: boolean;
  silentSince: number | null;
  battery: number | null;
  causes: { cause: string; confidence: Confidence }[];
  incident: string | null;
}
export interface IncidentProblem {
  id: string;
  /** 1, 2 … : the number its marks carry. */
  n: number;
  /** Devices the incident covers, marked or not. */
  count: number;
  since: number | null;
  sinceAtLeast: boolean;
  /** The hub's or router's name, or the integration's. */
  subject: string;
  cause: string;
  confidence: Confidence;
  keys: string[];
}
export interface Problems { devices: DeviceProblem[]; incidents: IncidentProblem[] }

export interface HassLike {
  states: States;
  entities?: Readonly<Record<string, any>>;
  devices?: Readonly<Record<string, any>>;
}
export interface ProblemOptions {
  now: number;
  /** Silence longer than this is a problem; 0, less or Infinity: never. */
  staleAfterMs: number;
  /** How well the house places an entity: 2 as a thing of its own, 1 by its area, 0 not at all. */
  placed: (entity: string) => number;
}

// Home Assistant's `last_changed` starts again when it restarts, and nothing in a state says so. The rule: when
// enough things that do not share the problem changed within a few seconds of the same moment, it may have been a
// restart, and the time is said as "since at least". (Too many of those is harmless: it is true either way.)
const RESTART_WINDOW_MS = 10e3;
const RESTART_THINGS = 5;
const RESTART_DOMAINS = 3;

/** Says whether `since` looks like a restart, leaving out the devices in `own`. */
function restartCheck(entities: readonly TEntity[]): (since: number, own: ReadonlySet<string>) => boolean {
  const changed = entities.map((e) => ({ ms: Date.parse(e.last_changed ?? ''), thing: e.device_id ?? e.entity_id, domain: e.domain }))
    .filter((x) => Number.isFinite(x.ms)).sort((a, b) => a.ms - b.ms);
  return (since, own) => {
    let lo = 0, hi = changed.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (changed[mid]!.ms < since - RESTART_WINDOW_MS) lo = mid + 1; else hi = mid; }
    const things = new Set<string>(), domains = new Set<string>();
    for (let i = lo; i < changed.length && changed[i]!.ms <= since + RESTART_WINDOW_MS; i++) {
      const c = changed[i]!;
      if (own.has(c.thing)) continue;
      things.add(c.thing);
      domains.add(c.domain);
      if (things.size >= RESTART_THINGS && domains.size >= RESTART_DOMAINS) return true;
    }
    return false;
  };
}

/** Readings that move by themselves all day. A battery level, a door contact or a power reading of 0 can rightly stay the
 *  same for days, and a browser cannot see that it was reported again: their silence says nothing. */
const RESTLESS = new Set(['temperature', 'humidity', 'atmospheric_pressure', 'pressure', 'carbon_dioxide', 'pm25', 'pm10', 'pm1', 'volatile_organic_compounds']);
const tellsSilence = (e: TEntity) => !!e.last_reported || RESTLESS.has(e.device_class ?? '');

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** What the judgement reads, from Home Assistant's states and registries (as the card and the viewer have them). */
export function problemInput(hass: HassLike, now: number): TroubleInput {
  const reg = hass.entities ?? {}, devs = hass.devices ?? {};
  const devices: TDevice[] = Object.entries(devs).map(([id, d]) => ({
    id, name: String(d?.name_by_user ?? d?.name ?? id), area_id: str(d?.area_id), integration: null,
    config_entry: str(d?.primary_config_entry) ?? str(d?.config_entries?.[0]), via_device_id: str(d?.via_device_id), disabled: !!d?.disabled_by,
  }));
  const entities: TEntity[] = [];
  for (const [id, x] of Object.entries(hass.states)) {
    if (!x) continue;
    const r = reg[id] ?? {}, a = x.attributes ?? {}, device = str(r.device_id), d = device ? devs[device] : undefined;
    entities.push({
      entity_id: id, name: str(a.friendly_name) ?? id, domain: id.slice(0, id.indexOf('.')), device_id: device,
      integration: str(r.platform), config_entry: str(d?.primary_config_entry) ?? str(d?.config_entries?.[0]),
      area_id: str(r.area_id) ?? str(d?.area_id), device_class: str(a.device_class), state: String(x.state ?? ''), attributes: a,
      last_changed: str(x.last_changed), last_updated: str(x.last_updated), last_reported: str(x.last_reported), disabled: false,
    });
  }
  meshParents(devices, entities, devices.map((d) => ({ id: d.id, ...devs[d.id] })));
  return { now, areas: [], devices, entities };
}

export function findProblems(hass: HassLike | null | undefined, o: ProblemOptions): Problems {
  if (!hass?.states) return { devices: [], incidents: [] };
  const staleMs = o.staleAfterMs > 0 ? o.staleAfterMs : Infinity;
  const input = problemInput(hass, o.now);
  const report = analyse(input, { staleAfterMs: staleMs });
  const inIncident = new Map<string, string>();
  for (const i of report.incidents) for (const k of i.devices) if (!inIncident.has(k)) inIncident.set(k, i.id);

  const heard = (e: TEntity) => Date.parse(e.last_reported ?? e.last_updated ?? e.last_changed ?? '');
  const ms = (iso: string | undefined) => { const t = Date.parse(iso ?? ''); return Number.isFinite(t) ? t : null; };
  const earliest = (list: (number | null)[]) => { const t = list.filter((x): x is number => x !== null); return t.length ? Math.min(...t) : null; };

  const restart = restartCheck(input.entities);
  const members = new Map(report.incidents.map((i) => [i.id, new Set(i.devices)]));
  const found = new Map<string, DeviceProblem>(), sinceOf = new Map<string, number | null>(), problems: ProblemInput[] = [];
  for (const f of report.findings) {
    const list = report.byDev.get(f.device)!;
    const outs = f.observations.filter((x) => x.kind === 'unavailable');
    sinceOf.set(f.device, earliest(outs.map((x) => ms(x.since))));
    // silent: only when nothing of the device has been heard from within the limit
    const silent = !outs.length && f.observations.some((x) => x.kind === 'stale' && list.some((e) => e.entity_id === x.entity && tellsSilence(e))) && list.every((e) => !(o.now - heard(e) <= staleMs));
    const low = f.causes.some((c) => c.cause === 'battery');
    const kind: ProblemKind | null = outs.length ? 'unavailable' : silent ? 'stale' : low ? 'battery' : null;
    if (!kind) continue;
    const candidates = [...f.observations.map((x) => x.entity), ...list.map((e) => e.entity_id)];
    let entity: string | null = null, best = 0;
    for (const e of candidates) { const p = o.placed(e); if (p > best) { best = p; entity = e; } }
    if (!entity) continue;                                // not in this house
    const battery = f.observations.find((x) => x.kind === 'battery');
    found.set(entity, {
      key: f.device, name: f.name, entity, kind, unavailableSince: sinceOf.get(f.device)!,
      sinceAtLeast: sinceOf.get(f.device) !== null && restart(sinceOf.get(f.device)!, members.get(inIncident.get(f.device) ?? '') ?? new Set([f.device])),
      silentSince: silent ? Math.max(...list.map(heard).filter(Number.isFinite)) : null,
      battery: low && battery?.value !== undefined ? battery.value : null,
      causes: f.causes.filter((c) => !(kind !== 'stale' && /stale/.test(c.cause))).map((c) => ({ cause: c.cause, confidence: c.confidence })),
      incident: inIncident.get(f.device) ?? null,
    });
    problems.push({ entities: [entity], incident: inIncident.get(f.device) ?? null, reason: kind });
  }

  const marks: ProblemMark[] = problemMarks(problems, hass.states, { now: o.now });
  const groups = groupByIncident(marks).filter((g) => g.incident !== null)
    .sort((a, b) => String(a.incident).localeCompare(String(b.incident)));
  const incidents = groups.map((g, i): IncidentProblem => {
    const inc = report.incidents.find((x) => x.id === g.incident)!;
    const hub = /^(?:hub|router):(.*)$/s.exec(inc.id)?.[1];
    const subject = hub !== undefined
      ? input.devices.find((d) => d.id === hub)?.name ?? report.byDev.get(hub)?.[0]?.name ?? hub
      : inc.devices.map((k) => report.byDev.get(k)?.find((e) => e.integration)?.integration).find(Boolean) ?? '';
    const since = earliest(inc.devices.map((k) => sinceOf.get(k) ?? null));
    return { id: inc.id, n: i + 1, count: inc.devices.length, since, sinceAtLeast: since !== null && restart(since, members.get(inc.id)!), subject,
      cause: inc.cause, confidence: inc.confidence, keys: g.marks.map((m) => found.get(m.entity)!.key) };
  });
  return { devices: marks.map((m) => found.get(m.entity)!), incidents };
}

// ---------------------------------------------------------------------------------------------- words

export type Tr = (text: string, vars?: Record<string, unknown>) => string;

/** '14:20' as the viewer writes a time, with the date before it when that was not today. */
export function clockText(ms: number, now: number, month: (i: number) => string): string {
  const d = new Date(ms), two = (n: number) => String(n).padStart(2, '0'), time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.getDate()} ${month(d.getMonth())} ${time}`;
}

/** '4 devices lost since 14:20: Hallway hub' */
export function incidentText(i: IncidentProblem, t: Tr, time: (ms: number) => string): string {
  const vars = { n: i.count, name: i.subject, time: i.since === null ? '' : time(i.since) };
  if (i.since === null) return i.subject ? t('{n} devices lost: {name}', vars) : t('{n} devices lost', vars);
  if (i.sinceAtLeast) return i.subject ? t('{n} devices lost since at least {time}: {name}', vars) : t('{n} devices lost since at least {time}', vars);
  return i.subject ? t('{n} devices lost since {time}: {name}', vars) : t('{n} devices lost since {time}', vars);
}

/** What is observed about one device, a line each. */
export function problemLines(d: DeviceProblem, t: Tr, time: (ms: number) => string): string[] {
  const out: string[] = [];
  if (d.kind === 'unavailable') out.push(d.unavailableSince === null ? t('Unavailable')
    : t(d.sinceAtLeast ? 'Unavailable since at least {time}' : 'Unavailable since {time}', { time: time(d.unavailableSince) }));
  if (d.kind === 'stale') out.push(d.silentSince === null ? t('No news from it') : t('No news since {time}', { time: time(d.silentSince) }));
  if (d.battery !== null) out.push(t('Battery low: {n} %', { n: d.battery }));
  return out;
}

const CAUSES: Record<string, string> = {
  'integration outage': 'integration outage', 'hub/router down': 'hub or router down', 'battery': 'low battery', 'weak signal': 'weak signal',
  'single stale sensor': 'only this sensor is silent', 'several sensors of one integration stale': 'several sensors are silent',
  'single device offline': 'only this device is offline',
};
export function causeText(c: { cause: string; confidence: Confidence }, t: Tr): string {
  return t('Likely cause: {cause} ({confidence})', { cause: t(CAUSES[c.cause] ?? c.cause), confidence: t(c.confidence + ' confidence') });
}
