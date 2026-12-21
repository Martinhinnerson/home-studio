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
  stop(): void;
}

export function startFakeHa(token = FAKE_TOKEN, o: { live?: boolean } = {}): FakeHa {
  const received: any[] = [];
  const states: any[] = [...STATES, ...(o.live ? LIVE_STATES : [])].map((x) => ({ ...x, attributes: { ...x.attributes }, last_changed: '2026-12-21T10:00:00+00:00', last_updated: '2026-12-21T10:00:00+00:00' }));
  const open = new Set<any>();
  let muted = false, mode: 'ok' | 'fail' | 'silent' = 'ok';
  const calls: { domain: string; service: string; data: any }[] = [];
  const subs = new Set<{ ws: any; id: number }>();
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
        switch (m.type) {
          case 'ping': return void ws.send(JSON.stringify({ id: m.id, type: 'pong' }));
          case 'get_states': return ok(states);
          case 'config/area_registry/list': return ok(AREAS);
          case 'config/device_registry/list': return ok(DEVICES);
          case 'config/entity_registry/list': return ok(REGISTRY);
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
          case 'subscribe_events': subs.add({ ws, id: m.id }); return ok(null);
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
    for (const s of subs) s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: old } } }));
  }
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
      for (const s of subs) s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: next } } }));
    },
    set(entity_id, state) { const old = states.find((s) => s.entity_id === entity_id); if (old) old.state = state; },
    remove(entity_id) {
      const i = states.findIndex((s) => s.entity_id === entity_id);
      if (i >= 0) states.splice(i, 1);
      for (const s of subs) s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: null } } }));
    },
    mute(on = true) { muted = on; },
    dropClients() { for (const ws of [...open]) ws.close(); },
    stop() { server.stop(true); },
  };
}
