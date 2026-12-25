// "Links to Home Assistant" (#289): what is judged and what is kept back (src/ha/house-links.ts), the repair in the house
// file (src/app/links-logic.ts) and what the server remembers. A fake Home Assistant and made-up houses only.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { createHaApi } from '../src/app/ha-api.ts';
import { serveEditor } from '../src/app/server.ts';
import { relink } from '../src/app/links-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { identityFinder } from '../src/core/entity-identity.ts';
import { houseLinks, remember, type Known } from '../src/ha/house-links.ts';
import { usedEntities } from '../src/ha/match.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport, type RawHaData } from '../src/ha/snapshot.ts';
import { FAKE_TOKEN, startFakeHa } from './ha-fake.ts';

const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const HOUSE = readFileSync(join(import.meta.dir, 'fixtures/links/house.yaml'), 'utf8');
const NOW = Date.parse('2026-12-25T12:00:00Z'), ago = (h: number) => new Date(NOW - h * 3600e3).toISOString();

const caps = () => Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport;
const LINKED = ['light.living_room_ceiling', 'light.kitchen_spots', 'binary_sensor.front_door', 'sensor.kitchen_temperature'];
const st = (entity_id: string, state = 'on', at = ago(100)) => ({ entity_id, state, attributes: {}, last_changed: at, last_updated: at });
const base = (): Required<Pick<RawHaData, 'entities' | 'states'>> => ({
  entities: LINKED.map((e, i) => ({ entity_id: e, id: `r${i}`, unique_id: `u${i}`, platform: 'hue' })), states: LINKED.map((e) => st(e)),
});
const snap = (change: (r: ReturnType<typeof base>) => void = () => {}, o: { status?: 'connected' | 'disconnected'; caps?: CapabilityReport } = {}) => {
  const r = base(); change(r);
  return buildSnapshot({ areas: [], devices: [], ...r }, { instance: { id: 'ha:x', url: '', haVersion: null, name: null, timeZone: null }, revision: 1, fetchedAt: ago(0), updatedAt: ago(0),
    connection: { status: o.status ?? 'connected', since: ago(0), reason: null }, capabilities: o.caps ?? caps() });
};
const raw = parse(HOUSE), known = remember({}, snap(), LINKED, NOW);
const drop = (r: ReturnType<typeof base>, id: string) => { r.entities = r.entities.filter((e) => e.entity_id !== id); r.states = r.states.filter((s) => s.entity_id !== id); };
const check = (s: ReturnType<typeof snap> | null, k: Known = known, house = raw) => houseLinks(house, s, k, NOW);
const said = (l: ReturnType<typeof check>) => l.rows.map((r) => `${r.problem}:${r.entity}`);

describe('what is judged', () => {
  test('one of each, and an ordinary change of state is nothing', () => {
    expect(check(snap()).rows).toEqual([]);
    expect(check(snap((r) => { r.states[0] = st(LINKED[0]!, 'off', ago(0)); })).rows).toEqual([]);
    const l = check(snap((r) => {
      Object.assign(r.entities[0], { entity_id: 'light.lounge' }); Object.assign(r.states[0], { entity_id: 'light.lounge' });
      drop(r, 'light.kitchen_spots');
      r.states.find((s) => s.entity_id === 'binary_sensor.front_door')!.state = 'unavailable';
      Object.assign(r.entities.find((e) => e.entity_id === 'sensor.kitchen_temperature'), { disabled_by: 'user' });
      r.states = r.states.filter((s) => s.entity_id !== 'sensor.kitchen_temperature');
    }));
    expect(l).toMatchObject({ state: 'checked', linked: 4 });
    expect(said(l)).toEqual(['renamed:light.living_room_ceiling', 'gone:light.kitchen_spots', 'off:sensor.kitchen_temperature', 'unavailable:binary_sensor.front_door']);
    expect(l.rows[0]).toMatchObject({ to: 'light.lounge', paths: [['floors', 0, 'lamps', 0, 'entity']] });
    expect(l.rows[1]!.registered).toBe(true);
    expect(l.rows[3]!.since).toBe(ago(100));
  });

  test('a rename is known by the registry id, else the unique_id within its integration, never by the name', () => {
    const as = (o: object) => said(check(snap((r) => { drop(r, 'light.kitchen_spots'); r.entities.push({ entity_id: 'light.new_spots', id: 'r1', unique_id: 'u1', platform: 'hue', ...o }); r.states.push(st('light.new_spots')); })));
    expect(as({ unique_id: 'other' })).toEqual(['renamed:light.kitchen_spots']);
    expect(as({ id: 'other' })).toEqual(['renamed:light.kitchen_spots']);
    expect(as({ id: 'other', platform: 'zha' })).toEqual(['gone:light.kitchen_spots']);
    expect(as({ id: 'other', unique_id: 'other' })).toEqual(['gone:light.kitchen_spots']);
    expect(identityFinder([{ unique_id: 'a', platform: 'x' }, { unique_id: 'a', platform: 'y' }])({ unique_id: 'a' })).toBeNull();   // two could be meant
  });
});

describe('an outage or a restart changes nothing', () => {
  const nothing = (r: ReturnType<typeof base>) => { r.entities = []; r.states = []; };
  test('no connection, or only the last known data', () => {
    expect(check(null)).toEqual({ state: 'offline', linked: 4, rows: [] });
    expect(check(snap(nothing, { status: 'disconnected' }))).toMatchObject({ state: 'offline', rows: [] });
    const lost = snap(nothing, { status: 'disconnected' });
    expect(remember(known, lost, LINKED, NOW)).toBe(known);
  });
  test('unavailable since a restart, or for less than a day; or no state yet', () => {
    expect(check(snap((r) => { r.states = r.states.map((s) => ({ ...s, state: 'unavailable', last_changed: ago(0.1) })); })).rows).toEqual([]);
    expect(check(snap((r) => { r.states[0] = st(LINKED[0]!, 'unavailable', ago(20)); })).rows).toEqual([]);
    expect(check(snap((r) => { r.states = []; })).rows).toEqual([]);
    expect(check(snap((r) => { r.states[0] = st(LINKED[0]!, 'unknown', ago(90)); })).rows).toEqual([]);
  });
  test('an entity without a registry entry is missing while Home Assistant starts: gone only after hours', () => {
    const k: Known = { ...known, 'light.living_room_ceiling': { id: null, unique_id: null, platform: null, name: 'Ceiling', seen: ago(30) } };
    const without = (at: string) => snap((r) => { drop(r, 'light.living_room_ceiling'); r.states = r.states.map((s) => ({ ...s, last_changed: at })); });
    expect(check(without(ago(0.1)), k).rows).toEqual([]);
    expect(check(without(ago(0.1)), {}).rows).toEqual([]);
    expect(check(without(ago(8)), { ...k, 'light.living_room_ceiling': { ...k['light.living_room_ceiling']!, seen: ago(2) } }).rows).toEqual([]);
    expect(check(without(ago(8)), k).rows).toMatchObject([{ problem: 'gone', registered: false }]);
  });
  test('the registry could not be read, or it is another Home Assistant', () => {
    const c = { ...caps(), entities: { status: 'denied' as const, reason: 'x' } };
    expect(check(snap((r) => { r.entities = []; r.states = [st('light.other')]; }, { caps: c }))).toMatchObject({ state: 'partial', rows: [] });
    expect(check(snap((r) => { r.entities = []; r.states = [st('light.other')]; }))).toMatchObject({ state: 'elsewhere', rows: [] });
  });
});

test('identities: a missing one keeps its own, one no longer used goes, unless the same entity is linked under its new name', () => {
  expect(remember(known, snap(), LINKED, NOW)).toBe(known);
  const renamed = snap((r) => { r.entities[0].entity_id = r.states[0]!.entity_id = 'light.lounge'; drop(r, 'light.kitchen_spots'); });
  expect(remember(known, renamed, LINKED, NOW)).toBe(known);
  const after = remember(known, renamed, ['light.lounge', 'binary_sensor.front_door'], NOW);
  expect(Object.keys(after).sort()).toEqual(['binary_sensor.front_door', 'light.living_room_ceiling', 'light.lounge']);
  expect(said(check(renamed, after))).toContain('renamed:light.living_room_ceiling');           // undone: still recognised
  expect(remember(known, renamed, [], NOW)).toBe(known);                                          // a house read half written
});

describe('the repair', () => {
  const doc = (text = HOUSE) => HouseDocument.parse(text);
  test('changes only the entity, comments stay, and the row is gone', () => {
    const d = doc(), s = snap((r) => { r.entities[0].entity_id = r.states[0]!.entity_id = 'light.lounge'; });
    expect(said(check(s, known, d.raw()))).toEqual(['renamed:light.living_room_ceiling']);
    expect(relink(d, 'light.living_room_ceiling', 'light.lounge')).toBe(1);
    expect(d.toString()).toBe(HOUSE.replace('light.living_room_ceiling', 'light.lounge'));
    expect(check(s, known, d.raw()).rows).toEqual([]);
  });
  test('unlinking a lamp, a door and a room keeps the things', () => {
    const d = doc();
    for (const e of LINKED) relink(d, e, null);
    expect([...usedEntities(d.raw())]).toEqual([]);
    expect(d.raw().floors[0].lamps.map((l: any) => l.name)).toEqual(['Ceiling lamp', 'Kitchen spots']);
    expect(d.raw().floors[0].walls[2].openings[0].door).toEqual({ name: 'Front door' });
    expect(d.house({ dir: '.' }).floors[0]!.rooms).toHaveLength(2);
  });
  test('every place: two things, an alert\'s key, an installation history', () => {
    const more = HOUSE + `    furniture:
      - {id: tv, type: tv, entity: media_player.tv, kind: screen, at: [1, 1], alert: {light.kitchen_spots: On}}
      - {id: old, type: tv, kind: screen, at: [2, 1], installs: [{entity: light.kitchen_spots, to: 2024-01-01}, {entity: light.living_room_ceiling, from: 2024-01-01, note: new}]}
`;
    const d = doc(more);
    expect(relink(d, 'light.kitchen_spots', 'light.x')).toBe(2);
    expect(relink(d, 'light.living_room_ceiling', 'light.y')).toBe(2);
    const [tv, old] = d.raw().floors[0].furniture;
    expect(tv.alert).toEqual({ 'light.x': 'On' });
    expect(old.installs.map((i: any) => i.entity)).toEqual(['light.kitchen_spots', 'light.y']);       // the past stays as it was
    expect(old.installs[1].note).toBe('new');
    relink(d, 'light.x', null); relink(d, 'light.y', null);
    expect(d.raw().floors[0].furniture[0].alert).toBeUndefined();
    expect(d.raw().floors[0].furniture[1].installs[1].to).toBe('unknown');
    expect(usedEntities(d.raw()).has('light.y')).toBe(false);
  });
});

test('the server remembers who the links are, beside its settings, and only reads Home Assistant', async () => {
  const config = mkdtempSync(join(tmpdir(), 'hs-links-cfg-')), house = mkdtempSync(join(tmpdir(), 'hs-links-house-'));
  tmp.push(config, house);
  writeFileSync(join(house, 'house.yaml'), HOUSE);
  const fake = startFakeHa(FAKE_TOKEN, { full: true });
  const make = () => createHaApi({ dir: config, env: { HA_URL: fake.url, HA_TOKEN: FAKE_TOKEN }, houseDir: (n) => (n === 'home' ? house : undefined),
    houseRaw: (n) => (n === 'home' ? parse(readFileSync(join(house, 'house.yaml'), 'utf8')) : null) });
  const ask = async (api: ReturnType<typeof make>, name = 'home') => (await api.handle(new Request(`http://localhost/api/ha/links?house=${name}`, { headers: { host: 'localhost' } }))).json() as Promise<any>;
  let api = make();
  try {
    expect((await ask(api)).known['light.living_room_ceiling']).toMatchObject({ id: 'r1', unique_id: 'u1' });
    expect((await ask(api, 'other')).known).toEqual({});
    api.close();
    // renamed and removed while the editor was closed; another server finds both
    fake.reId('light.living_room_ceiling', 'light.lounge');
    fake.unregister('light.kitchen_spots');
    api = make();
    const { snapshot, known: k } = await ask(api);
    expect(houseLinks(raw, snapshot, k, Date.now()).rows.map((r) => [r.problem, r.entity, r.to])).toEqual([['renamed', 'light.living_room_ceiling', 'light.lounge'], ['gone', 'light.kitchen_spots', undefined]]);
    const files = readdirSync(join(config, 'known-entities'));
    expect(files).toHaveLength(1);
    const file = join(config, 'known-entities', files[0]!);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).not.toContain(FAKE_TOKEN);
    expect(readdirSync(house)).toEqual(['house.yaml']);
    expect(readFileSync(join(house, 'house.yaml'), 'utf8')).toBe(HOUSE);
    expect(fake.calls).toEqual([]);
    expect(fake.received.filter((m) => /call_service|save|activate|create|update|remove|delete/.test(m.type))).toEqual([]);
  } finally { api.close(); fake.stop(); }
});

test('a stopped server lets go of Home Assistant', async () => {
  const house = mkdtempSync(join(tmpdir(), 'hs-links-stop-')), had = { url: process.env.HA_URL, token: process.env.HA_TOKEN };
  tmp.push(house);
  writeFileSync(join(house, 'house.yaml'), HOUSE);
  const fake = startFakeHa(FAKE_TOKEN, { full: true });
  Object.assign(process.env, { HA_URL: fake.url, HA_TOKEN: FAKE_TOKEN });
  try {
    const server = serveEditor(() => new Map([['home', house]]), 0, true, house, false, { agent: { codex: false, claude: { bin: '/nonexistent/claude' } } });
    try {
      expect((await fetch(new URL('/api/ha/links?house=home', server.url))).status).toBe(200);
      expect(fake.openSockets).toBeGreaterThan(0);
    } finally { await server.stop(true); }
    for (let i = 0; i < 100 && fake.openSockets; i++) await Bun.sleep(20);
    expect(fake.openSockets).toBe(0);
  } finally {
    for (const [k, v] of [['HA_URL', had.url], ['HA_TOKEN', had.token]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fake.stop();
  }
});
