// A fake Home Assistant for tests: the WebSocket auth handshake, get_states, the area, device and entity
// registries and state_changed subscriptions. It records every message it receives, so tests can prove
// the client only reads. Made-up entities only.

import { crc32, deflateSync } from 'node:zlib';

export const FAKE_TOKEN = 'fake-token-0123456789abcdef';

export const AREAS = [
  { area_id: 'living_room', name: 'Living room' },
  { area_id: 'kitchen', name: 'Kitchen' },
  { area_id: 'hall', name: 'Hall' },
];
export const DEVICES = [
  { id: 'd1', name: 'Ceiling hub', area_id: 'living_room' },
  { id: 'd2', name: 'Door contact', name_by_user: 'Front door contact', area_id: 'hall' },
  { id: 'd3', name: 'Kitchen climate', area_id: 'kitchen' },
];
export const REGISTRY = [
  { entity_id: 'light.living_room_ceiling', device_id: 'd1', area_id: null },
  { entity_id: 'binary_sensor.front_door', device_id: 'd2', area_id: null },
  { entity_id: 'sensor.kitchen_temperature', device_id: 'd3', area_id: null },
  { entity_id: 'light.kitchen_spots', device_id: null, area_id: 'kitchen' },
  { entity_id: 'light.hidden_helper', device_id: null, area_id: null, hidden_by: 'user' },
];
const st = (entity_id: string, state: string, attributes: Record<string, unknown>) => ({ entity_id, state, attributes });
export const STATES = [
  st('light.living_room_ceiling', 'on', { friendly_name: 'Living room ceiling' }),
  st('light.kitchen_spots', 'off', { friendly_name: 'Kitchen spots' }),
  st('light.hall', 'off', { friendly_name: 'Hall light' }),
  st('light.hidden_helper', 'off', { friendly_name: 'Hidden' }),
  st('switch.kitchen_fan', 'off', { friendly_name: 'Kitchen fan' }),
  st('binary_sensor.front_door', 'off', { friendly_name: 'Front door', device_class: 'door' }),
  st('binary_sensor.hall_motion', 'on', { friendly_name: 'Hall motion', device_class: 'motion' }),
  st('sensor.kitchen_temperature', '21.5', { friendly_name: 'Kitchen temperature', device_class: 'temperature', unit_of_measurement: '°C' }),
  st('sensor.kitchen_humidity', '41', { friendly_name: 'Kitchen humidity', device_class: 'humidity', unit_of_measurement: '%' }),
  st('media_player.living_room_tv', 'playing', { friendly_name: 'Living room TV' }),
];

/** What the live stream tests add: the sun, the weather, an unavailable and an unknown sensor. */
export const LIVE_STATES = [
  st('sun.sun', 'above_horizon', { elevation: 21.4, azimuth: 187.2, rising: false, next_dawn: '2026-12-22T06:10:00+00:00', secret_note: 'not on the allow-list' }),
  st('weather.home', 'cloudy', { temperature: 4.5, humidity: 88, wind_speed: 12, cloud_coverage: 80, forecast: [{ datetime: 'x', condition: 'rainy' }] }),
  st('sensor.garage_door_battery', 'unavailable', { friendly_name: 'Garage battery', device_class: 'battery' }),
  st('sensor.shed_temperature', 'unknown', { friendly_name: 'Shed temperature', device_class: 'temperature' }),
];

/** What the full snapshot tests add (task #278): floors, labels, richer registries, an automation, two cameras,
 *  services, history and statistics, all made up. Only with `startFakeHa(token, { full: true })`. */
export const FLOORS = [
  { floor_id: 'ground', name: 'Ground floor', level: 0, aliases: [] },
  { floor_id: 'upstairs', name: 'Upstairs', level: 1, aliases: ['first floor'] },
];
export const LABELS = [{ label_id: 'security', name: 'Security', color: 'red', icon: 'mdi:shield' }];
export const FULL_AREAS = [
  { area_id: 'living_room', name: 'Living room', floor_id: 'ground', labels: [], aliases: [] },
  { area_id: 'kitchen', name: 'Kitchen', floor_id: 'ground', labels: [], aliases: ['cooking'] },
  { area_id: 'hall', name: 'Hall', floor_id: 'ground', labels: ['security'], aliases: [] },
  { area_id: 'bedroom', name: 'Bedroom', floor_id: 'upstairs', labels: [], aliases: [] },
];
export const FULL_DEVICES = [
  { id: 'd1', name: 'Ceiling hub', area_id: 'living_room', manufacturer: 'Acme', model: 'Hub 1', labels: [] },
  { id: 'd2', name: 'Door contact', name_by_user: 'Front door contact', area_id: 'hall', manufacturer: 'Acme', model: 'Contact', labels: ['security'] },
  { id: 'd3', name: 'Kitchen climate', area_id: 'kitchen', manufacturer: 'Acme', model: 'Climate', labels: [] },
  { id: 'd4', name: 'Front camera', area_id: 'hall', manufacturer: 'Acme', model: 'Cam', labels: ['security'] },
];
export const FULL_REGISTRY = [
  { id: 'r1', entity_id: 'light.living_room_ceiling', unique_id: 'u1', platform: 'hue', device_id: 'd1', area_id: null, labels: [] },
  { id: 'r2', entity_id: 'binary_sensor.front_door', unique_id: 'u2', platform: 'zha', device_id: 'd2', area_id: null, labels: ['security'] },
  { id: 'r3', entity_id: 'sensor.kitchen_temperature', unique_id: 'u3', platform: 'zha', device_id: 'd3', area_id: null, labels: [] },
  { id: 'r3b', entity_id: 'sensor.kitchen_humidity', unique_id: 'u3b', platform: 'zha', device_id: 'd3', area_id: null, labels: [] },
  { id: 'r4', entity_id: 'light.kitchen_spots', unique_id: 'u4', platform: 'hue', device_id: null, area_id: 'kitchen', labels: [] },
  { id: 'r5', entity_id: 'light.hidden_helper', unique_id: 'u5', platform: 'template', device_id: null, area_id: null, hidden_by: 'user', labels: [] },
  { id: 'r6', entity_id: 'automation.hall_motion_light', unique_id: '1700000000001', platform: 'automation', device_id: null, area_id: 'hall', labels: [] },
  { id: 'r7', entity_id: 'camera.front', unique_id: 'u7', platform: 'onvif', device_id: 'd4', area_id: null, labels: ['security'] },
  { id: 'r8', entity_id: 'camera.garden', unique_id: 'u8', platform: 'onvif', device_id: null, area_id: null, labels: [] },
  { id: 'r9', entity_id: 'light.bedroom_old', unique_id: 'u9', platform: 'hue', device_id: null, area_id: 'bedroom', disabled_by: 'user', labels: [] },
];
export const FULL_STATES = [
  st('automation.hall_motion_light', 'on', { friendly_name: 'Hall motion light', id: '1700000000001', mode: 'single', last_triggered: '2026-12-21T09:00:00+00:00', current: 0 }),
  st('camera.front', 'idle', { friendly_name: 'Front camera', access_token: 'camera-secret-should-not-leak', entity_picture: '/api/camera_proxy/camera.front?token=camera-secret-should-not-leak' }),
  st('camera.garden', 'unavailable', { friendly_name: 'Garden camera' }),
];
export const SERVICES = {
  light: { turn_on: { fields: { brightness: {} } }, turn_off: { fields: {} }, toggle: { fields: {} } },
  automation: { trigger: { fields: {} }, turn_on: { fields: {} }, turn_off: { fields: {} } },
  camera: { snapshot: { fields: { filename: {} } } },
  homeassistant: { reload_all: { fields: {} } },
};
export const CONFIG = { location_name: 'Example home', time_zone: 'UTC', version: '2026.12.0', unit_system: { length: 'km', temperature: '°C' }, latitude: 1, longitude: 2 };

export interface FakeHa {
  url: string; received: any[]; sockets: number;
  /** state_changed subscriptions open right now (a leaked one stays after its page is gone) */
  readonly subscriptions: number; readonly openSockets: number;
  push(entity_id: string, state: string, attributes?: Record<string, unknown>): void;
  /** changes a state without an event (what a reconnect's snapshot must pick up) */
  set(entity_id: string, state: string): void;
  remove(entity_id: string): void;
  /** stops answering anything, pings included (a hung connection) */
  mute(on?: boolean): void;
  /** closes every socket; the server stays up, so a client can reconnect */
  dropClients(): void;
  /** call_service messages that were executed (not those refused by the failure or silent modes) */
  calls: { domain: string; service: string; data: any }[];
  /** call_service handling: 'ok' runs it and changes the state; 'fail' answers success:false; 'silent' never answers */
  controlMode(mode: 'ok' | 'fail' | 'silent'): void;
  /** the current state object of an entity */
  state(entity_id: string): any;
  /** renames an entity in the registry and tells `entity_registry_updated` subscribers (full mode) */
  rename(entity_id: string, name: string): void;
  /** gives an entity another entity_id: the same registry entry, and its state moves (full mode) */
  reId(entity_id: string, to: string): void;
  /** takes an entity out of the registry, and its state with it */
  unregister(entity_id: string): void;
  /** a state, and since when */
  since(entity_id: string, state: string, at: string): void;
  /** accepts only `token` from now on and closes every socket (an expired or revoked token) */
  revoke(token: string): void;
  /** answers these message types (or `subscribe_events:<event_type>`) with an 'unauthorized' error from now on */
  deny(types: string[]): void;
  stop(): void;
  /** The Home Studio integration's publish (#409), with `startFakeHa(token, { studio: true })`. */
  studio: FakeStudio;
  /** Every REST call of a service (`/api/services/...`), refused ones included. */
  rest: { path: string; body: any; authorized: boolean }[];
  /** GET /api/camera_proxy/<id> (#969): every request, and what it answers instead of a tiny made-up picture */
  camera: FakeCamera;
  /** the to-do lists of `startFakeHa(token, { todo })`, by entity id; delete one to remove it from Home Assistant */
  todo: Record<string, FakeTodo>;
}

export interface FakeCamera { asked: { path: string; authorized: boolean }[]; answer: 'picture' | 'redirect' | 'text' | 'liar' | 'large' | 'gone' | 'slow' }
/** A made-up picture of a door, 64 x 36, as a PNG. */
export function tinyPicture(): Uint8Array<ArrayBuffer> {
  const w = 64, h = 36, rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const door = x > 24 && x < 40 && y > 8, c = door ? [150, 60, 40] : y > 28 ? [90, 130, 70] : [170, 190, 210];
    rows.set(c, y * (w * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}

/** A made-up to-do list: its name and items, as todo.get_items answers them. */
export interface FakeTodo { name: string; items: { uid: string; summary: string; status: string; description?: string }[] }

/** The integration's side (ha-home-studio studio.py), in memory: versions, active.json, the draft and its revision. */
export interface FakeStudio {
  versions: Map<string, { at: string; revision: number | null; files: Map<string, Uint8Array>; house_files?: Record<string, { sha256: string; size: number }>; built_by?: unknown }>;
  active: { version: string; previous?: string; at: string } | null;
  draft: { text: string | null; revision: number };
  /** an integration from before the files of a house and `built_by` (#813): it knows neither, and says so as it did */
  older?: boolean;
  /** which Home Assistant it is (#817), given with the draft; null, or `older`: an integration from before that */
  instance: { id: string; name: string } | null;
  /** the store of files by fingerprint, the draft's list (absent: never saved one), and the PUTs and GETs that came, in order */
  files: Map<string, Uint8Array>; draftFiles?: Record<string, { sha256: string; size: number }>; fileCalls: string[];
  /** does something else with a request for a file: an answer, or null to go on as usual */
  onFile?: (method: string, sha256: string, body: Uint8Array) => Response | null | Promise<Response | null>;
  limits: { file: number; total: number; count: number };
  /** studio/editor-version.json: the Home Studio that runs inside Home Assistant */
  editor: { version: string; commit: string; at: string } | null;
  /** when the draft was saved, as it says (default: no real time) */
  savedAt?: string;
  /** the draft's neighbours' file (home_studio/studio/context, #761); `contextless`: an integration older than it */
  context: string | null;
  contextless?: boolean;
  /** the viewer version served at /home_studio_card/vendor/house-viewer.js; null: not served */
  viewer: string | null;
  /** 'fail': the next publishes answer 500 before switching (a failed store); null: normal */
  fail: 'fail' | null;
  /** a message to refuse the next publishes with (409 {message, reason: 'different_house'}), as the integration
   *  refuses a house very different from the published one; one with the field force=true is taken (#647). null: none */
  refuse: string | null;
  /** POSTs that reached the publish endpoint, with their auth outcome (the token itself is not kept) */
  posts: { authorized: boolean; fields: Record<string, string> }[];
}

/** Recorded history, logbook and traces (test/ha-recorder.ts): answers a message, or undefined when it is not its own. */
export interface FakeRecorder { answer(m: any): { result: unknown } | undefined; config?: { time_zone?: string } }

/** Services that answer (#951), as "domain.service": a made-up response, or a throw for a refusal. Only with
 *  `return_response: true`; without it such a service answers an error, as Home Assistant's does. */
export type FakeAnswers = Record<string, (data: any) => unknown>;

const STUDIO_FILES = ['house.glb', 'twin.json', 'building.json', 'house.yaml', 'sun.json', 'derived-entities.json'];
const hex = async (b: Uint8Array) => new Bun.CryptoHasher('sha256').update(b).digest('hex');

export function startFakeHa(token = FAKE_TOKEN, o: { live?: boolean; full?: boolean; deny?: string[]; studio?: boolean; recorder?: FakeRecorder; todo?: Record<string, FakeTodo>; answers?: FakeAnswers; states?: any[]; registry?: any[]; /** what get_services answers (default: SERVICES in full mode, else an unknown command) */ services?: unknown; /** what energy/get_prefs answers (default in full mode: nothing chosen); null: the Energy dashboard is not set up; 'old': an unknown command */ energy?: unknown } = {}): FakeHa {
  const received: any[] = [];
  const studio: FakeStudio = { versions: new Map(), active: null, draft: { text: null, revision: 0 }, context: null, viewer: '1.8.0', fail: null, refuse: null, posts: [], files: new Map(), fileCalls: [], limits: { file: 62914560, total: 314572800, count: 300 }, editor: null, instance: { id: crypto.randomUUID().replaceAll('-', ''), name: 'Example home' } };
  let clock = 0;
  const who = () => (studio.instance && !studio.older ? { instance: studio.instance } : {});
  const studioVersions = async () => {
    const versions = [];
    for (const [version, v] of studio.versions) {
      const files: Record<string, { size: number; sha256: string }> = {};
      for (const [n, b] of v.files) files[n] = { size: b.length, sha256: await hex(b) };
      versions.push({ version, at: v.at, revision: v.revision, files, ...(studio.older ? {} : { house_files: v.house_files ?? {}, built_by: v.built_by ?? null }) });
    }
    versions.sort((a, b) => b.at.localeCompare(a.at) || b.version.localeCompare(a.version));
    return { active: studio.active?.version ?? null, previous: studio.active?.previous ?? null, versions, ...(studio.older ? {} : { keep: 3 }) };
  };
  // the files of a house (#813): kept once each by their fingerprint, a list only names them
  const LISTED = /\.(glb|gltf|bin|png|jpg|jpeg|webp|svg|ktx2|hdr|exr|pdf|json|csv)$/i;
  /** null: fine; else the error code */
  function listProblem(l: any): string | null {
    const all = Object.entries(l ?? {}) as [string, any][];
    if (!l || typeof l !== 'object' || Array.isArray(l) || all.some(([p, e]) => !LISTED.test(p) || p.length > 240 || /[\\\u0000-\u001f]|^[a-z]:/i.test(p) || p.split('/').some((x) => ['', '.', '..'].includes(x)) || !/^[0-9a-f]{64}$/.test(e?.sha256) || !Number.isInteger(e?.size))) return 'invalid';
    if (all.length > studio.limits.count) return 'too_large';
    if (all.some(([, e]) => e.size > studio.limits.file) || [...new Map(all.map(([, e]) => [e.sha256, e.size as number])).values()].reduce((n, x) => n + x, 0) > studio.limits.total) return 'too_large';
    return all.every(([, e]) => studio.files.get(e.sha256)?.length === e.size) ? null : 'missing_files';
  }
  async function studioFile(req: Request, sha256: string): Promise<Response> {
    if (req.headers.get('authorization') !== `Bearer ${token}`) return json({ message: '401: Unauthorized' }, 401);
    const body = new Uint8Array(await req.arrayBuffer());
    studio.fileCalls.push(`${req.method} ${sha256}`);
    const other = await studio.onFile?.(req.method, sha256, body);
    if (other) return other;
    if (!/^[0-9a-f]{64}$/.test(sha256)) return req.method === 'GET' ? json({ message: 'not found' }, 404) : json({ message: 'not a file name' }, 400);
    if (req.method === 'GET') {
      const b = studio.files.get(sha256);
      return b ? new Response(b as BodyInit, { headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' } }) : json({ message: 'not found' }, 404);
    }
    if (body.length > studio.limits.file) return json({ message: 'too large' }, 413);
    if (await hex(body) !== sha256) return json({ message: 'other contents' }, 400);
    studio.files.set(sha256, body);
    return json({ sha256, size: body.length });
  }
  // home_studio/house/subscribe (#663): any signed-in user hears the active version now and on every switch
  const houseSubs = new Set<{ ws: any; id: number }>();
  const houseEvent = (s: { ws: any; id: number }) => s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { version: studio.active?.version ?? null } }));
  const activate = (version: string, at: string) => {
    const old = studio.active;
    studio.active = { version, at, ...(old && old.version !== version ? { previous: old.version } : old?.previous ? { previous: old.previous } : {}) };
    for (const s of houseSubs) houseEvent(s);
    return { ...studio.active };
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function studioPublish(req: Request): Promise<Response> {
    const authorized = req.headers.get('authorization') === `Bearer ${token}`;
    const form = await req.formData().catch(() => null);
    const fields: Record<string, string> = {}, files = new Map<string, Uint8Array>();
    for (const [k, v] of form ?? []) {
      if (typeof v === 'string') fields[k] = v;
      else files.set(v.name || k, new Uint8Array(await v.arrayBuffer()));
    }
    studio.posts.push({ authorized, fields });
    if (!authorized) return json({ message: '401: Unauthorized' }, 401);
    const bad = [...files.keys()].find((n) => !STUDIO_FILES.includes(n));
    if (bad) return json({ message: `Unexpected file '${bad}'` }, 400);
    if (!files.has('house.glb') || !files.has('twin.json')) return json({ message: 'Both house.glb and twin.json are needed' }, 400);
    if (new TextDecoder().decode(files.get('house.glb')!.slice(0, 4)) !== 'glTF') return json({ message: 'house.glb is not a binary glTF file' }, 400);
    let twin: any;
    try { twin = JSON.parse(new TextDecoder().decode(files.get('twin.json')!)); } catch { return json({ message: 'twin.json is not valid JSON' }, 400); }
    delete twin.example;
    files.set('twin.json', new TextEncoder().encode(JSON.stringify(twin)));        // re-written, like json.dumps
    if (studio.refuse && fields.force !== 'true') return json({ message: studio.refuse, reason: 'different_house' }, 409);
    const revision = fields.revision?.trim() ? Number(fields.revision) : null;
    if (revision !== null && revision !== studio.draft.revision) return json({ message: `This build is of draft revision ${revision}, but the draft is at ${studio.draft.revision}.` }, 409);
    if (studio.fail) return json({ message: 'could not store the new version; the last version stays published' }, 500);
    let house_files = revision !== null ? studio.draftFiles : undefined, built_by: unknown;
    if (!studio.older) {
      if (revision === null && fields.house_files) {
        house_files = JSON.parse(fields.house_files);
        const bad = listProblem(house_files);
        if (bad) return json({ message: bad }, 400);
      }
      try { built_by = JSON.parse(fields.built_by ?? 'null'); } catch { /* the publish goes on without it */ }
    }
    const at = new Date(Date.UTC(2026, 11, 24, 12, 0, clock++)).toISOString();
    const digest = (await hex(new TextEncoder().encode((await Promise.all([...files.keys()].sort().map((n) => hex(files.get(n)!)))).join('')))).slice(0, 8);
    const version = `${at.replace(/[-:]/g, '').slice(0, 15)}-${digest}`;
    studio.versions.set(version, { at, revision, files, ...(house_files ? { house_files } : {}), ...(built_by ? { built_by } : {}) });
    const pointer = activate(version, at);
    const all = (await studioVersions()).versions, keep = new Set([studio.active!.version, studio.active!.previous]);
    const pruned = all.filter((v, i) => i >= 3 && !keep.has(v.version)).map((v) => v.version);
    pruned.forEach((v) => studio.versions.delete(v));
    return json({ ...pointer, pruned, url: '/home_studio_house' });
  }
  function studioGet(path: string): Response {
    if (path === '/home_studio_card/vendor/house-viewer.js')
      return studio.viewer ? new Response(`var VIEWER_API = 1;\n// ...\nvar version = "${studio.viewer}";\n`) : new Response('not found', { status: 404 });
    const name = path.slice('/home_studio_house/'.length);
    const b = studio.active ? studio.versions.get(studio.active.version)?.files.get(name) : undefined;
    return b && name !== 'house.yaml' ? new Response(b as BodyInit) : new Response('not found', { status: 404 });
  }
  const todo = structuredClone(o.todo ?? {}), rest: FakeHa['rest'] = [];
  async function service(req: Request, path: string): Promise<Response> {
    const authorized = req.headers.get('authorization') === `Bearer ${token}`;
    const body: any = await req.json().catch(() => null);
    rest.push({ path, body, authorized });
    if (!authorized) return json({ message: '401: Unauthorized' }, 401);
    const list = todo[body?.entity_id];
    if (path !== '/api/services/todo/get_items?return_response' || !list) return json({ message: 'not found' }, 404);
    return json({ changed_states: [], service_response: { [body.entity_id]: { items: list.items.filter((i) => !body.status || body.status.includes(i.status)) } } });
  }
  const camera: FakeCamera = { asked: [], answer: 'picture' };
  async function still(req: Request, path: string): Promise<Response> {
    const authorized = req.headers.get('authorization') === `Bearer ${token}`;
    camera.asked.push({ path, authorized });
    if (!authorized) return json({ message: '401: Unauthorized' }, 401);
    const image = (b: BodyInit) => new Response(b, { headers: { 'content-type': 'image/png', 'cache-control': 'max-age=600', 'set-cookie': 'a=b' } });
    if (camera.answer === 'redirect') return new Response(null, { status: 302, headers: { location: '/api/camera_proxy/camera.elsewhere' } });
    if (camera.answer === 'text') return new Response('<script>1</script>', { headers: { 'content-type': 'text/html' } });
    if (camera.answer === 'liar') return image('<svg xmlns="http://www.w3.org/2000/svg"/>');
    if (camera.answer === 'large') return image(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); } }));
    if (camera.answer === 'gone') return new Response('camera is off', { status: 500 });
    if (camera.answer === 'slow') await new Promise((r) => req.signal.addEventListener('abort', r));
    return image(tinyPicture());
  }
  let denied = new Set(o.deny ?? []);
  const registry = [...(o.full ? FULL_REGISTRY : REGISTRY), ...(o.registry ?? [])].map((r) => ({ ...r }));
  const states: any[] = [...STATES, ...(o.live ? LIVE_STATES : []), ...(o.full ? FULL_STATES : []), ...(o.states ?? [])].map((x) => ({ ...x, attributes: { ...x.attributes }, last_changed: '2026-12-21T10:00:00+00:00', last_updated: '2026-12-21T10:00:00+00:00' }));
  const open = new Set<any>();
  let muted = false, mode: 'ok' | 'fail' | 'silent' = 'ok';
  const calls: { domain: string; service: string; data: any }[] = [];
  const subs = new Set<{ ws: any; id: number; type: string }>();
  let sockets = 0;
  const server = Bun.serve<{ authed: boolean }>({
    hostname: '127.0.0.1',
    port: 0,
    maxRequestBodySize: 400 * 1024 * 1024,
    fetch(req, srv) {
      const path = new URL(req.url).pathname;
      if (req.method === 'POST' && path.startsWith('/api/services/')) return service(req, path + new URL(req.url).search);
      if (req.method === 'GET' && path.startsWith('/api/camera_proxy/')) return still(req, path);
      if (path === '/api/websocket' && srv.upgrade(req, { data: { authed: false } })) return undefined;
      if (o.studio && req.method === 'POST' && path === '/api/home_studio/publish') return studioPublish(req);
      if (o.studio && !studio.older && path.startsWith('/api/home_studio/files/') && ['PUT', 'GET'].includes(req.method)) return studioFile(req, path.slice('/api/home_studio/files/'.length));
      if (o.studio && req.method === 'GET' && (path.startsWith('/home_studio_house/') || path.startsWith('/home_studio_card/'))) return studioGet(path);
      return new Response('not found', { status: 404 });
    },
    websocket: {
      open(ws) { sockets++; open.add(ws); ws.send(JSON.stringify({ type: 'auth_required', ha_version: '2026.12.0' })); },
      message(ws: any, raw) {
        const m = JSON.parse(String(raw));
        received.push(m);
        if (muted) return;
        if (m.type === 'auth') {
          if (m.access_token === token) { ws.data.authed = true; ws.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.12.0' })); }
          else { ws.send(JSON.stringify({ type: 'auth_invalid', message: 'Invalid access token or password' })); ws.close(); }
          return;
        }
        if (!ws.data.authed) { ws.close(); return; }
        const ok = (result: unknown) => ws.send(JSON.stringify({ id: m.id, type: 'result', success: true, result }));
        const unknown = () => ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'unknown_command', message: 'Unknown command.' } }));
        if (denied.has(m.type) || (m.type === 'subscribe_events' && denied.has(`subscribe_events:${m.event_type}`))) {
          return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'unauthorized', message: 'Unauthorized' } }));
        }
        const recorded = o.recorder?.answer(m);
        if (recorded) return ok(recorded.result);
        switch (m.type) {
          case 'ping': return void ws.send(JSON.stringify({ id: m.id, type: 'pong' }));
          case 'get_states': return ok([...states, ...Object.entries(todo).map(([id, l]) => st(id, String(l.items.length), { friendly_name: l.name }))]);
          case 'config/area_registry/list': return ok(o.full ? FULL_AREAS : AREAS);
          case 'config/device_registry/list': return ok(o.full ? FULL_DEVICES : DEVICES);
          case 'config/entity_registry/list': return ok(registry);
          case 'config/floor_registry/list': return o.full ? ok(FLOORS) : unknown();
          case 'config/label_registry/list': return o.full ? ok(LABELS) : unknown();
          case 'get_config': return o.full ? ok({ ...CONFIG, ...o.recorder?.config }) : unknown();
          case 'energy/get_prefs': return o.energy !== 'old' && (o.energy || (o.energy === undefined && o.full)) ? ok(o.energy ?? { energy_sources: [], device_consumption: [] }) : o.energy === null ? void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'not_found', message: 'No prefs' } })) : unknown();
          case 'get_services': return o.services ? ok(o.services) : o.full ? ok(SERVICES) : unknown();
          case 'history/history_during_period': {
            if (!o.full) return unknown();
            const out: Record<string, unknown[]> = {};
            for (const id of m.entity_ids ?? []) { const x = states.find((s) => s.entity_id === id); if (x) out[id] = [{ s: 'off', lu: Date.parse(m.start_time) / 1000 }, { s: x.state, lu: Date.parse(m.end_time) / 1000 - 1 }]; }
            return ok(out);
          }
          case 'recorder/list_statistic_ids': return o.full ? ok([{ statistic_id: 'sensor.kitchen_temperature', unit_of_measurement: '°C', has_mean: true }]) : unknown();
          case 'recorder/statistics_during_period': {
            if (!o.full) return unknown();
            const out: Record<string, unknown[]> = {};
            for (const id of m.statistic_ids ?? []) if (id === 'sensor.kitchen_temperature') out[id] = [{ start: Date.parse(m.start_time), mean: 21, min: 20, max: 22 }];
            return ok(out);
          }
          case 'call_service': {
            if (mode === 'silent') return;
            const data = m.service_data ?? {};
            const answer = o.answers?.[`${m.domain}.${m.service}`];
            if (answer) {
              const no = (message: string) => void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'service_validation_error', message } }));
              if (m.return_response !== true || mode === 'fail') return no('Validation error');
              calls.push({ domain: m.domain, service: m.service, data });
              try { return ok({ context: { id: 'ctx' }, response: answer(data) }); } catch (e) { return no((e as Error).message); }
            }
            const target = states.find((x) => x.entity_id === data.entity_id);
            if (['vacuum', 'lawn_mower'].includes(m.domain) && target && mode !== 'fail') {      // robots (#958), as components/vacuum/services.py has it
              calls.push({ domain: m.domain, service: m.service, data });
              const to = { start: 'cleaning', clean_area: 'cleaning', start_mowing: 'mowing', pause: 'paused', stop: 'idle', return_to_base: 'returning', dock: 'returning' }[m.service as string];
              if (to && target.state !== 'unavailable') setState(data.entity_id, to, target.attributes);
              return ok({ context: { id: 'ctx' } });
            }
            if (mode === 'fail' || !target || !['light', 'cover', 'switch', 'fan', 'media_player', 'input_boolean', 'scene'].includes(m.domain)) return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'service_error', message: 'cannot run it' } }));
            calls.push({ domain: m.domain, service: m.service, data });
            if (m.domain === 'cover') {                  // open and close run at once; stop leaves it where it is
              const at = m.service === 'open_cover' ? 100 : m.service === 'close_cover' ? 0 : Number(target.attributes.current_position ?? 50);
              setState(data.entity_id, at > 0 ? 'open' : 'closed', { ...target.attributes, current_position: at });
              return ok({ context: { id: 'ctx' } });
            }
            if (m.domain === 'scene') { setState(data.entity_id, new Date().toISOString(), target.attributes); return ok({ context: { id: 'ctx' } }); }
            const on = m.service === 'toggle' ? target.state !== 'on' : m.service === 'turn_on';
            const attributes = { ...target.attributes };
            if (on && data.brightness !== undefined) attributes.brightness = data.brightness;
            if (on && data.rgb_color) Object.assign(attributes, { rgb_color: data.rgb_color, color_mode: 'rgb' });
            if (on && data.color_temp_kelvin) Object.assign(attributes, { color_temp_kelvin: data.color_temp_kelvin, color_mode: 'color_temp' });
            if (on && data.effect) attributes.effect = data.effect;
            if (!on) delete attributes.brightness;
            setState(data.entity_id, on ? 'on' : 'off', attributes);
            return ok({ context: { id: 'ctx' } });
          }
          case 'home_studio/studio/versions': return o.studio ? void studioVersions().then(ok) : unknown();
          case 'home_studio/studio/draft':
            if (!o.studio) return unknown();
            if (studio.draft.text !== null) return ok({ text: studio.draft.text, revision: studio.draft.revision, saved_at: studio.savedAt ?? 'x', source: 'draft', ...who(), ...(studio.older ? {} : { files: studio.draftFiles ?? {} }) });
            { const y = studio.active && studio.versions.get(studio.active.version)?.files.get('house.yaml');
              return ok({ text: y ? new TextDecoder().decode(y) : null, revision: studio.draft.revision, saved_at: null, source: y ? 'published' : 'none', ...who(), ...(studio.older ? {} : { files: (y && studio.versions.get(studio.active!.version)?.house_files) || {} }) }); }
          case 'home_studio/studio/info': return o.studio && !studio.older ? ok({ features: ['files', 'built_by'], editor: studio.editor, limits: studio.limits, keep: 3 }) : unknown();
          case 'home_studio/studio/files/have': return o.studio && !studio.older ? ok({ missing: m.sha256.filter((x: string) => !studio.files.has(x)) }) : unknown();
          case 'home_studio/studio/save':
            if (!o.studio) return unknown();
            if (m.revision !== studio.draft.revision) return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'stale', message: 'The draft was saved elsewhere' } }));
            if (m.files !== undefined && !studio.older) {
              const bad = listProblem(m.files);
              if (bad) return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: bad, message: `The files: ${bad}` } }));
              studio.draftFiles = m.files;
            } else if (studio.draft.text === null && studio.active) studio.draftFiles = studio.versions.get(studio.active.version)?.house_files;   // the published house was opened
            studio.draft = { text: m.text, revision: studio.draft.revision + 1 };
            return ok({ revision: studio.draft.revision, saved_at: 'x' });
          case 'home_studio/studio/context': {
            if (!o.studio || studio.contextless) return unknown();
            const t = studio.context ?? (studio.active && studio.versions.get(studio.active.version)?.files.get('context.geojson'));
            const text = typeof t === 'string' ? t : t ? new TextDecoder().decode(t) : null;
            return void (text === null ? Promise.resolve(null) : hex(new TextEncoder().encode(text))).then((sha256) =>
              ok({ text, sha256, size: text ? new TextEncoder().encode(text).length : 0, saved_at: null, source: studio.context !== null ? 'draft' : text !== null ? 'published' : 'none' }));
          }
          case 'home_studio/studio/context/save': {
            if (!o.studio || studio.contextless) return unknown();
            const t = m.text as string | null;
            let good = t === null;
            try { const v = t === null ? null : JSON.parse(t); good ||= v?.type === 'FeatureCollection' && Array.isArray(v.features); } catch { /* not JSON */ }
            if (!good || (t && t.length > 2 * 1024 * 1024)) return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'invalid', message: 'context.geojson is not GeoJSON' } }));
            studio.context = t;
            return void (t === null ? Promise.resolve(null) : hex(new TextEncoder().encode(t))).then((sha256) => ok({ sha256, size: t ? t.length : 0, saved_at: 'x' }));
          }
          case 'home_studio/studio/activate':
            if (!o.studio) return unknown();
            if (!studio.versions.has(m.version)) return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'not_found', message: `no version '${m.version}'` } }));
            return ok(activate(m.version, new Date(Date.UTC(2026, 11, 24, 12, 0, clock++)).toISOString()));
          case 'home_studio/house/version': return o.studio ? ok({ version: studio.active?.version ?? null }) : unknown();
          case 'home_studio/house/subscribe': {
            if (!o.studio) return unknown();
            const sub = { ws, id: m.id };
            houseSubs.add(sub); ok(null); return houseEvent(sub);
          }
          case 'subscribe_events': subs.add({ ws, id: m.id, type: String(m.event_type ?? '*') }); return ok(null);
          default: ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'unknown_command', message: 'Unknown command.' } }));
        }
      },
      close(ws) { open.delete(ws); for (const s of subs) if (s.ws === ws) subs.delete(s); for (const s of houseSubs) if (s.ws === ws) houseSubs.delete(s); },
    },
  });
  /** replaces a state and tells the subscribers */
  function setState(entity_id: string, state: string, attributes: Record<string, unknown>) {
    const old = states.find((x) => x.entity_id === entity_id);
    Object.assign(old, { state, attributes, last_changed: new Date().toISOString(), last_updated: new Date().toISOString() });
    for (const s of subs) if (s.type === 'state_changed' || s.type === '*') s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: old } } }));
  }
  const fire = (event_type: string, data: unknown) => {
    for (const s of subs) if (s.type === event_type) s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type, data } }));
  };
  return {
    studio,
    calls,
    rest,
    camera,
    todo,
    controlMode(m) { mode = m; },
    state(id) { return states.find((x) => x.entity_id === id); },
    url: `http://127.0.0.1:${server.port}`,
    received,
    get sockets() { return sockets; },
    get subscriptions() { return subs.size; },
    get openSockets() { return open.size; },
    push(entity_id, state, attributes) {
      const old = states.find((s) => s.entity_id === entity_id);
      const next = { ...old, entity_id, state, attributes: { ...old?.attributes, ...attributes }, last_updated: new Date().toISOString() };
      if (old) Object.assign(old, next); else states.push(next);
      for (const s of subs) if (s.type === 'state_changed' || s.type === '*') s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: next } } }));
    },
    set(entity_id, state) { const old = states.find((s) => s.entity_id === entity_id); if (old) old.state = state; },
    remove(entity_id) {
      const i = states.findIndex((s) => s.entity_id === entity_id);
      if (i >= 0) states.splice(i, 1);
      for (const s of subs) if (s.type === 'state_changed' || s.type === '*') s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: null } } }));
    },
    rename(entity_id, name) {
      const r = registry.find((x) => x.entity_id === entity_id) as any;
      if (r) r.name = name;
      const x = states.find((s) => s.entity_id === entity_id);
      if (x) setState(entity_id, x.state, { ...x.attributes, friendly_name: name });     // HA also sends the new friendly_name
      fire('entity_registry_updated', { action: 'update', entity_id, changes: { name: null } });
    },
    reId(id, to) {
      const r = registry.find((x) => x.entity_id === id), x = states.find((s) => s.entity_id === id);
      if (r) r.entity_id = to;
      if (x) x.entity_id = to;
      const say = (entity_id: string, new_state: unknown) => fire('state_changed', { entity_id, new_state });
      say(id, null); if (x) say(to, x);
      fire('entity_registry_updated', { action: 'update', entity_id: to, old_entity_id: id, changes: { entity_id: id } });
    },
    unregister(id) {
      const k = registry.findIndex((x) => x.entity_id === id), i = states.findIndex((s) => s.entity_id === id);
      if (k >= 0) registry.splice(k, 1);
      if (i >= 0) states.splice(i, 1);
      fire('state_changed', { entity_id: id, new_state: null });
      fire('entity_registry_updated', { action: 'remove', entity_id: id });
    },
    since(id, state, at) { const x = states.find((s) => s.entity_id === id); if (!x) return; Object.assign(x, { state, last_changed: at, last_updated: at }); fire('state_changed', { entity_id: id, new_state: x }); },
    revoke(next) { token = next; for (const ws of [...open]) ws.close(); },
    deny(types) { denied = new Set(types); },
    mute(on = true) { muted = on; },
    dropClients() { for (const ws of [...open]) ws.close(); },
    stop() { server.stop(true); },
  };
}
