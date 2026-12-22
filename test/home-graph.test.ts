import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import {
  buildGraph, entityContext, fromHaSnapshotV1, findDuplicateNames, findProblems, findWindows, graphDigest, modelId, roomChains, walk,
  type GraphModel, type HaGraphSnapshot,
} from '../src/core/home-graph.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';

const dir = join(import.meta.dir, 'fixtures/graph');
const yamlText = readFileSync(join(dir, 'house.yaml'), 'utf8');
const json = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
const main: HaGraphSnapshot = json('snap-main.json'), cabin: HaGraphSnapshot = json('snap-second.json'), links = json('links.json');
const NOW = '2026-12-22T12:01:00Z';
const load = () => { const l = loadHouse(yamlText, { dir, lenient: true }); return modelFromHouse(l.house, l.document.raw(), 'r1'); };
const build = (snaps: HaGraphSnapshot[] = [main], o: Parameters<typeof buildGraph>[2] = {}) => buildGraph(load(), snaps, { now: NOW, ...o });
const byId = (rows: ReturnType<typeof findWindows>) => Object.fromEntries(rows.map(r => [r.id.replace('model:ground.walls', 'w'), r]));

test('room -> lamp -> entity -> device -> integration, and back', () => {
  const g = build();
  const rows = roomChains(g, modelId('ground/living'));
  const lamp = rows.find(r => r.thing === 'model:ground:lamp:ceiling')!;
  expect(lamp).toMatchObject({ entity: 'ha:main:entity:light.living_ceiling', device: 'ha:main:device:d_hub', integration: 'ha:main:integration:zigbee', kinds: ['model'] });
  const back = entityContext(g, lamp.entity);
  expect(back.things[0]).toMatchObject({ id: 'model:ground:lamp:ceiling', rooms: ['model:ground/living'] });
  expect(back.automations).toEqual(['ha:main:automation:a1']);
  // many entities per device: the hub has the lamp, a battery, a link sensor and the window contact
  expect(back.siblings).toEqual(['ha:main:entity:binary_sensor.living_window', 'ha:main:entity:sensor.hub_battery', 'ha:main:entity:sensor.hub_linkquality']);
  expect(walk(g, 'ha:main:device:d_hub', [{ type: 'of_device', dir: 'in' }])).toHaveLength(4);
});

test('windows: offline, unresolved, possible, monitored (confirmed), unmonitored, unknown', () => {
  const w = byId(findWindows(build()));
  expect(w['w[0].openings[0]'].status).toBe('offline');                  // bound, but the contact is unavailable
  expect(w['w[3].openings[0]'].status).toBe('unresolved');               // bound to an id HA does not have
  expect(w['w[0].openings[1]']).toMatchObject({ status: 'possible', candidates: ['ha:main:entity:binary_sensor.kitchen_window'] });
  // a manual, confirmed link makes it monitored and takes the sensor out of the candidates
  const c = byId(findWindows(build([main], { links: links.filter((l: any) => l.instance === 'main' || l.from.startsWith('ground.')) })));
  expect(c['w[1].openings[0]']).toMatchObject({ status: 'monitored', reason: 'confirmed link' });
  expect(c['w[0].openings[1]'].status).toBe('unmonitored');              // HA was read; nothing fits: a confirmed absence
  // no HA at all: absence cannot be confirmed
  expect(findWindows(build([])).filter(r => r.entities.length === 0).map(r => r.status)).toEqual(['unknown', 'unknown']);
});

test('duplicate names and two HA instances stay ambiguous until confirmed', () => {
  const g = build([main, cabin]);
  const dups = findDuplicateNames(g);
  expect(dups.find(d => d.scope === 'link')).toMatchObject({ name: 'Kitchen', ids: ['ha:cabin:area:kitchen', 'ha:main:area:kitchen'] });
  const lamp = (g.out.get('model:ground:lamp:spots') ?? []).filter(e => e.type === 'binds');
  expect(lamp.map(e => e.to)).toEqual(['ha:cabin:entity:light.kitchen_spots', 'ha:main:entity:light.kitchen_spots']);
  expect(lamp.every(e => e.ambiguity?.candidates.length === 2)).toBe(true);
  expect(findProblems(g).stale).toEqual(['cabin']);                       // an hour old
  const done = build([main, cabin], { links });
  const bound = (done.out.get('model:ground:lamp:spots') ?? []).filter(e => e.type === 'binds');
  expect(bound).toHaveLength(1);
  expect(bound[0]).toMatchObject({ to: 'ha:cabin:entity:light.kitchen_spots', kind: 'confirmed', source: 'link:tester' });
  expect(bound[0].ambiguity).toBeUndefined();
});

test('duplicate names within one instance and in the model', () => {
  const m: GraphModel = { revision: 'x', nodes: [
    { id: 'floor:a', kind: 'floor', name: 'A' }, { id: 'a/1', kind: 'room', name: 'Bath', parent: 'floor:a' }, { id: 'a/2', kind: 'room', name: 'bath', parent: 'floor:a' }] };
  const s: HaGraphSnapshot = { instance: 'i', fetchedAt: NOW, entities: [{ entity_id: 'light.a', name: 'Lamp' }, { entity_id: 'light.b', name: 'Lamp' }] };
  const d = findDuplicateNames(buildGraph(m, [s], { now: NOW }));
  expect(d.map(x => x.ids)).toEqual([['ha:i:entity:light.a', 'ha:i:entity:light.b'], ['model:a/1', 'model:a/2']]);
});

test('edge kinds carry source and freshness; unknown ids and offline are marked', () => {
  const g = build();
  const find = (from: string, to: string) => g.edges.find(e => e.from === from && e.to === to)!;
  expect(find('model:ground/living', 'ha:main:area:living_room')).toMatchObject({ kind: 'model', source: 'house:ground.rooms[0].area', freshness: { source: 'snapshot', ageSec: 60, stale: false } });
  expect(find('ha:main:entity:light.kitchen_spots', 'ha:main:area:kitchen')).toMatchObject({ kind: 'ha', source: 'ha:main:entity_registry' });
  expect(find('ha:main:entity:light.living_ceiling', 'ha:main:area:living_room')).toMatchObject({ kind: 'ha', source: 'ha:main:device_registry' });   // via the device
  expect(find('model:ground/kitchen', 'ha:main:area:kitchen')).toMatchObject({ kind: 'inferred', source: 'name-match' });
  expect(find('model:ground:lamp:mystery', 'ha:?:entity:light.unknown_lamp')).toMatchObject({ unresolved: true });
  expect(g.nodes.get('ha:?:entity:light.unknown_lamp')?.unknown).toBe(true);
  // offline: the same snapshot marked disconnected turns every HA edge stale
  const off = build([{ ...main, connected: false }]);
  expect(off.edges.filter(e => e.kind === 'ha').every(e => e.freshness.stale)).toBe(true);
  expect(findWindows(off).every(r => r.status !== 'monitored')).toBe(true);
});

test('rebuild is deterministic, independent of input order, and leaves the YAML alone', () => {
  const a = build([main, cabin], { links }), b = build([cabin, main], { links: [...links].reverse() });
  expect(graphDigest(a)).toBe(graphDigest(b));
  expect(JSON.stringify(a.edges)).toBe(JSON.stringify(b.edges));
  const before = readFileSync(join(dir, 'house.yaml'), 'utf8');
  build([main]);
  expect(readFileSync(join(dir, 'house.yaml'), 'utf8')).toBe(before);
  expect(graphDigest(build([main]))).not.toBe(graphDigest(a));
});

test('public picker fixture without a snapshot: bindings are unknown, not invented', () => {
  const l = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/ha/house.yaml'), 'utf8'), { lenient: true });
  const g = buildGraph(modelFromHouse(l.house, l.document.raw(), 'r'), [], { now: NOW });
  const ids = [...g.nodes.values()].filter(n => n.unknown).map(n => n.id);
  expect(ids).toContain('ha:?:entity:light.kitchen_spots');
  expect(ids).toContain('ha:?:area:living_room');
});

const cli = join(import.meta.dir, '../src/cli/main.ts');
const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cli, 'query', join(dir, 'house.yaml'), 'graph', ...a, '--now', NOW]); return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
const snaps = ['--snapshot', join(dir, 'snap-main.json'), '--snapshot', join(dir, 'snap-second.json'), '--links', join(dir, 'links.json')];

test('cli: graph room, windows, entity, json, errors', () => {
  const room = run('room', 'ground/living', ...snaps);
  expect(room.status).toBe(0);
  expect(room.out).toContain('ground:lamp:ceiling -> main:entity:light.living_ceiling -> main:device:d_hub -> main:integration:zigbee [model]');
  expect(run('windows', ...snaps).out).toContain('MONITORED ground.walls[1].openings[0]');
  expect(run('entity', 'light.living_ceiling', ...snaps).out).toContain('bound by ground:lamp:ceiling');
  const j = JSON.parse(run('windows', '--json', ...snaps).out);
  expect(j.result.counts).toMatchObject({ monitored: 1, unresolved: 1 });
  expect(run('room', 'nope/none', ...snaps).status).toBe(4);
  expect(run('room', ...snaps).status).toBe(2);
  expect(run('windows', '--snapshot', join(dir, 'missing.json')).status).toBe(1);
});

test('K1 snapshot v1 adapts: instance id, effective area, unread capabilities are unknown not absent', () => {
  const v1 = {
    schema: 'home-studio/ha-snapshot', version: 1, instance: { id: 'ha:abc123' }, revision: 3, fetchedAt: NOW, updatedAt: NOW,
    connection: { status: 'connected' }, stale: false,
    capabilities: { areas: { status: 'available' }, devices: { status: 'available' }, entities: { status: 'denied', reason: 'no admin' } },
    areas: [{ area_id: 'living_room', name: 'Living room' }], devices: [],
    entities: [{ entity_id: 'light.living_ceiling', name: 'Ceiling', device_id: null, area_id: 'living_room', area_source: 'entity', platform: 'hue', device_class: null }],
    states: [{ entity_id: 'light.living_ceiling', state: 'on' }], automations: [],
  };
  const a = fromHaSnapshotV1(v1);
  expect(a).toMatchObject({ instance: 'abc123', connected: true, unread: ['entities'] });
  const g = buildGraph(load(), [a], { now: NOW });
  expect(g.nodes.has('ha:abc123:entity:light.living_ceiling')).toBe(true);
  // entities were not readable: a window with no binding is unknown, not unmonitored
  expect(findWindows(g).filter(r => !r.entities.length).every(r => r.status === 'unknown')).toBe(true);
});
