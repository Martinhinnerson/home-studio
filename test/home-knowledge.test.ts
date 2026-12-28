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

/** The same as Home Studio's own snapshot (K1), which knows when each state was reported. */
const V1 = { schema: 'home-studio/ha-snapshot', version: 1, instance: { id: 'ha:abc' }, revision: 3, fetchedAt: SNAPSHOT.fetchedAt, updatedAt: SNAPSHOT.fetchedAt,
  connection: { status: 'connected' }, areas: SNAPSHOT.areas, devices: SNAPSHOT.devices, entities: SNAPSHOT.entities.map(({ state: _, ...e }) => ({ ...e, platform: 'zha' })),
  states: SNAPSHOT.entities.map((e) => ({ entity_id: e.entity_id, state: e.state, last_updated: '2026-12-22T09:00:00Z' })),
  automations: [{ entity_id: 'automation.night_light', id: 'n1', name: 'Night light', entities: ['light.bed'] }] };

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
  test('one entity: where it is, what is bound to it, what uses it and when it last reported; no state', async () => {
    const r = await run(V1, ['entities', '--entity', 'light.bed']);
    expect(r.result.rows).toHaveLength(1);
    expect(r.result.rows[0]).toMatchObject({ id: 'abc:entity:light.bed', answer: 'present', available: 'ok', reported: '2026-12-22T09:00:00Z', device: 'abc:device:d_lamp', siblings: 0,
      area: 'abc:area:bedroom', integration: 'abc:integration:zha', room: 'upper/bed', floor: 'upper', bound_by: ['upper:lamp:bed-lamp'], used_by: ['abc:automation:n1'], stale: false });
    expect(r.out).not.toContain('7777');
    expect((await run(V1, ['entities', '--entity', 'light.nowhere'])).result.rows[0]).toMatchObject({ answer: 'absent' });
    expect((await run({ ...V1, connection: { status: 'lost' } }, ['entities', '--entity', 'light.nowhere'])).result.rows[0]).toMatchObject({ answer: 'unknown' });
    expect((await run(undefined, ['entities', '--entity', 'light.bed'])).result.rows[0]).toMatchObject({ answer: 'unknown', bound_by: ['upper:lamp:bed-lamp'] });
  });

  test('the entities of a floor: bound there or in its rooms, unbound ones too', async () => {
    const r = await run(V1, ['entities', '--floor', 'upstairs', '--fields', 'id,bound_by']);
    expect(r.result.rows.map((x: any) => [x.id.split(':').pop(), x.bound_by.length])).toEqual([['binary_sensor.bed_window', 1], ['sensor.bed_window_battery', 0], ['light.bed', 1], ['sensor.remote_battery', 0]].sort());
    expect((await run(V1, ['entities', '--entity', 'light.bed', '--room', 'hall'])).error.message).toMatch(/without room or floor/);
    expect((await run(V1, ['windows', '--entity', 'light.bed'])).error.message).toMatch(/entity goes with/);
  });

  test('--hide-ha: the same answers with numbers for ids and names', async () => {
    const secrets = /bed_window|light\.bed|light\.hall|d_sensor|d_remote|d_lamp|remote|Remote|Night|Window sensor|zha|abc|:area:(hall|bedroom)/;
    for (const topic of ['windows', 'batteries', 'links', 'entities']) {
      const open = await run(V1, [topic, '--limit', '100']), hid = await run(V1, [topic, '--limit', '100', '--hide-ha']);
      expect([topic, hid.result.total, hid.result.counts]).toEqual([topic, open.result.total, open.result.counts]);
      expect(open.out).toMatch(secrets);
      expect(hid.out).not.toMatch(secrets);
    }
    const b = await run(V1, ['batteries', '--floor', 'upstairs', '--hide-ha']), row = b.result.rows.find((x: any) => x.type === 'ha_device');
    expect(row).toMatchObject({ answer: 'present', room: 'upper/bed' });
    const one = await run(V1, ['entities', '--entity', row.battery, '--hide-ha']);
    expect(one.result.rows[0]).toMatchObject({ id: row.battery, class: 'battery', answer: 'present' });
    expect((await run(V1, ['entities', '--entity', 'light.bed', '--hide-ha'])).error.message).toMatch(/ids are hidden/);       // never "absent"
  });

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
