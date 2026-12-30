import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { buildSnapshot, CAPABILITIES, type CapabilityReport, type RawHaData } from '../src/ha/snapshot.ts';
import { applyEvent, reconcile, RegistrySync, type HaEvent, type SyncTransport } from '../src/ha/registry-sync.ts';
import { runHaSync } from '../src/cli/ha-sync.ts';

const HOUSE = `house: Sync fixture
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5]}
      - {from: [0, 5], to: [0, 0]}
    rooms:
      - {key: kitchen, name: Kitchen, area: kitchen, rects: [[0, 0, 8, 5]]}
    lamps:
      - {entity: light.kitchen_spots, kind: spots, at: [2, 2], name: Spots}
      - {entity: light.old_lamp, kind: ceiling, at: [4, 2], name: Old}
      - {entity: light.pendant, kind: ceiling, at: [6, 2], name: Pendant}
`;
const T0 = '2026-12-22T12:00:00Z';
const meta = (revision = 1) => ({
  instance: { id: 'ha:test', url: 'http://fake', haVersion: null, name: null, timeZone: null }, revision, fetchedAt: T0, updatedAt: T0,
  connection: { status: 'connected' as const, since: T0, reason: null },
  capabilities: Object.fromEntries(CAPABILITIES.map(c => [c, { status: 'available' }])) as CapabilityReport,
});
const st = (entity_id: string, state: string) => ({ entity_id, state, attributes: {} });
const base = (): RawHaData => ({
  areas: [{ area_id: 'kitchen', name: 'Kitchen' }, { area_id: 'hall', name: 'Hall' }],
  devices: [{ id: 'd1', name: 'Pendant device', area_id: 'kitchen' }],
  entities: [
    { entity_id: 'light.kitchen_spots', id: 'r1', unique_id: 'u1', platform: 'hue', area_id: 'kitchen' },
    { entity_id: 'light.old_lamp', id: 'r2', unique_id: 'u2', platform: 'hue', area_id: 'kitchen' },
    { entity_id: 'light.pendant', id: 'r3', unique_id: 'u3', platform: 'hue', device_id: 'd1' },
    { entity_id: 'sensor.temp', id: 'r4', unique_id: 'u4', platform: 'mqtt', area_id: 'kitchen' },
  ],
  states: [st('light.kitchen_spots', 'on'), st('light.old_lamp', 'off'), st('light.pendant', 'off'), st('sensor.temp', '20')],
});
const snap = (f: (r: RawHaData) => void = () => {}, rev = 1) => { const r = base(); f(r); return buildSnapshot(r, meta(rev)); };
const model = () => { const l = loadHouse(HOUSE, { dir: '.', lenient: true }); return modelFromHouse(l.house, l.document.raw(), 'r1'); };
const lampId = (r: ReturnType<typeof reconcile>, ent: string) => r.proposals.find(p => p.entity === ent)!;

test('rename matched by unique_id (and registry id) proposes a rebind with E2 ops and undo', () => {
  const prev = snap();
  const byReg = snap(r => { r.entities![1].entity_id = 'light.new_lamp'; r.states![1].entity_id = 'light.new_lamp'; }, 2);
  const rec = reconcile(prev, byReg, model());
  expect(rec.renamed).toEqual([{ from: 'light.old_lamp', to: 'light.new_lamp', by: 'registry-id', registryId: 'r2', uniqueId: 'u2' }]);
  expect(rec.removed).toEqual([]); expect(rec.added).toEqual([]);
  const p = lampId(rec, 'light.old_lamp');
  expect(p).toMatchObject({ kind: 'rebind', to: 'light.new_lamp' });
  expect(p.ops).toEqual([{ op: 'lamp.set', id: 'ground:lamp:old', entity: 'light.new_lamp' }]);
  expect(p.undo).toEqual([{ op: 'lamp.set', id: 'ground:lamp:old', entity: 'light.old_lamp' }]);
  // registry id changed too (entity re-created by the integration): unique_id + platform still matches
  const byUnique = snap(r => { Object.assign(r.entities![1], { entity_id: 'light.other', id: 'r99' }); r.states![1].entity_id = 'light.other'; }, 2);
  expect(reconcile(prev, byUnique, model()).renamed[0]).toMatchObject({ to: 'light.other', by: 'unique-id' });
  expect(rec.graph?.digest).toMatch(/^[0-9a-f]{16}$/);
});

test('a renamed part of a strip is relinked where it stands; the strip keeps its own light (#966)', () => {
  const text = HOUSE.replace('{entity: light.old_lamp, kind: ceiling, at: [4, 2], name: Old}', '{entity: light.pendant, kind: strip, points: [[1, 1], [3, 1]], name: Strip, segments: [light.kitchen_spots, light.old_lamp]}')
    .split('\n').filter((l) => !/kind: spots|name: Pendant/.test(l)).join('\n');
  const l = loadHouse(text), next = snap(r => { r.entities![1]!.entity_id = 'light.new_lamp'; r.states![1]!.entity_id = 'light.new_lamp'; }, 2);
  const p = lampId(reconcile(snap(), next, modelFromHouse(l.house, l.document.raw(), 'r1')), 'light.old_lamp');
  expect(p.ops).toEqual([{ op: 'ha.relink', entity: 'light.old_lamp', to: 'light.new_lamp' }]);
  applyCommands(l.document, p.ops as never);
  expect(l.document.raw().floors[0].lamps[0]).toMatchObject({ entity: 'light.pendant', segments: ['light.kitchen_spots', 'light.new_lamp'] });
});

test('a device moved to another area shows as a moved device and moved entities; a bound entity leaving its room is a review', () => {
  const rec = reconcile(snap(), snap(r => { r.devices![0].area_id = 'hall'; r.entities![0].area_id = 'hall'; }, 2), model());
  expect(rec.movedDevices).toEqual([{ device: 'd1', name: 'Pendant device', area: { from: 'kitchen', to: 'hall' } }]);
  expect(rec.moved.map(m => m.entity).sort()).toEqual(['light.kitchen_spots', 'light.pendant']);
  const kinds = rec.proposals.map(p => `${p.kind}:${p.entity}`).sort();
  expect(kinds).toEqual(['review-area:light.kitchen_spots', 'review-area:light.pendant']);
  expect(rec.proposals.every(p => p.ops.length === 0)).toBe(true);
});

test('a removed entity flags its binding; a new one is a discovery candidate; a stale snapshot judges nothing', () => {
  const next = snap(r => {
    r.entities = r.entities!.filter(e => e.entity_id !== 'light.pendant');
    r.entities!.push({ entity_id: 'light.hall', id: 'r9', unique_id: 'u9', platform: 'hue', area_id: 'hall' });
    r.states = r.states!.filter(s => s.entity_id !== 'light.pendant').concat(st('light.hall', 'on'));
  }, 2);
  const rec = reconcile(snap(), next, model());
  expect(rec.removed).toEqual(['light.pendant']);
  expect(lampId(rec, 'light.pendant')).toMatchObject({ kind: 'flag-removed', ops: [] });
  expect(rec.added).toEqual(['light.hall']);
  expect(rec.discovery.map(d => d.entity)).toEqual(['light.hall']);
  expect(rec.stateChanges.find(s => s.entity === 'light.pendant')).toMatchObject({ to: null });
  const stale = { ...next, stale: true };
  const r2 = reconcile(snap(), stale, model());
  expect(r2.removed).toEqual([]); expect(r2.proposals).toEqual([]); expect(r2.warnings.length).toBeGreaterThan(0);
});

test('applyEvent folds registry events; a rename keeps the unique_id and the state', () => {
  const s = snap();
  const ren = applyEvent(s, { type: 'entity_registry_updated', action: 'update', entity_id: 'light.renamed', old_entity_id: 'light.old_lamp' });
  expect(ren.needsRefresh).toBe(false);
  expect(ren.snapshot.entities.find(e => e.entity_id === 'light.renamed')).toMatchObject({ unique_id: 'u2', id: 'r2' });
  expect(ren.snapshot.states.some(x => x.entity_id === 'light.renamed')).toBe(true);
  expect(reconcile(s, ren.snapshot, model()).renamed[0]).toMatchObject({ from: 'light.old_lamp', to: 'light.renamed' });
  expect(applyEvent(s, { type: 'entity_registry_updated', action: 'create', entity_id: 'light.x' }).needsRefresh).toBe(true);
  // Home Assistant's `changes` holds the old value: a move has to be read, and the old area is not taken for the new one
  for (const ev of [{ type: 'device_registry_updated', action: 'update', device_id: 'd1', changes: { area_id: 'hall' } },
    { type: 'entity_registry_updated', action: 'update', entity_id: 'light.old_lamp', changes: { area_id: 'hall' } }] as HaEvent[]) {
    const r = applyEvent(s, ev);
    expect(r.needsRefresh).toBe(true);
    expect(r.snapshot.entities).toEqual(s.entities);
  }
});

class Fake implements SyncTransport {
  fetches = 0; push: (e: HaEvent) => void = () => {}; events = true; current = snap();
  subscribe(cb: (e: HaEvent) => void) { this.push = cb; return this.events; }
  async fetchSnapshot() { this.fetches++; return this.current; }
}
const mk = (t: Fake, clock: { t: number }, out: unknown[] = []) => new RegistrySync({ transport: t, now: () => clock.t, minRefreshMs: 60_000, onReconcile: r => out.push(r), model });

test('a gap triggers one bounded refresh, not a storm', async () => {
  const t = new Fake(), clock = { t: 100_000 }, out: any[] = [];
  const s = mk(t, clock, out);
  await s.start();
  expect(t.fetches).toBe(1);
  t.push({ type: 'state_changed', entity_id: 'sensor.temp', new_state: { state: '21' }, seq: 1 });
  t.push({ type: 'state_changed', entity_id: 'sensor.temp', new_state: { state: '22' }, seq: 5 });   // gap
  clock.t += 10_000;
  await s.tick();
  expect(t.fetches).toBe(1);            // refresh needed but too soon: kept, not done
  for (let i = 0; i < 20; i++) { t.push({ type: 'reconnect' }); clock.t += 1000; await s.tick(); }
  expect(t.fetches).toBe(1);            // still within 60 s of the first read
  t.current = snap(r => { r.states![3].state = '23'; }, 3);
  clock.t += 60_000;
  await s.tick();
  expect(t.fetches).toBe(2);
  await s.tick(); clock.t += 1000; await s.tick();
  expect(t.fetches).toBe(2);            // nothing dirty any more
  expect(s.snapshot!.states.find(x => x.entity_id === 'sensor.temp')!.state).toBe('23');
});

test('without events the driver polls at most once per interval', async () => {
  const t = new Fake(), clock = { t: 0 }; t.events = false;
  const s = mk(t, clock);
  await s.start();
  for (let i = 0; i < 10; i++) { clock.t += 5000; await s.tick(); }
  expect(t.fetches).toBe(1);
  clock.t += 20_000; await s.tick();
  expect(t.fetches).toBe(2);
});

test('many state_changed events coalesce into one reconciliation with the last value', async () => {
  const t = new Fake(), clock = { t: 0 }, out: any[] = [];
  const s = mk(t, clock, out);
  await s.start();
  for (let i = 0; i < 500; i++) t.push({ type: 'state_changed', entity_id: 'sensor.temp', new_state: { state: String(i) } });
  t.push({ type: 'state_changed', entity_id: 'light.pendant', new_state: { state: 'on' } });
  expect(s.pending).toBe(501);
  await s.tick();
  expect(out.length).toBe(1);
  expect(out[0].stateChanges).toEqual([{ entity: 'light.pendant', from: 'off', to: 'on' }, { entity: 'sensor.temp', from: '20', to: '499' }]);
  expect(t.fetches).toBe(1);
  expect(await s.tick()).toBeNull();
});

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

test('ha sync CLI prints JSON with proposals and writes nothing', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hasync-')); dirs.push(d);
  writeFileSync(join(d, 'house.yaml'), HOUSE);
  writeFileSync(join(d, 'a.json'), JSON.stringify(snap()));
  writeFileSync(join(d, 'b.json'), JSON.stringify(snap(r => { r.entities![1].entity_id = 'light.new_lamp'; r.states![1].entity_id = 'light.new_lamp'; }, 2)));
  const lines: string[] = [], log = console.log; console.log = (x: string) => { lines.push(String(x)); };
  let code: number;
  try { code = await runHaSync([join(d, 'house.yaml'), '--from', join(d, 'a.json'), '--to', join(d, 'b.json'), '--json']); } finally { console.log = log; }
  expect(code).toBe(0);
  const j = JSON.parse(lines[0]);
  expect(j.renamed[0]).toMatchObject({ from: 'light.old_lamp', to: 'light.new_lamp' });
  expect(j.proposals[0]).toMatchObject({ kind: 'rebind' });
  expect(await Bun.file(join(d, 'house.yaml')).text()).toBe(HOUSE);
});

test('events played twice, out of order or lost end in what a clean read shows, without a change to the house', async () => {
  const names = ['light.kitchen_spots', 'light.old_lamp', 'light.pendant', 'sensor.temp'];
  for (let seed = 1; seed <= 40; seed++) {
    let x = seed * 7919; const rnd = (n: number) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
    const t = new Fake(), clock = { t: 100_000 }, truth = base(), at = names.map((_, i) => i);
    const s = mk(t, clock);
    await s.start();
    let events: HaEvent[] = [];
    for (let k = 0; k < 12; k++) {
      const i = at[rnd(at.length)]!, e = truth.entities![i], state = truth.states![i];
      const what = rnd(3), seq = k + 1;
      if (what === 0) { state.state = String(rnd(100)); events.push({ type: 'state_changed', entity_id: e.entity_id, new_state: { state: state.state }, seq }); }
      else if (what === 1) { const old = e.entity_id; e.entity_id = state.entity_id = `${old.split('.')[0]}.n${seed}_${k}`; events.push({ type: 'entity_registry_updated', action: 'update', entity_id: e.entity_id, old_entity_id: old, changes: { entity_id: old }, seq }); }
      else { const old = e.area_id ?? null; e.area_id = old === 'hall' ? 'kitchen' : 'hall'; events.push({ type: 'entity_registry_updated', action: 'update', entity_id: e.entity_id, changes: { area_id: old }, seq }); }
    }
    events = events.flatMap((e) => (rnd(5) === 0 ? [] : rnd(5) === 0 ? [e, e] : [e]));          // lost, doubled
    for (let k = events.length - 1; k > 0; k--) if (rnd(3) === 0) [events[k], events[k - 1]] = [events[k - 1]!, events[k]!];
    events.push({ type: 'reconnect' });
    t.current = buildSnapshot(truth, meta(2));
    for (const e of events) { t.push(e); if (rnd(3) === 0) { clock.t += 1000; await s.tick(); } }
    clock.t += 60_000;
    await s.tick();
    expect([seed, s.snapshot]).toEqual([seed, t.current]);
    // the links found from the first read to the last are the renames that happened, whatever came between
    const r = reconcile(snap(), s.snapshot!, model());
    expect([seed, r.removed]).toEqual([seed, []]);
    expect(r.renamed.map((y) => [y.from, y.to]).sort()).toEqual(names.map((n, i) => [n, truth.entities![i].entity_id]).filter(([a, b]) => a !== b).sort());
  }
});

test('two different Home Assistants are not compared: no link of the house is said to be gone', () => {
  const other = { ...snap(r => { r.entities = r.entities!.slice(3); r.states = r.states!.slice(3); }), instance: { ...meta().instance, id: 'ha:other' } };
  const r = reconcile(snap(), other, model());
  expect([r.removed, r.renamed, r.moved, r.added, r.stateChanges, r.proposals, r.discovery]).toEqual([[], [], [], [], [], [], []]);
  expect(r.changed).toBe(true);
  expect(r.warnings.join()).toMatch(/different instances/);
});

test('a renamed window contact: ha sync --ops is an edit batch that changes every place and is undone exactly', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hasync-')); dirs.push(d);
  const house = HOUSE.replace('- {from: [0, 0], to: [8, 0]}', '- {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1, entity: sensor.temp}, {type: window, offset: 4, width: 1, entity: sensor.temp}]}  # mine');
  writeFileSync(join(d, 'house.yaml'), house);
  writeFileSync(join(d, 'a.json'), JSON.stringify(snap()));
  writeFileSync(join(d, 'b.json'), JSON.stringify(snap(r => { for (const [i, n] of [[1, 'light.new_lamp'], [3, 'sensor.new_temp']] as const) r.entities![i].entity_id = r.states![i].entity_id = n; }, 2)));
  const lines: string[] = [], log = console.log; console.log = (x: string) => { lines.push(String(x)); };
  try { expect(await runHaSync([join(d, 'house.yaml'), '--from', join(d, 'a.json'), '--to', join(d, 'b.json'), '--ops'])).toBe(0); } finally { console.log = log; }
  const ops = JSON.parse(lines[0]);
  expect(ops.map((o: any) => o.op).sort()).toEqual(['ha.relink', 'lamp.set']);
  const doc = HouseDocument.parse(house);
  applyCommands(doc, ops);
  expect(doc.toString()).toBe(house.replaceAll('sensor.temp', 'sensor.new_temp').replace('light.old_lamp', 'light.new_lamp'));
  applyCommands(doc, [{ op: 'ha.relink', entity: 'sensor.new_temp', to: 'sensor.temp' }, { op: 'ha.relink', entity: 'light.new_lamp', to: 'light.old_lamp' }]);
  expect(doc.toString()).toBe(house);
  expect(() => applyCommands(doc, [{ op: 'ha.relink', entity: 'light.nowhere', to: 'light.x' }])).toThrow(/does not name light.nowhere/);
  expect(() => applyCommands(doc, [{ op: 'ha.relink', entity: 'sensor.temp', to: 'no id' }])).toThrow(/entity id/);
});
