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

export interface FakeHa { url: string; received: any[]; sockets: number; push(entity_id: string, state: string): void; stop(): void }

export function startFakeHa(token = FAKE_TOKEN): FakeHa {
  const received: any[] = [];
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
      open(ws) { sockets++; ws.send(JSON.stringify({ type: 'auth_required', ha_version: '2026.12.0' })); },
      message(ws: any, raw) {
        const m = JSON.parse(String(raw));
        received.push(m);
        if (m.type === 'auth') {
          if (m.access_token === token) { ws.data.authed = true; ws.send(JSON.stringify({ type: 'auth_ok', ha_version: '2026.12.0' })); }
          else { ws.send(JSON.stringify({ type: 'auth_invalid', message: 'Invalid access token or password' })); ws.close(); }
          return;
        }
        if (!ws.data.authed) { ws.close(); return; }
        const ok = (result: unknown) => ws.send(JSON.stringify({ id: m.id, type: 'result', success: true, result }));
        switch (m.type) {
          case 'get_states': return ok(STATES);
          case 'config/area_registry/list': return ok(AREAS);
          case 'config/device_registry/list': return ok(DEVICES);
          case 'config/entity_registry/list': return ok(REGISTRY);
          case 'subscribe_events': subs.add({ ws, id: m.id }); return ok(null);
          default: ws.send(JSON.stringify({ id: m.id, type: 'result', success: false, error: { code: 'unknown_command', message: 'Unknown command.' } }));
        }
      },
      close(ws) { for (const s of subs) if (s.ws === ws) subs.delete(s); },
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    received,
    get sockets() { return sockets; },
    push(entity_id, state) {
      const old = STATES.find((s) => s.entity_id === entity_id);
      for (const s of subs) s.ws.send(JSON.stringify({ id: s.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, new_state: { ...old, state } } } }));
    },
    stop() { server.stop(true); },
  };
}
