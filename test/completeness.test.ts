import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { completeness, completenessText } from '../src/core/completeness.ts';
import { modelFromHouse } from '../src/core/home-graph-model.ts';
import { runCompleteness } from '../src/cli/completeness.ts';

const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

// Fake data only: nothing here contacts Home Assistant.
const HOUSE = `house: Twin
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [8, 0], openings: [{id: w-kitchen, type: window, offset: 1, width: 1, entity: binary_sensor.kitchen_window}, {id: w-hall, type: window, offset: 3, width: 1, ha: none}, {id: w-bath, type: window, offset: 5, width: 1}, {id: w-dead, type: window, offset: 6.5, width: 1, entity: binary_sensor.gone}]}
      - {from: [8, 0], to: [8, 4]}
      - {from: [8, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 4]], floor: wood_floor, area: kitchen}
      - {key: shed, name: Shed, rects: [[4, 0, 8, 4]], floor: wood_floor, ha: none}
    lamps:
      - {id: ceiling, entity: light.ceiling, kind: ceiling, at: [2, 2], name: Ceiling}
      - {id: spare, kind: ceiling, at: [6, 2], name: Spare}
`;
const E = (entity_id: string, o: Record<string, unknown> = {}) => ({ entity_id, id: `reg-${entity_id}`, unique_id: `u-${entity_id}`, name: entity_id, domain: entity_id.split('.')[0], platform: 'x',
  device_id: null, area_id: null, area_source: null, labels: [], device_class: null, unit: null, entity_category: null, hidden: false, disabled: false, has_state: true, ...o });
const NOW = '2026-12-23T12:00:00Z';
const SNAP = () => ({ schema: 'home-studio/ha-snapshot', version: 1, instance: { id: 'ha:x' }, revision: 1, fetchedAt: NOW, updatedAt: NOW, connection: { status: 'connected' }, stale: false,
  capabilities: { entities: { status: 'available' }, areas: { status: 'available' }, devices: { status: 'available' } },
  areas: [{ area_id: 'kitchen', name: 'Kitchen' }, { area_id: 'garage', name: 'Garage' }], devices: [],
  entities: [E('light.ceiling', { area_id: 'kitchen' }), E('light.counter', { area_id: 'kitchen' }), E('light.counter2', { area_id: 'kitchen' }),
    E('binary_sensor.kitchen_window', { device_class: 'window' }), E('binary_sensor.bath_window', { device_class: 'window', area_id: 'bath' }), E('media_player.tv', { area_id: 'kitchen' })],
  states: [] }) as any;
const model = () => { const l = loadHouse(HOUSE, { dir: '.', lenient: true }); return modelFromHouse(l.house, l.document.raw(), 'r1'); };
const cat = (r: ReturnType<typeof completeness>, c: string) => r.categories.find((x) => x.category === c)!;

describe('completeness (O3)', () => {
  test('a window marked ha: none is excluded; an unbound one and a dead one are not', () => {
    const r = completeness(model(), SNAP());
    const w = cat(r, 'windows');
    expect(w.modelled).toBe(4);
    expect(w.bound).toBe(1);
    expect(w.excluded).toBe(1);
    expect(w.ids.excluded).toEqual(['main.w-hall']);
    expect(w.unbound).toBe(1);
    expect(w.ids.unbound).toEqual(['main.w-bath']);
    expect(w.unresolved).toBe(1);
    expect(w.ids.unresolved).toEqual(['main.w-dead']);
    expect(w.haOnly).toBe(1);   // the bath window contact exists in HA, nothing binds it
  });
  test('rooms, areas, lamps and HA-only entities', () => {
    const r = completeness(model(), SNAP());
    expect(cat(r, 'rooms')).toMatchObject({ modelled: 2, bound: 1, excluded: 1, unbound: 0 });
    expect(cat(r, 'areas')).toMatchObject({ bound: 1, haOnly: 1 });
    expect(cat(r, 'lamps')).toMatchObject({ modelled: 2, bound: 1, unbound: 1, haOnly: 2 });
    expect(cat(r, 'media')).toMatchObject({ modelled: 0, haOnly: 1 });
  });
  test('score counts excluded as complete; next steps rank and name the room', () => {
    const r = completeness(model(), SNAP());
    const done = r.total.bound + r.total.excluded, all = r.total.modelled + r.total.haOnly;
    expect(r.score).toBe(Math.round((done / all) * 100));
    expect(r.nextSteps.length).toBeLessThanOrEqual(5);
    expect(r.nextSteps[0].text).toBe('fix the Shed window: its entity is no longer in Home Assistant');
    expect(r.nextSteps.map((s) => s.text)).toContain('place 2 lights in the Kitchen');
    expect(r.nextSteps.some((s) => /fix .*no longer in Home Assistant/.test(s.text))).toBe(true);
    expect(r.nextSteps.some((s) => s.text.startsWith('bind the') && s.text.includes('window contact'))).toBe(true);
    expect(completenessText(r)).toContain('Next steps:');
  });
  test('marking the unbound window ha: none removes it from the missing list', () => {
    const marked = HOUSE.replace('{id: w-bath, type: window, offset: 5, width: 1}', '{id: w-bath, type: window, offset: 5, width: 1, ha: none}');
    const l = loadHouse(marked, { dir: '.', lenient: true });
    const r = completeness(modelFromHouse(l.house, l.document.raw(), 'r2'), SNAP());
    expect(cat(r, 'windows').unbound).toBe(0);
    expect(cat(r, 'windows').excluded).toBe(2);
  });
  test('an unread entity registry judges nothing as dead or unplaced', () => {
    const s = SNAP(); s.entities = []; s.areas = []; s.capabilities = { entities: { status: 'denied' }, areas: { status: 'denied' } };
    const r = completeness(model(), s);
    expect(r.total.unresolved).toBe(0);
    expect(r.total.haOnly).toBe(0);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
  test('the CLI prints the report as JSON', async () => {
    const d = mkdtempSync(join(tmpdir(), 'hs-compl-')); tmp.push(d);
    writeFileSync(join(d, 'house.yaml'), HOUSE); writeFileSync(join(d, 'snap.json'), JSON.stringify(SNAP()));
    const out: string[] = [], log = console.log; console.log = (m: string) => { out.push(m); };
    try { expect(await runCompleteness([join(d, 'house.yaml'), '--snapshot', join(d, 'snap.json'), '--json'])).toBe(0); } finally { console.log = log; }
    expect(JSON.parse(out.join('\n')).categories.length).toBe(12);
  });
});

// #442: "where to put it" comes from the placement guide when the raw house is given
test('next steps name the room the placement guide suggests', () => {
  const l = loadHouse(HOUSE, { dir: '.', lenient: true });
  const snap = SNAP();
  snap.entities.push(E('light.stray', { name: 'Kitchen' }), E('light.stray2', { name: 'Kitchen' }), E('light.stray3', { name: 'Kitchen' }));   // no HA area: only the guide can tell where it goes
  const plain = completeness(modelFromHouse(l.house, l.document.raw(), 'r1'), snap);
  const guided = completeness(modelFromHouse(l.house, l.document.raw(), 'r1'), snap, l.document.raw());
  expect(plain.nextSteps.some((s) => s.ids.includes('light.stray') && s.text.includes('no HA area'))).toBe(true);
  const step = guided.nextSteps.find((s) => s.ids.includes('light.stray'))!;
  expect(step.text).toContain('in the Kitchen');
  expect(step.ids).toContain('light.counter');
});
