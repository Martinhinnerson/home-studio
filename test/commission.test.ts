import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { bindingOps, commission, nameSimilarity, select } from '../src/core/commission.ts';
import { buildSnapshot, CAPABILITIES, emptyCapabilities, validateSnapshot, type CapabilityReport, type RawHaData } from '../src/ha/snapshot.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { runCommission } from '../src/cli/commission.ts';

const HOUSE = `house: Commission fixture
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2}]}
      - {from: [8, 0], to: [8, 5]}
      - {from: [8, 5], to: [0, 5], openings: [{type: door, offset: 4.5, width: 0.9, door: {name: Front door}}, {type: door, offset: 6.5, width: 0.9, door: {name: Back door, entity: binary_sensor.back_door}}]}
      - {from: [0, 5], to: [0, 0]}
      - {from: [5, 0], to: [5, 5]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 5, 5]]}
      - {key: kitchen, name: Kitchen, area: kitchen, rects: [[5, 0, 8, 5]]}
    lamps:
      - {kind: ceiling, at: [2.5, 2.5], name: Ceiling}
      - {kind: spots, at: [6.5, 2.5], name: Spots}
      - {entity: light.bound, kind: ceiling, at: [1, 1], name: Bound}
`;
const NOW = '2026-12-22T12:00:00Z';
const meta = (caps: Partial<CapabilityReport> = {}, status: 'connected' | 'stale' = 'connected') => ({
  instance: { id: 'ha:test', url: 'http://fake', haVersion: '2026.12.0', name: null, timeZone: null }, revision: 1, fetchedAt: NOW, updatedAt: NOW,
  connection: { status, since: NOW, reason: null },
  capabilities: { ...Object.fromEntries(CAPABILITIES.map(c => [c, { status: 'available' }])), ...caps } as CapabilityReport,
});
const st = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });
const raw = (over: Partial<RawHaData> = {}): RawHaData => ({
  areas: [{ area_id: 'living_room', name: 'Living room' }, { area_id: 'kitchen', name: 'Kitchen' }],
  devices: [{ id: 'd1', name: 'Hub', area_id: 'living_room' }],
  entities: [
    { entity_id: 'light.living_ceiling', id: 'reg1', device_id: 'd1' }, { entity_id: 'light.kitchen_spots', id: 'reg2', area_id: 'kitchen' },
    { entity_id: 'binary_sensor.front_door', id: 'reg3', area_id: 'living_room' }, { entity_id: 'binary_sensor.back_door', id: 'reg4' },
    { entity_id: 'light.bound', id: 'reg5' }, { entity_id: 'sensor.hub_battery', id: 'reg6', device_id: 'd1', entity_category: 'diagnostic' },
    { entity_id: 'switch.garden_pump', id: 'reg7' },
  ],
  states: [
    st('light.living_ceiling', 'on', { friendly_name: 'Living room ceiling' }), st('light.kitchen_spots', 'off', { friendly_name: 'Kitchen spots' }),
    st('binary_sensor.front_door', 'off', { friendly_name: 'Front door', device_class: 'door' }), st('binary_sensor.back_door', 'off', { friendly_name: 'Back door', device_class: 'door' }),
    st('light.bound', 'off'), st('sensor.hub_battery', '90'), st('switch.garden_pump', 'off', { friendly_name: 'Garden pump' }),
  ],
  ...over,
});
const snap = (over: Partial<RawHaData> = {}, m = meta()) => buildSnapshot(raw(over), m);
const model = (text = HOUSE) => { const l = loadHouse(text, { dir: '.', lenient: true }); return modelFromHouse(l.house, l.document.raw(), 'r1'); };
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });
const tmp = (text = HOUSE) => { const d = mkdtempSync(join(tmpdir(), 'commission-')); dirs.push(d); writeFileSync(join(d, 'house.yaml'), text); return d; };
const byId = (r: ReturnType<typeof commission>) => Object.fromEntries(r.targets.map(t => [t.id, t]));

test('ranks by area, kind and name with reasons; bound things are not targets', () => {
  const s = snap();
  expect(validateSnapshot(s)).toEqual([]);
  const r = commission(model(), s), t = byId(r);
  expect(Object.keys(t).sort()).toEqual(['ground.walls[0].openings[0]', 'ground.walls[2].openings[0]', 'ground/living', 'ground:lamp:ceiling', 'ground:lamp:spots'].sort());
  expect(t['ground/living'].candidates[0]).toMatchObject({ id: 'living_room' });   // by similarity: "Living room" ~ "Living room"
  const ceiling = t['ground:lamp:ceiling'].candidates[0];
  expect(ceiling.id).toBe('light.living_ceiling');
  expect(ceiling.reasons.map(x => x.part).sort()).toEqual(['area', 'kind', 'name']);
  expect(ceiling.score).toBeGreaterThan(0.8);
  expect(t['ground:lamp:spots'].candidates[0]).toMatchObject({ id: 'light.kitchen_spots' });
  expect(t['ground.walls[2].openings[0]'].candidates[0].id).toBe('binary_sensor.front_door');
  // wrong kind is never offered: no switch/sensor for a window
  expect(t['ground.walls[0].openings[0]'].candidates.every(c => c.id.startsWith('binary_sensor.'))).toBe(true);
  expect(t['ground.walls[0].openings[0]'].applicable).toBe(true);
});

test('the tray holds entities nothing uses (no diagnostics, no bound ones)', () => {
  const r = commission(model(), snap());
  const ids = r.tray.map(e => e.entity_id);
  expect(ids).toContain('switch.garden_pump');
  expect(ids).not.toContain('light.bound');
  expect(ids).not.toContain('binary_sensor.back_door');
  expect(ids).not.toContain('sensor.hub_battery');
  expect(r.tray.find(e => e.entity_id === 'light.living_ceiling')).toMatchObject({ suggestedFor: 'ground:lamp:ceiling', kind: 'light' });
});

test('duplicate names tie: both flagged ambiguous and never auto-approved', () => {
  const s = snap({
    entities: [...raw().entities!, { entity_id: 'light.kitchen_spots_2', id: 'reg8', area_id: 'kitchen' }],
    states: [...raw().states!, st('light.kitchen_spots_2', 'off', { friendly_name: 'Kitchen spots' })],
  });
  const r = commission(model(), s);
  const c = byId(r)['ground:lamp:spots'].candidates;
  expect(c.slice(0, 2).map(x => x.flags)).toEqual([['ambiguous', 'tied-name'], ['ambiguous', 'tied-name']]);
  const sel = select(r, { above: 0.5 });
  expect(sel.chosen.map(b => b.target)).not.toContain('ground:lamp:spots');
  expect(sel.skipped.find(x => x.target === 'ground:lamp:spots')?.why).toContain('ambiguous');
  // an explicit choice still works
  expect(select(r, { ids: ['ground:lamp:spots=light.kitchen_spots_2'] }).chosen).toEqual([expect.objectContaining({ to: 'light.kitchen_spots_2' })]);
});

test('an unavailable entity is flagged, scored down and not auto-approved', () => {
  const s = snap({ states: raw().states!.map(x => (x.entity_id === 'light.living_ceiling' ? st(x.entity_id, 'unavailable', x.attributes) : x)) });
  const r = commission(model(), s);
  const c = byId(r)['ground:lamp:ceiling'].candidates[0];
  expect(c).toMatchObject({ id: 'light.living_ceiling', flags: ['unavailable'] });
  expect(c.reasons.some(x => x.part === 'state')).toBe(true);
  expect(select(r, { above: 0.5 }).chosen.map(b => b.target)).not.toContain('ground:lamp:ceiling');
  expect(r.tray.find(e => e.entity_id === 'light.living_ceiling')!.available).toBe(false);
});

test('a renamed entity (registry id kept) is found by registry id and offered under its new name', () => {
  const text = HOUSE.replace('light.bound', 'light.old_name');
  const renamed = snap({
    entities: raw().entities!.map(e => (e.entity_id === 'light.bound' ? { ...e, entity_id: 'light.new_name' } : e)),
    states: raw().states!.map(x => (x.entity_id === 'light.bound' ? st('light.new_name', 'off') : x)),
  });
  const oldWithOldName = snap({
    entities: raw().entities!.map(e => (e.entity_id === 'light.bound' ? { ...e, entity_id: 'light.old_name' } : e)),
    states: raw().states!.map(x => (x.entity_id === 'light.bound' ? st('light.old_name', 'off') : x)),
  });
  const r = commission(model(text), renamed, { previous: oldWithOldName });
  expect(r.deadBindings).toEqual([{ target: 'ground:lamp:bound', entity: 'light.old_name' }]);
  expect(r.renames).toEqual([{ target: 'ground:lamp:bound', from: 'light.old_name', to: 'light.new_name', registryId: 'reg5' }]);
  expect(r.tray.map(e => e.entity_id)).toContain('light.new_name');
  // without the earlier snapshot the rename cannot be known, but the dead binding still shows
  expect(commission(model(text), renamed).renames).toEqual([]);
});

test('an older HA without registries: no crash, says what is missing, ranks by kind and name', () => {
  const caps = { areas: { status: 'unsupported', reason: 'HA too old' }, devices: { status: 'unsupported', reason: 'HA too old' }, entities: { status: 'unsupported', reason: 'HA too old' } } as Partial<CapabilityReport>;
  const s = buildSnapshot({ states: raw().states }, meta(caps));
  expect(validateSnapshot(s)).toEqual([]);
  const r = commission(model(), s);
  expect(r.warnings.join(' ')).toContain('areas, devices, entities');
  const c = byId(r)['ground:lamp:ceiling'].candidates[0];
  expect(c.id).toBe('light.living_ceiling');
  expect(c.reasons.some(x => x.part === 'area')).toBe(false);
  expect(c.score).toBeLessThanOrEqual(0.75);          // no area evidence: capped
  expect(byId(r)['ground/living'].candidates).toEqual([]);   // no areas to offer
  // nothing at all
  const none = commission(model(), buildSnapshot({}, meta({ areas: { status: 'not-read', reason: 'x' }, entities: { status: 'not-read', reason: 'x' }, states: { status: 'not-read', reason: 'x' } } as any)));
  expect(none.usable).toBe(false);
  expect(none.targets.every(t => t.candidates.length === 0)).toBe(true);
});

test('nameSimilarity ignores generic words and accents', () => {
  expect(nameSimilarity('Vardagsrum lampa', 'light.vardagsrum')).toBeGreaterThan(0.5);
  expect(nameSimilarity('Kök', 'kok')).toBe(1);
  expect(nameSimilarity('Ceiling', 'Garden pump')).toBe(0);
});

test('bindingOps never targets a bound thing; a window is bound on its opening', () => {
  const r = commission(model(), snap());
  const sel = select(r, { ids: ['ground:lamp:bound', 'ground.walls[0].openings[0]', 'ground:lamp:ceiling'] });
  expect(sel.chosen.map(b => b.target)).toEqual(['ground.walls[0].openings[0]', 'ground:lamp:ceiling']);
  expect(sel.skipped.map(k => k.target)).toEqual(['ground:lamp:bound']);
  // a contact Home Assistant says is on a door is a poor guess for a window
  expect(byId(r)['ground.walls[0].openings[0]'].candidates[0].score).toBeLessThan(0.5);
  sel.chosen.shift();
  const window = bindingOps(r, [{ target: 'ground.walls[0].openings[0]', to: 'binary_sensor.window', score: 1 }]);
  expect(window.ops).toEqual([{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', entity: 'binary_sensor.window' }]);
  const d = HouseDocument.parse(HOUSE);
  applyCommands(d, window.ops as any);
  expect(d.toString()).toContain('{type: window, offset: 1, width: 1.2, entity: binary_sensor.window');
  expect(() => applyCommands(d, [{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', entity: null }] as any)).toThrow(/drop_refs/);
  expect(() => applyCommands(d, [{ op: 'opening.set', opening: 'ground.walls[2].openings[0]', entity: 'binary_sensor.x' }] as any)).toThrow(/door/);
  applyCommands(d, window.undo as any);
  expect(d.toString().replace(/, id: o-\w+/, '')).toBe(HOUSE);      // an opening that is edited gets an id
  expect(bindingOps(r, sel.chosen).ops).toEqual([{ op: 'lamp.set', id: 'ground:lamp:ceiling', entity: 'light.living_ceiling' }]);
});

const run = async (args: string[]) => {
  const out: string[] = [], err: string[] = [];
  const log = console.log, error = console.error;
  console.log = (...a: unknown[]) => { out.push(a.join(' ')); }; console.error = (...a: unknown[]) => { err.push(a.join(' ')); };
  let code: number;
  try { code = await runCommission(args); } finally { console.log = log; console.error = error; }
  return { code, out: out.join('\n'), err: err.join('\n') };
};

test('CLI: preview writes nothing; approve applies one batch; undo restores; never overwrites', async () => {
  const d = tmp(), file = join(d, 'house.yaml'), sf = join(d, 'snap.json');
  writeFileSync(sf, JSON.stringify(snap()));
  const preview = await run([file, '--snapshot', sf, '--json']);
  expect(preview.code).toBe(0);
  expect(readFileSync(file, 'utf8')).toBe(HOUSE);
  const p = JSON.parse(preview.out);
  expect(p.targets.length).toBe(5);
  expect(p.applied).toBeUndefined();

  const dry = JSON.parse((await run([file, '--snapshot', sf, '--json', '--approve-all-above', '0.7', '--dry-run'])).out);
  expect(dry.applied.dryRun).toBe(true);
  expect(dry.applied.bindings.length).toBeGreaterThan(0);
  expect(readFileSync(file, 'utf8')).toBe(HOUSE);

  const done = JSON.parse((await run([file, '--snapshot', sf, '--json', '--approve-all-above', '0.7'])).out);
  const text = readFileSync(file, 'utf8');
  expect(text).not.toBe(HOUSE);
  expect(text).toContain('light.living_ceiling');
  expect(text).toContain('binary_sensor.front_door');
  expect(text).toContain('light.bound');                       // untouched
  expect(done.applied.revision).not.toBe(done.applied.previousRevision);
  // the batch is exactly the chosen bindings
  expect(done.applied.ops.length).toBe(done.applied.bindings.length);

  // second run: nothing left that was bound, nothing overwritten
  const again = JSON.parse((await run([file, '--snapshot', sf, '--json', '--approve', 'ground:lamp:ceiling=light.kitchen_spots'])).out);
  expect(again.applied.bindings).toEqual([]);
  expect(readFileSync(file, 'utf8')).toBe(text);

  // undo restores the entity bindings
  const { stageCommands } = await import('../src/app/commands.ts');
  const undone = stageCommands(text, done.applied.undo, false).document.toString();
  expect(undone).not.toContain('light.living_ceiling');
  expect(undone).toContain('light.bound');
  expect(loadHouse(undone, { dir: d, lenient: true }).problems).toEqual([]);
});

test('CLI: bad input, stale expect, stale snapshot refuses the threshold', async () => {
  const d = tmp(), file = join(d, 'house.yaml'), sf = join(d, 'snap.json'), bad = join(d, 'bad.json');
  writeFileSync(sf, JSON.stringify(snap({}, meta({}, 'stale'))));
  writeFileSync(bad, '{"nope":1}');
  expect((await run([file, '--snapshot', bad])).code).toBe(2);
  expect((await run([file])).code).toBe(2);
  expect((await run([file, '--snapshot', sf, '--expect', 'wrong', '--approve', 'x'])).code).toBe(3);
  const r = JSON.parse((await run([file, '--snapshot', sf, '--json', '--approve-all-above', '0.5'])).out);
  expect(r.applied.bindings).toEqual([]);
  expect(r.applied.skipped[0].why).toContain('stale');
  expect(readFileSync(file, 'utf8')).toBe(HOUSE);
});

test('an entity on a switch or socket is taken: it is offered to nothing else and is not in the tray', () => {
  const wired = HOUSE.replace('- {from: [0, 5], to: [0, 0]}', '- {from: [0, 5], to: [0, 0], electrical: [{id: sw-1, type: switch, offset: 1, entity: light.living_ceiling}]}');
  const snap = buildSnapshot(raw(), meta());
  const run = (text: string) => { const l = loadHouse(text); return commission(modelFromHouse(l.house, l.document.raw(), 'r'), snap); };
  const offered = (r: ReturnType<typeof run>) => [...r.targets.flatMap(t => t.candidates.map(c => c.id)), ...r.tray.map(e => e.entity_id)];
  expect(offered(run(HOUSE))).toContain('light.living_ceiling');
  expect(offered(run(wired))).not.toContain('light.living_ceiling');
});
