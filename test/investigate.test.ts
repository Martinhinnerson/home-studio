import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { buildGraph, fromHaSnapshotV1 } from '../src/core/home-graph.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { investigate, roomEvents, toPlaybackHistory, why, type HistoryInput } from '../src/core/investigate.ts';
import { explorerEvidence, playbackMarkers } from '../src/core/investigate-evidence.ts';
import { runInvestigate } from '../src/cli/investigate.ts';
import { Playback } from '../src/core/playback.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport } from '../src/ha/snapshot.ts';

// Public synthetic data only: a two-room house, one fake snapshot, hand-written history with contexts and traces in HA's format.
const HOUSE = `house: Investigate fixture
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
      - {key: kitchen, name: Kitchen, area: kitchen, rects: [[4, 0, 8, 5]]}
    lamps:
      - {entity: light.hall_ceiling, kind: ceiling, at: [2, 2.5], name: Hall ceiling}
`;
const NOW = '2026-12-22T12:00:00Z';
const caps = Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport;
const meta = { instance: { id: 'ha:test', url: 'http://fake', haVersion: '2026.12.0', name: null, timeZone: null }, revision: 1, fetchedAt: NOW, updatedAt: NOW,
  connection: { status: 'connected' as const, since: NOW, reason: null }, capabilities: caps };
const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });
const snapshot = buildSnapshot({
  areas: [{ area_id: 'hall', name: 'Hall' }, { area_id: 'kitchen', name: 'Kitchen' }],
  entities: [
    { entity_id: 'binary_sensor.hall_motion', id: 'r1', area_id: 'hall' }, { entity_id: 'light.hall_ceiling', id: 'r2', area_id: 'hall' },
    { entity_id: 'binary_sensor.kitchen_motion', id: 'r4', area_id: 'kitchen' },
  ],
  states: [st('binary_sensor.hall_motion', 'off', { device_class: 'motion' }), st('light.hall_ceiling', 'off'), st('binary_sensor.kitchen_motion', 'off', { device_class: 'motion' })],
}, meta);

const T = (hms: string) => `2026-12-22T${hms}Z`;
const p = (state: string, at: string, context?: any) => ({ state, at: T(at), ...(context ? { context } : {}) });
const history: HistoryInput = {
  history: {
    'binary_sensor.hall_motion': [p('off', '09:00:00'), p('on', '10:00:00.000', { id: 'M1' }), p('off', '10:00:30'), p('on', '10:10:00.000', { id: 'M3' }), p('off', '10:10:30'),
      p('on', '10:19:40', { id: 'M5' }), p('off', '10:19:50'), p('on', '10:30:00.000', { id: 'M6' })],
    'binary_sensor.kitchen_motion': [p('off', '09:00:00'), p('on', '10:10:00.500', { id: 'K1' })],
    'light.hall_ceiling': [p('off', '09:00:00'), p('on', '10:00:00.400', { id: 'R1', parent_id: 'M1' }), p('off', '10:05:00', { id: 'U1c', user_id: 'user-anna' }),
      p('on', '10:10:01', { id: 'C3' }), p('off', '10:20:00', { id: 'C5' }), p('on', '10:30:00.500', { id: 'R3', parent_id: 'R2' }), p('off', '10:40:00', { id: 'Z', parent_id: 'gone' })],
    'input_boolean.night': [p('off', '09:00:00'), p('on', '10:30:00.300', { id: 'R2', parent_id: 'M6' })],
  },
};
const run = (item_id: string, start: string, ctx: any, trigger: string, actions: [string, string, string][]) => ({
  item_id, domain: 'automation', run_id: 'run-' + item_id + start, state: 'stopped', timestamp: { start: T(start), finish: T(start) }, context: ctx, trigger: 'state of ' + trigger,
  trace: {
    'trigger/0': [{ path: 'trigger/0', changed_variables: { trigger: { platform: 'state', entity_id: trigger } } }],
    ...Object.fromEntries(actions.map(([d, s, e], i) => [`action/${i}`, [{ path: `action/${i}`, result: { params: { domain: d, service: s, service_data: { entity_id: [e] } } } }]])),
  },
});
const traces = [
  run('h1', '10:00:00.200', { id: 'R1', parent_id: 'M1' }, 'binary_sensor.hall_motion', [['light', 'turn_on', 'light.hall_ceiling']]),
  run('a1', '10:30:00.100', { id: 'R2', parent_id: 'M6' }, 'binary_sensor.hall_motion', [['input_boolean', 'turn_on', 'input_boolean.night']]),
  run('a2', '10:30:00.400', { id: 'R3', parent_id: 'R2' }, 'input_boolean.night', [['light', 'turn_on', 'light.hall_ceiling']]),
];

const loaded = loadHouse(HOUSE, { lenient: true });
const model = modelFromHouse(loaded.house, loaded.document.raw(), 'rev');
const graph = buildGraph(model, [fromHaSnapshotV1(snapshot)], { now: NOW });
const inv = investigate({ model, graph, history, traces });

test('an automation-caused change is recorded through the context id and parent id', () => {
  const r = why(inv, 'light.hall_ceiling', T('10:00:01'));
  expect(r.found).toBe(true);
  expect(r.recorded.map((l) => [l.kind, l.via, l.from.type])).toEqual([['recorded', 'context-id', 'automation'], ['recorded', 'parent-id', 'state']]);
  expect(r.recorded[1].from.entity).toBe('binary_sensor.hall_motion');
  expect(r.origin).toBe('trigger');
  expect(r.inferred).toEqual([]); // the motion is already the recorded cause; not repeated as a guess
  expect(r.change!.place.roomName).toBe('Hall');
});

test('a manual change is recorded through user_id', () => {
  const r = why(inv, 'light.hall_ceiling', T('10:06:00'));
  expect(r.origin).toBe('manual');
  expect(r.recorded).toHaveLength(1);
  expect(r.recorded[0]).toMatchObject({ kind: 'recorded', via: 'user' });
  expect(r.recorded[0].from.id).toBe('user:user-anna');
});

test('motion then light with no shared context is inferred only, with confidence and evidence', () => {
  const r = why(inv, 'light.hall_ceiling', T('10:10:05'));
  expect(r.recorded).toEqual([]);
  expect(r.origin).toBe('no-recorded-cause');
  expect(r.inferred).toHaveLength(1); // the kitchen motion is another room
  const l = r.inferred[0];
  expect(l.kind).toBe('inferred');
  expect(l.from.entity).toBe('binary_sensor.hall_motion');
  expect(l.confidence!).toBeGreaterThan(0.3); expect(l.confidence!).toBeLessThan(1);
  expect(l.evidence.join(' ')).toContain('no shared context');
  expect(r.unknown.join(' ')).toContain('outside HA');
});

test('a chain of two automations is followed through parent_id', () => {
  const r = why(inv, 'light.hall_ceiling', T('10:31:00'));
  expect(r.recorded.map((l) => [l.via, l.from.automation ?? l.from.entity])).toEqual([['context-id', 'a2'], ['parent-id', 'a1'], ['parent-id', 'binary_sensor.hall_motion']]);
  expect(r.recorded.every((l) => l.kind === 'recorded' && l.confidence === undefined)).toBe(true);
  expect(r.origin).toBe('trigger');
});

test('a coincidence outside the window has no link at all', () => {
  const r = why(inv, 'light.hall_ceiling', T('10:21:00')); // off at 10:20:00, hall motion at 10:19:40
  expect(r.recorded).toEqual([]);
  expect(r.inferred).toEqual([]);
  expect(r.origin).toBe('no-recorded-cause');
});

test('an expired parent trace ends in an explicit unknown, not a guess', () => {
  const r = why(inv, 'light.hall_ceiling', T('10:41:00'));
  expect(r.origin).toBe('unknown');
  expect(r.recorded).toEqual([]);
  expect(r.unknown.join(' ')).toContain('parent context gone');
});

test('unknown entity or time before any change is explicit', () => {
  expect(why(inv, 'light.nope').found).toBe(false);
  expect(why(inv, 'light.hall_ceiling', T('08:00:00')).found).toBe(false);
});

test('a recorder gap is reported against the change', () => {
  const g = investigate({ model, graph, history: { ...history, gaps: [{ start: T('10:00:00'), end: T('10:01:00') }] }, traces });
  expect(why(g, 'light.hall_ceiling', T('10:00:01')).unknown.join(' ')).toContain('recorder gap');
});

test('a trace without a context only gives an inferred, labelled link', () => {
  const noCtx = traces.map((t) => ({ ...t, context: undefined }));
  const i = investigate({ model, graph, history, traces: noCtx });
  const r = why(i, 'light.hall_ceiling', T('10:00:01'));
  expect(r.recorded.every((l) => l.kind === 'recorded')).toBe(true);
  expect(r.inferred.some((l) => l.via === 'trace-action' && l.from.automation === 'h1' && l.kind === 'inferred')).toBe(true);
  expect(r.recorded.some((l) => l.from.type === 'automation')).toBe(false);
});

test('room query is ordered, windowed and carries links; objects get timelines', () => {
  const r = roomEvents(inv, 'hall', T('10:00:00'), T('10:11:00'));
  const times = r.entries.map((e) => e.at);
  expect(times).toEqual([...times].sort());
  expect(r.entries.map((e) => e.entity ?? e.automation)).toContain('h1');
  expect(r.entries.every((e) => e.place.room === 'ground/hall')).toBe(true);
  expect(r.entries.find((e) => e.entity === 'light.hall_ceiling' && e.to === 'on' && e.at.startsWith('2026-12-22T10:10'))!.inferred).toHaveLength(1);
  expect(roomEvents(inv, 'Hall', T('11:00:00'), T('12:00:00')).unknown.join(' ')).toContain('no recorded events');
  expect(inv.objects.some((o) => o.kind === 'thing' && o.entries.length > 0)).toBe(true);
});

test('adapters: playback history and markers, explorer evidence keep recorded and inferred apart', () => {
  const pb = new Playback(toPlaybackHistory(history), { start: T('09:00:00'), end: T('11:00:00') });
  expect(pb.stateOf('light.hall_ceiling', Date.parse(T('10:01:00'))).state).toBe('on');
  const markers = playbackMarkers(inv);
  expect(markers.find((m) => m.entity === 'light.hall_ceiling' && m.at.startsWith('2026-12-22T10:10:01'))!.basis).toBe('inferred');
  expect(markers.find((m) => m.entity === 'light.hall_ceiling' && m.at.startsWith('2026-12-22T10:00:00.4'))!.basis).toBe('recorded');
  const ev = explorerEvidence(inv);
  expect(ev.find((a) => a.automation === 'h1')!.runs[0].caused.map((c) => c.entity)).toEqual(['light.hall_ceiling']);
  expect(ev.find((a) => a.automation === 'a2')!.runs[0].possiblyCaused).toEqual([]);
});

const dir = mkdtempSync(join(tmpdir(), 'investigate-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
test('CLI: why and room from files, text and json', async () => {
  const f = (n: string, c: string) => { const x = join(dir, n); writeFileSync(x, c); return x; };
  const house = f('house.yaml', HOUSE), hist = f('h.json', JSON.stringify(history)), tr = f('t.json', JSON.stringify(traces)), snap = f('s.json', JSON.stringify(snapshot));
  const out: string[] = [];
  const pr = (s: string) => out.push(s);
  expect(await runInvestigate([house, '--history', hist, '--traces', tr, '--snapshot', snap, 'why', 'light.hall_ceiling', '--at', T('10:10:05')], pr)).toBe(0);
  expect(out.join('\n')).toContain('INFERRED');
  expect(out.join('\n')).toContain('NOT recorded causes');
  out.length = 0;
  expect(await runInvestigate([house, '--history', hist, '--traces', tr, '--snapshot', snap, 'why', 'light.hall_ceiling', '--at', T('10:00:01'), '--json'], pr)).toBe(0);
  expect(JSON.parse(out[0]).origin).toBe('trigger');
  out.length = 0;
  expect(await runInvestigate([house, '--history', hist, '--snapshot', snap, 'room', 'hall', '--from', T('10:00:00'), '--to', T('10:01:00'), '--tz', 'Europe/Stockholm'], pr)).toBe(0);
  expect(out.join('\n')).toContain('11:00:00');
  expect(await runInvestigate([house, '--history', hist, 'room', 'hall'], pr)).toBe(1);
});
