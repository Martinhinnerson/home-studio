import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { loadHouse } from '../src/core/index.ts';
import { troubleInput, troubleshoot, troubleText, unavailableSince } from '../src/core/troubleshoot.ts';

const fx = join(import.meta.dir, 'fixtures/troubleshoot/house.yaml');
const loaded = loadHouse(readFileSync(fx, 'utf8'), { dir: join(import.meta.dir, 'fixtures/troubleshoot'), lenient: true });
const NOW = Date.parse('2026-12-23T12:00:00Z');
const iso = (minAgo: number) => new Date(NOW - minAgo * 60e3).toISOString();
type E = { entity_id: string; name?: string; device_id?: string; platform?: string; state: string; device_class?: string; last_changed?: string; last_updated?: string; last_reported?: string; attributes?: any; area_id?: string };
const ok = (id: string, dev: string, platform: string, extra: Partial<E> = {}): E => ({ entity_id: id, device_id: dev, platform, state: 'on', last_changed: iso(30), last_updated: iso(5), last_reported: iso(5), ...extra });
const down = (id: string, dev: string, platform: string, minAgo: number): E => ({ entity_id: id, device_id: dev, platform, state: 'unavailable', last_changed: iso(minAgo), last_updated: iso(minAgo) });
const run = (snap: any) => troubleshoot(loaded.house, loaded.document.raw(), troubleInput({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), areas: [{ area_id: 'garage', name: 'Garage' }], ...snap }, NOW));
const dev = (id: string, integration: string, extra: any = {}) => ({ id, name: id, integration, area_id: null, ...extra });

test('all healthy: no findings', () => {
  const r = run({ devices: [dev('d1', 'zha'), dev('d2', 'zha')], entities: [ok('light.garage_a', 'd1', 'zha'), ok('sensor.garage_temp', 'd2', 'zha', { state: '19.5' })] });
  expect(r.devices).toEqual([]); expect(r.incidents).toEqual([]);
  expect(troubleText(r)).toContain('no problems');
});

test('common outage: one integration unavailable together is one incident, devices located', () => {
  const r = run({
    devices: [dev('g1', 'tuya'), dev('g2', 'tuya'), dev('g3', 'tuya'), dev('l1', 'zha')],
    entities: [down('light.garage_a', 'g1', 'tuya', 42), down('light.garage_b', 'g2', 'tuya', 41), down('sensor.garage_temp', 'g3', 'tuya', 43), ok('light.living', 'l1', 'zha')],
  });
  expect(r.incidents).toHaveLength(1);
  expect(r.incidents[0]).toMatchObject({ cause: 'integration outage', confidence: 'high' });
  expect(r.incidents[0].devices).toEqual(['g1', 'g2', 'g3']);
  expect(r.devices).toHaveLength(3);
  for (const d of r.devices) {
    expect(d.causes[0]).toMatchObject({ cause: 'integration outage', incident: 'integration:tuya' });
    expect(d.observations[0].kind).toBe('unavailable');
    expect(d.place).toMatchObject({ floor: 'ground', room: 'garage', roomName: 'Garage', source: 'house' });
  }
  expect(r.devices.find((d) => d.device === 'g1')!.place.position).toEqual([6, 1]);
  expect(r.groups.find((g) => g.scope === 'room')).toMatchObject({ name: 'Garage', problem: 3, total: 3, text: '3 of 3 devices in Garage unavailable' });
  expect(troubleText(r)).toContain('INCIDENT integration outage');
});

test('unavailable at very different times is not one outage', () => {
  const r = run({
    devices: [dev('g1', 'tuya'), dev('g2', 'tuya')],
    entities: [down('light.garage_a', 'g1', 'tuya', 600), down('light.garage_b', 'g2', 'tuya', 20)],
  });
  expect(r.incidents).toEqual([]);
  expect(r.devices.map((d) => d.causes[0].cause)).toEqual(['single device offline', 'single device offline']);
});

test('single stale sensor: only it is flagged, with its age; observation apart from cause', () => {
  const r = run({
    devices: [dev('d1', 'zha'), dev('d2', 'zha'), dev('d3', 'zha')],
    entities: [ok('light.garage_a', 'd1', 'zha'), ok('sensor.living_temp', 'd3', 'zha', { state: '21' }),
      ok('sensor.garage_temp', 'd2', 'zha', { state: '19', last_updated: iso(60 * 30), last_reported: iso(60 * 30), attributes: { unit_of_measurement: '°C' } })],
  });
  expect(r.devices).toHaveLength(1);
  const d = r.devices[0];
  expect(d.device).toBe('d2');
  expect(d.observations).toHaveLength(1);
  expect(d.observations[0]).toMatchObject({ kind: 'stale', entity: 'sensor.garage_temp', ageSec: 30 * 3600 });
  expect(d.observations[0].text).toContain('30 h');
  expect(d.causes).toMatchObject([{ cause: 'single stale sensor', confidence: 'medium' }]);
  expect(d.place).toMatchObject({ room: 'garage', position: [9, 4] });
});

test('low battery: observed value, cause battery; healthy battery is no finding', () => {
  const r = run({
    devices: [dev('b1', 'zha'), dev('b2', 'zha')],
    entities: [ok('sensor.garage_temp', 'b1', 'zha', { state: '20' }), ok('sensor.garage_temp_battery', 'b1', 'zha', { state: '7', device_class: 'battery' }),
      ok('sensor.living_temp', 'b2', 'zha', { state: '20' }), ok('sensor.living_temp_battery', 'b2', 'zha', { state: '80', device_class: 'battery' })],
  });
  expect(r.devices.map((d) => d.device)).toEqual(['b1']);
  expect(r.devices[0].observations).toMatchObject([{ kind: 'battery', value: 7, text: 'battery 7%' }]);
  expect(r.devices[0].causes).toMatchObject([{ cause: 'battery', confidence: 'high' }]);
});

test('unavailable with low battery and weak signal: both causes with evidence', () => {
  const r = run({
    devices: [dev('b1', 'zha'), dev('o', 'zha')],
    entities: [down('sensor.garage_temp', 'b1', 'zha', 90), ok('sensor.garage_temp_battery', 'b1', 'zha', { state: '4', device_class: 'battery' }),
      ok('sensor.garage_temp_rssi', 'b1', 'zha', { state: '-92', device_class: 'signal_strength' }), ok('light.living', 'o', 'zha')],
  });
  const d = r.devices[0];
  expect(d.observations.map((o) => o.kind).sort()).toEqual(['battery', 'signal', 'unavailable']);
  expect(d.observations.find((o) => o.kind === 'signal')!.text).toBe('rssi -92 dBm');
  expect(d.causes.map((c) => c.cause).sort()).toEqual(['battery', 'weak signal']);
});

test('hub down: devices behind a via_device hub that is unavailable', () => {
  const r = run({
    devices: [dev('hub', 'hue'), dev('k1', 'zigbee', { via_device_id: 'hub' }), dev('k2', 'zigbee', { via_device_id: 'hub' }), dev('l1', 'zha')],
    entities: [down('sensor.hub_status', 'hub', 'hue', 15), down('light.garage_a', 'k1', 'zigbee', 15), down('light.garage_b', 'k2', 'zigbee', 15), ok('light.living', 'l1', 'zha')],
  });
  const inc = r.incidents.find((i) => i.cause === 'hub/router down')!;
  expect(inc).toMatchObject({ id: 'hub:hub', confidence: 'high', devices: ['hub', 'k1', 'k2'] });
  expect(r.devices.find((d) => d.device === 'k1')!.causes[0]).toMatchObject({ cause: 'hub/router down', incident: 'hub:hub' });
});

test('cli: --json from a snapshot file, no network', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ts-'));
  try {
    const f = join(dir, 'snap.json');
    writeFileSync(f, JSON.stringify({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), devices: [dev('g1', 'tuya'), dev('g2', 'tuya')], entities: [down('light.garage_a', 'g1', 'tuya', 5), down('light.garage_b', 'g2', 'tuya', 5)] }));
    const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'troubleshoot', fx, '--snapshot', f, '--json'], { env: { ...process.env, HOME_STUDIO_CACHE: join(dir, 'c') } });
    expect(p.exitCode).toBe(0);
    const j = JSON.parse(p.stdout.toString());
    expect(j.incidents[0].cause).toBe('integration outage');
    expect(j.devices).toHaveLength(2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('history: unavailable-since is the last transition, not last_changed', () => {
  const snap = { devices: [dev('g1', 'tuya')], entities: [{ ...down('light.garage_a', 'g1', 'tuya', 5) }] };   // last_changed 5 min ago (a heartbeat)
  const pts = (a: [number, string][]) => a.map(([m, state]) => ({ state, at: iso(m) }));
  const h = { 'light.garage_a': pts([[300, 'on'], [200, 'unavailable'], [120, 'on'], [90, 'unavailable'], [60, 'unavailable'], [5, 'unavailable']]) };
  const r = troubleshoot(loaded.house, loaded.document.raw(), troubleInput({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), areas: [], ...snap }, NOW), { history: h });
  const o = r.devices[0].observations[0];
  expect(o).toMatchObject({ since: iso(90), ageSec: 90 * 60, sinceSource: 'history' });
  expect(o.text).toContain('from the history');
  // the run reaches the first point: only a lower bound
  const r2 = troubleshoot(loaded.house, loaded.document.raw(), troubleInput({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), areas: [], ...snap }, NOW), { history: { 'light.garage_a': pts([[100, 'unavailable'], [50, 'unavailable']]) } });
  expect(r2.devices[0].observations[0]).toMatchObject({ since: iso(100), sinceAtLeast: true });
  expect(r2.devices[0].observations[0].text).toContain('since at least');
  // no history for it: last_changed, flagged as such
  const r3 = troubleshoot(loaded.house, loaded.document.raw(), troubleInput({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), areas: [], ...snap }, NOW), { history: { 'other.x': [] } });
  expect(r3.devices[0].observations[0]).toMatchObject({ since: iso(5), sinceSource: 'last_changed' });
  expect(unavailableSince(pts([[10, 'on']]))).toBeNull();
});

test('history shifts the outage window: devices out together by history form one incident', () => {
  const snap = { devices: [dev('g1', 'tuya'), dev('g2', 'tuya')], entities: [down('light.garage_a', 'g1', 'tuya', 1), down('light.garage_b', 'g2', 'tuya', 2)] };
  const h = { 'light.garage_a': [{ state: 'on', at: iso(500) }, { state: 'unavailable', at: iso(300) }], 'light.garage_b': [{ state: 'on', at: iso(500) }, { state: 'unavailable', at: iso(299) }] };
  const r = troubleshoot(loaded.house, loaded.document.raw(), troubleInput({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), areas: [], ...snap }, NOW), { history: h });
  expect(r.incidents[0].evidence.join(' ')).toContain('5 h ago');
});

test('cli: --history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ts-'));
  try {
    writeFileSync(join(dir, 'snap.json'), JSON.stringify({ instance: 'x', fetchedAt: new Date(NOW).toISOString(), areas: [], devices: [dev('g1', 'tuya')], entities: [down('light.garage_a', 'g1', 'tuya', 5)] }));
    writeFileSync(join(dir, 'h.json'), JSON.stringify({ start: iso(600), end: iso(0), history: { 'light.garage_a': [{ state: 'on', at: iso(400) }, { state: 'unavailable', at: iso(240) }] } }));
    const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'troubleshoot', fx, '--snapshot', join(dir, 'snap.json'), '--history', join(dir, 'h.json'), '--now', new Date(NOW).toISOString(), '--json'], { env: { ...process.env, HOME: dir } });
    expect(JSON.parse(p.stdout.toString()).devices[0].observations[0]).toMatchObject({ since: iso(240), sinceSource: 'history' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('mesh topology: devices behind a down Zigbee router are one "router down" incident (parent by ieee, id, neighbor list)', () => {
  const r = troubleshoot(loaded.house, loaded.document.raw(), troubleInput(JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/troubleshoot/mesh.json'), 'utf8')), NOW));
  expect(r.incidents).toHaveLength(1);
  expect(r.incidents[0]).toMatchObject({ id: 'router:r1', cause: 'hub/router down', confidence: 'high', devices: ['e1', 'e2', 'r1'] });
  expect(r.incidents[0].evidence.join(' ')).toContain('router Garage router itself is unavailable');
  expect(r.incidents[0].summary).toContain('router Garage router');
  expect(r.devices.map((d) => d.device).sort()).toEqual(['e1', 'e2', 'r1']);
  for (const d of r.devices.filter((x) => x.device !== 'r1')) expect(d.causes[0]).toMatchObject({ cause: 'hub/router down', incident: 'router:r1' });
  // e3 prefers the better route (r2, up); e4 names r2: neither is a problem
  expect(r.devices.some((d) => d.device === 'e3' || d.device === 'e4')).toBe(false);
});

test('mesh topology: without parent info the coordinator (via_device) is still the hub', () => {
  const snap = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/troubleshoot/mesh.json'), 'utf8'));
  for (const e of snap.entities) delete e.attributes;
  const r = troubleshoot(loaded.house, loaded.document.raw(), troubleInput(snap, NOW));
  expect(r.incidents.every((i) => i.id.startsWith('hub:'))).toBe(true);
});
