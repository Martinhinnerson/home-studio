// House templates (#308): every template, with its defaults and with two variants of its parameters, writes a house
// that loads cleanly (schema, no warnings, no unknown keys or materials), builds, has unique ids and binds nothing to
// Home Assistant. The CLI makes a project folder or a loose file from one.

import { describe, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { stableIds } from '../src/core/stable-ids.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { unknownMaterials } from '../src/core/ops/material.ts';
import { build } from '../src/build.ts';
import { fittingTemplate, makeHouse, planHouse, TemplateError, templates, templateValues } from '../src/core/templates.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { buildingFigures } from '../src/geom/building-figures.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { reportOf } from '../src/cli/health.ts';
import { CATALOGUE } from '../src/app/catalogue.ts';
import { buildingSize } from '../src/app/designs-logic.ts';
import { errorText } from '../src/app/new-house.ts';

const LIBRARY = resolve(import.meta.dir, '../library');
const readFile = async (p: string) => new Uint8Array(await Bun.file(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : p).arrayBuffer());

const VARIANTS: Record<string, Record<string, unknown>[]> = {
  villa: [{ width: 8, depth: 7, bedrooms: 1, roof: 'gable', storey_height: 2.3 }, { width: 22, depth: 13, bedrooms: 6, roof: 'flat', storeys: 2, storey_height: 3.1 }],
  'two-storey': [{ width: 7, depth: 7, storeys: 3, bedrooms: 5, roof: 'hip' }, { width: 16, depth: 11, bedrooms: 0, roof: 'shed', pitch: 12 }],
  hillside: [{ slope: 7, width: 14, storeys: 1 }, { slope: 0.5, width: 8, depth: 9, storeys: 3, bedrooms: 4 }],
  'one-and-a-half': [{ width: 10.5, depth: 7.6, storey_height: 2.4, knee: 1, pitch: 38 }, { width: 13, depth: 9.5, storey_height: 2.7, knee: 1.2, pitch: 45 }],
  apartment: [{ width: 6, depth: 6, bedrooms: 0 }, { width: 18, depth: 12, bedrooms: 4, storey_height: 3 }],
  cottage: [{ width: 6, depth: 6, pitch: 60, bedrooms: 1 }, { width: 12, storeys: 2, bedrooms: 3 }],
  'small-cottage': [{ width: 4, depth: 4.5, storey_height: 2.2, pitch: 10 }, { width: 8, depth: 5, storey_height: 2.8, pitch: 45 }],
  garage: [{ cars: 2, plot_width: 12, plot_depth: 12 }, { width: 16, storeys: 2, roof: 'hip', bedrooms: 4 }],
  empty: [{ plot_width: 60, plot_depth: 40 }, { plot_width: 12, plot_depth: 12 }],
};

const HA_KEYS = new Set(['entity', 'sensor', 'area', 'temperature', 'humidity', 'presence', 'remaining', 'status', 'alert', 'lamp', 'motion', 'leaks', 'power', 'lamps', 'devices', 'grid', 'car', 'ha_entities', 'twin', 'geo', 'latitude', 'longitude', 'context']);
const HA_VALUE = /^(sensor|binary_sensor|light|switch|climate|media_player|device_tracker|cover|lock|person|zone)\./;

function haBindings(v: unknown, path = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => haBindings(x, `${path}[${i}]`));
  if (v && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, x]) => [...(HA_KEYS.has(k) ? [`${path}.${k}`] : []), ...haBindings(x, `${path}.${k}`)]);
  }
  return typeof v === 'string' && HA_VALUE.test(v) ? [`${path}: ${v}`] : [];
}

test('the list: nine templates, each parameter with a default inside its range', () => {
  const list = templates();
  expect(list.map((t) => t.id)).toEqual(['villa', 'two-storey', 'one-and-a-half', 'hillside', 'apartment', 'cottage', 'small-cottage', 'garage', 'empty']);
  for (const t of list) {
    expect(t.name.length).toBeGreaterThan(0);
    for (const p of t.params) {
      if (p.type === 'choice') expect(p.choices).toContain(p.default as string);
      else { expect(p.default as number).toBeGreaterThanOrEqual(p.min!); expect(p.default as number).toBeLessThanOrEqual(p.max!); }
    }
  }
  expect(list.find((t) => t.id === 'apartment')!.params.map((p) => p.name)).not.toContain('roof');
  expect(list.find((t) => t.id === 'hillside')!.params.map((p) => p.name)).toContain('slope');
});

describe('every template, with its defaults and two variants', () => {
  for (const t of templates()) {
    for (const [i, params] of [{}, ...VARIANTS[t.id]].entries()) {
      test(`${t.id} ${i ? JSON.stringify(params) : 'defaults'}`, async () => {
        const made = planHouse(t.id, params);
        expect(makeHouse(t.id, params)).toBe(made.text);   // the same parameters give the same file
        const loaded = loadHouse(made.text);                 // strict: throws on a schema problem
        expect(loaded.problems).toEqual([]);
        expect(loaded.warnings).toEqual(t.id === 'empty' ? ['floor ground has no walls (nothing is built on the plot yet)'] : []);
        const raw = loaded.document.raw();
        expect(unrecognized(raw)).toEqual([]);
        expect(unknownMaterials(raw)).toEqual([]);
        expect(haBindings(raw)).toEqual([]);
        for (const [id, hits] of stableIds(raw)) expect(`${id} x${hits.length}`).toBe(`${id} x1`);
        const keys = raw.floors.flatMap((f: any) => (f.rooms ?? []).map((r: any) => r.key));
        expect(new Set(keys).size).toBe(keys.length);
        const r = await build(loaded.house, { readFile });
        const ids = (r.twin.elements as { id: string }[]).map((e) => e.id);
        expect(ids.filter((x: string, j: number) => ids.indexOf(x) !== j)).toEqual([]);
        if (t.id !== 'empty') {
          const house = loaded.house.floors.filter((f) => !f.building);
          expect(house.every((f) => f.walls.length >= 4 && f.rooms.length >= 2)).toBe(true);
          expect(loaded.house.floors[0].doors.length).toBeGreaterThan(0);
          const storeys = house.length;
          const stairs = house.reduce((a, f) => a + f.stairs.length, 0);
          expect(stairs).toBe(storeys - 1);
          expect(loaded.house.site.roofs.length).toBe(t.id === 'apartment' ? 0 : t.id === 'garage' ? 2 : 1);
        }
        if (t.id === 'hillside') expect(raw.site.terrain.corners.length).toBe(4);
        if (t.id === 'garage') {
          const g = loaded.house.floors.find((f) => f.building === 'Garage')!;      // a real sectional door, no box panel (#554)
          expect(g.doors.find((d) => d.name === 'Garage door')).toMatchObject({ style: 'sectional', overhead: true });
          expect(g.furniture.length).toBe(0);
        }
      });
    }
  }
});

// the small cottage (#696): no finding of the layout, health or house checks at any size it accepts
test('small cottage: the smallest, the largest and sizes between pass check, tour and health', async () => {
  const empty = mkdtempSync(join(tmpdir(), 'small-'));
  try {
    for (const [width, depth] of [[4, 4.5], [4.5, 5], [5, 4.5], [5, 6], [6, 5], [4, 6.4], [4, 6.6], [4, 7.5], [4, 8], [5, 8], [8, 4.5], [8, 5], [6, 6.6]]) {
      const at = `${width}x${depth}`, loaded = loadHouse(makeHouse('small-cottage', { width, depth }));
      expect([at, loaded.warnings]).toEqual([at, []]);
      const nominal = (type: string) => CATALOGUE.find((c) => c.type === type)?.size;
      expect([at, inspectHouse(loaded.house, { nominal }).findings.map((x) => x.reason)]).toEqual([at, []]);
      expect([at, (await reportOf(loaded, empty, 'x')).issues.map((x) => x.message)]).toEqual([at, []]);
      expect(loaded.house.site.roofs.map((r) => r.type)).toEqual(['gable']);
    }
  } finally { rmSync(empty, { recursive: true, force: true }); }
});

test('small cottage: width and depth are the outside of the walls, so the footprint is exactly that', () => {
  for (const [width, depth] of [[5, 4.5], [4.5, 5], [6, 5], [5, 6], [4, 7.5], [4, 4.5]] as const) {
    const house = loadHouse(makeHouse('small-cottage', { width, depth })).house;
    expect([width, depth, buildingFigures(house, null)!.footprint]).toEqual([width, depth, width * depth]);
  }
  for (const p of templates().find((x) => x.id === 'small-cottage')!.params.slice(0, 2)) expect([p.outside, p.help.includes('outside of the walls')]).toEqual([true, true]);
});

test('small cottage: added as a building it keeps its wall thickness and has no findings', async () => {
  const text = readFileSync(join(import.meta.dir, 'fixtures/buildings/two-cottages.yaml'), 'utf8'), doc = HouseDocument.parse(text);
  applyCommands(doc, [{ op: 'building.import', template: 'small-cottage', params: { width: 4, depth: 4.5 }, name: 'Guest' } as never]);
  const loaded = loadHouse(doc.toString(), { lenient: true });
  const walls = loaded.house.floors.find((f) => f.building === 'Guest')!.walls;
  expect(walls.map((w) => Math.round(Math.min(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]) * 100) / 100)).toEqual([0.2, 0.2, 0.2, 0.2, 0.1, 0.1]);
  expect(buildingFigures(loaded.house, 'Guest')!.footprint).toBe(18);
  const nominal = (type: string) => CATALOGUE.find((c) => c.type === type)?.size;
  expect(inspectHouse(loaded.house, { nominal }).findings.filter((x) => x.ids.some((i) => i.includes('Guest') || i.startsWith('ground')))).toEqual([]);
});

test('small cottage: sizes outside its range are refused, and the right template is offered for a size', () => {
  expect(() => makeHouse('small-cottage', { width: 3.9 })).toThrow(/out of range/);
  expect(() => makeHouse('small-cottage', { depth: 4.4 })).toThrow(/out of range/);
  expect(() => makeHouse('small-cottage', { width: 7, depth: 6 })).toThrow(/at most 40 m²/);
  expect(errorText('small-cottage: at most 40 m² (got 7 × 6 m); use the cottage template for a bigger house')).toContain('at most 40');
  expect(fittingTemplate(4, 5)).toEqual({ id: 'small-cottage', width: 4, depth: 5 });
  expect(fittingTemplate(8, 5)).toEqual({ id: 'small-cottage', width: 8, depth: 5 });
  expect(fittingTemplate(4, 4)).toEqual({ id: 'small-cottage', width: 4, depth: 4.5 });
  expect(fittingTemplate(5, 4.5)).toEqual({ id: 'small-cottage', width: 5, depth: 4.5 });
  expect(fittingTemplate(7.3, 7.3)).toEqual({ id: 'cottage', width: 7, depth: 7 });
  expect(fittingTemplate(30, 6)).toBeNull();
  const house = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/buildings/house.yaml'), 'utf8'), { lenient: true }).house;
  const b = house.floors.find((f) => f.building)!.building!;
  const [w, d] = buildingSize(house, b)!;
  expect(w).toBeGreaterThan(3);
  expect(d).toBeGreaterThan(3);
});

test('bedrooms: the asked-for number when it fits, fewer with a note when not', () => {
  const count = (text: string) => (text.match(/key: bedroom\d*,/g) ?? []).length;
  expect(count(makeHouse('two-storey', { bedrooms: 3 }))).toBe(3);
  expect(count(makeHouse('villa', { bedrooms: 4, width: 16 }))).toBe(4);
  const small = planHouse('villa', { width: 7, bedrooms: 5 });
  expect(count(small.text)).toBeLessThan(5);
  expect(small.notes.join(' ')).toMatch(/fit, not 5/);
});

test('parameters: unknown, out of range and wrong choices are refused; text numbers are read', () => {
  expect(() => templateValues('castle')).toThrow(TemplateError);
  expect(() => templateValues('apartment', { roof: 'gable' })).toThrow(/no parameter 'roof'/);
  expect(() => templateValues('villa', { width: 40 })).toThrow(/out of range/);
  expect(() => templateValues('villa', { roof: 'dome' })).toThrow(/not one of/);
  expect(() => templateValues('villa', { bedrooms: 2.5 })).toThrow(/whole number/);
  expect(templateValues('villa', { width: '12.5 m', roof: 'Gable' })).toMatchObject({ width: 12.5, roof: 'gable' });
});

describe('CLI', () => {
  const cmd = join(import.meta.dir, '../src/cli/main.ts');
  const run = (cwd: string, ...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, ...a], { cwd }); return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };

  test('new makes a project folder from a template; templates lists them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tmpl-'));
    try {
      const r = run(dir, 'new', 'Demo.hstudio', '--template', 'two-storey', '--width', '11', '--roof', 'hip', '--bedrooms', '4', '--storey-height', '2.6');
      expect(r.err).toBe('');
      expect(r.code).toBe(0);
      for (const f of ['project.yaml', '.gitignore', 'house.yaml', 'alts', 'assets', 'private', 'history']) expect(existsSync(join(dir, 'Demo.hstudio', f))).toBe(true);
      const text = readFileSync(join(dir, 'Demo.hstudio', 'house.yaml'), 'utf8');
      expect(text).toContain('house: Demo');
      expect(text).toContain('type: hip');
      expect(run(dir, 'check', 'Demo.hstudio', '--strict').code).toBe(0);
      const loose = run(dir, 'new', 'cottage.yaml', '--template', 'cottage', '--json');
      expect(loose.code).toBe(0);
      expect(JSON.parse(loose.out).template).toBe('cottage');
      expect(run(dir, 'new', 'cottage.yaml').code).toBe(2);                         // exists
      expect(run(dir, 'new', 'x.yaml', '--template', 'apartment', '--roof', 'flat').code).toBe(1);
      const list = JSON.parse(run(dir, 'templates', '--json').out);
      expect(list.length).toBe(9);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

test('templates write the roofs on a roof level, never in the old site.roofs (#469)', async () => {
  const { parse } = await import('yaml');
  for (const t of templates()) {
    const raw = parse(planHouse(t.id).text);
    expect(raw.site?.roofs).toBeUndefined();
    expect(raw.site?.roof).toBeUndefined();
    const levels = (raw.floors as any[]).filter((f) => f.kind === 'roof');
    expect(levels.length).toBe(t.id === 'apartment' || t.id === 'empty' ? 0 : 1);
  }
});

test('the example houses keep their roofs on the roof level (#469)', async () => {
  const { parse } = await import('yaml');
  for (const e of ['small-villa', 'bungalow', 'hillside-house']) {
    const raw = parse(readFileSync(join(import.meta.dir, '../examples', e, 'house.yaml'), 'utf8'));
    expect(raw.site?.roofs).toBeUndefined();
    expect(raw.site?.roof).toBeUndefined();
    expect((raw.floors as any[]).some((f) => f.kind === 'roof')).toBe(true);
  }
});
