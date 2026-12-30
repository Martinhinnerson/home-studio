// L1 live floor plan: the pure part of the card (home-studio-liveplan-core.js) on the public small-villa example,
// and its mirror of the E3 capability catalogue (src/core/capabilities.ts), which must agree with the original.
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import * as E3 from '../src/core/capabilities.ts';
import { CONTROL_SERVICES } from '../src/ha/client.ts';
import { viewerFixture } from './fixtures/viewer/build.ts';

const tails = ['ha-home-studio', 'ha-house3d'].map((r) => `${r}/custom_components/home_studio/frontend`);
const dir = [process.env.HOME_STUDIO_FRONTEND, ...tails.map((t) => join(homedir(), 'Projects', t)), ...tails.map((t) => join(import.meta.dir, '../..', t))]
  .find((d) => d && existsSync(join(d, 'home-studio-liveplan-core.js')));
const NOW = Date.parse('2026-12-22T20:00:00Z');
const ago = (m: number) => new Date(NOW - m * 60e3).toISOString();
const st = (state: string, attributes: any = {}, mins = 30) => ({ state, attributes, last_changed: ago(mins), last_updated: ago(mins) });

(dir ? describe : describe.skip)('live plan core', async () => {
  const core: any = dir ? await import(join(dir, 'home-studio-liveplan-core.js')) : {};
  const rounds: any = dir ? await import(join(dir, 'home-studio-rounds-core.js')) : {};
  const fx = await viewerFixture('small-villa');
  // the public example, with the upstairs bedroom door bound to a contact sensor (as a fake hass would have it)
  const twin: any = JSON.parse(JSON.stringify(fx.twin));
  twin.elements.find((e: any) => e.id === 'door:bedroom-door').entity = 'binary_sensor.bedroom_door';
  const model = core.planModel ? core.planModel(twin) : null;
  const states = (): Record<string, any> => ({
    'binary_sensor.bedroom_door': st('on', { device_class: 'door', friendly_name: 'Bedroom door' }, 12),
    'binary_sensor.front_door': st('off', { device_class: 'door' }),
    'binary_sensor.terrace_door': st('off', { device_class: 'door' }),
    'binary_sensor.bathroom_door': st('unavailable', { device_class: 'door' }),
    'light.living_room_ceiling': st('on', { brightness: 128 }),
    'light.reading_lamp': st('off'),
    'sensor.living_room_temperature': st('21.4', { unit_of_measurement: '°C' }),
    'binary_sensor.bathroom_leak': st('off', { device_class: 'moisture' }),
  });

  test('floors bottom to top with rooms, walls, gaps and bounds', () => {
    expect(model.floors.map((f: any) => f.key)).toEqual(['ground', 'upper']);
    const up = model.floors[1];
    expect(up.rooms.map((r: any) => r.key).sort()).toEqual(['bathroom_up', 'bedroom', 'closet', 'kids', 'landing']);
    expect(up.walls.length).toBeGreaterThan(4);
    expect(up.gaps.filter((g: any) => g.kind === 'door').length).toBe(4);
    expect(up.bounds.map((v: number) => +v.toFixed(2))).toEqual([-0.15, -0.15, 10.15, 8.15]);
  });

  test('targets use the shared viewer ids and carry a Rounds-style locate', () => {
    const door = model.targets.find((t: any) => t.entity === 'binary_sensor.bedroom_door');
    expect(door.id).toBe('door:bedroom-door');
    expect(door.element).toBe('door:bedroom-door');
    expect(door.floor).toBe('upper');
    expect(door.at[0]).toBeCloseTo(4.2, 6);
    expect(door.at[1]).toBeCloseTo(4.6, 6);                       // the gap in upper.walls[4], 3.8..4.6
    expect(door.room).toBe('landing');
    expect(door.locate).toEqual({ room: 'landing', entity: 'binary_sensor.bedroom_door', element: 'door:bedroom-door', floor: 'upper' });
    const lamp = model.targets.find((t: any) => t.entity === 'light.living_room_ceiling');
    expect(lamp.id).toBe('ground:lamp:living-room-ceiling');
    expect(lamp.room).toBe('living');
    expect(model.targets.find((t: any) => t.entity === 'sensor.living_room_temperature').id).toBe('floor:ground:living');
    // the locate of a Rounds item is the same shape, minus element and floor
    const r = rounds.evaluate({ kind: 'leaving', items: [{ entity: 'binary_sensor.bedroom_door', room: 'landing' }] }, states(), { now: NOW });
    expect(Object.keys(r.groups[0].items[0].locate).every((k) => k in door.locate)).toBe(true);
  });

  test('one overlay: an open upstairs door is the one exception, counted on its floor', () => {
    const r = core.evaluatePlan(model, states(), 'openings', { now: NOW });
    expect(r.targets.every((t: any) => t.layers.includes('openings'))).toBe(true);
    const up = r.floors.find((f: any) => f.key === 'upper'), gr = r.floors.find((f: any) => f.key === 'ground');
    expect(up.exceptions).toBe(1);
    const door = r.targets.find((t: any) => t.id === 'door:bedroom-door');
    expect(door.vis).toMatchObject({ kind: 'contact', visual: 'open', tone: 'active' });
    expect(door.exception).toBe(true);
    expect(door.ageMin).toBe(12);
    // the unreadable bathroom door is an exception too, and never reads as closed
    const bath = r.targets.find((t: any) => t.entity === 'binary_sensor.bathroom_door');
    expect(bath.vis).toMatchObject({ visual: 'unknown', tone: 'unknown', freshness: 'unavailable' });
    expect(gr.exceptions).toBe(1);
    const lights = core.evaluatePlan(model, states(), 'lights', { now: NOW });
    expect(lights.targets.every((t: any) => t.entity.startsWith('light.'))).toBe(true);
    expect(lights.targets.find((t: any) => t.entity === 'light.living_room_ceiling').exception).toBe(true);
    expect(lights.targets.find((t: any) => t.entity === 'light.reading_lamp').exception).toBe(false);
    expect(lights.targets.find((t: any) => t.entity === 'light.hallway').vis.missing).toBe(true);   // no state: missing, not off
  });

  test('live changes, missing entities and a dropped connection', () => {
    const s = states();
    s['binary_sensor.bedroom_door'] = st('off', { device_class: 'door' }, 0);
    expect(core.evaluatePlan(model, s, 'openings', { now: NOW }).floors.find((f: any) => f.key === 'upper').exceptions).toBe(0);
    delete s['binary_sensor.front_door'];
    const front = core.evaluatePlan(model, s, 'openings', { now: NOW }).targets.find((t: any) => t.entity === 'binary_sensor.front_door');
    expect(front.vis).toMatchObject({ tone: 'unknown', missing: true, text: 'missing' });
    const off = core.evaluatePlan(model, states(), 'openings', { now: NOW, connection: 'disconnected' });
    expect(off.targets.find((t: any) => t.id === 'door:bedroom-door').vis.freshness).toBe('stale');
    const alerts = core.evaluatePlan(model, states(), 'alerts', { now: NOW, connection: 'disconnected' });
    expect(alerts.targets.every((t: any) => t.exception || t.layers.includes('alerts'))).toBe(true);
  });

  test('climate fills rooms from their temperature', () => {
    const r = core.evaluatePlan(model, states(), 'climate', { now: NOW });
    expect(r.fills.living).toMatchObject({ value: 21.4, text: '21.4 °C' });
    expect(r.fills.living.color).toMatch(/^rgb\(/);
    expect(r.fills.kitchen).toMatchObject({ value: null, text: 'missing' });
  });

  test('looking only unless the preset opts in; then only allowed actions, only when live', () => {
    const lamp = (o: any) => core.evaluatePlan(model, states(), 'lights', { now: NOW, ...o }).targets.find((t: any) => t.entity === 'light.living_room_ceiling');
    expect(lamp({}).control).toBeNull();
    expect(lamp({ control: true, connection: 'live' }).control).toEqual({ domain: 'light', service: 'toggle', data: { entity_id: 'light.living_room_ceiling' }, enabled: true, why: '' });
    expect(lamp({ control: true, connection: 'disconnected' }).control.enabled).toBe(false);
    const door = core.evaluatePlan(model, states(), 'openings', { now: NOW, control: true, connection: 'live' }).targets.find((t: any) => t.id === 'door:bedroom-door');
    expect(door.control).toBeNull();                         // a contact has no allowed action
  });

  test('arrow keys move to the nearest target in that direction', () => {
    const ts = [{ id: 'a', at: [0, 0] }, { id: 'b', at: [3, 0.2] }, { id: 'c', at: [1, 2] }, { id: 'd', at: [-2, 0] }];
    expect(core.nextTarget(ts, 'a', 'ArrowRight')).toBe('b');
    expect(core.nextTarget(ts, 'a', 'ArrowUp')).toBe('c');
    expect(core.nextTarget(ts, 'a', 'ArrowLeft')).toBe('d');
    expect(core.nextTarget(ts, 'a', 'ArrowDown')).toBe('a');
    expect(core.nextTarget(ts, 'zz', 'ArrowDown')).toBe('a');
  });

  test('the preset shares the Rounds preset shape and adds its own fields', () => {
    const { preset, errors } = core.normalizePlanPreset({ layer: 'openings', floor: 'upper', pinned: ['lock.front', 'nope'], control: 'yes' });
    expect(preset).toEqual({ version: 1, id: 'live-plan', name: 'Live plan', representation: 'plan', layer: 'openings', floor: 'upper', rooms: [],
                             pinned: ['lock.front'], labels: 'exceptions', control: false });
    expect(errors.length).toBe(2);
    expect(core.normalizePlanPreset({ layer: 'bogus' }).preset.layer).toBe('lights');
    const rp = rounds.normalizePreset({ kind: 'leaving' }).preset;
    for (const k of core.LIVEPLAN_PRESET_FIELDS.shared) { expect(k in rp).toBe(true); expect(k in preset).toBe(true); expect(typeof rp[k]).toBe(typeof preset[k]); }
    expect(rounds.ROUNDS_PRESET_FIELDS.version).toBe(core.LIVEPLAN_PRESET_FIELDS.version);
  });

  // every colour mode a lamp may have (light-colour.ts); a card from before #983 reads the first two only
  const LAMPS: any[] = !core.lightColour ? [] : [{ color_mode: 'hs', hs_color: [210, 80] }, { color_mode: 'xy', xy_color: [0.3, 0.4] }, { color_mode: 'white', rgb_color: [255, 0, 0] },
    { color_mode: 'color_temp', color_temp_kelvin: 4000, rgb_color: [255, 0, 0] }, { color_mode: 'rgbw', rgbw_color: [255, 0, 0, 128] }, { color_mode: 'rgbw', rgbw_color: [0, 0, 0, 128] },
    { color_mode: 'rgbww', rgbww_color: [0, 0, 0, 200, 50], min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500 }, { color_mode: 'rgbww', rgbww_color: [200, 10, 0, 20, 50] }, { color_mode: 'rgb', rgb_color: [1, 2, 3], effect: 'candle' }];

  // ---- the E3 mirror must say what src/core/capabilities.ts says ----
  test('E3 parity: kinds, normalised states and allowed actions', () => {
    // #479 registered the cover services here; the card's mirror (its own repo) may not have them yet. A mirror
    // without them offers fewer actions, never more; once it has them they must be the same.
    const registry = JSON.parse(JSON.stringify(CONTROL_SERVICES));
    const behind = !core.CONTROL_SERVICES.cover;
    if (behind) delete registry.cover;
    // #836 registered on/off for these; only exactly these may be missing from a mirror that is behind
    const onOff = { toggle: [], turn_on: [], turn_off: [] };
    for (const d of ['switch', 'fan', 'media_player', 'input_boolean']) if (!core.CONTROL_SERVICES[d]) {
      expect(registry[d]).toEqual(onOff);
      delete registry[d];
    }
    // #965 registered a lamp's colour, warmth and effect, and scenes: a mirror without them offers less, never more
    if (!core.CONTROL_SERVICES.scene) {
      expect(registry.scene).toEqual({ turn_on: [] });
      delete registry.scene;
    }
    if (core.CONTROL_SERVICES.light.turn_on.length === 1) registry.light.turn_on = ['brightness'];
    expect(core.CONTROL_SERVICES).toEqual(registry);
    // #961, #970 and #958 added these; only exactly these may be missing from a mirror that is behind
    const kinds = E3.DEVICE_KINDS.filter((k) => core.CAPABILITIES[k] || !['battery', 'charger', 'solar', 'lock', 'leak', 'presence', 'air', 'vacuum', 'mower'].includes(k));
    expect(Object.keys(core.CAPABILITIES).sort()).toEqual([...kinds].sort());
    for (const k of kinds) {
      const a = core.CAPABILITIES[k], b = E3.CAPABILITIES[k];
      expect([a.domains, a.deviceClasses, a.visuals, a.unknownLevel, a.wantedActions]).toEqual([b.domains, b.deviceClasses, b.visuals, b.unknownLevel, b.wantedActions] as any);
      expect(core.allowedActions(k)).toEqual(E3.allowedActions(k, registry));
    }
    const ids: [string, any][] = [['light.a', {}], ['binary_sensor.d', { device_class: 'door' }], ['binary_sensor.m', { device_class: 'motion' }],
      ['binary_sensor.w', { device_class: 'window' }], ['cover.c', { device_class: 'garage' }], ['climate.h', {}], ['sensor.t', {}], ['switch.s', {}]];
    for (const [e, at] of ids) { const k = E3.kindOf(e, at); expect(core.kindOf(e, at)).toBe(k && kinds.includes(k) ? k : null); }
    const raws: Record<string, any[]> = {
      light: [...LAMPS.map((a) => st('on', a)), st('on', { brightness: 10 }), st('on', { rgb_color: [255, 0, 0] }), st('on', { color_temp_kelvin: 2700 }), st('off'), st('unavailable'), st('unknown'), st(''), null],
      contact: [st('on'), st('off'), st('unavailable'), null],
      cover: [st('open', { current_position: 40 }), st('opening'), st('closed'), st('open'), st('stopped'), st('open', { current_position: 0 })],
      climate: [st('heat', { hvac_action: 'heating', current_temperature: 20.5 }), st('cool', { hvac_action: 'cooling' }), st('off'), st('heat', { hvac_action: 'idle' })],
    };
    const opts = [{}, { connectionStale: true }, { staleAfterMs: 10 * 60e3, now: NOW }];
    for (const [k, list] of Object.entries(raws)) for (const r of list) for (const o of opts) {
      // a card from before #983 does not have a light's kelvin and effect (#964)
      const known = ({ kelvin: _k, effect: _e, ...v }: any) => (core.lightColour ? { ...v, kelvin: _k, effect: _e } : v);
      expect(known(core.normalise(k, r, o))).toEqual(known(E3.normalise(k as any, r, o)));
    }
    // the adapter keeps E3's answer for catalogue kinds
    const v = core.stateVisual('light.a', st('on', { brightness: 255 }), {});
    expect({ kind: v.kind, visual: v.visual, level: v.level, freshness: v.freshness }).toEqual(E3.normalise('light', st('on', { brightness: 255 })) as any);
  });
});
