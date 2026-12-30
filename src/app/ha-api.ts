// The Home Assistant HTTP API of the dev server (development only, like the task list):
//   GET  /api/ha/status               configured?, where from, the URL, connected?, last error; never the token
//   GET  /api/ha/instance             {url, name, timeZone} of the instance, for Live's status (#239)
//   GET  /api/ha/location             {latitude, longitude} from HA's own configuration, read when asked (#406)
//   GET  /api/ha/entities[?refresh=1] {entities, areas, fetchedAt}: the trimmed list (cached; refresh re-reads)
//   POST /api/ha/refresh              re-reads and answers as /entities
//   POST /api/ha/test     {url, token?} tries a connection without saving (no token: the saved one)
//   GET  /api/ha/live?house=<id>&entities=a.b,c.d,weather.*   Server-Sent Events: status, snapshot, state (src/ha/live.ts)
//                                     &reads=<service>@<entity>,...  also asks the listed services that only answer, seldom
//                                     (src/ha/response-poll.ts, #951): event `data` {key, at, response | error}
//   GET  /api/ha/control?house=<id>   control status: instance, enabled?, the allowed actions (grant in x-control-grant)
//   POST /api/ha/control/enable {house, confirm: "<instance url>"}   starts a session, answers {grant, ...}
//   POST /api/ha/control/disable {grant}                             ends it
//   POST /api/ha/control/perform {grant, action: {kind, entity_id, ...data}, id}   {outcome: done|denied|timeout}
//   POST /api/ha/control/robots {grant, on: boolean}                 robots too, or not, in this session (#958); off at first
//   POST /api/ha/control/robot {grant, action: {kind, entity_id, cleaning_area_id?, confirmed?}, id}   as perform, with `code` saying why not
//   GET  /api/ha/robots              {cleanArea, mapped}: can vacuums be sent to rooms, and to which areas
//   GET  /api/ha/scenes?house=<id>   {scenes}: the scenes in the areas of the house's rooms (src/ha/scenes.ts, #965)
//   GET  /api/ha/snapshot[?refresh=1] the versioned full snapshot with its capability report (src/ha/snapshot.ts, task #278)
//   GET  /api/ha/capabilities         what this instance and token can read, and why not
//   GET  /api/ha/history?entities=a.b,c.d&start=&end=          on-demand state history (bounded); &places=1: with a tracker's latitude and longitude (#950)
//   GET  /api/ha/statistics?ids=a.b&start=&end=&period=hour    on-demand long-term statistics (bounded)
//   GET  /api/ha/why?house=&entity=a.b&at=   why an entity's last few changes came about (src/ha/why.ts, #284): reads only, nothing kept
//   GET  /api/ha/camera?house=&entity=camera.a   one still of a camera the house binds (#969, ha-camera-api.ts); nothing kept
//   GET  /api/ha/wishes?house=        the to-do lists and the open items of the one chosen for this house (#396): get_states
//                                     and todo.get_items of that list, nothing else. POST {house, list} remembers the choice.
//   GET  /api/ha/links?house=         {snapshot, known}: the snapshot and who the house's linked entities were when last seen (src/ha/house-links.ts, #289)
//   POST /api/ha/settings {url, token?} saves ~/.config/home-studio/ha.json (0600; no token keeps the saved one)
// Same-origin requests from localhost only. Read only towards Home Assistant (see src/ha/client.ts), except the
// registered light commands of the control session (src/ha/control.ts, docs/ha-connection.md).

import { houseScenes, type RoomScene } from '../ha/scenes.ts';
import { configDir, HaConfigError, loadConfig, saveConfig, normalizeUrl, type HaConfig, type HaConfigOptions } from '../ha/config.ts';
import { HaConnection, HaError } from '../ha/client.ts';
import type { HaSnapshot } from '../ha/match.ts';
import { actionKinds, controllableEntities, createControl, specsFor } from '../ha/control.ts';
import { robotHouse } from '../ha/robot-control.ts';
import { createLiveHub, parseScope, type LiveEvent, type LiveOptions } from '../ha/live.ts';
import { isEntityId, usedEntities } from '../ha/match.ts';
import { createResponsePoller, parseReads } from '../ha/response-poll.ts';
import {
  MAX_HISTORY_DAYS, MAX_HISTORY_ENTITIES, MAX_STATISTICS_DAYS, SnapshotError, createSnapshotSource, parseRange, readHistory, readPlaces, readStatistics,
  type SnapshotSourceOptions,
} from '../ha/snapshot-source.ts';
import { cameraRoute, withoutCameraAddress } from './ha-camera-api.ts';
import { readWhy } from '../ha/why.ts';
import { remember, type Known } from '../ha/house-links.ts';
import { readKnown, writeKnown } from '../io/known-entities.ts';
import { todoNotes, type Note } from '../core/notes.ts';
import { getTodoItems, TodoError } from '../ha/todo.ts';
import { isTodoEntity, readWishList, writeWishList } from '../io/wish-list.ts';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const MAX_BODY = 16 * 1024;
const NOT_CONFIGURED = 'Home Assistant is not configured: set HA_URL and HA_TOKEN, or save a URL and token in the editor\'s Home Assistant settings';

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status: number, error: string, code?: string) => json({ error, ...(code ? { code } : {}) }, status);

/** null when the request may proceed, else the refusal. */
export function haOriginProblem(req: Request): Response | null {
  const host = req.headers.get('host') ?? '';
  if (!LOCAL.test(host)) return fail(403, 'Home Assistant settings are only served to localhost');
  const origin = req.headers.get('origin');
  if (origin !== null && !(origin === `http://${host}` || origin === `https://${host}`)) return fail(403, 'cross-origin request refused');
  const site = req.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin' && site !== 'none') return fail(403, 'cross-origin request refused');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (origin === null && site === null) return fail(403, 'an Origin header is required');
    if (!(req.headers.get('content-type') ?? '').startsWith('application/json')) return fail(415, 'send application/json');
  }
  return null;
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) throw new HaConfigError('request too large');
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new HaConfigError('request too large');
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new HaConfigError('body is not JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HaConfigError('body must be an object');
  return v as Record<string, unknown>;
}

/** Strips anything that could carry the token from an error before it goes to the browser. */
const safe = (msg: string, token?: string) => (token && msg.includes(token) ? msg.split(token).join('***') : msg);

export interface HaApiOptions extends HaConfigOptions {
  follow?: boolean; timeoutMs?: number; live?: Partial<LiveOptions>;
  /** The open house's raw document by name, read fresh each time; null: no such house. Without it nothing can be controlled. */
  houseRaw?: (house: string) => unknown | null;
  /** The folder of a served house, which names what is remembered about its links. */
  houseDir?: (house: string) => string | undefined;
  /** The clock of the reads from services that answer (tests set it). */
  reads?: { now?: () => number };
  /** Control session: idle expiry and the wait for HA's answer (tests shorten them). */
  control?: { idleMs?: number; timeoutMs?: number; now?: () => number };
  /** The full snapshot source's timings (tests shorten them). */
  snapshot?: Partial<Omit<SnapshotSourceOptions, 'config'>>;
}
const MAX_LIVE_PAGES = 8;

export interface HaWishes {
  problem?: 'not-configured' | 'unreachable' | 'auth';
  lists?: { id: string; name: string }[];
  list?: string | null;                       // the chosen list, when Home Assistant has it
  gone?: string;                              // the chosen list, when it no longer does
  notes?: Pick<Note, 'uid' | 'summary' | 'meta' | 'replies'>[];
}
const cut = (s: unknown) => String(s ?? '').slice(0, 4000);
/** What the page gets of an item: its words and where it is, nothing else of what Home Assistant keeps. */
const listedNote = (n: Note) => ({ uid: cut(n.uid), summary: cut(n.summary), replies: n.replies.slice(0, 50).map(cut),
  meta: Object.fromEntries(['el', 'floor', 'room', 'at'].filter((k) => Object.hasOwn(n.meta, k)).map((k) => [k, cut(n.meta[k])])) });

export function createHaApi(opts: HaApiOptions = {}) {
  let conn: HaConnection | null = null, connKey = '';
  let snapshot: HaSnapshot | null = null, lastError: { error: string; code: string } | null = null;
  let inflight: Promise<HaSnapshot> | null = null;

  const hub = createLiveHub({ config: () => loadConfig(opts), timeoutMs: opts.timeoutMs, ...opts.live, onChange: (id) => reads.poke(id) });
  /** The open house as it is now, or null (also when it cannot be read). */
  const houseNow = (house: string): unknown | null => { try { return opts.houseRaw?.(house) ?? null; } catch { return null; } };
  const liveHere = (house: string) => hub.liveFor(house) && hub.instance === loadConfig(opts)?.url;
  const reads = createResponsePoller({
    house: houseNow, live: liveHere, state: (id) => hub.stateOf(id), entry: (id) => hub.registryEntry(id),
    send: (domain, service, data) => hub.readService(domain, service, data), ...opts.reads,
  });
  const source = createSnapshotSource({ config: () => loadConfig(opts), timeoutMs: opts.timeoutMs, ...opts.snapshot });

  /** GET /api/ha/snapshot, /capabilities, /history, /statistics: reads only, never a service call. */
  async function snapshotRoute(rest: string, url: URL): Promise<Response> {
    const q = url.searchParams;
    try {
      if (rest === 'snapshot') return json(await source.get(q.get('refresh') === '1'));
      if (rest === 'links') { const snapshot = await source.get(); return json({ snapshot, known: knownEntities(q.get('house') ?? '', snapshot) }); }
      if (rest === 'capabilities') {
        const s = await source.get(q.get('refresh') === '1');
        return json({ instance: s.instance, revision: s.revision, connection: s.connection, stale: s.stale, capabilities: s.capabilities });
      }
      const ids = (q.get(rest === 'history' ? 'entities' : 'ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      if (!ids.length) return fail(400, `name the ${rest === 'history' ? 'entities: ?entities=a.b,c.d' : 'statistic ids: ?ids=sensor.a'}`, 'invalid');
      if (ids.length > MAX_HISTORY_ENTITIES) return fail(400, `at most ${MAX_HISTORY_ENTITIES} at a time`, 'invalid');
      const bad = ids.find((x) => !isEntityId(x as unknown));
      if (bad) return fail(400, `'${bad.slice(0, 60)}' is not an entity id`, 'invalid');
      let range;
      try { range = parseRange(q, rest === 'history' ? MAX_HISTORY_DAYS : MAX_STATISTICS_DAYS); } catch (e) { return fail(400, (e as Error).message, 'invalid'); }
      const period = q.get('period') ?? 'hour';
      if (rest === 'statistics' && !['5minute', 'hour', 'day', 'week', 'month'].includes(period)) return fail(400, 'period must be 5minute, hour, day, week or month', 'invalid');
      await source.get();
      const cap = source.capabilities()[rest as 'history' | 'statistics'];
      if (cap.status !== 'available') return fail(501, `${rest} is not available: ${cap.reason}`, cap.status);
      const c = await source.socket();
      const data = rest === 'history' ? await (q.get('places') === '1' ? readPlaces : readHistory)(c, ids, range.start, range.end, opts.timeoutMs)
        : await readStatistics(c, ids, range.start, range.end, period, opts.timeoutMs);
      return json({ ...range, ...(rest === 'statistics' ? { period } : {}), [rest]: data });
    } catch (e) {
      if (e instanceof SnapshotError) {
        if (e.code === 'not-configured') return fail(503, `${NOT_CONFIGURED}. The editor works offline without it.`, 'not-configured');
        return fail(e.code === 'auth' ? 401 : 502, safe(e.message, loadConfig(opts)?.token), e.code);
      }
      throw e;
    }
  }

  /** What is known about the house's linked entities, brought up to date from the snapshot. A house this server does not
   *  serve has nothing remembered, and neither has one that cannot be read. */
  function knownEntities(house: string, snapshot: Awaited<ReturnType<typeof source.get>>): Known {
    const dir = opts.houseDir?.(house);
    if (!dir) return {};
    const config = configDir(opts), known = readKnown(config, dir);
    try {
      const raw = opts.houseRaw?.(house);
      if (!raw) return known;
      const next = remember(known, snapshot, usedEntities(raw).keys(), Date.now());
      if (next !== known) writeKnown(config, dir, next);
      return next;
    } catch { return known; }
  }

  /** GET /api/ha/why (#284): what was recorded around a moment. The answer may name people: no-store, never logged. */
  async function whyRoute(url: URL): Promise<Response> {
    const q = url.searchParams, entity = q.get('entity') ?? '', at = q.get('at') ? Date.parse(q.get('at')!) : Date.now();
    if (!isEntityId(entity)) return fail(400, 'name one entity: ?entity=light.a', 'invalid');
    if (!Number.isFinite(at)) return fail(400, 'at must be an ISO time', 'invalid');
    let house: unknown = null;
    try { house = opts.houseRaw?.((q.get('house') ?? '').slice(0, 80)) ?? null; } catch { /* unreadable: answered without rooms */ }
    try {
      const snapshot = await source.get();
      return json(await readWhy(await source.socket(), { entity, at: Math.min(at, Date.now()), snapshot, house, timeoutMs: opts.timeoutMs }));
    } catch (e) {
      if (e instanceof SnapshotError) return fail(e.code === 'not-configured' ? 503 : e.code === 'auth' ? 401 : 502, e.code === 'not-configured' ? NOT_CONFIGURED : safe(e.message, loadConfig(opts)?.token), e.code);
      throw e;
    }
  }

  /** The live stream: one SSE response per page, scoped to the entities it names. */
  function live(req: Request, url: URL, server?: { timeout(r: Request, s: number): void }): Response {
    if (!loadConfig(opts)) return fail(503, NOT_CONFIGURED, 'not-configured');
    let scope;
    try { scope = parseScope(url.searchParams.get('entities')); } catch (e) { return fail(400, (e as Error).message, 'invalid'); }
    if (hub.clients >= MAX_LIVE_PAGES) return fail(429, 'too many open live streams', 'busy');
    const house = (url.searchParams.get('house') ?? '').slice(0, 80);
    let asked: ReturnType<typeof parseReads> = [];
    if (url.searchParams.get('reads')) try { asked = parseReads(url.searchParams.get('reads'), houseNow(house)); } catch (e) { return fail(400, (e as Error).message, 'invalid'); }
    server?.timeout(req, 0);                                // an idle-looking stream must not be cut by the server
    const enc = new TextEncoder();
    let remove: (() => void) | null = null, beat: ReturnType<typeof setInterval> | null = null;
    const end = () => { if (beat) clearInterval(beat); beat = null; remove?.(); remove = null; };
    const stream = new ReadableStream<Uint8Array>({
      start(ctl) {
        const write = (text: string) => { try { ctl.enqueue(enc.encode(text)); } catch { end(); } };
        write('retry: 3000\n\n');
        const send = (ev: LiveEvent) => { const e = withoutCameraAddress(ev); write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`); };
        const leave = hub.add(scope, house, send);
        const stop = asked.length ? reads.add(house, asked, (r) => send({ event: 'data', data: r.error ? { ...r, error: safe(r.error, loadConfig(opts)?.token) } : r })) : null;
        remove = () => { stop?.(); leave(); };
        beat = setInterval(() => write(': keep-alive\n\n'), 15_000);
        req.signal.addEventListener('abort', () => { end(); try { ctl.close(); } catch { /* closed */ } });
      },
      cancel: end,
    });
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' } });
  }

  const control = createControl({
    houseEntities: (house) => { let raw: unknown; try { raw = opts.houseRaw?.(house) ?? null; } catch { return null; } return raw ? controllableEntities(raw) : null; },
    // the socket must be the one to the address the person confirmed, not one still open to an earlier one
    live: liveHere,
    instance: () => { try { return loadConfig(opts)?.url ?? null; } catch { return null; } },
    deviceClass: (entity) => hub.deviceClass(entity),
    lamp: (entity) => hub.lamp(entity),
    scenes: async (house) => (await scenesOf(house)).map((s) => s.entity),
    send: (domain, service, data, ms) => hub.callService(domain, service, data, ms),
    robots: {
      house: (house) => { const raw = houseNow(house); return raw ? robotHouse(raw) : null; },
      state: (entity) => hub.lamp(entity),
      connected: (house) => hub.openFor(house) && hub.instance === loadConfig(opts)?.url,
      facts: () => hub.robotFacts(opts.timeoutMs),
      send: (a, house, x) => hub.callRobot(a, house, x),
    },
    ...opts.control,
  });

  /** The scenes in the areas of a house's rooms, from registries that are up to date (#965). */
  async function scenesOf(house: string): Promise<RoomScene[]> {
    const raw = opts.houseRaw?.(house);
    if (!raw) return [];
    const s = await source.get();
    if (s.stale) throw new SnapshotError('Home Assistant is not connected', 'connect');
    return houseScenes(raw, s.entities);
  }

  /** GET /api/ha/control and the three POSTs. */
  async function controlRoute(req: Request, url: URL, sub: string): Promise<Response> {
    if (sub === '' && req.method === 'GET') {
      const cfg = loadConfig(opts);
      const house = (url.searchParams.get('house') ?? '').slice(0, 80);
      const sess = control.session(req.headers.get('x-control-grant'), true);
      const entities = cfg && house ? controllableEntitiesOf(house) : null;
      const mine = sess && sess.house === house ? sess : null;
      return json({
        available: !!cfg && !!entities, instance: cfg?.url ?? null, house, enabled: !!mine,
        expiresAt: mine ? new Date(mine.expiresAt).toISOString() : null, connected: !!house && hub.liveFor(house),
        kinds: actionKinds(), allowed: mine && entities ? specsFor(entities) : [],
        robots: mine ? control.robots(req.headers.get('x-control-grant')) : null,
      });
    }
    const known = sub === '' || ['enable', 'disable', 'perform', 'robots', 'robot'].includes(sub);
    if (!known) return fail(404, 'not found');
    if (req.method !== 'POST' || sub === '') return fail(405, 'method not allowed');
    const b = await readJson(req);
    if (sub === 'enable') {
      const cfg = loadConfig(opts);
      if (!cfg) return fail(503, NOT_CONFIGURED, 'not-configured');
      const house = typeof b.house === 'string' ? b.house.slice(0, 80) : '';
      if (!house) return fail(400, 'name the house', 'invalid');
      let confirm = '';
      try { confirm = normalizeUrl(b.confirm); } catch { /* not a URL: refused below */ }
      if (!confirm || confirm !== cfg.url) return fail(400, `type the instance address to confirm: ${cfg.url}`, 'confirm');
      const s = control.enable(house);
      if (!s) return fail(404, `house '${house}' is not open on this server`, 'no-house');
      return json({ ...s, instance: cfg.url, robots: control.robots(s.grant) });
    }
    if (sub === 'disable') return json({ ok: true, ended: control.disable(b.grant) });
    if (sub === 'robots') { const ok = control.allowRobots(b.grant, b.on); return json({ ok, robots: control.robots(b.grant) }); }
    if (sub === 'robot') return json(await control.robot(b.grant, b.action, b.id));
    return json(await control.perform(b.grant, b.action, b.id));
  }
  const controllableEntitiesOf = (house: string) => { try { const raw = opts.houseRaw?.(house); return raw ? controllableEntities(raw) : null; } catch { return null; } };

  const keyOf = (c: HaConfig) => `${c.url}\n${c.token}`;
  const drop = () => { conn?.close(); conn = null; connKey = ''; snapshot = null; inflight = null; };

  function onState(id: string, s: any | null): void {
    if (!snapshot) return;
    const i = snapshot.entities.findIndex((e) => e.entity_id === id);
    if (i < 0) return;                                   // new entities appear on the next refresh
    if (!s) { snapshot.entities.splice(i, 1); return; }
    const e = snapshot.entities[i];
    e.state = String(s.state ?? '');
    if (s.attributes?.friendly_name) e.name = String(s.attributes.friendly_name);
  }

  async function read(refresh: boolean): Promise<HaSnapshot> {
    const cfg = loadConfig(opts);
    if (!cfg) { drop(); throw new HaConfigError(NOT_CONFIGURED); }
    if (keyOf(cfg) !== connKey) { drop(); conn = new HaConnection(cfg.url, cfg.token); connKey = keyOf(cfg); }
    if (snapshot && !refresh && (conn!.open || !opts.follow)) return snapshot;
    if (inflight) return inflight;
    const c = conn!;
    // with follow the socket stays open and keeps the states current; once it closes, the next read reconnects
    inflight = c.fetch({ follow: opts.follow ?? true, timeoutMs: opts.timeoutMs, onState })
      .then((s) => { if (conn === c) { snapshot = s; lastError = null; } return s; })
      .catch((e) => {
        const err = e instanceof HaError ? { error: safe(e.message, cfg.token), code: e.code } : { error: 'Home Assistant request failed', code: 'protocol' };
        if (conn === c) { lastError = err; c.close(); }
        throw e;
      })
      .finally(() => { if (conn === c) inflight = null; });
    return inflight;
  }

  function status() {
    const cfg = loadConfig(opts);
    return {
      configured: !!cfg, source: cfg?.source ?? null, url: cfg?.url ?? null, tokenSaved: !!cfg?.token,
      connected: !!conn?.open, fetchedAt: snapshot?.fetchedAt ?? null, count: snapshot?.entities.length ?? 0,
      haVersion: conn?.haVersion || null, error: lastError?.error ?? null,
    };
  }

  function failure(e: unknown, token?: string): Response {
    if (e instanceof HaConfigError) return fail(e.message === NOT_CONFIGURED ? 503 : 400, e.message, e.message === NOT_CONFIGURED ? 'not-configured' : 'invalid');
    if (e instanceof HaError) return fail(e.code === 'auth' ? 401 : 502, safe(e.message, token), e.code);
    return fail(500, 'Home Assistant request failed');
  }

  /** The wishes in a Home Assistant to-do list (#396), read only. A problem is an ordinary answer (200): a house without
   *  Home Assistant is not an error, and nothing Home Assistant said is passed on. */
  async function wishes(req: Request, url: URL): Promise<Response> {
    const body = req.method === 'POST' ? await readJson(req) : null;
    const house = String((body ? body.house : url.searchParams.get('house')) ?? '').slice(0, 80);
    const dir = house ? opts.houseDir?.(house) : undefined;
    if (!dir) return fail(404, `house '${house}' is not open on this server`, 'no-house');
    const config = configDir(opts);
    if (body) {
      if (body.list !== '' && !isTodoEntity(body.list)) return fail(400, 'name a to-do list, e.g. todo.house, or none', 'invalid');
      writeWishList(config, dir, body.list || null);
    }
    const answer = (a: HaWishes) => json(a);
    const cfg = loadConfig(opts);
    if (!cfg) return answer({ problem: 'not-configured' });
    const c = new HaConnection(cfg.url, cfg.token);
    try {
      await c.connect({ timeoutMs: opts.timeoutMs });
      const states: any[] = (await c.request('get_states', {}, opts.timeoutMs)) ?? [];
      const lists = states.filter((s) => isTodoEntity(s?.entity_id))
        .map((s) => ({ id: s.entity_id as string, name: cut(s.attributes?.friendly_name ?? s.entity_id) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const chosen = readWishList(config, dir);
      if (!chosen) return answer({ lists, list: null, notes: [] });
      if (!lists.some((l) => l.id === chosen)) return answer({ lists, list: null, gone: chosen, notes: [] });
      const items = await getTodoItems(cfg, chosen, { timeoutMs: opts.timeoutMs ?? 10000 });
      return answer({ lists, list: chosen, notes: todoNotes(items).slice(0, 200).map(listedNote) });
    } catch (e) {
      if (!(e instanceof HaError || e instanceof TodoError)) throw e;
      return answer({ problem: e.code === 'auth' ? 'auth' : 'unreachable' });
    } finally { c.close(); }
  }

  /** GET /api/ha/location (#406): where HA's configuration says the home is. Read when asked, over its own
   *  connection; never cached, logged or put in an error. */
  async function location(): Promise<Response> {
    const cfg = loadConfig(opts);
    if (!cfg) return fail(503, NOT_CONFIGURED, 'not-configured');
    const c = new HaConnection(cfg.url, cfg.token);
    try {
      await c.connect({ timeoutMs: opts.timeoutMs });
      const { latitude, longitude } = (await c.request('get_config', {}, opts.timeoutMs)) ?? {};
      // HA's unset location is 0, 0
      if (typeof latitude !== 'number' || typeof longitude !== 'number' || (!latitude && !longitude)) return fail(404, 'Home Assistant has no location set', 'no-location');
      return json({ latitude, longitude });
    } catch (e) { return failure(e, cfg.token); } finally { c.close(); }
  }

  /** GET /api/ha/instance (#239): the connected instance's own name and time zone, for Live's status. */
  async function instanceInfo(): Promise<Response> {
    const cfg = loadConfig(opts);
    if (!cfg) return fail(503, NOT_CONFIGURED, 'not-configured');
    const c = new HaConnection(cfg.url, cfg.token);
    let config: any = null;
    try {
      await c.connect({ timeoutMs: opts.timeoutMs });
      config = await c.request('get_config', {}, opts.timeoutMs);
    } catch { /* unnamed: the address is still right */ } finally { c.close(); }
    const text = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 80) : null);
    return json({ url: cfg.url, name: text(config?.location_name), timeZone: text(config?.time_zone) });
  }

  async function handle(req: Request, server?: { timeout(r: Request, s: number): void }): Promise<Response> {
    const refused = haOriginProblem(req);
    if (refused) return refused;
    const url = new URL(req.url);
    const rest = url.pathname.replace(/^\/api\/ha\/?/, '');
    try {
      if (rest === 'status' && req.method === 'GET') return json(status());
      if (rest === 'location' && req.method === 'GET') return await location();
      if (rest === 'wishes' && (req.method === 'GET' || req.method === 'POST')) return await wishes(req, url);
      if (rest === 'instance' && req.method === 'GET') return await instanceInfo();
      if (rest === 'control' || rest.startsWith('control/')) return await controlRoute(req, url, rest.slice('control'.length).replace(/^\//, ''));
      if (rest === 'live' && req.method === 'GET') return live(req, url, server);
      if (['snapshot', 'links', 'capabilities', 'history', 'statistics'].includes(rest) && req.method === 'GET') return await snapshotRoute(rest, url);
      if (rest === 'why' && req.method === 'GET') return await whyRoute(url);
      if (rest === 'scenes' && req.method === 'GET') {
        try { return json({ scenes: await scenesOf((url.searchParams.get('house') ?? '').slice(0, 80)) }); }
        catch { return fail(502, 'the scenes could not be read from Home Assistant'); }
      }
      if (rest === 'robots' && req.method === 'GET') {
        try { return json(await hub.robotFacts(opts.timeoutMs)); }
        catch { return fail(502, 'which rooms a vacuum can be sent to could not be read from Home Assistant'); }
      }
      if (rest === 'camera') return await cameraRoute(req, url, { houseRaw: opts.houseRaw, config: () => loadConfig(opts), notConfigured: NOT_CONFIGURED, timeoutMs: opts.timeoutMs });
      if (rest === 'entities' && req.method === 'GET') return json(await read(url.searchParams.get('refresh') === '1'));
      if (rest === 'refresh' && req.method === 'POST') return json(await read(true));
      if (rest === 'test' && req.method === 'POST') {
        const b = await readJson(req);
        const target = normalizeUrl(b.url);
        const saved = loadConfig(opts);
        const token = typeof b.token === 'string' && b.token.trim() ? b.token.trim() : saved?.token;
        if (!token) throw new HaConfigError('enter a long-lived access token');
        const c = new HaConnection(target, token);
        try {
          const s = await c.fetch({ follow: false, timeoutMs: opts.timeoutMs });
          return json({ ok: true, url: target, haVersion: c.haVersion || null, entities: s.entities.length, areas: s.areas.length });
        } catch (e) { return failure(e, token); } finally { c.close(); }
      }
      if (rest === 'settings' && req.method === 'POST') {
        const b = await readJson(req);
        saveConfig({ url: b.url, token: b.token }, opts);
        drop();
        reads.reset();
        hub.reset();
        source.reset();
        lastError = null;
        return json(status());
      }
      return ['status', 'location', 'instance', 'wishes', 'entities', 'refresh', 'test', 'settings', 'live', 'snapshot', 'links', 'capabilities', 'history', 'statistics', 'why'].includes(rest) ? fail(405, 'method not allowed') : fail(404, 'not found');
    } catch (e) {
      let token: string | undefined;
      try { token = loadConfig(opts)?.token; } catch { /* invalid config: no token to hide */ }
      return failure(e, token);
    }
  }

  return { handle, status, close: () => { reads.close(); hub.close(); source.close(); drop(); }, hub, source };
}
