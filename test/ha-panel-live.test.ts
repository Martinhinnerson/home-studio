// Render · Live through Home Assistant's panel (#658): the panel's watch (diff and throttle, src/ha/panel-live.ts) and
// the editor's state source and control over it (src/app/ha-panel-live.ts), joined by an in-process stand-in panel.
import { describe, expect, test } from 'bun:test';
import { createStateWatch, diffStates, historyFrom, serviceAllowed, snapshotOf, watchScope, type HassState, type HassStates, type Timers } from '../src/ha/panel-live.ts';
import { createPanelActions, createPanelLive } from '../src/app/ha-panel-live.ts';
import { HostError } from '../src/ha/panel-channel.ts';
import type { StateEvent } from '../src/viewer/contract.ts';

const st = (entity_id: string, state: string, at = '2026-12-25T10:00:00.000Z', attributes: Record<string, unknown> = {}): HassState =>
  ({ entity_id, state, attributes, last_changed: at, last_updated: at });

/** Timers the test moves by hand. */
function clock(): Timers & { advance(ms: number): void; pending(): number } {
  let now = 1000;
  const due: { at: number; f: () => void; id: number }[] = [];
  let n = 0;
  return {
    now: () => now,
    set(f, ms) { const id = ++n; due.push({ at: now + ms, f, id }); return id; },
    clear(h) { const i = due.findIndex((d) => d.id === h); if (i >= 0) due.splice(i, 1); },
    advance(ms) {
      now += ms;
      for (;;) {
        due.sort((a, b) => a.at - b.at);
        if (!due.length || due[0]!.at > now) break;
        due.shift()!.f();
      }
    },
    pending: () => due.length,
  };
}

describe('the panel watch', () => {
  test('scope: exact ids and the dashboard domains only', () => {
    const s = watchScope(['light.a', 'sun.sun', 'weather.*']);
    expect([...s.exact]).toEqual(['light.a', 'sun.sun']);
    expect([...s.domains]).toEqual(['weather']);
    expect(() => watchScope(['light.*'])).toThrow(/not an entity id/);
    expect(() => watchScope(['nope'])).toThrow();
    expect(() => watchScope('light.a')).toThrow();
  });

  test('snapshot: the watched states, sorted, and what Home Assistant lacks', () => {
    const states: HassStates = { 'light.b': st('light.b', 'on'), 'light.a': st('light.a', 'off'), 'weather.home': st('weather.home', 'sunny'), 'switch.x': st('switch.x', 'on') };
    const snap = snapshotOf(watchScope(['light.a', 'light.b', 'light.gone', 'weather.*']), states);
    expect(snap.entities.map((s) => s.entity_id)).toEqual(['light.a', 'light.b', 'weather.home']);
    expect(snap.missing).toEqual(['light.gone']);
  });

  test('diff: a replaced state object is a change, the same one or a copy is not, outside the scope nothing', () => {
    const scope = watchScope(['light.a', 'light.b', 'light.c']);
    const a = st('light.a', 'on'), b = st('light.b', 'on'), c = st('light.c', 'on');
    const before: HassStates = { 'light.a': a, 'light.b': b, 'light.c': c, 'switch.x': st('switch.x', 'on') };
    const after: HassStates = { 'light.a': a, 'light.b': { ...b }, 'switch.x': st('switch.x', 'off', '2026-12-25T11:00:00.000Z'), 'light.new': st('light.new', 'on') };
    expect(diffStates(scope, before, after)).toEqual({ changed: [], removed: ['light.c'] });
    after['light.a'] = st('light.a', 'off', '2026-12-25T10:01:00.000Z');
    expect(diffStates(scope, before, after)).toEqual({ changed: ['light.a'], removed: ['light.c'] });
  });

  test('throttle: changes in a burst go together, each entity at its latest; the next waits its turn', () => {
    const time = clock(), sent: any[] = [];
    const w = createStateWatch({ watch: 'w1', entities: ['light.a', 'light.b'], post: (m) => sent.push(m), throttleMs: 250, timers: time });
    let states: HassStates = { 'light.a': st('light.a', 'off'), 'light.b': st('light.b', 'off') };
    expect(w.start(states).entities.length).toBe(2);
    states = { ...states, 'light.a': st('light.a', 'on', 'T1') };
    w.update(states);
    states = { ...states, 'light.a': st('light.a', 'off', 'T2'), 'light.b': st('light.b', 'on', 'T2') };
    w.update(states);
    states = { ...states, 'switch.x': st('switch.x', 'on') };           // not watched
    w.update(states);
    expect(sent).toEqual([]);
    time.advance(0);
    expect(sent).toHaveLength(1);
    expect(sent[0].watch).toBe('w1');
    expect(sent[0].changed.map((s: HassState) => `${s.entity_id}=${s.state}`)).toEqual(['light.a=off', 'light.b=on']);
    // the next change within the throttle waits for it
    w.update(states = { ...states, 'light.a': st('light.a', 'on', 'T3') });
    time.advance(100);
    expect(sent).toHaveLength(1);
    time.advance(150);
    expect(sent).toHaveLength(2);
    expect(sent[1].changed.map((s: HassState) => s.state)).toEqual(['on']);
    // a removal
    const { 'light.b': _gone, ...rest } = states;
    w.update(states = rest);
    time.advance(300);
    expect(sent[2]).toEqual({ hs: 'states', watch: 'w1', changed: [], removed: ['light.b'] });
    // stopped: nothing more, no timer left
    w.update({ ...states, 'light.a': st('light.a', 'off', 'T4') });
    w.stop();
    time.advance(1000);
    expect(sent).toHaveLength(3);
    expect(time.pending()).toBe(0);
  });

  test('a lost socket says so once and sends nothing; back, everything again', () => {
    const time = clock(), sent: any[] = [];
    const w = createStateWatch({ watch: 'w', entities: ['light.a'], post: (m) => sent.push(m), throttleMs: 0, timers: time });
    w.start({ 'light.a': st('light.a', 'on') });
    w.update({ 'light.a': st('light.a', 'off', 'T1') }, false);
    w.update({ 'light.a': st('light.a', 'on', 'T2') }, false);
    time.advance(10);
    expect(sent).toEqual([{ hs: 'states', watch: 'w', status: 'disconnected' }]);
    w.update({ 'light.a': st('light.a', 'off', 'T3') }, true);
    expect(sent[1].status).toBe('resynced');
    expect(sent[1].snapshot.entities.map((s: HassState) => s.state)).toEqual(['off']);
  });

  test('services: only the registered ones, on a watched entity of their domain', () => {
    const scope = watchScope(['light.a', 'cover.blind']);
    expect(serviceAllowed(scope, 'light', 'toggle', { entity_id: 'light.a' })).toBeNull();
    expect(serviceAllowed(scope, 'light', 'turn_on', { entity_id: 'light.a', brightness: 128 })).toBeNull();
    expect(serviceAllowed(scope, 'cover', 'open_cover', { entity_id: 'cover.blind' })).toBeNull();
    expect(serviceAllowed(scope, 'light', 'toggle', { entity_id: 'light.other' })).toMatch(/not shown live/);
    expect(serviceAllowed(scope, 'light', 'turn_on', { entity_id: 'light.a', brightness: 300 })).toMatch(/brightness/);
    expect(serviceAllowed(scope, 'light', 'toggle', { entity_id: 'light.a', color: 'red' })).toMatch(/takes no color/);
    expect(serviceAllowed(scope, 'lock', 'unlock', { entity_id: 'lock.front' })).toMatch(/not a service/);
    expect(serviceAllowed(scope, 'light', 'toggle', { entity_id: 'cover.blind' })).toMatch(/needs one light/);
    expect(serviceAllowed(null, 'light', 'toggle', { entity_id: 'light.a' })).toMatch(/not shown live/);
  });

  test('a colour must be the lamp\'s own, a scene must exist (#965)', () => {
    const scope = watchScope(['light.a']), lamp = (a: Record<string, unknown>): HassStates => ({ 'light.a': st('light.a', 'on', 'T0', a), 'scene.x': st('scene.x', 'T0') });
    const rgb = { entity_id: 'light.a', rgb_color: [1, 2, 3] };
    expect(serviceAllowed(scope, 'light', 'turn_on', rgb, lamp({ supported_color_modes: ['rgb'] }))).toBeNull();
    expect(serviceAllowed(scope, 'light', 'turn_on', rgb, lamp({ supported_color_modes: ['brightness'] }))).toMatch(/no colours/);
    expect(serviceAllowed(scope, 'light', 'turn_on', rgb)).toMatch(/no state/);
    expect(serviceAllowed(scope, 'light', 'toggle', rgb, lamp({ supported_color_modes: ['rgb'] }))).toMatch(/takes no rgb_color/);
    expect(serviceAllowed(scope, 'scene', 'turn_on', { entity_id: 'scene.x' }, lamp({}))).toBeNull();
    for (const id of ['scene.y', 'scene.x, scene.y']) expect(serviceAllowed(scope, 'scene', 'turn_on', { entity_id: id }, lamp({}))).toMatch(/no such scene/);
    expect(serviceAllowed(scope, 'scene', 'turn_on', { entity_id: 'scene.x', transition: 2 }, lamp({}))).toMatch(/takes no transition/);
  });

  test('history: the compressed answer as {entity: [{state, at}]}', () => {
    expect(historyFrom({ 'light.a': [{ s: 'on', lu: 1766656800 }] }, ['light.a', 'light.b']))
      .toEqual({ 'light.a': [{ state: 'on', at: '2025-12-25T10:00:00.000Z' }], 'light.b': [] });
  });
});

/** The panel as home-studio-panel.js answers, in-process: hass.states, a watch, callService. */
function standIn(o: { admin?: boolean; more?: HassStates; registry?: any[] } = {}) {
  let states: HassStates = {
    'light.lamp': st('light.lamp', 'on', 'T0', { friendly_name: 'Lamp', brightness: 255, secret: 'x' }),
    'sun.sun': st('sun.sun', 'above_horizon'), 'weather.home': st('weather.home', 'cloudy'),
    'cover.garage': st('cover.garage', 'closed', 'T0', { device_class: 'garage' }), ...o.more,
  };
  let watch: ReturnType<typeof createStateWatch> | null = null;
  const pushes = new Set<(m: any) => void>(), calls: string[] = [], ops: string[] = [];
  const request = async (op: string, body: any = {}): Promise<any> => {
    ops.push(op);
    if (op === 'watch') {
      watch?.stop();
      watch = createStateWatch({ watch: body.watch, entities: body.entities, post: (m) => { for (const cb of pushes) cb(m); }, throttleMs: 0 });
      return watch.start(states);
    }
    if (op === 'unwatch') { if (watch?.watch === body.watch) { watch!.stop(); watch = null; } return null; }
    if (op === 'user') return { name: 'Owner', is_admin: o.admin ?? true };
    if (op === 'service') {
      if (!(o.admin ?? true)) throw new HostError('not_admin', 'only administrators');
      const why = serviceAllowed(watch?.scope ?? null, body.domain, body.service, body.data, states);
      if (why) throw new HostError('refused', why);
      calls.push(`${body.domain}.${body.service} ${JSON.stringify(body.data)}`);
      return null;
    }
    if (op === 'ws') return body.msg.type === 'get_states' ? Object.values(states) : body.msg.type === 'config/entity_registry/list' ? o.registry ?? [] : [];
    throw new HostError('unknown', `unknown request ${op}`);
  };
  return {
    request: request as any, onPush: (cb: (m: any) => void) => { pushes.add(cb); return () => { pushes.delete(cb); }; },
    calls, ops, get watching() { return watch?.watch ?? null; },
    set(id: string, state: string, at: string, attributes: Record<string, unknown> = {}) { states = { ...states, [id]: st(id, state, at, attributes) }; watch?.update(states); },
  };
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const HOUSE = { house: 'Test', floors: [{ id: 'g', lamps: [{ entity: 'light.lamp', at: [1, 1] }], devices: [{ entity: 'cover.garage', kind: 'blind' }] }] };

describe('Live through the panel', () => {
  test('a snapshot, then the changes; attributes trimmed as on the dev server; close stops the watch', async () => {
    const p = standIn();
    const live = createPanelLive({ request: p.request, onPush: p.onPush });
    const events: StateEvent[] = [];
    live.subscribe((e) => events.push(e));
    live.setScope('house', ['light.lamp']);
    expect(live.connection).toBe('connecting');
    await tick();
    expect(live.status).toBe('live');
    expect(Object.keys(live.snapshot()).sort()).toEqual(['light.lamp', 'sun.sun', 'weather.home']);
    expect(live.snapshot()['light.lamp']!.attributes).toEqual({ friendly_name: 'Lamp', brightness: 255 });
    p.set('light.lamp', 'off', 'T1');
    await tick();
    expect(live.snapshot()['light.lamp']!.state).toBe('off');
    expect(events.at(-1)!.changed['light.lamp']!.state).toBe('off');
    live.close();
    await tick();
    expect(p.watching).toBeNull();
  });

  test('a new scope replaces the watch; pushes of the old one are ignored', async () => {
    const p = standIn();
    const live = createPanelLive({ request: p.request, onPush: p.onPush });
    live.setScope('house', ['light.lamp']);
    await tick();
    const first = p.watching;
    live.setScope('house', []);
    await tick();
    expect(p.watching).not.toBe(first);
    expect(live.snapshot()['light.lamp']).toBeUndefined();
    live.close();
  });

  test('a panel that cannot watch: disconnected, said why, no retry loop', async () => {
    const ops: string[] = [];
    const live = createPanelLive({ request: (async (op: string) => { ops.push(op); throw new HostError('unknown', 'unknown request'); }) as any, onPush: () => () => {}, retryMs: 1 });
    live.setScope('house', []);
    await tick(20);
    expect(live.connection).toBe('disconnected');
    expect(live.reason).toBe('old-panel');
    expect(ops.filter((o) => o === 'watch')).toHaveLength(1);
    live.close();
  });

  test('control: off until enabled with the address; then a registered service through the panel', async () => {
    const p = standIn();
    const live = createPanelLive({ request: p.request, onPush: p.onPush });
    live.setScope('house', ['light.lamp', 'cover.garage']);
    await tick();
    const actions = createPanelActions({ request: p.request, states: live, raw: () => HOUSE, instance: 'http://ha.local:8123' });
    const toggle = { domain: 'light', service: 'toggle', data: { entity_id: 'light.lamp' } };
    expect(await actions.perform(toggle)).toBe('denied');
    expect(p.calls).toEqual([]);
    expect((await actions.info('house')).available).toBe(true);
    expect((await actions.enable('house', 'http://other:8123')).ok).toBe(false);
    const ok = await actions.enable('house', 'http://ha.local:8123/');
    expect(ok.ok).toBe(true);
    expect(actions.allowed.map((a) => `${a.domain}.${a.service}`)).toContain('light.toggle');
    expect(await actions.perform(toggle)).toBe('done');
    expect(p.calls).toEqual(['light.toggle {"entity_id":"light.lamp"}']);
    expect(await actions.perform({ domain: 'light', service: 'toggle', data: { entity_id: 'light.elsewhere' } })).toBe('denied');
    await actions.disable();
    expect(await actions.perform(toggle)).toBe('denied');
    expect(p.calls).toHaveLength(1);
    live.close();
  });

  test('not an administrator: observe only', async () => {
    const p = standIn({ admin: false });
    const live = createPanelLive({ request: p.request, onPush: p.onPush });
    live.setScope('house', ['light.lamp']);
    await tick();
    const actions = createPanelActions({ request: p.request, states: live, raw: () => HOUSE, instance: 'http://ha.local:8123' });
    const info = await actions.info('house');
    expect(info.available).toBe(false);
    expect(info.why).toMatch(/administrators/);
    expect((await actions.enable('house', 'http://ha.local:8123')).ok).toBe(false);
    expect(p.ops).not.toContain('service');
    live.close();
  });
});

test('colour and scenes through the panel (#965): the same checks, the scenes read when one is run', async () => {
  const p = standIn({
    more: { 'light.lamp': st('light.lamp', 'on', 'T0', { supported_color_modes: ['hs'] }), 'scene.here': st('scene.here', 'T0', 'T0', { friendly_name: 'Here' }), 'scene.there': st('scene.there', 'T0') },
    registry: [{ entity_id: 'scene.here', area_id: 'kitchen' }, { entity_id: 'scene.there', area_id: 'attic' }],
  });
  const raw = { ...HOUSE, floors: [{ ...HOUSE.floors[0], rooms: [{ key: 'k', name: 'K', area: 'kitchen' }] }] };
  const states = createPanelLive({ request: p.request, onPush: p.onPush });
  states.setScope('h', ['light.lamp']);
  await tick(20);
  const a = createPanelActions({ request: p.request, states, raw: () => raw, instance: 'http://ha.example' });
  const scene = (id: string) => a.perform({ domain: 'scene', service: 'turn_on', data: { entity_id: id } });
  expect(await scene('scene.here')).toBe('denied');
  expect((await a.enable('h', 'http://ha.example')).ok).toBe(true);
  expect(await scene('scene.here')).toBe('done');
  expect(await scene('scene.there')).toBe('denied');
  expect(await a.perform({ domain: 'light', service: 'turn_on', data: { entity_id: 'light.lamp', rgb_color: [255, 0, 64] } })).toBe('done');
  expect(await a.perform({ domain: 'light', service: 'turn_on', data: { entity_id: 'light.lamp', color_temp_kelvin: 3000 } })).toBe('denied');
  expect(p.calls).toEqual(['scene.turn_on {"entity_id":"scene.here"}', 'light.turn_on {"entity_id":"light.lamp","rgb_color":[255,0,64]}']);
  states.close();
});
