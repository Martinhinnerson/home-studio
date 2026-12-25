// What is wrong with which device, and why (H8, #267; #395): the part of troubleshooting that needs no house, so the
// CLI (troubleshoot.ts adds the places) and the viewer's problem marks (viewer/problems.ts) judge the same way.
// Nothing here imports anything, reads files, the network or the clock (`now` is an input).

export type Confidence = 'high' | 'medium' | 'low';
export const STALE_AFTER_MS = 6 * 3600e3;
const OUTAGE_WINDOW_MS = 10 * 60e3;       // "about the same time"
export const LOW_BATTERY = 10;                   // percent
export const WEAK_RSSI = -85;                    // dBm
export const WEAK_LQI = 40;                      // zigbee linkquality 0..255

export interface TEntity {
  entity_id: string; name: string; domain: string; device_id: string | null; integration: string | null; config_entry: string | null;
  area_id: string | null; device_class: string | null; state: string; attributes: Record<string, unknown>;
  last_changed: string | null; last_updated: string | null; last_reported: string | null; disabled: boolean;
}
export interface TDevice { id: string; name: string; area_id: string | null; integration: string | null; config_entry: string | null; via_device_id: string | null; disabled: boolean; mesh_parent?: string | null }
/** State history in K1's /api/ha/history shape (and K7's input): {entity: [{state, at}]}. */
export type TroubleHistory = Record<string, readonly { state: string; at: string }[]>;
/** When `entity` last went unavailable, from its history: the start of the unbroken unavailable run that ends the history.
 *  `atLeast` is set when the run reaches the first recorded point (it began before the window). Null when it is not unavailable at the end. */
export function unavailableSince(points: readonly { state: string; at: string }[] | undefined): { ms: number; atLeast: boolean } | null {
  const pts = (points ?? []).map((p) => ({ state: p.state, ms: Date.parse(p.at) })).filter((p) => Number.isFinite(p.ms)).sort((a, b) => a.ms - b.ms);
  if (!pts.length || pts[pts.length - 1].state !== 'unavailable') return null;
  let i = pts.length - 1;
  while (i > 0 && pts[i - 1].state === 'unavailable') i--;
  return { ms: pts[i].ms, atLeast: i === 0 };
}
export interface TroubleInput { history?: TroubleHistory; now: number; areas: { area_id: string; name: string }[]; devices: TDevice[]; entities: TEntity[] }

const s = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const n = (v: unknown): number | null => { const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(x) ? x : null; };

/** The mesh parent (the router a Zigbee/Z-Wave/Thread device talks through) named in attributes, as a raw reference: `parent`,
 *  `parent_ieee`, `router`, or the best-link entry of `routes` / `neighbors` (`lqi`/`linkquality`, highest wins). Null when none. */
export function meshParentRef(a: Record<string, any> | undefined): string | null {
  if (!a) return null;
  const ref = (v: any): string | null => v && typeof v === 'object' ? s(v.device_id ?? v.device ?? v.id ?? v.ieee ?? v.ieee_address ?? v.entity_id ?? v.name) : s(v);
  const direct = ref(a.parent ?? a.parent_ieee ?? a.parent_id ?? a.router ?? a.parent_device);
  if (direct) return direct;
  for (const k of ['routes', 'neighbors', 'neighbours']) {
    const list = Array.isArray(a[k]) ? a[k] : [];
    let best: { r: string; q: number } | null = null;
    for (const x of list) {
      if (!x || typeof x !== 'object') continue;
      const q = n(x.lqi ?? x.linkquality ?? x.link_quality ?? x.quality) ?? 0, r = ref(x);
      if (r && (!best || q > best.q)) best = { r, q };
    }
    if (best) return best.r;
  }
  return null;
}

/** Fills `mesh_parent` on the devices: from the raw device's attributes (`attributes`/`mesh`), else from its entities'
 *  attributes; a reference is a device id, entity id, ieee address or name. */
export function meshParents(devices: TDevice[], entities: TEntity[], raws: readonly any[] = []): void {
  const devInt = new Map(devices.map((d) => [d.id, d]));
  const rawById = new Map(raws.map((x: any) => [String(x.id), x]));
  const own_ = new Map<string, TEntity[]>();
  for (const e of entities) if (e.device_id) (own_.get(e.device_id) ?? own_.set(e.device_id, []).get(e.device_id)!).push(e);
  const ieee = new Map<string, string>(), byName = new Map<string, string>();
  for (const d of raws) { const a = { ...(d.attributes ?? {}), ...(d.mesh ?? {}) }; const i = s(a.ieee ?? a.ieee_address ?? d.ieee); if (i) ieee.set(i.toLowerCase(), String(d.id)); }
  for (const d of devices) byName.set(d.name.toLowerCase(), d.id);
  for (const e of entities) { const i = s(e.attributes.ieee ?? e.attributes.ieee_address); if (i && e.device_id) ieee.set(i.toLowerCase(), e.device_id); }
  const entDev = new Map(entities.map((e) => [e.entity_id, e.device_id]));
  const resolve = (r: string | null): string | null => r === null ? null : devInt.has(r) ? r : entDev.get(r) ?? ieee.get(r.toLowerCase()) ?? byName.get(r.toLowerCase()) ?? null;
  for (const d of devices) {
    const raw = rawById.get(d.id);
    const own = meshParentRef({ ...(raw?.attributes ?? {}), ...(raw?.mesh ?? {}) });
    const fromEnt = (own_.get(d.id) ?? []).map((e) => meshParentRef(e.attributes)).find(Boolean) ?? null;
    const p = resolve(own ?? fromEnt);
    if (p && p !== d.id) d.mesh_parent = p;
  }
}

export interface Observation { entity: string; kind: 'unavailable' | 'stale' | 'battery' | 'signal'; text: string; since?: string; ageSec?: number; value?: number; sinceSource?: 'history' | 'last_changed'; sinceAtLeast?: boolean }
export interface Cause { cause: string; confidence: Confidence; evidence: string[]; incident?: string }
export interface Incident { id: string; cause: 'integration outage' | 'hub/router down'; confidence: Confidence; summary: string; evidence: string[]; devices: string[] }
const NOT_DEVICES = new Set(['sun', 'weather', 'zone', 'person', 'automation', 'script', 'scene', 'input_boolean', 'input_number', 'input_select', 'input_text', 'input_datetime', 'input_button', 'timer', 'counter', 'schedule', 'todo', 'calendar', 'update', 'button', 'event']);
export const ago = (sec: number) => sec < 90 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : sec < 172800 ? `${+(sec / 3600).toFixed(1)} h` : `${Math.round(sec / 86400)} d`;
const key = (e: TEntity) => e.device_id ?? e.entity_id;

const batteryOf = (list: TEntity[]): { entity: string; pct: number } | null => {
  for (const e of list) {
    if (e.state === 'unavailable' || e.state === 'unknown') continue;
    const v = n(e.state);
    if (e.domain === 'sensor' && v !== null && (e.device_class === 'battery' || /battery(_level)?$/.test(e.entity_id)) && v >= 0 && v <= 100) return { entity: e.entity_id, pct: v };
    const a = n(e.attributes.battery_level ?? e.attributes.battery);
    if (a !== null && a >= 0 && a <= 100) return { entity: e.entity_id, pct: a };
  }
  return null;
};
const signalOf = (list: TEntity[]): { entity: string; kind: 'rssi' | 'linkquality'; value: number } | null => {
  for (const e of list) {
    const a = n(e.attributes.rssi ?? e.attributes.linkquality);
    const kindAttr = e.attributes.rssi !== undefined ? 'rssi' : 'linkquality';
    if (a !== null) return { entity: e.entity_id, kind: kindAttr, value: a };
    if (e.state === 'unavailable' || e.state === 'unknown') continue;
    const v = n(e.state);
    if (v === null || e.domain !== 'sensor') continue;
    if (/linkquality|link_quality|lqi/.test(e.entity_id)) return { entity: e.entity_id, kind: 'linkquality', value: v };
    if (e.device_class === 'signal_strength' || /rssi|signal_strength/.test(e.entity_id)) return { entity: e.entity_id, kind: 'rssi', value: v };
  }
  return null;
};

export interface TroubleOptions { staleAfterMs?: number; history?: TroubleHistory }
export interface ProblemFinding { device: string; name: string; integration: string | null; observations: Observation[]; causes: Cause[] }
export interface Analysis {
  /** Every device looked at (disabled ones and helpers left out), by device id (or entity id without a device). */
  byDev: Map<string, TEntity[]>;
  findings: ProblemFinding[];
  incidents: Incident[];
  /** Devices with an unavailable entity. */
  outKeys: Set<string>;
  problemKeys: Set<string>;
  staleMs: number;
}

/** What is wrong and why, without the house: troubleshoot() adds where. */
export function analyse(input: TroubleInput, o: TroubleOptions = {}): Analysis {
  const staleMs = o.staleAfterMs ?? STALE_AFTER_MS, { now } = input;
  const devById = new Map(input.devices.map((d) => [d.id, d]));
  const live = input.entities.filter((e) => !e.disabled && !NOT_DEVICES.has(e.domain) && !(e.device_id && devById.get(e.device_id)?.disabled));
  const byDev = new Map<string, TEntity[]>();
  for (const e of live) (byDev.get(key(e)) ?? byDev.set(key(e), []).get(key(e))!).push(e);

  const unavailable = (e: TEntity) => e.state === 'unavailable';
  const hist = o.history ?? input.history;
  const fromHistory = (e: TEntity) => unavailable(e) ? unavailableSince(hist?.[e.entity_id]) : null;
  const since = (e: TEntity) => { const h = fromHistory(e); if (h) return h.ms; const t = Date.parse(e.last_changed ?? e.last_updated ?? ''); return Number.isFinite(t) ? t : null; };
  const heard = (e: TEntity) => { const t = Date.parse(e.last_reported ?? e.last_updated ?? e.last_changed ?? ''); return Number.isFinite(t) ? t : null; };
  const staleEligible = (e: TEntity) => e.domain === 'sensor' || (e.domain === 'binary_sensor' && !!e.last_reported);
  const isStale = (e: TEntity) => { if (unavailable(e) || e.state === 'unknown' || !staleEligible(e)) return false; const t = heard(e); return t !== null && now - t > staleMs; };
  const devName = (k: string) => devById.get(k)?.name ?? byDev.get(k)?.[0]?.name ?? k;
  const devInt = (k: string, list: TEntity[]) => devById.get(k)?.integration ?? list.find((e) => e.integration)?.integration ?? null;
  const devEntry = (k: string, list: TEntity[]) => devById.get(k)?.config_entry ?? list.find((e) => e.config_entry)?.config_entry ?? null;

  // a device is out when it has unavailable entities
  const outDevices = [...byDev.entries()].filter(([, l]) => l.some(unavailable));
  const outSince = (l: TEntity[]) => { const ts = l.filter(unavailable).map(since).filter((x): x is number => x !== null); return ts.length ? Math.min(...ts) : null; };
  const incidents: Incident[] = [];
  const causeOf = new Map<string, Cause[]>();
  const addCause = (k: string, c: Cause) => (causeOf.get(k) ?? causeOf.set(k, []).get(k)!).push(c);

  const hubbed = new Set<string>();   // devices a hub outage already explains
  // 1. hub/router down: devices that sit behind (via_device) a hub that is out, or most children of a hub out
  const children = new Map<string, string[]>();
  const viaOf = (d: TDevice) => d.mesh_parent ?? d.via_device_id;     // the router a device really talks through beats the registry's coordinator
  const isMesh = new Set<string>();
  for (const d of input.devices) { const p = viaOf(d); if (p && byDev.has(d.id)) { if (d.mesh_parent) isMesh.add(p); (children.get(p) ?? children.set(p, []).get(p)!).push(d.id); } }
  for (const [hub, kids] of children) {
    const out = kids.filter((k) => byDev.get(k)!.some(unavailable));
    const hubL = byDev.get(hub), hubOut = !!hubL && hubL.every(unavailable);
    if (!out.length) continue;
    if (!(hubOut || (out.length >= 2 && out.length / kids.length >= 0.6))) continue;
    const mesh = isMesh.has(hub), noun = mesh ? 'router' : 'hub', id = `${mesh ? 'router' : 'hub'}:${hub}`;
    const up = devById.get(hub), upOut = up && viaOf(up) && byDev.get(viaOf(up)!)?.every(unavailable);
    const ev = [hubOut ? `the ${noun} ${devName(hub)} itself is unavailable` : `${devName(hub)} is not unavailable, but ${out.length} of ${kids.length} devices behind it are`,
      `${out.length} of ${kids.length} devices ${mesh ? 'routed through' : 'connected via'} ${devName(hub)} are unavailable`,
      ...(upOut ? [`${devName(hub)} itself sits behind ${devName(viaOf(up!)!)}, which is unavailable too: that is the more likely root cause`] : [])];
    const conf: Confidence = hubOut ? 'high' : kids.length >= 3 && out.length === kids.length ? 'medium' : 'low';
    const members = [...new Set([...(hubOut ? [hub] : []), ...out])].sort();
    incidents.push({ id, cause: 'hub/router down', confidence: conf, summary: `${mesh ? 'router ' : ''}${devName(hub)}: ${out.length} of ${kids.length} devices behind it unavailable`, evidence: ev, devices: members });
    for (const k of members) if (k !== hub) hubbed.add(k), addCause(k, { cause: 'hub/router down', confidence: conf, evidence: ev, incident: id });
  }

  // 2. integration outage (what a hub outage does not already explain): most devices of one config entry (else integration) out at about the same time
  const groups = new Map<string, { label: string; devs: string[] }>();
  for (const [k, l] of byDev) {
    const integ = devInt(k, l), entry = devEntry(k, l);
    const gk = entry ?? integ; if (!gk) continue;
    (groups.get(gk) ?? groups.set(gk, { label: integ ? `${integ}${entry ? ` (entry ${entry})` : ''}` : `entry ${entry}`, devs: [] }).get(gk)!).devs.push(k);
  }
  for (const [gk, g] of groups) {
    const out = g.devs.filter((k) => byDev.get(k)!.some(unavailable) && !hubbed.has(k)), allOut = g.devs.filter((k) => byDev.get(k)!.every(unavailable) && !hubbed.has(k));
    if (out.length < 2 || allOut.length < 2 || allOut.length / g.devs.length < 0.6) continue;
    const ts = allOut.map((k) => outSince(byDev.get(k)!)).filter((x): x is number => x !== null).sort((a, b) => a - b);
    const med = ts[Math.floor(ts.length / 2)];
    const together = ts.length ? ts.filter((t) => Math.abs(t - med) <= OUTAGE_WINDOW_MS).length / allOut.length : 0;
    if (ts.length && together < 0.6) continue;
    const frac = allOut.length / g.devs.length;
    const conf: Confidence = frac >= 0.9 && together >= 0.8 ? 'high' : 'medium';
    const id = `integration:${gk}`;
    const ev = [`${allOut.length} of ${g.devs.length} devices of ${g.label} are unavailable`,
      ts.length ? `they went unavailable within ${ago(Math.max(1, (ts[ts.length - 1]! - ts[0]!) / 1000))} of each other, about ${ago((now - med!) / 1000)} ago` : 'the time they went unavailable is not known'];
    const healthy = g.devs.length - allOut.length; if (healthy) ev.push(`${healthy} device(s) of the same integration still report`);
    incidents.push({ id, cause: 'integration outage', confidence: conf, summary: `${g.label}: ${allOut.length} of ${g.devs.length} devices unavailable`, evidence: ev, devices: [...allOut].sort() });
    for (const k of allOut) { addCause(k, { cause: 'integration outage', confidence: conf, evidence: ev, incident: id }); }
  }

  // per-device findings
  const findings: ProblemFinding[] = [];
  const problemKeys = new Set<string>();
  const staleCount = new Map<string, number>();
  for (const [k, l] of byDev) for (const e of l) if (isStale(e)) { const gk = devEntry(k, l) ?? devInt(k, l) ?? k; staleCount.set(gk, (staleCount.get(gk) ?? 0) + 1); }
  for (const [k, l] of byDev) {
    const obs: Observation[] = [], causes: Cause[] = [...(causeOf.get(k) ?? [])];
    const outs = l.filter(unavailable), stales = l.filter(isStale);
    for (const e of outs) {
      const t = since(e), h = fromHistory(e);
      obs.push({ entity: e.entity_id, kind: 'unavailable', text: t !== null ? `${e.name} unavailable ${h?.atLeast ? 'since at least' : 'since'} ${new Date(t).toISOString()} (${ago((now - t) / 1000)} ago${h ? ', from the history' : ''})` : `${e.name} unavailable (since when is not known)`, ...(t !== null ? { since: new Date(t).toISOString(), ageSec: Math.round((now - t) / 1000), sinceSource: h ? 'history' as const : 'last_changed' as const, ...(h?.atLeast ? { sinceAtLeast: true } : {}) } : {}) });
    }
    for (const e of stales) {
      const t = heard(e)!;
      obs.push({ entity: e.entity_id, kind: 'stale', text: `${e.name} last heard from ${ago((now - t) / 1000)} ago (${e.state}${n(e.state) !== null && e.attributes.unit_of_measurement ? ' ' + e.attributes.unit_of_measurement : ''})`, since: new Date(t).toISOString(), ageSec: Math.round((now - t) / 1000) });
    }
    const bat = batteryOf(l), sig = signalOf(l);
    const lowBat = bat !== null && bat.pct <= LOW_BATTERY;
    const weak = sig !== null && (sig.kind === 'rssi' ? sig.value <= WEAK_RSSI : sig.value <= WEAK_LQI);
    const trouble = outs.length > 0 || stales.length > 0;
    if (!trouble && !lowBat) continue;
    if (bat && (lowBat || trouble)) obs.push({ entity: bat.entity, kind: 'battery', value: bat.pct, text: `battery ${bat.pct}%` });
    if (sig && (weak || trouble)) obs.push({ entity: sig.entity, kind: 'signal', value: sig.value, text: sig.kind === 'rssi' ? `rssi ${sig.value} dBm` : `linkquality ${sig.value}` });
    if (lowBat) causes.push({ cause: 'battery', confidence: trouble ? (bat!.pct <= 5 ? 'high' : 'medium') : 'high', evidence: [`battery is ${bat!.pct}% (at or under ${LOW_BATTERY}%)`, ...(trouble ? ['the device is also unavailable or stale'] : [])] });
    if (weak && trouble) causes.push({ cause: 'weak signal', confidence: 'medium', evidence: [sig!.kind === 'rssi' ? `rssi ${sig!.value} dBm (weak at ${WEAK_RSSI} or lower)` : `linkquality ${sig!.value} (weak at ${WEAK_LQI} or lower)`] });
    if (stales.length && !outs.length && !causes.some((c) => c.incident)) {
      const gk = devEntry(k, l) ?? devInt(k, l) ?? k, others = (staleCount.get(gk) ?? 0) - stales.length;
      if (others <= 0) {
        const sure = stales.some((e) => e.last_reported);
        causes.push({ cause: 'single stale sensor', confidence: sure ? 'medium' : 'low', evidence: [`only ${stales.map((e) => e.entity_id).join(', ')} is stale (${ago((now - Math.min(...stales.map((e) => heard(e)!))) / 1000)} without an update)`, 'everything else of the same integration is reporting', ...(sure ? [] : ['no last_reported: a sensor whose value does not change looks the same'])] });
      } else causes.push({ cause: 'several sensors of one integration stale', confidence: 'low', evidence: [`${others + stales.length} stale sensors share ${gk}`] });
    }
    if (outs.length && !causes.some((c) => c.cause === 'integration outage' || c.cause === 'hub/router down')) {
      const integ = devInt(k, l);
      if (!causes.length) causes.push({ cause: 'single device offline', confidence: 'low', evidence: [`${integ ? `other devices of ${integ} are available` : 'no shared integration or hub is known'}`, 'no battery or signal fact explains it'] });
    }
    problemKeys.add(k);
    findings.push({ device: k, name: devName(k), integration: devInt(k, l), observations: obs, causes });
  }
  findings.sort((a, b) => a.name.localeCompare(b.name) || a.device.localeCompare(b.device));
  incidents.sort((a, b) => a.id.localeCompare(b.id));
  return { byDev, findings, incidents, outKeys: new Set(outDevices.map(([k]) => k)), problemKeys, staleMs };
}
