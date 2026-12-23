import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { buildGraph, fromHaSnapshotV1 } from '../src/core/home-graph.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { filterTrace, readConfigs, readTraces, traceAutomations, type AutoLink, type TracedAutomation } from '../src/core/automation-trace.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport } from '../src/ha/snapshot.ts';

// Synthetic, public data only: one HA snapshot built with buildSnapshot, hand-written configs and traces in HA's formats.
const HOUSE = `house: Automation fixture
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [4, 0], to: [4, 5]}
    rooms:
      - {key: hall, name: Hall, area: hall, rects: [[0, 0, 4, 5]]}
      - {key: kitchen, name: Kitchen, rects: [[4, 0, 8, 5]]}
    lamps:
      - {entity: light.hall_ceiling, kind: ceiling, at: [2, 2.5], name: Hall ceiling}
`;
const NOW = '2026-12-22T12:00:00Z';
const caps = Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport;
const meta = { instance: { id: 'ha:test', url: 'http://fake', haVersion: '2026.12.0', name: null, timeZone: null }, revision: 1, fetchedAt: NOW, updatedAt: NOW,
  connection: { status: 'connected' as const, since: NOW, reason: null }, capabilities: caps };
const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });
const snapshot = buildSnapshot({
  areas: [{ area_id: 'hall', name: 'Hall' }, { area_id: 'kitchen', name: 'Kitchen' }, { area_id: 'garage', name: 'Garage' }],
  entities: [
    { entity_id: 'binary_sensor.hall_motion', id: 'r1', area_id: 'hall' }, { entity_id: 'light.hall_ceiling', id: 'r2', area_id: 'hall' },
    { entity_id: 'binary_sensor.front_door', id: 'r3', area_id: 'hall' }, { entity_id: 'binary_sensor.kitchen_motion', id: 'r4', area_id: 'kitchen' },
    { entity_id: 'light.kitchen_spots', id: 'r5', area_id: 'kitchen' }, { entity_id: 'switch.garage_fan', id: 'r6', area_id: 'garage' },
  ],
  states: [
    st('binary_sensor.hall_motion', 'off', { friendly_name: 'Hall motion', device_class: 'motion' }), st('light.hall_ceiling', 'off', { friendly_name: 'Hall ceiling' }),
    st('binary_sensor.front_door', 'off', { friendly_name: 'Front door', device_class: 'door' }), st('binary_sensor.kitchen_motion', 'off', { friendly_name: 'Kitchen motion', device_class: 'motion' }),
    st('light.kitchen_spots', 'off', { friendly_name: 'Kitchen spots' }), st('switch.garage_fan', 'off', { friendly_name: 'Garage fan' }),
    st('automation.hall_light', 'on', { id: 'h1', friendly_name: 'Hall light', mode: 'single' }),
    st('automation.kitchen_motion_light', 'on', { id: 'k1', friendly_name: 'Kitchen motion light' }),
    st('automation.door_alert', 'on', { id: 'd1', friendly_name: 'Door alert' }),
    st('automation.conflict', 'on', { id: 'c1', friendly_name: 'Conflict' }),
    st('automation.ghost', 'on', { id: 'g1', friendly_name: 'Ghost' }),
  ],
}, meta);
const configs = [
  { id: 'h1', alias: 'Hall light', triggers: [{ trigger: 'state', entity_id: 'binary_sensor.hall_motion', to: 'on' }], conditions: [], actions: [
    { choose: [{ conditions: [], sequence: [{ action: 'light.turn_on', target: { entity_id: 'light.hall_ceiling' } }] }] }] },
  { id: 'c1', alias: 'Conflict', trigger: [{ platform: 'state', entity_id: 'binary_sensor.front_door' }, { platform: 'sun', event: 'sunset' }],
    action: [{ service: 'light.turn_on', target: { entity_id: 'light.hall_ceiling' } }] },
  { id: 'g1', alias: 'Ghost', trigger: [{ platform: 'state', entity_id: 'binary_sensor.hall_motion' }], action: [{ service: 'light.turn_on', entity_id: 'light.gone' }] },
];
const run = (item_id: string, trigger: string, services: [string, string, string][], over: Record<string, unknown> = {}) => ({
  item_id, domain: 'automation', run_id: 'run-' + item_id, state: 'stopped', script_execution: 'finished', timestamp: { start: '2026-12-22T11:00:00Z', finish: '2026-12-22T11:00:01Z' },
  trigger: 'state of ' + trigger,
  trace: {
    'trigger/0': [{ path: 'trigger/0', changed_variables: { trigger: { platform: 'state', entity_id: trigger } } }],
    ...Object.fromEntries(services.map(([d, s, e], i) => [`action/${i}`, [{ path: `action/${i}`, result: { params: { domain: d, service: s, service_data: { entity_id: [e] } }, running_script: false } }]])),
  }, ...over,
});
const traces = [
  run('d1', 'binary_sensor.front_door', [['switch', 'turn_on', 'switch.garage_fan']]),
  run('c1', 'binary_sensor.front_door', [['light', 'turn_on', 'light.kitchen_spots']]),
];

const load = () => { const l = loadHouse(HOUSE, { dir: '.', lenient: true }); return modelFromHouse(l.house, l.document.raw(), 'r1'); };
const model = load();
const graph = buildGraph(model, [fromHaSnapshotV1(snapshot)], { now: NOW });
const result = traceAutomations(model, graph, snapshot, readConfigs(configs), readTraces(traces));
const by = (r = result): Record<string, TracedAutomation> => Object.fromEntries(r.automations.map((a) => [a.id, a]));
const ids = (l: AutoLink[]) => l.map((x) => `${x.entity}:${x.provenance}`);

test('config only: trigger and nested action come from the config, rooms from area and bound lamp', () => {
  const r = by(traceAutomations(model, graph, snapshot, readConfigs(configs)))['h1'];
  expect(r.basis).toBe('config');
  expect(ids(r.triggers)).toEqual(['binary_sensor.hall_motion:config']);
  expect(ids(r.affects)).toEqual(['light.hall_ceiling:config']);
  expect(r.triggers[0].rooms).toEqual([expect.objectContaining({ room: 'ground/hall', via: 'area', kind: 'model' })]);
  expect(r.affects[0].rooms.map((p) => `${p.room}:${p.via}:${p.kind}`).sort()).toEqual(['ground/hall:area:model', 'ground/hall:thing:model']);
  expect(r.affects[0].kind).toBe('light');
});

test('trace only: executed entities are recorded, config is not required', () => {
  const r = by()['d1'];
  expect(r.basis).toBe('trace');
  expect(ids(r.triggers)).toEqual(['binary_sensor.front_door:trace']);
  expect(ids(r.affects)).toEqual(['switch.garage_fan:trace']);
  expect(r.affects[0]).toMatchObject({ runs: 1, exists: true, rooms: [] });   // the garage area has no room in the house
  expect(r.runs).toMatchObject({ count: 1, failed: 0 });
  expect(result.unplaced.map((u) => u.entity)).toContain('switch.garage_fan');
});

test('inferred only: guessed from names and areas, labelled as such', () => {
  const r = by()['k1'];
  expect(r.basis).toBe('inferred');
  expect([...r.triggers, ...r.affects].every((l) => l.provenance === 'inferred' && l.sources.join() === 'inferred')).toBe(true);
  expect(ids(r.triggers)).toEqual(['binary_sensor.kitchen_motion:inferred']);
  expect(ids(r.affects)).toEqual(['light.kitchen_spots:inferred']);
  expect(r.triggers[0].evidence[0]).toMatch(/name/);
  // a room named like the area is inferred too, never claimed as the house's own link
  expect(r.triggers[0].rooms[0]).toMatchObject({ room: 'ground/kitchen', via: 'area', kind: 'inferred' });
  expect(result.summary.inferredOnly).toBe(1);
  // recorded or configured automations get no inferred links
  expect(Object.values(by()).filter((a) => a.basis !== 'inferred').flatMap((a) => [...a.triggers, ...a.affects]).some((l) => l.provenance === 'inferred')).toBe(false);
});

test('config and trace disagree: the trace-only link is flagged, the config-only one stays declared', () => {
  const r = by()['c1'];
  expect(r.basis).toBe('config+trace');
  const kitchen = r.affects.find((l) => l.entity === 'light.kitchen_spots')!;
  expect(kitchen).toMatchObject({ provenance: 'trace', conflict: true });
  expect(r.affects.find((l) => l.entity === 'light.hall_ceiling')).toMatchObject({ provenance: 'config' });
  const front = r.triggers.find((l) => l.entity === 'binary_sensor.front_door')!;
  expect(front).toMatchObject({ provenance: 'trace', sources: ['trace', 'config'] });
  expect(front.conflict).toBeUndefined();
  expect(r.conflicts).toHaveLength(1);
  expect(r.otherTriggers).toEqual(['sun']);
  expect(result.summary.conflicts).toBe(1);
});

test('an automation naming an entity HA does not have is reported, not dropped', () => {
  const r = by()['g1'];
  expect(r.missing).toEqual(['light.gone']);
  expect(r.affects[0]).toMatchObject({ entity: 'light.gone', exists: false, rooms: [], provenance: 'config' });
  expect(result.summary.missing).toBe(1);
});

test('room filter keeps that room and the automations touching it; unknown room fails', () => {
  const hall = filterTrace(result, { room: 'hall' }, model);
  expect(hall.rooms.map((r) => r.room)).toEqual(['ground/hall']);
  expect(hall.automations.map((a) => a.id).sort()).toEqual(['c1', 'd1', 'g1', 'h1']);
  const sensors = hall.rooms[0].sensors.map((s) => s.entity);
  expect(sensors).toEqual(['binary_sensor.front_door', 'binary_sensor.hall_motion']);
  const kitchen = filterTrace(result, { room: 'Kitchen' }, model);
  expect(kitchen.automations.map((a) => a.id).sort()).toEqual(['c1', 'k1']);
  const motion = hall.rooms[0].sensors.find((s) => s.entity === 'binary_sensor.hall_motion')!;
  expect(motion.automations.map((a) => a.id).sort()).toEqual(['g1', 'h1']);
  expect(() => filterTrace(result, { room: 'attic' }, model)).toThrow('no room attic');
  expect(filterTrace(result, { entity: 'switch.garage_fan' }, model).automations.map((a) => a.id)).toEqual(['d1']);
});

test('deterministic and read-only: same inputs give the same result', () => {
  expect(JSON.stringify(traceAutomations(model, graph, snapshot, readConfigs(configs), readTraces(traces)))).toBe(JSON.stringify(result));
});

// ---- CLI ---------------------------------------------------------------------------------------------------------

const dir = mkdtempSync(join(tmpdir(), 'autotrace-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = (n: string, v: unknown) => { const p = join(dir, n); writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)); return p; };
const cmd = join(import.meta.dir, '../src/cli/main.ts');
const cli = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, 'query', ...a]); return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };

test('cli: automations by room, with provenance in text and json', () => {
  const house = file('house.yaml', HOUSE), snap = file('snap.json', snapshot), c = file('configs.json', configs), t = file('traces.json', traces);
  const txt = cli(house, 'automations', '--snapshot', snap, '--configs', c, '--traces', t, '--room', 'hall');
  expect(txt.status).toBe(0);
  expect(txt.out).toContain('ground/hall');
  expect(txt.out).toContain('CONFLICT');
  expect(txt.out).toContain('MISSING');
  const j = JSON.parse(cli(house, 'automations', '--snapshot', snap, '--configs', c, '--traces', t, '--json').out);
  expect(j.result.summary.automations).toBe(5);
  expect(j.result.note).toMatch(/not recorded execution/);
  // snapshot only: everything is inferred and says so
  const only = cli(house, 'automations', '--snapshot', snap);
  expect(only.out).toContain('INFERRED');
  expect(only.out).toContain('5 inferred only');
  expect(cli(house, 'automations', '--snapshot', snap, '--room', 'attic').status).toBe(4);
  expect(cli(house, 'automations').status).toBe(2);
});
