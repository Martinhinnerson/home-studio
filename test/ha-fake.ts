// A fake Home Assistant for tests: the WebSocket auth handshake, get_states, the area, device and entity
// registries and state_changed subscriptions. It records every message it receives, so tests can prove
// the client only reads. Made-up entities only.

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
  /** accepts only `token` from now on and closes every socket (an expired or revoked token) */
  revoke(token: string): void;
  /** answers these message types (or `subscribe_events:<event_type>`) with an 'unauthorized' error from now on */
  deny(types: string[]): void;
  stop(): void;
}

export function startFakeHa(token = FAKE_TOKEN, o: { live?: boolean; full?: boolean; deny?: string[] } = {}): FakeHa {
  const received: any[] = [];
  let denied = new Set(o.deny ?? []);
  const registry = (o.full ? FULL_REGISTRY : REGISTRY).map((r) => ({ ...r }));
  const states: any[] = [...STATES, ...(o.live ? LIVE_STATES : []), ...(o.full ? FULL_STATES : [])].map((x) => ({ ...x, attributes: { ...x.attributes }, last_changed: '2026-12-21T10:00:00+00:00', last_updated: '2026-12-21T10:00:00+00:00' }));
  const open = new Set<any>();
  let muted = false, mode: 'ok' | 'fail' | 'silent' = 'ok';
  const calls: { domain: string; service: string; data: any }[] = [];
  const subs = new Set<{ ws: any; id: number; type: string }>();
  let sockets = 0;
  const server = Bun.serve<{ authed: boolean }>({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req, srv) {
      if (new URL(req.url).pathname === '/api/websocket' && srv.upgrade(req, { data: { authed: false } })) return undefined;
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
        switch (m.type) {
          case 'ping': return void ws.send(JSON.stringify({ id: m.id, type: 'pong' }));
          case 'get_states': return ok(states);
          case 'config/area_registry/list': return ok(o.full ? FULL_AREAS : AREAS);
          case 'config/device_registry/list': return ok(o.full ? FULL_DEVICES : DEVICES);
          case 'config/entity_registry/list': return ok(registry);
          case 'config/floor_registry/list': return o.full ? ok(FLOORS) : unknown();
          case 'config/label_registry/list': return o.full ? ok(LABELS) : unknown();
          case 'get_config': return o.full ? ok(CONFIG) : unknown();
          case 'get_services': return o.full ? ok(SERVICES) : unknown();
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
            const target = states.find((x) => x.entity_id === data.entity_id);
            if (mode === 'fail' || !target || m.domain !== 'light') return void ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'service_error', message: 'cannot run it' } }));
            calls.push({ domain: m.domain, service: m.service, data });
            const on = m.service === 'toggle' ? target.state !== 'on' : m.service === 'turn_on';
            const attributes = { ...target.attributes };
            if (on && data.brightness !== undefined) attributes.brightness = data.brightness;
            if (!on) delete attributes.brightness;
            setState(data.entity_id, on ? 'on' : 'off', attributes);
            return ok({ context: { id: 'ctx' } });
          }
          case 'subscribe_events': subs.add({ ws, id: m.id, type: String(m.event_type ?? '*') }); return ok(null);
          default: ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'unknown_command', message: 'Unknown command.' } }));
        }
      },
      close(ws) { open.delete(ws); for (const s of subs) if (s.ws === ws) subs.delete(s); },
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
    calls,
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
    revoke(next) { token = next; for (const ws of [...open]) ws.close(); },
    deny(types) { denied = new Set(types); },
    mute(on = true) { muted = on; },
    dropClients() { for (const ws of [...open]) ws.close(); },
    stop() { server.stop(true); },
  };
}
