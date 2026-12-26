// The heat-loss estimate (#591): U-values from layers and given values, per-room transmission and ventilation,
// the CLI, and the pure comparison with (fake) temperature history.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { DEFAULT_U, lambdaOf, uFromLayers, uValue } from '../src/core/heat-spec.ts';
import { facing, heatLoss, heatText, historyFit, type HistorySample } from '../src/core/heatloss.ts';
import { airVolText } from '../src/core/display-units.ts';
import { parseTemp, runHeatloss } from '../src/cli/heatloss.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/heatloss/house.yaml');
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); expect(l.problems).toEqual([]); return l.house; };
const cottage = () => load(readFileSync(FIXTURE, 'utf8'));

describe('U-values', () => {
  test('from layers: 1 / (Rsi + Σ d/λ + Rse)', () => {
    const layers = [{ name: 'Render', thickness: 0.02, material: 'render' }, { name: 'Insulation', thickness: 0.17, material: 'mineral_wool' },
                    { name: 'Board', thickness: 0.013, material: 'gypsum' }];
    const r = uFromLayers(layers, 'outer_wall', { render: 0.8 });
    expect(r.u).toBeCloseTo(1 / (0.13 + 0.02 / 0.8 + 0.17 / 0.037 + 0.013 / 0.25 + 0.04), 6);
    expect(r.notes).toEqual([]);
  });

  test('λ: the layer, heat.lambda, the table by id, name or word, else assumed', () => {
    expect(lambdaOf({ name: 'X', thickness: 0.1, material: 'mineral_wool', lambda: 0.033 }).lambda).toBe(0.033);
    expect(lambdaOf({ name: 'X', thickness: 0.1, material: 'hemp' }, { hemp: 0.045 }).lambda).toBe(0.045);
    expect(lambdaOf({ name: 'X', thickness: 0.1, material: 'eps' }).lambda).toBe(0.036);
    expect(lambdaOf({ name: 'X', thickness: 0.1, material: 'old_brick_red' }).lambda).toBe(0.6);
    expect(lambdaOf({ name: 'Cavity', thickness: 0.03, material: 'air' }).r).toBe(0.18);
    // a layer left at the default material (concrete) but named Insulation is insulation
    expect(lambdaOf({ name: 'Insulation', thickness: 0.1, material: 'concrete' }).lambda).toBe(0.037);
    expect(lambdaOf({ name: 'Slab', thickness: 0.1, material: 'concrete' }).lambda).toBe(1.7);
    // a material's catalogue name
    expect(lambdaOf({ name: 'Outer', thickness: 0.1, material: 'm1' }, {}, 'Red brick').lambda).toBe(0.6);
    const unknown = lambdaOf({ name: 'Mystery', thickness: 0.1, material: 'zzz' });
    expect(unknown.assumed).toBe(true);
  });

  test('precedence: own u, own layers, construction, buildup, kind, default', () => {
    const s = { constructions: { roof: { u: 0.12 }, tf: { u: 0.18 } } };
    expect(uValue('roof', { u: 0.3 }, s)).toMatchObject({ u: 0.3, source: 'u', assumed: false });
    expect(uValue('roof', { layers: [{ name: 'I', thickness: 0.3, material: 'cellulose' }] }, s).source).toBe('layers');
    expect(uValue('roof', { construction: 'tf' }, s)).toMatchObject({ u: 0.18, source: 'construction', construction: 'tf' });
    expect(uValue('roof', undefined, s)).toMatchObject({ u: 0.12, source: 'kind' });
    expect(uValue('ground_floor', undefined, s, { buildup: [{ name: 'Slab', thickness: 0.1, material: 'concrete' }] }).source).toBe('buildup');
    expect(uValue('window', undefined, s)).toMatchObject({ u: DEFAULT_U.window, source: 'default', assumed: true });
    const missing = uValue('roof', { construction: 'nope' }, s);
    expect(missing.assumed).toBe(true);
    expect(missing.notes[0]).toContain("'nope'");
  });

  test('the house file is checked', () => {
    const base = readFileSync(FIXTURE, 'utf8');
    expect(() => loadHouse(base.replace('outdoor: -18', 'outdoor: -18\n  colour: red'), { lenient: true })).toThrow(/heat: no key 'colour'/);
    expect(() => loadHouse(base.replace('u: 0.5}', 'u: -1}'), { lenient: true })).toThrow(/u: a number/);
    expect(() => loadHouse(base.replace('u: 0.9}', 'u: 0.9, layers: [{name: A, thickness: 0.1}]}'), { lenient: true })).toThrow(/not layers/);
    expect(() => loadHouse(base.replace('material: eps}', 'material: eps, lambda: 0}'), { lenient: true })).toThrow(/lambda/);
    const h = cottage();
    expect(h.heat?.rooms?.store?.heated).toBe(false);
    expect(h.floors[0].walls[0].thermal).toEqual({ construction: 'timber_frame' });
    expect(h.floors[0].walls[0].ops[0].thermal).toEqual({ u: 0.9 });
    expect(h.floors[0].walls[3].thermal).toEqual({ u: 0.5 });
    // a house without any of it normalizes without thermal keys
    expect(JSON.stringify(load(readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8')))).not.toContain('thermal');
  });
});

describe('the estimate', () => {
  test('per element: walls less openings, windows, doors, roof, ground, unheated rooms', () => {
    const e = heatLoss(cottage());
    expect(e.rooms.map((r) => r.ref)).toEqual(['ground/living', 'ground/bedroom']);
    expect(e.unheated).toEqual([{ ref: 'ground/store', name: 'Store', why: 'heat.rooms' }]);
    const living = e.rooms[0];
    expect(living.indoor).toBe(22);
    expect(living.deltaT).toBe(40);
    const el = (type: string, ref: string, to = 'outside') => living.elements.find((x) => x.type === type && x.ref === ref && x.to === to)!;
    expect(el('wall', 'ground.walls[3]')).toMatchObject({ area: 15, u: 0.5, source: 'u', watts: 300 });          // west, 6 × 2.5
    expect(el('wall', 'ground.walls[2]').area).toBeCloseTo(4 * 2.5 - 1.0 * 2.1, 2);                           // north less the door
    expect(el('door', 'ground.walls[2]')).toMatchObject({ area: 2.1, assumed: true });
    expect(el('window', 'ground.walls[0]')).toMatchObject({ area: 1.8, u: 0.9, source: 'u' });
    expect(el('wall', 'ground.walls[0]')).toMatchObject({ source: 'construction', construction: 'timber_frame' });
    expect(el('roof', 'Main')).toMatchObject({ area: 24, u: 0.15, source: 'kind' });
    const ground = el('floor', 'ground', 'ground');
    expect(ground.factor).toBe(0.5);
    expect(ground.source).toBe('buildup');
    expect(ground.watts).toBe(Math.round(ground.u * 24 * 0.5 * 40));
    expect(living.ventilation).toBe(Math.round(0.33 * 0.5 * living.volume * 40));
    expect(living.volume).toBeCloseTo(living.area * 2.5, 1);   // the air inside the walls (#736)
    // the wall to the unheated store, at half the ΔT, with the assumed inner-wall U
    const bed = e.rooms[1];
    expect(bed.elements.find((x) => x.to === 'unheated')).toMatchObject({ type: 'wall', ref: 'ground.walls[5]', area: 15, u: 1, factor: 0.5, watts: Math.round(15 * 0.5 * 39) });
    // totals add up and W/K × ΔT is the room's loss
    expect(e.total.watts).toBe(living.watts + bed.watts);
    expect(living.h * 40).toBeCloseTo(living.watts, -1);
    expect(e.assumed.some((a) => a.startsWith('door: U 1.5'))).toBe(true);
    expect(e.assumed.some((a) => a.startsWith('outer wall'))).toBe(false);   // heat.constructions.outer_wall
  });

  test('says what is left out and the U unit (#736)', () => {
    const txt = heatText(heatLoss(cottage()));
    expect(txt).toContain('Left out: the floor slab between storeys');
  });

  test('design temperatures and air changes from the options', () => {
    const h = cottage();
    const a = heatLoss(h), b = heatLoss(h, { outdoor: -28, indoor: 20, ach: 1 });
    expect(b.rooms[0].deltaT).toBe(48);
    expect(b.rooms[0].ventilation).toBe(Math.round(0.33 * 1 * b.rooms[0].volume * 48));
    expect(b.total.watts).toBeGreaterThan(a.total.watts);
    expect(heatLoss(h, { room: 'Bedroom' }).rooms.map((r) => r.key)).toEqual(['bedroom']);
  });

  test('a heated room above covers the one below; an overhang loses through its floor', () => {
    const h = load(`house: Two storeys
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: down, name: Down, rects: [[0, 0, 6, 4]]}]
  - id: upper
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: up, name: Up, rects: [[0, 0, 8, 4]]}]
  - {id: roof, kind: roof, roofs: [{name: R, type: flat}]}
`);
    const e = heatLoss(h);
    const down = e.rooms.find((r) => r.key === 'down')!, up = e.rooms.find((r) => r.key === 'up')!;
    expect(down.elements.some((x) => x.type === 'roof')).toBe(false);
    expect(up.elements.find((x) => x.type === 'roof')!.area).toBeCloseTo(32, 1);
    const over = up.elements.find((x) => x.type === 'floor')!;
    expect(over.to).toBe('outside');
    expect(over.area).toBeCloseTo(8, 0);   // the 2 m beyond the floor below
    expect(over.factor).toBe(1);
  });

  test('a basement wall below grade loses to the ground', () => {
    const h = load(`house: Basement
site: {ground: false, grade: 0}
floors:
  - id: cellar
    z: -2.4
    height: 2.4
    walls:
      - {from: [0, 0], to: [4, 0], outer: true}
      - {from: [4, 0], to: [4, 4], outer: true}
      - {from: [4, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: c, name: Cellar, rects: [[0, 0, 4, 4]]}]
`);
    const r = heatLoss(h).rooms[0];
    expect(r.elements.filter((x) => x.type === 'wall').every((x) => x.to === 'ground')).toBe(true);
    expect(r.elements.filter((x) => x.type === 'wall').reduce((s, x) => s + x.area, 0)).toBeCloseTo(16 * 2.4, 1);
  });

  test('text: per room, the total and what was assumed', () => {
    const t = heatText(heatLoss(cottage()));
    expect(t).toContain('Living room (ground/living)');
    expect(t).toContain('Whole house:');
    expect(t).toContain('Unheated: Store (ground/store)');
    expect(t).toContain('U 1.50*');
    expect(facing([0, 1])).toBe('N');
    expect(facing([-1, 0])).toBe('W');
  });
});

describe('air volume (#736)', () => {
  test('volume is the floor inside the walls × height, shown in ft³ in feet mode', () => {
    const h = load(`house: Box
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, thickness: 0.3}
      - {from: [10, 0], to: [10, 8], outer: true, thickness: 0.3}
      - {from: [10, 8], to: [0, 8], outer: true, thickness: 0.3}
      - {from: [0, 8], to: [0, 0], outer: true, thickness: 0.3}
    rooms:
      - {key: box, name: Box, rects: [[0, 0, 10, 8]]}
`);
    const r = heatLoss(h).rooms[0];
    expect(r.area).toBeCloseTo(9.7 * 7.7, 1);
    expect(r.volume).toBeCloseTo(r.area * 2.5, 1);
    expect(r.volume).toBeLessThan(10 * 8 * 2.5);
    expect(airVolText(186.7, 1, 'ft-in')).toBe('6593.2 ft³');
  });
});

describe('history', () => {
  const e = heatLoss(cottage());
  const living = e.rooms[0], bed = e.rooms[1];
  const hour = 3.6e6;
  const sample = (i: number, out: number, power?: number): HistorySample => ({
    t: i * hour, outdoor: out, rooms: { 'sensor.living_temperature': 21, bedroom: 20 }, ...(power !== undefined ? { power } : {}),
  });
  const model = (out: number) => living.h * (21 - out) + bed.h * (20 - out);

  test('the modelled loss for measured temperatures', () => {
    const f = historyFit(e, [sample(0, 0), sample(1, -10), sample(2, 0)]);
    expect(f.samples).toBe(3);
    expect(f.hours).toBe(2);
    expect(f.rooms.find((r) => r.ref === 'ground/living')).toMatchObject({ samples: 3, meanIndoor: 21 });
    expect(f.model.kWh).toBeCloseTo((model(0) + model(-10)) / 1000, 1);
    expect(f.measured).toBeUndefined();
    expect(f.note).toContain('no heating power');
  });

  test('with heating power: ratio, slope and r²', () => {
    const outs = [0, -5, -10, -3, 2];
    const f = historyFit(e, outs.map((o, i) => sample(i, o, model(o) * 1.2)));
    expect(f.measured!.ratio).toBeCloseTo(1.2, 2);
    expect(f.measured!.slope).toBeCloseTo(1.2, 2);
    expect(f.measured!.r2).toBeCloseTo(1, 3);
  });

  test('unknown rooms are reported, not guessed', () => {
    const f = historyFit(e, [{ t: '2026-01-01T00:00:00Z', outdoor: -5, rooms: { attic: 10, living: 21 } }, { t: '2026-01-01T01:00:00Z', outdoor: -6, rooms: { living: 21 } }]);
    expect(f.unmatched).toEqual(['attic']);
    expect(f.rooms.find((r) => r.ref === 'ground/bedroom')!.samples).toBe(0);
  });
});

describe('heatloss CLI', () => {
  const run = async (args: string[]) => {
    const log = console.log, err = console.error, out: string[] = [];
    console.log = (...a: unknown[]) => out.push(a.join(' '));
    console.error = (...a: unknown[]) => out.push(a.join(' '));
    try { return { code: await runHeatloss(args), text: out.join('\n') }; } finally { console.log = log; console.error = err; }
  };

  test('temperatures in °C or °F', () => {
    expect(parseTemp('-18')).toBe(-18);
    expect(parseTemp('0F')).toBeCloseTo(-17.78, 2);
    expect(parseTemp('5 °C')).toBe(5);
    expect(parseTemp('cold')).toBeNull();
  });

  test('--json, --room, --outdoor and --history', async () => {
    const r = await run([FIXTURE, '--json', '--room', 'living', '--outdoor', '-20']);
    expect(r.code).toBe(0);
    const j = JSON.parse(r.text);
    expect(j.outdoor).toBe(-20);
    expect(j.rooms.map((x: { key: string }) => x.key)).toEqual(['living']);
    const store = await run([FIXTURE, '--room', 'store']);
    expect(store.code).toBe(2);
    expect(store.text).toContain('unheated');
    expect((await run([FIXTURE, '--outdoor', 'cold'])).code).toBe(2);
    const dir = join(import.meta.dir, 'fixtures/heatloss/history.json');
    const h = await run([FIXTURE, '--history', dir]);
    expect(h.code).toBe(0);
    expect(h.text).toContain('History: 3 samples over 2 h');
    expect(h.text).toContain('measured/model');
  });
});
