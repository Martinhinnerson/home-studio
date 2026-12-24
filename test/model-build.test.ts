// Drawing models described as parts (#418): shapes, faces, rot/repeat/mirror, hints and the house build.
import { describe, expect, test } from 'bun:test';
import { buildModel, modelProblems } from '../src/geom/model-build.ts';
import { parseModelSpec } from '../src/core/model-spec-parse.ts';
import type { ModelPart, ModelSpec } from '../src/core/model-spec.ts';
import type { Mesh, V3 } from '../src/geom/mesh.ts';
import { loadHouse } from '../src/core/index.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';

const spec = (parts: object[], size: V3 = [1, 1, 1]): ModelSpec => {
  const r = parseModelSpec({ name: 'T', category: 'Other', size, materials: { a: { color: '#336699', role: 'frame' }, b: { color: '#eeeeee', role: 'lamp' } }, parts: parts.map((p) => ({ material: 'a', at: [0, 0, 0], ...p })) });
  if (!r.ok) throw new Error(r.problems.join());
  return r.spec;
};
const box = (over: object = {}) => ({ shape: 'box', size: [0.2, 0.4, 0.6], ...over });
const near = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 3));

/** Signed volume (positive: faces wind outward) and the worst agreement between a vertex normal and its face. */
function solid(m: Mesh) {
  let volume = 0, worst = 1;
  for (const g of m.groups.values()) {
    for (let i = 0; i < g.pos.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => g.pos.slice(i + k, i + k + 3));
      const u = b.map((v, k) => v - a[k]), v = c.map((x, k) => x - a[k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n);
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      if (l < 1e-9) continue;
      for (const k of [0, 3, 6]) worst = Math.min(worst, (n[0] * g.nrm[i + k] + n[1] * g.nrm[i + k + 1] + n[2] * g.nrm[i + k + 2]) / l);
    }
  }
  return { volume, worst };
}

const SHAPES: [string, ModelPart | object, V3, V3, number][] = [
  ['box', box(), [-0.1, -0.2, 0], [0.1, 0.2, 0.6], 0.048],
  ['rounded box', box({ round: 0.05 }), [-0.1, -0.2, 0], [0.1, 0.2, 0.6], 0.045],
  ['cylinder', { shape: 'cylinder', size: [0.4, 0.2, 0.5] }, [-0.2, -0.1, 0], [0.2, 0.1, 0.5], Math.PI * 0.2 * 0.1 * 0.5],
  ['cone', { shape: 'cylinder', size: [0.4, 0.4, 0.3], top: 0 }, [-0.2, -0.2, 0], [0.2, 0.2, 0.3], (Math.PI * 0.04 * 0.3) / 3],
  ['ellipsoid', { shape: 'ellipsoid', size: [0.4, 0.6, 0.2] }, [-0.2, -0.3, 0], [0.2, 0.3, 0.2], (Math.PI / 6) * 0.4 * 0.6 * 0.2],
  ['turned', { shape: 'turned', profile: [[0.2, 0], [0.2, 0.1], [0.05, 0.1], [0.05, 0.5]] }, [-0.2, -0.2, 0], [0.2, 0.2, 0.5], Math.PI * (0.04 * 0.1 + 0.0025 * 0.4)],
  ['panel xy, concave', { shape: 'panel', plane: 'xy', thick: 0.1, points: [[0, 0], [1, 0], [1, 1], [0.5, 0.5], [0, 1]] }, [0, 0, -0.05], [1, 1, 0.05], 0.075],
  ['panel xz', { shape: 'panel', plane: 'xz', thick: 0.1, points: [[0, 0], [0.4, 0], [0, 0.6]] }, [0, -0.05, 0], [0.4, 0.05, 0.6], 0.012],
  ['panel yz, clockwise', { shape: 'panel', plane: 'yz', thick: 0.1, points: [[0, 0.6], [0.4, 0], [0, 0]] }, [-0.05, 0, 0], [0.05, 0.4, 0.6], 0.012],
];

describe('buildModel', () => {
  for (const [name, part, min, max, volume] of SHAPES) {
    test(`${name}: bounds, outward faces and normals`, () => {
      const m = buildModel(spec([part]));
      const bb = m.bounds()!;
      near(bb.min, min);
      near(bb.max, max);
      const s = solid(m);
      expect(s.volume).toBeGreaterThan(volume * 0.9);
      expect(s.volume).toBeLessThan(volume * 1.01);
      expect(s.worst).toBeGreaterThan(0.5);
    });
  }

  test('rot turns about the middle of the part; repeat and mirror copy it, faces still outward', () => {
    const turned = buildModel(spec([box({ rot: [90, 0, 0] })])).bounds()!;
    near(turned.min, [-0.1, -0.3, 0.1]);
    near(turned.max, [0.1, 0.3, 0.5]);
    const m = buildModel(spec([box({ at: [0.3, 0.3, 0], repeat: { count: 2, step: [0.5, 0, 0] }, mirror: 'xy' })]));
    near(m.bounds()!.min, [-0.9, -0.5, 0]);
    near(m.bounds()!.max, [0.9, 0.5, 0.6]);
    expect(m.triangles()).toBe(8 * 12);
    expect(solid(m).volume).toBeCloseTo(8 * 0.048, 6);
    expect(solid(m).worst).toBeGreaterThan(0.99);
    const one = buildModel(spec([{ shape: 'panel', plane: 'xy', thick: 0.1, points: [[0, 0], [0.4, 0], [0, 0.6]], at: [0.1, 0, 0], mirror: 'x' }]));
    expect(solid(one).volume).toBeCloseTo(2 * 0.012, 6);
    expect(solid(one).worst).toBeGreaterThan(0.99);
  });

  test('hints: wrong size, below the floor, floating parts and weight', () => {
    expect(modelProblems(spec([box()], [0.2, 0.4, 0.6]))).toEqual([]);
    const p = modelProblems(spec([box(), box({ at: [0, 0, -0.1] }), box({ at: [0.206, 0, 1] })], [0.2, 0.4, 0.6])).join('\n');
    expect(p).toContain('size says');
    expect(p).toContain('part 2 (box) goes below');
    expect(p).toContain('part 3 (box) floats');
    expect(modelProblems(spec([box(), box({ at: [0.204, 0, 0.1] })], [0.404, 0.4, 0.7])).join()).toContain('off centre');
    expect(modelProblems(spec([{ shape: 'ellipsoid', size: [0.2, 0.2, 0.2], repeat: { count: 200, step: [0.001, 0, 0] } }])).join()).toContain('triangles');
  });
});

describe('a house with its own model', () => {
  const source = 'house: T\nfloors:\n  - id: ground\n    z: 0\n    walls: [[0, 0, 4, 0]]\n';
  const model = { name: 'Lamp', category: 'Lighting', size: [0.4, 0.4, 0.5], materials: { wood: { color: '#b08d62', role: 'frame' }, shade: { color: '#88aaff', role: 'lamp' } },
    parts: [{ shape: 'box', material: 'wood', at: [0, 0, 0], size: [0.4, 0.4, 0.1] }, { shape: 'box', material: 'shade', at: [0, 0.1, 0.1], size: [0.2, 0.2, 0.4] }] };
  const text = (item: object) => stageCommands(source, [{ op: 'model.add', id: 'lamp', spec: model }, { op: 'item.add', floor: 'ground', model: 'house:lamp', at: [1, 1], id: 'a', ...item }] as never).document.toString();
  const run = async (t: string) => build(loadHouse(t, { lenient: true }).house, { readFile: async (p) => { throw new Error(`no file ${p}`); }, lenient: true });
  const thing = async (t: string) => {
    const r = await run(t);
    const all: any[] = [];
    const walk = (n: any) => { if (n.extras?.uid === 'a') all.push(n); n.children?.forEach(walk); };
    r.nodes.forEach(walk);
    return { r, node: all[0], colors: [...all[0].mesh.groups.keys()].map((m: any) => m.color).sort() };
  };

  test('keeps its own colours, is stretched to the item and faces north', async () => {
    const { node, colors, r } = await thing(text({ size: [0.8, 0.4, 1] }));
    near(node.mesh.bounds().min, [-0.4, -0.2, 0]);
    near(node.mesh.bounds().max, [0.4, 0.2, 1]);
    expect(colors).toEqual(['#88aaff', '#b08d62']);
    expect(writeHouseGlb(r).length).toBeGreaterThan(100);
    expect(r.twin).toBeDefined();
  });

  test('item paint and a linked light repaint by role', async () => {
    expect((await thing(text({ material: '#112233' }))).colors).toEqual(['#112233', '#88aaff']);
    expect((await thing(text({ frame: '#445566', lamp: '#000000' }))).colors).toEqual(['#000000', '#445566']);
    const lit = await thing(text({ lamp: 'light.desk' }));
    expect([...lit.node.mesh.groups.keys()].map((m: any) => m.name)).toContain('Glow light.desk');
  });

  test('a changed spec is drawn anew', async () => {
    const before = text({});
    await thing(before);
    const after = stageCommands(before, [{ op: 'model.set', id: 'lamp', spec: { ...model, materials: { ...model.materials, wood: { color: '#000001', role: 'frame' } } } }] as never).document.toString();
    expect((await thing(after)).colors).toContain('#000001');
  });

  test('a model that is not there leaves the rest of the house', async () => {
    const t = text({}).replace(/^models:[\s\S]*?(?=^floors:)/m, '').replace(/\nmodels:[\s\S]*$/, '\n');
    expect(t).not.toContain('parts:');
    const { node, colors } = await thing(t);
    expect(colors).toEqual(['#ff00ff']);
    near(node.mesh.bounds().max, [0.2, 0.2, 0.5]);
  });
});
