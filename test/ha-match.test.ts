import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { trimEntities } from '../src/ha/client.ts';
import { entityIdProblem, fit, fuzzyScore, haFieldFor, isEntityId, kindForDevice, pathLabel, rankAreas, rankEntities, usedElsewhere, usedEntities } from '../src/ha/match.ts';
import { pickerRows } from '../src/app/ha-picker.ts';
import { AREAS, DEVICES, REGISTRY, STATES } from './ha-fake.ts';

const snap = trimEntities(STATES, AREAS, DEVICES, REGISTRY);
const raw = YAML.parse(readFileSync(join(import.meta.dir, 'fixtures/ha/house.yaml'), 'utf8'));
const ids = (r: { entity: { entity_id: string } }[]) => r.map((x) => x.entity.entity_id);

describe('trimEntities', () => {
  test('names, areas from the entity or its device, device names, hidden entities left out', () => {
    const by = Object.fromEntries(snap.entities.map((e) => [e.entity_id, e]));
    expect(by['light.hidden_helper']).toBeUndefined();
    expect(by['light.living_room_ceiling']).toMatchObject({ name: 'Living room ceiling', domain: 'light', area_id: 'living_room', area: 'Living room', device: 'Ceiling hub', state: 'on' });
    expect(by['light.kitchen_spots']).toMatchObject({ area_id: 'kitchen', area: 'Kitchen', device: null });
    expect(by['binary_sensor.front_door']).toMatchObject({ device_class: 'door', area: 'Hall', device: 'Front door contact' });
    expect(by['sensor.kitchen_temperature'].unit).toBe('°C');
    expect(Object.keys(by[STATES[0].entity_id]).sort()).toEqual(['area', 'area_id', 'device', 'device_class', 'domain', 'entity_id', 'name', 'state', 'unit']);
  });
});

describe('filters', () => {
  test('what fits each field', () => {
    expect(fit('light', { domain: 'light', device_class: null })).toBe(0);
    expect(fit('light', { domain: 'switch', device_class: null })).toBe(1);
    expect(fit('light', { domain: 'sensor', device_class: null })).toBeNull();
    expect(fit('contact', { domain: 'binary_sensor', device_class: 'window' })).toBe(0);
    expect(fit('contact', { domain: 'binary_sensor', device_class: 'motion' })).toBe(1);
    expect(fit('temperature', { domain: 'sensor', device_class: 'temperature' })).toBe(0);
    expect(fit('temperature', { domain: 'binary_sensor', device_class: 'temperature' })).toBeNull();
    expect(kindForDevice('screen')).toBe('media');
    expect(kindForDevice('unknown')).toBe('any');
  });
  test('a lamp lists lights first, then switches; nothing else', () => {
    const r = rankEntities(snap.entities, '', { kind: 'light' });
    expect(ids(r)).toEqual(['light.hall', 'light.kitchen_spots', 'light.living_room_ceiling', 'switch.kitchen_fan']);
    expect(r.at(-1)!.tier).toBe(1);
  });
  test('a door contact lists door sensors before other binary sensors', () => {
    expect(ids(rankEntities(snap.entities, '', { kind: 'contact' }))).toEqual(['binary_sensor.front_door', 'binary_sensor.hall_motion']);
  });
  test('a temperature lists temperature sensors first', () => {
    expect(ids(rankEntities(snap.entities, '', { kind: 'temperature' }))[0]).toBe('sensor.kitchen_temperature');
  });
});

describe('fuzzy ranking', () => {
  test('scores', () => {
    expect(fuzzyScore('kit', 'Kitchen spots')).toBeGreaterThan(fuzzyScore('kit', 'light.k_i_t')!);
    expect(fuzzyScore('ksp', 'kitchen_spots')).not.toBeNull();
    expect(fuzzyScore('xyz', 'kitchen_spots')).toBeNull();
    expect(fuzzyScore('spots kitchen', 'Kitchen spots')).not.toBeNull();
  });
  test('by entity id, friendly name and area', () => {
    expect(ids(rankEntities(snap.entities, 'spots', { kind: 'light' }))[0]).toBe('light.kitchen_spots');
    expect(ids(rankEntities(snap.entities, 'ceiling', { kind: 'light' }))[0]).toBe('light.living_room_ceiling');
    expect(ids(rankEntities(snap.entities, 'living room', { kind: 'light' }))[0]).toBe('light.living_room_ceiling');
    expect(ids(rankEntities(snap.entities, 'hall', { kind: 'light' }))[0]).toBe('light.hall');
    expect(rankEntities(snap.entities, 'zzz', { kind: 'light' })).toEqual([]);
  });
  test('the room\'s own area comes first', () => {
    const r = rankEntities(snap.entities, '', { kind: 'light', area: 'kitchen' });
    expect(ids(r)[0]).toBe('light.kitchen_spots');
    expect(r[0].sameArea).toBe(true);
    // a switch in the room stays after the lights
    expect(ids(r).at(-1)).toBe('switch.kitchen_fan');
  });
  test('areas', () => {
    expect(rankAreas(snap.areas, 'kit').map((a) => a.area_id)).toEqual(['kitchen']);
    expect(rankAreas(snap.areas, '').map((a) => a.name)).toEqual(['Hall', 'Kitchen', 'Living room']);
  });
});

describe('the house\'s references', () => {
  test('every entity the house uses, with where', () => {
    const u = usedEntities(raw);
    expect([...u.keys()].sort()).toEqual(['binary_sensor.front_door', 'binary_sensor.hall_motion', 'light.kitchen_spots', 'light.old_lamp', 'media_player.living_room_tv', 'sensor.kitchen_temperature']);
    expect(u.get('light.kitchen_spots')).toEqual([['floors', 0, 'lamps', 0, 'entity']]);
    expect(pathLabel(raw, ['floors', 0, 'lamps', 0, 'entity'])).toBe('ground.lamps[0].entity');
    expect(isEntityId('sofa.glb')).toBe(false);
    expect(usedEntities({ alert: { 'binary_sensor.smoke': 'Smoke' } }).has('binary_sensor.smoke')).toBe(true);
  });
  test('used elsewhere leaves the field itself out', () => {
    expect(usedElsewhere(raw, 'light.kitchen_spots', ['floors', 0, 'lamps', 0, 'entity'])).toEqual([]);
    expect(usedElsewhere(raw, 'light.kitchen_spots', ['floors', 0, 'lamps', 1, 'entity'])).toHaveLength(1);
    expect(usedElsewhere(raw, 'kitchen', undefined, 'area')).toEqual([['floors', 0, 'rooms', 1, 'area']]);
  });
  test('picker rows mark used entities and the same area', () => {
    const rows = pickerRows(snap, '', { kind: 'light', area: 'kitchen', path: ['floors', 0, 'lamps', 1, 'entity'] }, raw);
    expect(rows[0]).toMatchObject({ id: 'light.kitchen_spots', sameArea: true, used: ['ground.lamps[0].entity'], state: 'off' });
    expect(rows.find((r) => r.id === 'light.hall')!.used).toEqual([]);
    const t = pickerRows(snap, 'temp', { kind: 'temperature' }, raw);
    expect(t[0]).toMatchObject({ id: 'sensor.kitchen_temperature', state: '21.5 °C' });
  });
});

describe('fields', () => {
  test('which field a path is, and the room\'s area', () => {
    expect(haFieldFor(raw, ['floors', 0, 'lamps', 0, 'entity'])).toEqual({ kind: 'light', area: 'kitchen' });
    expect(haFieldFor(raw, ['floors', 0, 'lamps', 1, 'entity'])).toEqual({ kind: 'light', area: 'living_room' });
    expect(haFieldFor(raw, ['floors', 0, 'walls', 2, 'openings', 0, 'door', 'entity'])!.kind).toBe('contact');
    expect(haFieldFor(raw, ['floors', 0, 'rooms', 1, 'temperature'])).toEqual({ kind: 'temperature', area: 'kitchen' });
    expect(haFieldFor(raw, ['floors', 0, 'rooms', 0, 'area'])!.kind).toBe('area');
    expect(haFieldFor(raw, ['floors', 0, 'motion', 0, 'entity'])).toEqual({ kind: 'motion', area: 'living_room' });
    expect(haFieldFor(raw, ['floors', 0, 'furniture', 0, 'entity'])).toEqual({ kind: 'media', area: 'living_room' });
    expect(haFieldFor(raw, ['floors', 0, 'furniture', 0, 'type'])).toBeNull();
    expect(haFieldFor(raw, ['floors', 0, 'rooms', 0, 'name'])).toBeNull();
  });
  test('free-text checks', () => {
    expect(entityIdProblem('light.kitchen', 'light')).toBeNull();
    expect(entityIdProblem('')).toBeNull();
    expect(entityIdProblem('Light.Kitchen')).toMatch(/looks like/);
    expect(entityIdProblem('lamp.kitchen')).toMatch(/unknown domain/);
    expect(entityIdProblem('sensor.x', 'light')).toMatch(/does not take sensor/);
    expect(entityIdProblem('switch.x', 'light')).toBeNull();
    expect(entityIdProblem('living_room', 'area')).toBeNull();
    expect(entityIdProblem('Living room', 'area')).toMatch(/area id/);
  });
});
