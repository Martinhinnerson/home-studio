import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { deriveEntities, derivedPayload, exceptRooms, haEntitiesOf, type DerivedEntity } from '../src/core/derived-entities.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport } from '../src/ha/snapshot.ts';
import { applyPlan, makePlan, status } from '../src/io/publish-flow.ts';
import { LocalTarget } from '../src/io/publish-target.ts';
import { planHash } from '../src/core/publish-plan.ts';
import { makeDraft } from '../src/cli/publish.ts';
import { runEntities } from '../src/cli/entities.ts';

const tmp: string[] = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'hs-derived-')); tmp.push(d); return d; };
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const OPT = `ha_entities:
  room: [area, volume, ceiling_height, open_windows]
  floor: [area, open_windows]
  house: [floor_area, open_windows, model_freshness]
`;
const body = (o: { name?: string; x?: number; ceiling?: string } = {}) => `house: Derived fixture
defaults: {height: 2.5}
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.4${o.ceiling ? `\n    ceiling: ${o.ceiling}` : ''}
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2, entity: binary_sensor.win_hall}]}
      - {from: [8, 0], to: [8, 5], openings: [{type: window, offset: 1, width: 1.2, entity: binary_sensor.win_kitchen}, {type: window, offset: 3, width: 1, entity: binary_sensor.win_kitchen}]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [${o.x ?? 4}, 0], to: [${o.x ?? 4}, 5]}
    rooms:
      - {key: hall, name: ${o.name ?? 'Hall'}, rects: [[0, 0, ${o.x ?? 4}, 5]]}
      - {key: kitchen, name: Kitchen, rects: [[${o.x ?? 4}, 0, 8, 5]]}
`;
const HOUSE = body() + OPT;
const load = (t: string) => { const l = loadHouse(t, { dir: '.', lenient: true }); expect(l.problems).toEqual([]); return l; };
const derive = (t: string, o: Parameters<typeof deriveEntities>[2] = {}) => { const l = load(t); return deriveEntities(l.house, l.document.raw(), { now: NOW, ...o }); };
const get = (list: DerivedEntity[], id: string) => list.find((e) => e.unique_id === 'home_studio:' + id)!;

const NOW = '2026-12-23T12:00:00Z';
const caps = Object.fromEntries(CAPABILITIES.map((c) => [c, { status: 'available' }])) as CapabilityReport;
const meta = (o: Record<string, unknown> = {}) => ({ instance: { id: 'ha:test', url: 'http://fake', haVersion: '2026.12.0', name: null, timeZone: null }, revision: 1, fetchedAt: NOW, updatedAt: NOW,
  connection: { status: 'connected' as const, since: NOW, reason: null }, capabilities: caps, ...o });
const snap = (states: Record<string, string>, o: Record<string, unknown> = {}) =>
  buildSnapshot({ states: Object.entries(states).map(([entity_id, state]) => ({ entity_id, state, attributes: {} })) }, meta(o) as any);

test('default house exposes nothing; the block is validated and round-trips', () => {
  expect(derive(body())).toEqual([]);
  expect(load(HOUSE).house.ha_entities).toEqual({ room: ['area', 'ceiling_height', 'open_windows', 'volume'], floor: ['area', 'open_windows'], house: ['floor_area', 'model_freshness', 'open_windows'] });
  expect(load(HOUSE).document.toString()).toContain('ha_entities:');
  expect(() => haEntitiesOf({ room: ['colour'] })).toThrow(/unknown quantity/);
  expect(() => haEntitiesOf({ attic: ['area'] })).toThrow(/unknown scope/);
  expect(haEntitiesOf({ room: [] })).toBeUndefined();
});

test('area and volume of a known room; volume uses the floor height', () => {
  const l = derive(HOUSE);
  expect(get(l, 'room:ground/hall:area')).toMatchObject({ state: 18.93, unit_of_measurement: 'm²', device_class: 'area', domain: 'sensor' });
  expect(get(l, 'room:ground/hall:volume').state).toBe(45.44);       // 3.88 x 4.88 inside the walls x 2.4 m, not the 2.5 default
  expect(get(l, 'room:ground/hall:ceiling_height').state).toBe(2.4);
  expect(get(l, 'house:floor_area').state).toBe(37.87);
  expect(get(l, 'floor:ground:area').state).toBe(37.87);
});

test('unique_ids stay put over a room rename and a wall move; values follow the wall', () => {
  const ids = (l: DerivedEntity[]) => l.map((e) => e.unique_id);
  const a = derive(HOUSE), renamed = derive(body({ name: 'Entrance' }) + OPT), moved = derive(body({ x: 5 }) + OPT);
  expect(ids(renamed)).toEqual(ids(a));
  expect(ids(moved)).toEqual(ids(a));
  expect(get(renamed, 'room:ground/hall:area').name).toBe('Entrance area');
  expect(get(moved, 'room:ground/hall:area').state).toBe(23.81);
  expect(a.every((e) => !/hall/i.test(e.unique_id.replace('ground/hall', '')))).toBe(true);
});

test('open windows come from a snapshot, each bound entity once', () => {
  const s = snap({ 'binary_sensor.win_hall': 'off', 'binary_sensor.win_kitchen': 'on' });
  const l = derive(HOUSE, { snapshot: s });
  expect(get(l, 'room:ground/kitchen:open_windows')).toMatchObject({ state: 1, availability: { available: true }, attributes: { bound_windows: 1 } });   // two windows, one sensor: not double counted
  expect(get(l, 'room:ground/hall:open_windows').state).toBe(0);
  expect(get(l, 'floor:ground:open_windows').state).toBe(1);
  expect(get(l, 'house:open_windows').state).toBe(1);
});

test('unavailable, never 0, when the snapshot is missing, stale, old or lacks a bound entity', () => {
  const win = (l: DerivedEntity[]) => get(l, 'house:open_windows');
  expect(win(derive(HOUSE)).availability.available).toBe(false);
  expect(win(derive(HOUSE)).state).toBeNull();
  const all = { 'binary_sensor.win_hall': 'off', 'binary_sensor.win_kitchen': 'off' };
  expect(win(derive(HOUSE, { snapshot: snap(all, { stale: true, connection: { status: 'stale', since: NOW, reason: null } }) })).availability.reason).toMatch(/stale/);
  expect(win(derive(HOUSE, { snapshot: snap(all, { updatedAt: '2026-12-23T11:00:00Z' }) })).availability.reason).toMatch(/too old/);
  const part = derive(HOUSE, { snapshot: snap({ 'binary_sensor.win_hall': 'unavailable', 'binary_sensor.win_kitchen': 'off' }) });
  expect(get(part, 'room:ground/hall:open_windows').availability.available).toBe(false);
  expect(get(part, 'room:ground/kitchen:open_windows').availability.available).toBe(true);
  expect(win(part).availability.available).toBe(false);
});

test('provenance shows the deployed revision after a publish, and unpublished before', async () => {
  const root = dir(), file = join(dir(), 'house.yaml'); writeFileSync(file, HOUSE);
  const t = new LocalTarget(root);
  const before = derive(HOUSE, { published: null });
  expect(get(before, 'house:model_freshness')).toMatchObject({ state: null, availability: { available: false } });
  expect(before[0].attributes.provenance.revision).toBe('unpublished');
  const d = await makeDraft(file, { at: '2026-12-23T10:00:00Z' });
  await applyPlan(t, d, planHash(await makePlan(t, d)));
  const m = (await status(t)).manifest!;
  const after = derive(HOUSE, { published: { version: m.version, buildId: m.buildId, at: m.at } });
  expect(after.every((e) => e.attributes.provenance.revision === m.version)).toBe(true);
  expect(get(after, 'house:model_freshness')).toMatchObject({ state: '2026-12-23T10:00:00Z', device_class: 'timestamp', attributes: { in_sync: true } });
  // the shipped file is the deterministic draft payload, tied to the build
  const shipped = JSON.parse(new TextDecoder().decode(d.files.get('derived-entities.json')!));
  expect(shipped).toMatchObject({ schema: 'home-studio/derived-entities', version: 1, revision: m.buildId });
  expect(shipped.entities.find((e: any) => e.unique_id === 'home_studio:room:ground/hall:area').state).toBe(18.93);
  expect(shipped.entities.find((e: any) => e.unique_id === 'home_studio:house:open_windows').state).toBeNull();
  // CLI reads the deployed revision from a local target
  const out: string[] = [];
  expect(await runEntities([file, '--target', `dir:${root}`, '--json'], (s) => out.push(s))).toBe(0);
  expect(JSON.parse(out[0]).revision).toBe(m.version);
});

test('a house without ha_entities ships no file and an unchanged build id; selecting does not change the build id', async () => {
  const f1 = join(dir(), 'a.yaml'), f2 = join(dir(), 'b.yaml'); writeFileSync(f1, body()); writeFileSync(f2, HOUSE);
  const d1 = await makeDraft(f1), d2 = await makeDraft(f2);
  expect(d1.files.has('derived-entities.json')).toBe(false);
  expect(d2.files.has('derived-entities.json')).toBe(true);
  expect(d1.manifest.buildId).toBe(d2.manifest.buildId);
  const out: string[] = [];
  expect(await runEntities([f1], (s) => out.push(s))).toBe(0);
  expect(out[0]).toMatch(/no entities/);
  const l = load(HOUSE);
  expect(derivedPayload(l.house, l.document.raw(), { now: NOW }).revision).toBe('unpublished');
});

test('except_rooms leaves rooms out of the room sensors, by floor/key, key or name; totals still count them', () => {
  const all = derive(HOUSE);
  for (const entry of ['ground/hall', 'hall', 'HALL']) {
    const l = derive(HOUSE + `  except_rooms: [${entry}]\n`);
    expect(l.some((e) => e.unique_id.startsWith('home_studio:room:ground/hall:'))).toBe(false);
    expect(get(l, 'room:ground/kitchen:area').state).toBe(get(all, 'room:ground/kitchen:area').state);
    expect(get(l, 'floor:ground:area').state).toBe(37.87);
    expect(get(l, 'house:floor_area').state).toBe(37.87);
  }
  const l = load(HOUSE + '  except_rooms: [hall, attic]\n');
  expect(l.house.ha_entities!.except_rooms).toEqual(['attic', 'hall']);
  expect(exceptRooms(l.house)).toEqual({ rooms: new Set(['ground/hall']), unmatched: ['attic'] });
  expect(() => haEntitiesOf({ except_rooms: 'hall' })).toThrow(/except_rooms/);
  expect(haEntitiesOf({ room: ['area'], except_rooms: [] })).toEqual({ room: ['area'] });
});

test('under a sloping ceiling the volume follows the slope', () => {
  const flat = derive(HOUSE), sloped = derive(body({ ceiling: '{knee: 1.0, slope: 0.7, across: y, from: 0, to: 5}' }) + OPT);
  const v = get(sloped, 'room:ground/hall:volume'), fv = get(flat, 'room:ground/hall:volume');
  expect(fv.attributes.ceiling).toBeUndefined();
  expect(v.attributes).toMatchObject({ ceiling: 'sloped', ceiling_height: 2.4 });
  expect(v.state as number).toBeLessThan(fv.state as number);
  expect(v.state as number).toBeGreaterThan(18.93 * 1.0);           // never below the knee
  expect(v.attributes.mean_ceiling_height as number).toBeCloseTo((v.state as number) / 18.93, 1);
  expect(v.attributes.min_ceiling_height as number).toBeGreaterThanOrEqual(1.0);
  expect(get(sloped, 'room:ground/hall:area').state).toBe(18.93);   // the floor area is the same
  expect(get(sloped, 'room:ground/hall:ceiling_height')).toMatchObject({ state: 2.4, attributes: { ceiling: 'sloped' } });
});
