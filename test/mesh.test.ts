// The saved radio map (#968): both formats read, what it says, where the devices are, and what a broken file does.
// The fixtures are made up from the sources named in src/core/mesh.ts: the same eight devices in both.
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMesh } from '../src/cli/mesh.ts';
import { loadHouse } from '../src/core/index.ts';
import { housePlaces, ieeeOf, keepPlaces, keptMesh, mapAge, MESH_LIMITS, MeshFileError, meshReport, placeByHand, placeMesh, readMeshFile, withRegistry, type MeshMap } from '../src/core/mesh.ts';

const file = (n: string) => join(import.meta.dir, 'fixtures/mesh', n), text = (n: string) => readFileSync(file(n), 'utf8');
const NOW = Date.parse('2026-12-29T12:00:00Z');
const z2m = () => readMeshFile(text('z2m-networkmap.json'), { now: NOW }), zha = () => readMeshFile(text('zha-devices.json'), { now: NOW });
const loaded = loadHouse(text('house.yaml'), { lenient: true }), where = housePlaces(loaded.house, loaded.document.raw()), ha = JSON.parse(text('ha.json'));
const at = (i: number) => '00124b00000000' + (0xc0 + i).toString(16);
const [HUB, PLUG, LAMP, DOOR, MOTION, LEAK, CLIMATE, BUTTON] = [0, 1, 2, 3, 4, 5, 6, 7].map(at) as [string, string, string, string, string, string, string, string];
const codeOf = (t: string, o = { now: NOW }) => { try { readMeshFile(t, o); return 'read'; } catch (e) { return e instanceof MeshFileError ? e.code : `threw ${e}`; } };
/** A map from rows "reporter < neighbour quality relation". */
const made = (nodes: Record<string, string>, rows: [string, string, number, number][]): MeshMap => readMeshFile(JSON.stringify({
  nodes: Object.entries(nodes).map(([n, type]) => ({ ieeeAddr: '0x' + n.repeat(16), friendlyName: n, type, networkAddress: parseInt(n, 16) })),
  links: rows.map(([to, from, lqi, relationship]) => ({ source: { ieeeAddr: '0x' + from.repeat(16) }, target: { ieeeAddr: '0x' + to.repeat(16) }, lqi, relationship })) }), { now: NOW });
const way = (m: MeshMap, n: string) => meshReport(m).ways.find((w) => w.ieee === n.repeat(16))!;

test('the two formats give the same network', () => {
  const a = z2m(), b = zha();
  expect(a.nodes.map((n) => [n.ieee, n.name, n.role])).toEqual(b.nodes.map((n) => [n.ieee, n.name, n.role]));
  expect(a.nodes.map((n) => n.role)).toEqual(['coordinator', 'router', 'router', 'end_device', 'end_device', 'end_device', 'end_device', 'end_device']);
  const sorted = (m: MeshMap) => [...m.readings].sort((x, y) => (x.to + x.from < y.to + y.from ? -1 : 1));
  expect(sorted(a)).toEqual(sorted(b));
  expect(a.readings).toHaveLength(11);
  expect([a.source, b.source]).toEqual(['zigbee2mqtt', 'zha']);
  expect(b.nodes[1]!.entities).toEqual(['switch.hall_plug', 'sensor.hall_plug_power']);
  // the MQTT answer, its data, the map alone; the websocket answer or its list alone
  const v = JSON.parse(text('z2m-networkmap.json'));
  for (const part of [v.data, v.data.value]) expect(readMeshFile(JSON.stringify(part), { now: NOW })).toEqual(a);
  expect(readMeshFile(JSON.stringify(JSON.parse(text('zha-devices.json')).result), { now: NOW })).toEqual(b);
});

test('addresses in every spelling, and none that mean "not known"', () => {
  for (const s of ['0x00124B00000000C0', '00:12:4b:00:00:00:00:c0', '00124b00000000c0']) expect(ieeeOf(s)).toBe(HUB);
  for (const s of ['0x0000000000000000', '0xffffffffffffffff', '0x12', 'constructor', 7, null, '0x00124b00000000c0<b>']) expect(ieeeOf(s)).toBeNull();
});

test('a pair is as good as the weaker of what the two heard, and both numbers stay', () => {
  const r = meshReport(z2m()), l = r.links.find((x) => x.a === HUB && x.b === PLUG)!;
  expect(l).toEqual({ a: HUB, b: PLUG, at_a: 180, at_b: 150, lqi: 150, quality: 'good' });
  expect(r.links).toHaveLength(8);
  expect(r.links.find((x) => x.a === HUB && x.b === LAMP)).toMatchObject({ lqi: 20, quality: 'poor' });
});

test('who talks through whom: a good detour goes before a poor straight link', () => {
  const r = meshReport(z2m()), by = new Map(r.ways.map((w) => [w.ieee, w]));
  expect(r.coordinator).toBe(HUB);
  expect(by.get(HUB)).toMatchObject({ via: null, hops: 0 });
  expect(by.get(LAMP)).toMatchObject({ path: [LAMP, PLUG, HUB], hops: 2, weakest: 90 });
  expect(by.get(LEAK)!.path).toEqual([LEAK, LAMP, PLUG, HUB]);
  // the device behind one weak link stands out, and only it
  expect(r.ways.filter((w) => w.weak).map((w) => [w.ieee, w.weak, w.weakest])).toEqual([[MOTION, 'own', 30]]);
  expect(r.ways.some((w) => w.told)).toBe(false);
});

test('the way the devices tell of themselves goes before the one worked out', () => {
  const by = new Map(meshReport(zha()).ways.map((w) => [w.ieee, w]));
  expect(by.get(LAMP)).toMatchObject({ path: [LAMP, HUB], told: true, weak: 'own', weakest: 20 });
  expect(by.get(CLIMATE)).toMatchObject({ path: [CLIMATE, LAMP, HUB], weak: 'further', weakest: 20 });
  // a route that goes in a ring, or over a link that is not there, is not followed
  const m = zha();
  m.next = { [PLUG]: LAMP, [LAMP]: PLUG };
  expect(meshReport(m).ways.find((w) => w.ieee === LAMP)).toMatchObject({ path: [LAMP, PLUG, HUB] });
  m.next = { [LAMP]: DOOR };
  expect(meshReport(m).ways.find((w) => w.ieee === LAMP)!.told).toBeUndefined();
});

test('a battery device talks to its parent only, whoever else hears it', () => {
  const m = made({ a: 'Coordinator', b: 'Router', c: 'EndDevice' }, [['a', 'b', 200, 2], ['b', 'c', 35, 1], ['a', 'c', 220, 3]]);
  expect(way(m, 'c')).toMatchObject({ hops: 2, weak: 'own' });
  const none = made({ a: 'Coordinator', b: 'Router', c: 'EndDevice', d: 'EndDevice' }, [['a', 'b', 200, 2], ['a', 'd', 90, 3]]);
  expect(way(none, 'd')).toMatchObject({ hops: 1 });                       // no parent told: the link there is
  expect(way(none, 'c')).toEqual({ ieee: 'c'.repeat(16), via: null, link: null, hops: null, path: [], weakest: null });
});

test('routers that others hang on, the worst first', () => {
  const cuts = meshReport(z2m()).cuts;
  expect(cuts.map((c) => [c.ieee, c.routers, c.devices])).toEqual([[PLUG, [], [MOTION, BUTTON]], [LAMP, [], [LEAK, CLIMATE]]]);
  const chain = meshReport(made({ a: 'Coordinator', b: 'Router', c: 'Router', d: 'EndDevice' }, [['a', 'b', 200, 2], ['b', 'c', 150, 2], ['c', 'd', 150, 1]]));
  expect(chain.cuts.map((c) => [c.ieee[0], c.routers.map((x) => x[0]), c.devices.map((x) => x[0])])).toEqual([['b', ['c'], ['d']], ['c', [], ['d']]]);
  // no coordinator in the file: links, and no ways
  const lost = meshReport(made({ b: 'Router', c: 'Router' }, [['b', 'c', 150, 2]]));
  expect([lost.coordinator, lost.links.length, lost.ways.map((w) => w.hops), lost.cuts]).toEqual([null, 1, [null, null], []]);
});

test('placed by address through Home Assistant to the bound thing; the rest are listed, never guessed', () => {
  const bare = placeMesh(z2m(), where);
  expect(bare.placed.size).toBe(0);
  expect(bare.unplaced.every((u) => u.why === 'unknown')).toBe(true);
  // the same names are offers
  expect(bare.unplaced.find((u) => u.ieee === PLUG)!.offers).toEqual([{ id: 'hall_plug', name: 'Hall plug', because: 'name' }]);
  expect(bare.unplaced.find((u) => u.ieee === BUTTON)!.offers).toEqual([]);
  for (const map of [withRegistry(z2m(), ha), zha()]) {
    const { placed, unplaced } = placeMesh(map, where);
    expect([...placed].map(([k, p]) => [k, p.floor, p.at, p.by])).toEqual([[PLUG, 'ground', [6, 4], 'entity'], [LAMP, 'upper', [4, 2], 'entity'], [DOOR, 'ground', [6.5, 0], 'entity'],
      [MOTION, 'ground', [9.6, 6.6], 'entity'], [LEAK, 'upper', [8, 2], 'entity'], [CLIMATE, 'upper', [0.3, 5], 'entity']]);
    expect(placed.get(LAMP)!.z).toBeCloseTo(3.6);
    expect(unplaced.map((u) => [u.ieee, u.why, u.offers.map((o) => [o.id, o.because])])).toEqual([[HUB, 'unknown', [['stick', 'coordinator']]], [BUTTON, 'unbound', []]]);
  }
  // a person says where; an id that is gone from the house is not used
  const said = placeByHand(zha(), HUB, 'stick');
  expect(placeMesh(said, where).placed.get(HUB)).toMatchObject({ at: [1, 6], by: 'hand' });
  expect(placeMesh(placeByHand(said, HUB, 'gone'), where).placed.has(HUB)).toBe(false);
  expect(placeByHand(said, HUB, null)).toEqual(zha());
  expect(keepPlaces(z2m(), said).places).toEqual({ [HUB]: 'stick' });
});

test('one device bound in two places, or only to a room, is not placed', () => {
  const two = text('house.yaml').replace('entity: light.bed_lamp,', 'entity: sensor.bed_humidity,').replace('{key: living, name: Living room,', '{key: living, name: Living room, temperature: event.garage_button,');
  const l = loadHouse(two, { lenient: true }), { unplaced } = placeMesh(zha(), housePlaces(l.house, l.document.raw()));
  expect(unplaced.find((u) => u.ieee === CLIMATE)).toMatchObject({ why: 'several', offers: [{ because: 'entity' }, { because: 'entity' }] });
  expect(unplaced.find((u) => u.ieee === BUTTON)).toMatchObject({ why: 'room', room: 'Living room' });
});

test('the registry: only the address in a unique id counts, and only from the two integrations', () => {
  const reg = (platform: string, unique_id: string) => withRegistry(z2m(), { entities: [{ entity_id: 'switch.x', unique_id, platform, device_id: 'd' }, { entity_id: 'sensor.y', unique_id: null, platform, device_id: 'd' }] }).nodes[1]!.entities;
  expect(reg('mqtt', `0x${PLUG}_switch_zigbee2mqtt`)).toEqual(['sensor.y', 'switch.x']);
  expect(reg('zha', `${PLUG.match(/../g)!.join(':')}-1-6`)).toEqual(['sensor.y', 'switch.x']);
  expect(reg('hue', `0x${PLUG}_switch`)).toBeUndefined();
  expect(reg('mqtt', 'Hall plug')).toBeUndefined();
  for (const odd of [null, {}, { entities: 'x' }, { entities: [null, 3, { entity_id: 5 }] }]) expect(withRegistry(z2m(), odd as any)).toEqual(z2m());
});

test('the age: by when a device was last heard, else the file, else when it came in; never from the future', () => {
  const m = z2m();
  expect([m.taken, m.taken_from, mapAge(m, NOW)]).toEqual(['2026-12-17T10:00:00.000Z', 'devices', { n: 12, unit: 'day' }]);
  const bare = JSON.parse(text('z2m-networkmap.json')).data.value;
  for (const n of bare.nodes) n.lastSeen = NOW + 1e9;
  const t = JSON.stringify(bare);
  expect(readMeshFile(t, { now: NOW, fileTime: NOW - 5 * 3600e3 })).toMatchObject({ taken_from: 'file', taken: '2026-12-29T07:00:00.000Z' });
  expect(readMeshFile(t, { now: NOW, fileTime: NOW + 1e9 })).toMatchObject({ taken_from: 'import', taken: '2026-12-29T12:00:00.000Z' });
  expect(mapAge({ ...m, taken: new Date(NOW + 5e6).toISOString() }, NOW)).toEqual({ n: 0, unit: 'minute' });
});

test('a file that is something else, broken or huge says so and never throws anything else', () => {
  expect(codeOf('')).toBe('json');
  expect(codeOf('{"nodes": [')).toBe('json');
  expect(codeOf('digraph G {}')).toBe('picture');
  expect(codeOf(JSON.stringify({ data: { type: 'graphviz', value: 'digraph G {\n}' }, status: 'ok' }))).toBe('picture');
  expect(codeOf(JSON.stringify({ data: {}, status: 'error', error: 'x' }))).toBe('failed');
  for (const v of [null, 1, 'x', [], {}, [1], { data: null }, { data: { value: null } }, { result: 5 }, [{ ieee: 'x' }]]) expect(codeOf(JSON.stringify(v))).toBe('format');
  expect(codeOf(JSON.stringify({ nodes: [], links: [] }))).toBe('empty');
  expect(codeOf(JSON.stringify({ nodes: [null, 5, { ieeeAddr: {} }], links: [null, { source: 3 }] }))).toBe('empty');
  expect(codeOf(JSON.stringify([{ ieee: '00:12:4b:00:00:00:00:c0', neighbors: 'x', routes: 7, entities: { a: 1 } }]))).toBe('no-links');
  expect(codeOf('['.repeat(200_000))).toBe('json');
  expect(codeOf(' '.repeat(MESH_LIMITS.bytes + 1))).toBe('size');
  const nodes = Array.from({ length: MESH_LIMITS.nodes + 1 }, (_, i) => ({ ieeeAddr: '0x' + (i + 1).toString(16).padStart(16, '0'), type: 'Router' }));
  expect(codeOf(JSON.stringify({ nodes, links: [] }))).toBe('many');
  const few = nodes.slice(0, 300), links = few.flatMap((a) => few.slice(0, 150).map((b) => ({ source: b, target: a, lqi: 9, relationship: 2 })));
  expect(codeOf(JSON.stringify({ nodes: few, links }))).toBe('many');
});

test('broken rows are left out and counted; names are one short line of text', () => {
  const v = JSON.parse(text('z2m-networkmap.json')).data.value, last = v.links.length;
  v.nodes.push({ ieeeAddr: 'nonsense' }, { ...v.nodes[1] });
  v.links.push({ ...v.links[0], lqi: 300 }, { ...v.links[0], relationship: 4 }, { ...v.links[0], source: { ieeeAddr: '0x1111111111111111' } }, { ...v.links[0] }, {});
  v.nodes[1].friendlyName = `<img src=x onerror=alert(1)>\n\u202egnp\u0000${'x'.repeat(500)}`;
  v.nodes[2].friendlyName = { toString: 'no' };
  v.nodes[3].type = 'constructor';
  const m = readMeshFile(JSON.stringify(v), { now: NOW });
  expect([m.readings.length, m.dropped]).toEqual([last, { nodes: 2, links: 5 }]);
  expect(m.nodes[1]!.name).toStartWith('<img src=x onerror=alert(1)> gnp xxx');
  expect([...m.nodes[1]!.name].length).toBe(MESH_LIMITS.name);
  expect([m.nodes[2]!.name, m.nodes[3]!.role]).toEqual([`0x${LAMP}`, 'unknown']);
});

test('a kept map comes back as it was, and a tampered one is checked like a new file', () => {
  for (const m of [zha(), placeByHand(withRegistry(z2m(), ha), HUB, 'stick')]) expect(keptMesh(JSON.parse(JSON.stringify(m)))).toEqual(m);
  const m = zha();
  for (const v of [null, [], {}, { ...m, version: 2 }, { ...m, taken: 'x' }, { ...m, source: 'x' }, { ...m, nodes: 5 }, { ...m, readings: null }]) expect(keptMesh(v)).toBeNull();
  expect(keptMesh({ ...m, places: { [HUB]: 5, nonsense: 'a', __proto__: 'x' }, next: { [HUB]: 'x' } })).toEqual({ ...m, next: undefined } as any);
});

// ---- the command -------------------------------------------------------------------------------------------------------

let dir = '';
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'hs-mesh-')); for (const f of ['house.yaml', 'z2m-networkmap.json', 'zha-devices.json', 'ha.json']) cpSync(file(f), join(dir, f)); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
async function run(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [], err: string[] = [], a = spyOn(console, 'log').mockImplementation((...x) => { out.push(x.join(' ')); }), b = spyOn(console, 'error').mockImplementation((...x) => { err.push(x.join(' ')); });
  try { return { code: await runMesh(args, NOW), out: out.join('\n'), err: err.join('\n') }; } finally { a.mockRestore(); b.mockRestore(); }
}

test('home-studio mesh: reads, keeps beside the house, never in it', async () => {
  const house = join(dir, 'house.yaml'), before = readFileSync(house, 'utf8'), side = join(dir, 'house.mesh.json');
  expect(await run(house)).toMatchObject({ code: 2, err: expect.stringContaining('no radio map yet') });
  const r = await run(house, '--from', join(dir, 'z2m-networkmap.json'), '--snapshot', join(dir, 'ha.json'));
  expect(r.code).toBe(0);
  expect(r.out).toContain('map from 12 days ago (Zigbee2MQTT; by when its devices were last heard)');
  expect(r.out).toContain('8 device(s), 8 link(s), 6 placed in the house');
  expect(r.out).toMatch(/Hall motion .*through Hall plug {2}link 30 poor {2}WEAK/);
  expect(r.out).toMatch(/Garage button .*nothing in the house has one of its entities/);
  expect(r.out).toContain('may be Zigbee stick (stick): --place');
  expect(statSync(side).mode & 0o077).toBe(0);
  expect((await run(house, '--place', `0x${HUB}=stick`)).out).not.toContain('may be');
  const j = JSON.parse((await run(house, '--json')).out);
  expect([j.version, j.age, j.coordinator]).toEqual([1, { n: 12, unit: 'day' }, `0x${HUB}`]);
  expect(j.devices[0].place).toEqual({ id: 'stick', name: 'Zigbee stick', floor: 'ground', at: [1, 6], by: 'hand' });
  expect(j.unplaced.map((u: any) => u.address)).toEqual([`0x${BUTTON}`]);
  // what a person said stays when a newer map comes
  expect((await run(house, '--from', join(dir, 'zha-devices.json'))).out).toContain('7 placed in the house');
  for (const [args, said] of [[['--place', 'x=stick'], 'the address of a device'], [['--place', `0x${HUB}=nothing`], "nothing with the id 'nothing'"], [['--from', house], 'not JSON'], [['--what'], 'unknown flag'], [['--from'], 'needs a file']] as const)
    expect(await run(house, ...args)).toMatchObject({ code: 2, err: expect.stringContaining(said) });
  expect(JSON.parse(readFileSync(side, 'utf8')).places).toEqual({ [HUB]: 'stick' });
  writeFileSync(side, '{broken');
  expect(await run(house)).toMatchObject({ code: 2, err: expect.stringContaining('is not a radio map') });
  expect((await run(house, '--remove')).code).toBe(0);
  expect(existsSync(side)).toBe(false);
  expect(readFileSync(house, 'utf8')).toBe(before);
});

test('without a time in the map, the date of the file', async () => {
  const v = JSON.parse(text('z2m-networkmap.json'));
  for (const n of v.data.value.nodes) delete n.lastSeen;
  const f = join(dir, 'untimed.json');
  writeFileSync(f, JSON.stringify(v));
  utimesSync(f, new Date(NOW - 40 * 86400e3), new Date(NOW - 40 * 86400e3));
  const r = await run(join(dir, 'house.yaml'), '--from', f);
  expect(r.out).toContain("map from 40 days ago (Zigbee2MQTT; by the file's date)  OLD");
});
