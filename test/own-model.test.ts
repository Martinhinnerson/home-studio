// A .glb file of the person's own (#343): checked, measured, and kept beside the house without touching another file.
import { describe, expect, test } from 'bun:test';
import { likelyUnit, modelTitle, readOwnModel, sizeIn } from '../src/app/own-model.ts';
import { freePath, inMemory, keep, serve } from '../src/app/house-files.ts';
import { houseFiles } from '../src/app/underlay-save.ts';
import type { Source } from '../src/app/files.ts';
import { glb } from './browser/glb-fixture.ts';

const source = (files: Record<string, Uint8Array> = {}, more: Partial<Source> = {}): Source => ({
  name: 'house.yaml', label: 'house', readFile: async (p) => { if (!files[p]) throw new Error('no ' + p); return files[p]; }, ...more });

describe('a model file', () => {
  test('is measured, in the likely unit', () => {
    const m = readOwnModel('oak_chair-2.glb', glb([0.5, 0.6, 0.9]));
    expect(m.name).toBe('Oak chair 2');
    expect(sizeIn(m.extent, m.unit)).toEqual([0.5, 0.6, 0.9]);
    expect(m.triangles).toBe(12);
    const cm = readOwnModel('x.glb', glb([50, 60, 90]));
    expect([cm.unit, sizeIn(cm.extent, cm.unit)]).toEqual(['cm', [0.5, 0.6, 0.9]]);
    expect(likelyUnit([500, 600, 900])).toBe('mm');
    expect(likelyUnit([1e9, 1, 1])).toBe('m');
    expect(modelTitle('.glb')).toBe('Own model');
  });
  test('that cannot be used is refused in words', () => {
    expect(() => readOwnModel('a.glb', new TextEncoder().encode('solid cube, not a model'))).toThrow(/not a \.glb model/);
    expect(() => readOwnModel('a.glb', glb([1, 1, 1]).slice(0, 40))).toThrow(/could not be read/);
    expect(() => readOwnModel('a.glb', glb([1, 1, 1], { extensionsRequired: ['KHR_draco_mesh_compression'] }))).toThrow(/compressed \(Draco\)/);
    expect(() => readOwnModel('a.glb', glb([1, 1, 1], { scenes: [{ nodes: [] }] }))).toThrow(/nothing to draw/);
  });
});

describe('its place beside the house', () => {
  const a = glb([1, 1, 1]), b = glb([2, 1, 1]);
  test('never over another file; the same file is used again', async () => {
    const s = source({ 'models/chair.glb': a });
    expect(await freePath(s, 'models', 'Chair.glb', 'glb', 'model', a)).toEqual({ path: 'models/chair.glb', existing: true });
    expect(await freePath(s, 'models', 'Chair.glb', 'glb', 'model', b)).toEqual({ path: 'models/chair-2.glb', existing: false });
    expect((await freePath(source({}, { project: { id: 'p', name: 'p', house: 'house.yaml' } as Source['project'] }), 'models', 'x.glb', 'glb', 'model', a)).path).toBe('assets/models/x.glb');
  });
  test('shown from memory first, written once placed, held where it cannot be written', async () => {
    const disk: Record<string, Uint8Array> = {};
    const s = source(disk, { writeFile: async (p, bytes) => { disk[p] = bytes; } });
    serve(s, 'models/x.glb', a);
    expect([inMemory(s, 'models/x.glb'), s.held, disk]).toEqual([true, undefined, {}]);
    expect(await s.readFile('models/x.glb')).toBe(a);
    // given up, then another file of the same name: its own path, so nothing shows the first one
    expect((await freePath(s, 'models', 'x.glb', 'glb', 'model', b)).path).toBe('models/x-2.glb');
    expect((await keep(s, 'models/x.glb', a, 'x.glb')).written).toBe(true);
    expect([inMemory(s, 'models/x.glb'), disk['models/x.glb']]).toEqual([false, a]);
    const page = source();
    expect((await keep(page, 'models/x.glb', a, 'x.glb')).written).toBe(false);
    expect([page.held, await page.readFile('models/x.glb')]).toEqual([{ 'models/x.glb': 'x.glb' }, a]);
    const full = source({}, { writeFile: async () => { throw new Error('disk full'); } });
    expect((await keep(full, 'models/x.glb', a, 'x.glb')).why).toBe('disk full');
  });
  test('goes along when the house is saved elsewhere', () => {
    expect(houseFiles({ floors: [{ underlay: { image: 'references/a.png' }, furniture: [{ model: 'models/x.glb' }, { model: 'lib:bed' }, { model: 'models/x.glb' }, { model: '../y.glb' }] }],
      site: { outdoor: [{ model: 'models/g.glb' }] } })).toEqual(['references/a.png', 'models/x.glb', 'models/g.glb']);
  });
});
