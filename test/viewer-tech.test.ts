// What a house's technical things show of their states (#961, #971; src/viewer/tech.ts), on made-up states.
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { energyState, normalise, watts } from '../src/core/capabilities.ts';
import { animateTech, applyTech, screenFace, sensorLine, setupTech, techState, timeLeft, type States } from '../src/viewer/tech.ts';

const s = (state: string | number, attributes: Record<string, unknown> = {}) => ({ state: String(state), attributes });

describe('battery, charger and solar', () => {
  test('a battery at 64 % giving 1200 W', () => {
    const soc = s(64, { unit_of_measurement: '%' }), power = s(-1.2, { unit_of_measurement: 'kW' });
    expect(watts(power)).toBe(-1200);
    expect(energyState('battery', { soc, power })).toMatchObject({ visual: 'discharging', level: 0.64, freshness: 'ok' });
    expect(normalise('battery', s(64, { power: 900 }))).toMatchObject({ visual: 'charging', level: 0.64 });
    expect(energyState('battery', { soc, power: s(5) }).visual).toBe('idle');
    expect(energyState('battery', { soc: s('unavailable'), power })).toMatchObject({ visual: 'unknown', level: 0, freshness: 'unavailable' });
    expect(energyState('battery', {}).freshness).toBe('unknown');
    // a UPS says it in words
    expect(energyState('battery', { soc, status: s('OB DISCHRG') }).visual).toBe('discharging');
    expect(energyState('battery', { soc, status: s('OL CHRG') }).visual).toBe('charging');
  });
  test('a charger and panels', () => {
    expect(energyState('charger', { power: s(7.4, { unit_of_measurement: 'kW' }), soc: s(40) })).toMatchObject({ visual: 'charging', level: 0.4 });
    expect(energyState('charger', { power: s(0) }).visual).toBe('idle');
    expect(energyState('solar', { power: s(2000), peak: 8000 })).toMatchObject({ visual: 'producing', level: 0.25 });
    expect(energyState('solar', { power: s(0), peak: 8000 })).toMatchObject({ visual: 'idle', level: 0 });
    expect(energyState('solar', { power: s('unknown') }).visual).toBe('unknown');
  });
});

describe('what a tag says', () => {
  test('a home battery, an inverter, a meter and a charger', () => {
    const states: States = { 'sensor.soc': s(64, { unit_of_measurement: '%' }), 'sensor.p': s(-1200, { unit_of_measurement: 'W' }), 'sensor.mode': s('Fault 12'), 'sensor.car': s(62) };
    const u = { entity_id: 'sensor.soc', soc: 'sensor.soc', power: 'sensor.p' };
    expect(techState('battery', u, states)).toMatchObject({ lines: ['<b>64 % · 1.2 kW · discharging</b>'], level: 0.64, gauge: 'discharging' });
    expect(techState('battery', u, { ...states, 'sensor.soc': s('unavailable') })).toMatchObject({ lines: ['<b>? · 1.2 kW</b>'], level: undefined, gauge: 'unknown' });
    expect(techState('inverter', { entity_id: 'sensor.p', power: 'sensor.p', status: 'sensor.mode' }, states)).toMatchObject({ lines: ['<b>⚠ Fault 12</b>'], gauge: 'fault' });
    expect(techState('meter', { entity_id: 'sensor.p', power: 'sensor.p' }, states).lines).toEqual(['<b>−1.2 kW</b>']);
    const ev = { entity_id: 'sensor.ev', power: 'sensor.ev_w' };
    const charging = { 'sensor.ev': s('connected_charging'), 'sensor.ev_w': s(7400, { unit_of_measurement: 'W' }) };
    expect(techState('charger', ev, charging, { car: states['sensor.car'] }).lines).toEqual(['<b>7.4 kW · 62 %</b>']);
    expect(techState('charger', ev, { 'sensor.ev': s('disconnected'), 'sensor.ev_w': s(0, { unit_of_measurement: 'W' }) }).lines).toEqual([]);
  });
  test('a printer at 62 % with 41 minutes, then idle', () => {
    const u = { entity_id: 'binary_sensor.printer', progress: 'sensor.done', remaining: 'sensor.left' };
    const states = { 'binary_sensor.printer': s('on'), 'sensor.done': s(62, { unit_of_measurement: '%' }), 'sensor.left': s(41, { unit_of_measurement: 'min' }) };
    expect(techState('running', u, states)).toMatchObject({ busy: true, lines: ['<b>62 %, 41 min left</b>'] });
    expect(techState('running', u, { ...states, 'binary_sensor.printer': s('off') })).toMatchObject({ busy: false, lines: [] });
    expect(timeLeft(s(1.5, { unit_of_measurement: 'h' }))).toBe('1 h 30');
    expect(timeLeft(s(new Date(Date.UTC(2030, 0, 1, 0, 30)).toISOString()), Date.UTC(2030, 0, 1))).toBe('30 min');
  });
  test('a UPS on battery is marked', () => {
    const u = { entity_id: 'sensor.ups', soc: 'sensor.ups', status: 'sensor.ups_status' };
    expect(techState('battery', u, { 'sensor.ups': s(88), 'sensor.ups_status': s('OB DISCHRG') }).lines).toEqual(['<b>88 % · ⚠ on battery</b>']);
  });
  test('tags: label, value and unit, ? when unavailable, escaped, at most three, stale marked', () => {
    const temp = s(41.26, { unit_of_measurement: '°C', friendly_name: 'Rack <top>' });
    expect(sensorLine({ entity: 'sensor.t' }, temp)).toBe('Rack &lt;top&gt; <b>41.3 °C</b>');
    expect(sensorLine({ entity: 'sensor.t', label: 'Load' }, s('unavailable'))).toBe('Load <b>?</b>');
    const tags = [1, 2, 3, 4].map((i) => ({ entity: `sensor.t${i}`, label: `T${i}` }));
    expect(techState('meter', { entity_id: 'sensor.t1', tags }, {}).lines).toEqual(['T1 <b>?</b>', 'T2 <b>?</b>', 'T3 <b>?</b>']);
    expect(techState('meter', { entity_id: 'sensor.t1', tags: tags.slice(0, 1) }, {}, { stale: true }).lines).toEqual(['◷ T1 <b>?</b>']);
  });
});

describe('on the things', () => {
  const mat = (name: string) => Object.assign(new THREE.MeshStandardMaterial(), { name });
  const thing = (extras: Record<string, unknown>, ...parts: THREE.Mesh[]) => {
    const g = new THREE.Group();
    g.userData = extras;
    if (parts.length) g.add(...parts);
    return g;
  };
  const part = (name: string, w: number, h: number, d: number, y: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(name));
    m.geometry.translate(0, y, 0);
    return m;
  };
  const viewer = () => {
    const v: any = { tags: [], _addTag: () => { const t: any = {}; v.tags.push(t); return t; }, _setTag: (t: any, text: string) => { t.text = text; }, _tagMoreInfo: () => {}, _devices: [] };
    return v;
  };

  test('the charge bar fills from its foot, a printer bed glows, a lock gets no tag', () => {
    const bar = part('Gauge', 0.04, 0.8, 0.01, 0.6), bed = part('Bed', 0.3, 0.02, 0.3, 0.2);
    const printer = thing({ entity_id: 'binary_sensor.printer', kind: 'running', progress: 'sensor.done' }, bed);
    const model = new THREE.Group();
    model.add(thing({ entity_id: 'sensor.soc', kind: 'battery', soc: 'sensor.soc' }, bar), printer, thing({ entity_id: 'lock.door', kind: 'meter' }));
    const v = viewer();
    v._tech = setupTech(v, model);
    v._devices = [{ node: printer, to: 0, on: 0 }];
    expect(v.tags.length).toBe(2);
    applyTech(v, { states: { 'sensor.soc': s(25), 'binary_sensor.printer': s('on'), 'sensor.done': s(10) } });
    // the bar is 0.2..1.0: a quarter of it ends at 0.4
    const top = bar.position.y + bar.geometry.boundingBox!.max.y * bar.scale.y;
    expect(bar.scale.y).toBeCloseTo(0.25);
    expect(top).toBeCloseTo(0.4);
    expect((bed.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(0);
    expect(v._devices[0].to).toBe(1);
    expect(animateTech(v, 0)).toBe(false);                        // idle: nothing breathes
    applyTech(v, { states: { 'sensor.soc': s('unavailable'), 'binary_sensor.printer': s('off') } });
    expect(bar.scale.y).toBeCloseTo(1);                           // grey and whole when it is not known
    expect((bar.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x777777);
    expect((bed.material as THREE.MeshStandardMaterial).emissiveIntensity).toBe(0);
    expect(v.tags[1].text).toBe('');
  });

  test('where the face of a screen is', () => {
    // a panel 1 x 0.6 with its face at z = 0.03, the body behind it
    const q: [number, number, number][] = [[-0.5, 1, 0.03], [0.5, 1, 0.03], [0.5, 1.6, 0.03], [-0.5, 1.6, 0.03]];
    const face = screenFace([[q[0]!, q[1]!, q[2]!], [q[0]!, q[2]!, q[3]!]], [0, 1.3, 0])!;
    expect(face.normal[2]).toBeCloseTo(1);
    expect(face.right[0]).toBeCloseTo(1);
    expect([face.width, face.height]).toEqual([1, expect.closeTo(0.6)]);
    expect(face.at[2]).toBeCloseTo(0.03);
    // the same seen from the other side: the body in front turns it round
    expect(screenFace([[q[0]!, q[1]!, q[2]!]], [0, 1.3, 1])!.normal[2]).toBeCloseTo(-1);
    expect(screenFace([[[0, 0, 0], [1, 0, 0], [0, 0, 1]]], [0, 0, 0])).toBeNull();   // lying flat
  });
});
