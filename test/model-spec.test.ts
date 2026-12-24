// Models kept in the house file (#418): parsing untrusted specs, the commands and the file.
import { describe, expect, test } from 'bun:test';
import { parseModelSpec } from '../src/core/model-spec-parse.ts';
import { MODEL_LIMITS } from '../src/core/model-spec.ts';
import { loadHouse } from '../src/core/index.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { materialUses, unknownMaterials } from '../src/core/ops/material.ts';
import { referencedFiles } from '../src/io/project-deps.ts';
import { assetRefs } from '../src/io/asset-inventory.ts';
import { COMMANDS, stageCommands } from '../src/app/commands.ts';

const stool = () => ({
  name: 'Stool', category: 'Living', size: [0.4, 0.4, 0.45], note: 'see photo.jpg',
  materials: { oak: { color: '#B08D62', role: 'frame' } },
  parts: [
    { shape: 'cylinder', material: 'oak', at: [0, 0, 0.41], size: [0.4, 0.4, 0.04] },
    { shape: 'cylinder', material: 'oak', at: [0.11, 0.11, 0], size: [0.04, 0.04, 0.41], mirror: 'xy' },
  ],
});
const source = `house: T  # kept
floors:
  - id: ground
    z: 0
    walls: [[0, 0, 4, 0]]
`;
const problems = (v: unknown) => { const r = parseModelSpec(v); return r.ok ? [] : r.problems; };
const run = (text: string, batch: object[]) => ({ text: stageCommands(text, batch as never).document.toString() });

describe('parseModelSpec', () => {
  test('gives a clean copy', () => {
    const input = stool();
    const r = parseModelSpec(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.materials.oak.color).toBe('#b08d62');
    expect(r.spec.parts[0]).not.toBe(input.parts[0]);
  });

  test('reports every problem and names the part', () => {
    const bad = stool() as any;
    bad.category = 'Garage';
    bad.parts[0].size = [1, Infinity, 1];
    bad.parts[1].material = 'pine';
    bad.parts.push({ shape: 'torus', material: 'oak', at: [0, 0, 0] });
    bad.parts.push({ shape: 'box', material: 'oak', at: [0, 0, 0], size: [1, 1, 1], colour: 'red' });
    const p = problems(bad).join('\n');
    for (const s of ['category', 'part 1 (cylinder): size[1]', 'part 2 (cylinder): material "pine"', 'part 3: shape', 'part 4 (box): the part: unknown key "colour"']) expect(p).toContain(s);
  });

  test('holds the limits', () => {
    const many = { ...stool(), parts: Array(MODEL_LIMITS.parts + 1).fill(stool().parts[0]) };
    expect(problems(many)[0]).toContain('parts must be');
    const repeated = { ...stool(), parts: [{ ...stool().parts[0], mirror: 'xy', repeat: { count: 101, step: [0.1, 0, 0] } }] };
    expect(problems(repeated)[0]).toContain('404 solids');
    expect(problems({ ...stool(), size: [13, 1, 1] })).toHaveLength(1);
    expect(problems({ ...stool(), name: 'x'.repeat(MODEL_LIMITS.name + 1) })).toHaveLength(1);
    expect(problems({ ...stool(), materials: Object.fromEntries(Array.from({ length: 13 }, (_, i) => ['m' + i, { color: '#000000', role: 'frame' }])) })[0]).toContain('materials');
    expect(problems({ ...stool(), parts: Array(80).fill({ shape: 'x' }) })).toHaveLength(20);
  });

  test('refuses bad outlines and profiles', () => {
    const panel = (points: number[][]) => problems({ ...stool(), parts: [{ shape: 'panel', plane: 'xy', thick: 0.02, material: 'oak', at: [0, 0, 0], points }] })[0] ?? '';
    expect(panel([[0, 0], [1, 1], [1, 0], [0, 1]])).toContain('crosses');
    expect(panel([[0, 0], [1, 0], [2, 0]])).not.toBe('');
    expect(panel([[0, 0], [1, 0], [1, 1], [1, 0]])).not.toBe('');
    expect(panel([[0, 0], [2, 0], [2, 2], [1, 1], [0, 2]])).toBe('');
    const turned = (profile: number[][]) => problems({ ...stool(), parts: [{ shape: 'turned', material: 'oak', at: [0, 0, 0], profile }] })[0] ?? '';
    expect(turned([[-1, 0], [0.1, 1]])).toContain('radii');
    expect(turned([[0.1, 1], [0.1, 0]])).toContain('go up');
    expect(turned([[0, 0], [0.1, 0], [0.1, 1]])).toBe('');
  });

  test('takes only plain data', () => {
    for (const v of [null, 3, 'x', [], new Map(), Object.create({ name: 'x' })]) expect(problems(v).length).toBeGreaterThan(0);
    const proto = JSON.parse(JSON.stringify(stool()).replace('"oak":{', '"__proto__":{"color":"#000000","role":"frame"},"oak":{'));
    expect(problems(proto).join()).toContain('__proto__');
    const getter = { ...stool() } as any;
    Object.defineProperty(getter, 'name', { get: () => { throw new Error('ran'); }, enumerable: true });
    expect(problems(getter)[0]).toContain('plain data');
    expect(problems({ ...stool(), parts: [{ ...stool().parts[0], material: 'constructor' }] })[0]).toContain('not a key');
  });
});

describe('models in the house file', () => {
  const add = { op: 'model.add', id: 'stool', spec: stool() };
  const place = { op: 'item.add', floor: 'ground', model: 'house:stool', at: [1, 1], id: 'seat' };

  test('command examples run in order', () => {
    let text = source;
    for (const c of COMMANDS.filter((x) => x.op.startsWith('model.'))) text = run(text, [JSON.parse(c.example)]).text;
    expect(text).not.toContain('models');
  });

  test('add, use, rename, set and remove, keeping comments', () => {
    const a = run(source, [add, place]);
    expect(a.text).toContain('# kept');
    const h = loadHouse(a.text);
    expect(h.warnings).toEqual([]);
    expect(h.problems).toEqual([]);
    expect(h.house.models!.stool.parts).toHaveLength(2);
    expect(h.house.floors[0].furniture[0].size).toEqual([0.4, 0.4, 0.45]);
    const renamed = run(a.text.replace('models:', 'models:  # mine'), [{ op: 'model.rename', id: 'stool', name: 'Perch' }, { op: 'model.set', id: 'stool', spec: { ...stool(), note: undefined } }]);
    expect(renamed.text).toContain('# mine');
    expect(renamed.text).not.toContain('photo.jpg');
    expect(() => run(a.text, [{ op: 'model.remove', id: 'stool' }])).toThrow('seat');
    const gone = run(a.text, [{ op: 'item.delete', id: 'seat' }, { op: 'model.remove', id: 'stool' }]);
    expect(gone.text).not.toContain('models');
  });

  test('refuses bad ids, specs and missing models; an earlier text is left as it was', () => {
    expect(() => run(source, [{ ...add, id: 'No Good' }])).toThrow('id is');
    expect(() => run(source, [{ ...add, spec: { ...stool(), parts: [] } }])).toThrow('parts');
    expect(() => run(source, [add, add])).toThrow('exists');
    expect(() => run(source, [place])).toThrow("no model 'stool'");
    expect(() => run(source, [{ op: 'device.add', floor: 'ground', kind: 'screen', model: 'house:tv', at: [1, 1] }])).toThrow("no model 'tv'");
  });

  test('item.set changes the model and takes its size', () => {
    const t = run(source, [add, { op: 'item.add', floor: 'ground', type: 'armchair', at: [1, 1], id: 'seat' }, { op: 'item.set', id: 'seat', model: 'house:stool' }]).text;
    expect(loadHouse(t).house.floors[0].furniture[0]).toMatchObject({ model: 'house:stool', size: [0.4, 0.4, 0.45] });
    expect(run(t, [{ op: 'item.set', id: 'seat', model: null }]).text).not.toContain('model: house');
  });

  test('a missing or broken model warns and leaves the house open', () => {
    const t = run(source, [add, place]).text.replace('role: frame', 'role: wheel');
    const h = loadHouse(t, { lenient: true });
    expect(h.house.models).toBeUndefined();
    expect(h.warnings.join('\n')).toContain('models.stool: materials.oak: role');
    expect(h.warnings.join('\n')).toContain("no valid model 'stool'");
    const typo = run(source, [add]).text.replace('note:', 'nots:');
    expect(unrecognized(loadHouse(typo, { lenient: true }).document.raw()).join()).toContain("did you mean 'note'");
  });

  test('a model is data of the file: its names are not materials or files of the house', () => {
    const t = run(source, [{ op: 'material.add', id: 'oak', color: '#aa8855' }, add, place]).text;
    const raw = loadHouse(t).document.raw();
    expect(materialUses(raw, 'oak')).toEqual([]);
    const other = { ...raw, materials: {} };
    expect(unknownMaterials(other)).toEqual([]);
    raw.models.stool.note = 'photo.jpg';
    expect(referencedFiles(raw)).toEqual([]);
    expect(assetRefs(raw)).toEqual([]);
  });
});
