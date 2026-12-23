// K5 (#282): bounded questions about the home graph. Synthetic house and snapshot only.
import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
const HOUSE = `house: Knowledge fixture
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1, entity: binary_sensor.hall_window}]}
    rooms: [{key: hall, name: Hall, area: hall, rects: [[0, 0, 6, 4]]}]
    lamps: [{entity: light.hall, kind: ceiling, at: [3, 2], name: Hall lamp}]
  - id: upper
    name: Upstairs
    z: 2.8
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1}, {type: window, offset: 4, width: 1, entity: binary_sensor.bed_window}]}
    rooms: [{key: bed, name: Bedroom, area: bedroom, rects: [[0, 0, 6, 4]]}]
    lamps: [{entity: light.bed, kind: ceiling, at: [3, 2], name: Bed lamp}]
`;
const SNAPSHOT = {
  instance: 'main', fetchedAt: '2026-12-22T12:00:00Z', connected: true,
  areas: [{ area_id: 'hall', name: 'Hall' }, { area_id: 'bedroom', name: 'Bedroom' }],
  devices: [{ id: 'd_sensor', name: 'Window sensor', area_id: 'bedroom' }, { id: 'd_lamp', name: 'Lamp', area_id: 'bedroom' },
    { id: 'd_remote', name: 'Remote', area_id: 'bedroom' }, { id: 'd_hall', name: 'Hall set', area_id: 'hall' }],
  entities: [
    { entity_id: 'binary_sensor.bed_window', device_id: 'd_sensor', device_class: 'window', state: 'off' },
    { entity_id: 'sensor.bed_window_battery', device_id: 'd_sensor', device_class: 'battery', state: '7777' },
    { entity_id: 'light.bed', device_id: 'd_lamp', state: 'on' },
    { entity_id: 'sensor.remote_battery', device_id: 'd_remote', state: '80' },
    { entity_id: 'binary_sensor.hall_window', device_id: 'd_hall', device_class: 'window', state: 'off' },
    { entity_id: 'light.hall', device_id: 'd_hall', state: 'off' },
  ],
};

async function run(snapshot: object | undefined, args: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'hs-know-'));
  try {
    await writeFile(join(dir, 'house.yaml'), HOUSE);
    const extra = snapshot ? ['--snapshot', join(dir, 'snap.json'), '--now', '2026-12-22T12:01:00Z'] : [];
    if (snapshot) await writeFile(join(dir, 'snap.json'), JSON.stringify(snapshot));
    const p = Bun.spawn([process.execPath, MAIN, 'query', join(dir, 'house.yaml'), 'graph', 'find', ...args, ...extra, '--json'], { stdout: 'pipe', stderr: 'pipe' });
    const [out, status] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    return { out, status, ...(JSON.parse(out) as { result?: any; error?: any }) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const answers = (r: any) => Object.fromEntries(r.result.rows.map((x: any) => [x.id, x.answer]));

describe('graph find', () => {
  test('upstairs devices that use batteries, with evidence, and no states', async () => {
    const r = await run(SNAPSHOT, ['batteries', '--floor', 'upstairs']);
    expect(answers(r)).toEqual({
      'main:device:d_remote': 'present',            // in the room's area, not in the model
      'upper.walls[0].openings[1]': 'present',
      'upper:lamp:bed-lamp': 'absent',
    });
    const sensor = r.result.rows.find((x: any) => x.id === 'upper.walls[0].openings[1]');
    expect(sensor.battery).toBe('main:entity:sensor.bed_window_battery');
    expect(sensor.evidence.join('\n')).toContain('-of_device(ha)-> main:device:d_sensor');
    expect(r.out).not.toContain('7777');
  });

  test('windows without contacts: absent only from fresh, complete data', async () => {
    expect(answers(await run(SNAPSHOT, ['windows', '--floor', 'upper']))).toEqual({ 'upper.walls[0].openings[0]': 'absent', 'upper.walls[0].openings[1]': 'present' });
    for (const snapshot of [undefined, { ...SNAPSHOT, connected: false }, { ...SNAPSHOT, unread: ['devices'] }, { ...SNAPSHOT, fetchedAt: '2026-12-21T12:00:00Z' }]) {
      const r = await run(snapshot, ['windows', '--floor', 'upper']);
      expect(answers(r)['upper.walls[0].openings[0]']).toBe('unknown');
      expect((await run(snapshot, ['batteries', '--answer', 'absent'])).result.rows).toEqual([]);
    }
  });

  test('filters, fields, pages and refusals', async () => {
    const all = await run(SNAPSHOT, ['links', '--room', 'bed']);
    expect(all.result.total).toBeGreaterThan(4);
    const first = await run(SNAPSHOT, ['links', '--room', 'bed', '--limit', '3', '--fields', 'from,rel,to']);
    expect(first.result.rows.length).toBe(3);
    expect(Object.keys(first.result.rows[0])).toEqual(['from', 'rel', 'to']);
    const second = await run(SNAPSHOT, ['links', '--room', 'bed', '--limit', '3', '--fields', 'from,rel,to', '--cursor', first.result.next]);
    expect(second.result.rows).not.toEqual(first.result.rows);
    expect((await run(SNAPSHOT, ['links', '--room', 'hall', '--cursor', first.result.next])).error.code).toBe('invalid_input');
    expect((await run(SNAPSHOT, ['links', '--rel', 'of_device', '--fresh', 'stale'])).result.total).toBe(0);
    expect((await run(SNAPSHOT, ['windows', '--room', 'attic'])).status).toBe(4);
    for (const args of [['heating'], ['windows', '--rel', 'binds'], ['links', '--answer', 'absent'], ['windows', '--fields', 'state'], ['windows', '--limit', '1000']])
      expect((await run(SNAPSHOT, args)).error.code).toBe('invalid_input');
  });
});
