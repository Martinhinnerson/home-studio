// #367: the Home Assistant placement guide works: a queue from a made-up snapshot, placing one takes it out of the
// queue with its binding written, skip is remembered. Mechanics only, not every field.
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSnapshot, CAPABILITIES, type CapabilityReport, type RawHaData } from '../src/ha/snapshot.ts';
import { buildGuide } from '../src/core/placement-guide.ts';
import { placeCommands } from '../src/core/ops/place-guide.ts';
import { placeGuide } from '../src/cli/place-guide.ts';
import { HouseDocument } from '../src/core/document.ts';

const HOUSE = `house: Guide fixture
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: door, offset: 5, width: 0.9}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [4, 0], to: [4, 5]}
    rooms:
      - {key: kitchen, name: Kitchen, area: kitchen, rects: [[0, 0, 4, 5]]}
      - {key: hall, name: Hall, rects: [[4, 0, 8, 5]]}
    lamps:
      - {entity: light.kitchen_spots, kind: ceiling, at: [2, 2], name: Spots}
`;
const T0 = '2026-12-24T12:00:00Z';
const meta = {
  instance: { id: 'ha:test', url: 'http://fake', haVersion: null, name: null, timeZone: null }, revision: 1, fetchedAt: T0, updatedAt: T0,
  connection: { status: 'connected' as const, since: T0, reason: null },
  capabilities: Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport,
};
const RAW: RawHaData = {
  areas: [{ area_id: 'kitchen', name: 'Kitchen' }, { area_id: 'hall', name: 'Hall' }, { area_id: 'attic', name: 'Attic' }],
  devices: [
    { id: 'spots', name: 'Kitchen spots', area_id: 'kitchen' },
    { id: 'climate', name: 'Kitchen climate', area_id: 'kitchen' },
    { id: 'door', name: 'Front door contact', area_id: 'hall' },
    { id: 'speaker', name: 'Attic speaker', area_id: 'attic' },
    { id: 'forecast', name: 'Forecast', entry_type: 'service' },
  ],
  entities: [
    { entity_id: 'light.kitchen_spots', device_id: 'spots' },
    { entity_id: 'sensor.kitchen_temperature', device_id: 'climate', device_class: 'temperature' },
    { entity_id: 'sensor.kitchen_humidity', device_id: 'climate', device_class: 'humidity' },
    { entity_id: 'sensor.kitchen_climate_battery', device_id: 'climate', device_class: 'battery', entity_category: 'diagnostic' },
    { entity_id: 'binary_sensor.front_door', device_id: 'door', device_class: 'door' },
    { entity_id: 'media_player.attic', device_id: 'speaker' },
    { entity_id: 'sensor.forecast_temperature', device_id: 'forecast', device_class: 'temperature' },
    { entity_id: 'light.hall', area_id: 'hall' },
    { entity_id: 'input_boolean.guest_mode' },
    { entity_id: 'light.group_all', platform: 'group' },
  ],
  states: [],
};
const snapshot = () => buildSnapshot(RAW, meta);

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
function project() {
  dir = mkdtempSync(join(tmpdir(), 'hs-guide-'));
  writeFileSync(join(dir, 'house.yaml'), HOUSE);
  writeFileSync(join(dir, 'snap.json'), JSON.stringify(snapshot()));
  return { file: join(dir, 'house.yaml'), snapshot: join(dir, 'snap.json') };
}

test('the queue holds the unplaced physical devices, room by room', () => {
  const g = buildGuide(HouseDocument.parse(HOUSE).raw(), snapshot());
  expect(g.queue.map((e) => e.id)).toEqual(['climate', 'door', 'entity:light.hall', 'speaker']);   // kitchen, hall (by name), then no room
  expect(g.placed.map((p) => p.id)).toEqual(['spots']);
  expect(g.total).toBe(5);
  const [climate, door, hall, speaker] = g.queue;
  expect(climate).toMatchObject({ kind: 'room-climate', suggest: { room: 'kitchen', by: 'area' } });
  expect(door).toMatchObject({ kind: 'contact', suggest: { room: 'hall', by: 'area-name' } });
  expect(hall.kind).toBe('lamp');
  expect(speaker).toMatchObject({ kind: 'speaker', suggest: null, area: { name: 'Attic' } });
  expect(buildGuide(HouseDocument.parse(HOUSE).raw(), snapshot(), { only: ['speaker'] }).queue.map((e) => e.id)).toEqual(['speaker']);
});

test('placing writes the binding in one edit and the device leaves the queue', async () => {
  const p = project();
  const lamp = await placeGuide({ ...p, action: 'place', id: 'entity:light.hall', at: [6, 3] }) as any;
  expect(lamp.commands[0]).toMatchObject({ op: 'lamp.add', floor: 'ground', entity: 'light.hall' });
  expect(lamp.progress).toBe('2 of 5 placed');
  const door = await placeGuide({ ...p, action: 'place', id: 'door', at: [5.4, 0.3] }) as any;
  expect(door.commands[0]).toMatchObject({ op: 'opening.set', door: { entity: 'binary_sensor.front_door' } });
  await placeGuide({ ...p, action: 'place', id: 'climate', at: [1, 1] });
  const house = readFileSync(p.file, 'utf8');
  for (const e of ['light.hall', 'binary_sensor.front_door', 'sensor.kitchen_temperature', 'sensor.kitchen_humidity']) expect(house).toContain(e);
  const list = await placeGuide({ ...p, action: 'list' }) as any;
  expect(list.queue.map((e: any) => e.id)).toEqual(['speaker']);
  // a floor the house does not have is refused
  await expect(placeGuide({ ...p, action: 'place', id: 'speaker', at: [1, 1], floor: 'attic' })).rejects.toThrow(/no floor/);
});

test('skip is kept per project and can be undone', async () => {
  const p = project();
  await placeGuide({ ...p, action: 'skip', id: 'climate' });
  expect(existsSync(join(dir, 'house.placement.json'))).toBe(true);
  const next = await placeGuide({ ...p, action: 'next' }) as any;
  expect(next.next.id).toBe('door');
  expect(next.skipped).toBe(1);
  await placeGuide({ ...p, action: 'unskip', id: 'climate' });
  expect(((await placeGuide({ ...p, action: 'next' })) as any).next.id).toBe('climate');
});

test('the MCP tool drives the same guide; place needs expect', async () => {
  const { runJob } = await import('../src/cli/mcp/job.ts');
  project();
  const root = realpathSync(dir);
  const next = await runJob({ tool: 'place_guide', args: { action: 'next', snapshot: 'snap.json' }, root });
  expect(JSON.parse((next.content[0] as { text: string }).text).next.id).toBe('climate');
  expect((await runJob({ tool: 'place_guide', args: { action: 'place', snapshot: 'snap.json', id: 'climate', at: '1,1' }, root })).isError).toBe(true);
});

test('a gradient strip is suggested with its segments, hidden in Home Assistant or not (#966)', () => {
  const raw: RawHaData = { ...RAW, devices: [...RAW.devices!, { id: 'grad', name: 'TV light strip', area_id: 'kitchen' }], entities: [...RAW.entities!,
    { entity_id: 'light.tv_strip_segment_1', device_id: 'grad', name: 'TV light strip Segment 1', hidden_by: 'integration' },
    { entity_id: 'light.tv_strip_segment_2', device_id: 'grad', name: 'TV light strip Segment 2', hidden_by: 'integration' },
    { entity_id: 'light.tv_strip', device_id: 'grad', name: 'TV light strip' }] } as RawHaData;
  const doc = HouseDocument.parse(HOUSE).raw(), e = buildGuide(doc, buildSnapshot(raw, meta)).queue.find((x) => x.id === 'grad')!;
  expect(e).toMatchObject({ kind: 'lamp', entity: 'light.tv_strip', segments: ['light.tv_strip_segment_1', 'light.tv_strip_segment_2'] });
  const placed = placeCommands(doc, e, { at: [2, 3] });
  expect(placed.commands[0]).toMatchObject({ op: 'lamp.add', kind: 'strip', entity: 'light.tv_strip', segments: e.segments });
});
