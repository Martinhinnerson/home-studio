// STL and 3MF files made into a .glb (#990): true sizes and colours, read back from the written .glb, and every refusal.
import { describe, expect, test } from 'bun:test';
import { convertPrintModel, MAX_COLOURS, MAX_TRIANGLES, PrintModelError, type Converted, type PrintKind } from '../src/io/print-model.ts';
import { zipEntries } from '../src/io/archive.ts';
import { readGlb } from '../src/io/glb-read.ts';
import { glbStats } from '../src/io/asset-inventory.ts';
import { MAX_BYTES, modelKind, ownExtra, readOwnModel, sizeIn } from '../src/app/own-model.ts';
import { ownModel, printProblem } from '../src/app/print-model-run.ts';
import { facets, meshXml, modelXml, RELS, shelf, stlBinary, stlText, threemf, type Box } from './browser/print-fixture.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const CUBE: Box = { at: [100, 50, -20], size: [400, 300, 200] };
const read = (c: Converted) => {
  const nodes = readGlb(c.glb).nodes, b = nodes.map((n) => n.mesh.bounds()!), colours: Record<string, number> = {};
  for (const n of nodes) for (const g of n.mesh.groups.values()) colours[g.material.color + (g.material.alpha < 1 ? `/${g.material.alpha.toFixed(1)}` : '')] = g.pos.length / 9;
  const r = (v: number) => Math.round(v * 1e5) / 1e5 + 0;
  return { min: b[0]!.min.map(r), max: b[0]!.max.map(r), colours, json: JSON.parse(new TextDecoder().decode(c.glb.subarray(20, 20 + new DataView(c.glb.buffer).getUint32(12, true)))) };
};
const refused = async (kind: PrintKind, bytes: Uint8Array): Promise<string> => {
  try { await convertPrintModel(kind, bytes); } catch (e) { if (e instanceof PrintModelError) return e.problem; throw e; }
  return 'read';
};
const item = (id: number | string, transform = '', more = '') => `<item objectid="${id}"${transform ? ` transform="${transform}"` : ''} ${more}/>`;
const object = (id: number, inner: string, more = '') => `<object id="${id}" ${more}>${inner}</object>`;

describe('STL', () => {
  test('a binary box in millimetres stands on the floor, centred, in its real size', async () => {
    const c = await convertPrintModel('stl', stlBinary(facets([CUBE])));
    expect([c.unit, c.unitKnown, c.triangles, c.textures]).toEqual(['mm', false, 12, 0]);
    expect(sizeIn(c.extent, c.unit)).toEqual([0.4, 0.3, 0.2]);
    const g = read(c);
    expect([g.min, g.max]).toEqual([[-0.2, -0.15, 0], [0.2, 0.15, 0.2]]);
    // hard edges: each of the 8 corners once per side, not once per triangle
    expect(g.json.accessors[0].count).toBe(24);
    expect(glbStats(c.glb)!.triangles).toBe(12);
    // the editor's own reader takes it as any other .glb
    expect(readOwnModel('x.glb', c.glb).extent.map((v) => Math.round(v * 1000))).toEqual([400, 300, 200]);
  });
  test('a binary file that begins with "solid", and one with bytes after its end', async () => {
    const solid = stlBinary(facets([CUBE]), 'solid facet made by some program');
    expect((await convertPrintModel('stl', solid)).triangles).toBe(12);
    expect((await convertPrintModel('stl', new Uint8Array([...stlBinary(facets([CUBE])), 1, 2, 3]))).triangles).toBe(12);
  });
  test('as text, also with Windows line ends and several solids', async () => {
    const text = stlText(facets([CUBE]));
    for (const s of [text, text.replace(/\n/g, '\r\n'), text.toUpperCase()]) expect(read(await convertPrintModel('stl', enc(s))).max).toEqual([0.2, 0.15, 0.2]);
    const two = await convertPrintModel('stl', enc(text + stlText(facets([{ at: [500, 50, -20], size: [100, 300, 200] }]))));
    expect([two.triangles, sizeIn(two.extent, two.unit)]).toEqual([24, [0.5, 0.3, 0.2]]);
  });
  test('the outside stays outside, with the normals of the sides', async () => {
    const g = readGlb((await convertPrintModel('stl', stlBinary(facets([CUBE])))).glb).nodes[0]!.mesh.groups.values().next().value!;
    for (let i = 0; i < g.pos.length; i += 9) {
      const p = g.pos.slice(i, i + 9), n = g.nrm.slice(i, i + 3), mid = [0, 1, 2].map((k) => (p[k]! + p[3 + k]! + p[6 + k]!) / 3 - (k === 2 ? 0.1 : 0));
      expect(mid[0]! * n[0]! + mid[1]! * n[1]! + mid[2]! * n[2]!).toBeGreaterThan(0.05);
      expect(Math.max(...n.map(Math.abs))).toBeCloseTo(1, 5);
    }
  });
  test('a round side is smooth and its rim is hard', async () => {
    const N = 32, p = (i: number, z: number): [number, number, number] => [Math.cos(i / N * 2 * Math.PI) * 100, Math.sin(i / N * 2 * Math.PI) * 100, z];
    const tris = Array.from({ length: N }, (_, i) => [[p(i, 0), p(i + 1, 0), p(i + 1, 300)], [p(i, 0), p(i + 1, 300), p(i, 300)], [[0, 0, 300], p(i, 300), p(i + 1, 300)], [[0, 0, 0], p(i + 1, 0), p(i, 0)]] as [number, number, number][][]).flat();
    expect(read(await convertPrintModel('stl', stlBinary(tris))).json.accessors[0].count).toBe(4 * N + 2);
  });
  test('small numbers are metres', async () => {
    const c = await convertPrintModel('stl', stlBinary(facets([{ at: [0, 0, 0], size: [1.8, 0.9, 0.75] }])));
    expect([c.unit, sizeIn(c.extent, c.unit)]).toEqual(['m', [1.8, 0.9, 0.75]]);
  });
  test('what cannot be used is refused', async () => {
    const good = stlBinary(facets([CUBE])), text = stlText(facets([CUBE]));
    const bad = good.slice();
    new DataView(bad.buffer).setFloat32(96, NaN, true);
    const many = stlBinary([]);
    const big = new Uint8Array(84 + 50 * (MAX_TRIANGLES + 1));
    new DataView(big.buffer).setUint32(80, MAX_TRIANGLES + 1, true);
    expect(await refused('stl', good.slice(0, 300))).toBe('damaged');
    expect(await refused('stl', good.slice(0, 40))).toBe('damaged');
    expect(await refused('stl', bad)).toBe('damaged');
    expect(await refused('stl', many)).toBe('empty');
    expect(await refused('stl', stlBinary([[[1, 1, 1], [1, 1, 1], [2, 2, 2]]]))).toBe('empty');
    expect(await refused('stl', big)).toBe('triangles');
    expect(await refused('stl', enc(text.slice(0, text.length / 2)))).toBe('damaged');
    expect(await refused('stl', enc(text.replace(/vertex \S+/, 'vertex nan')))).toBe('damaged');
    expect(await refused('stl', enc('solid x\nendsolid x\n'))).toBe('empty');
    expect(await refused('stl', enc('not a model at all'))).toBe('damaged');
  });
});

describe('3MF', () => {
  test('two colours, a board used five times, moved: true size and colours', async () => {
    const c = await convertPrintModel('3mf', await shelf());
    expect([c.unit, c.unitKnown, c.paint, c.triangles, sizeIn(c.extent, c.unit)]).toEqual(['m', true, undefined, 84, [0.8, 0.3, 1.2]]);
    const g = read(c);
    expect(g.colours).toEqual({ '#2f6b4f': 24, '#d9a866': 60 });
    expect([g.min, g.max]).toEqual([[-0.4, -0.15, 0], [0.4, 0.15, 1.2]]);
    expect(g.json.materials.map((m: any) => m.name)).toEqual(['Green #2f6b4f', 'Oak #d9a866']);
  });
  test('every unit', async () => {
    for (const [unit, metres] of [['micron', 1e-6], ['millimeter', 1e-3], ['centimeter', 0.01], ['inch', 0.0254], ['foot', 0.3048], ['meter', 1]] as const) {
      const k = 1 / metres, c = await convertPrintModel('3mf', await threemf(modelXml(object(1, meshXml({ at: [0, 0, 0], size: [0.5 * k, 0.4 * k, 0.3 * k] })), item(1), `unit="${unit}"`)));
      expect([unit, sizeIn(c.extent, c.unit)]).toEqual([unit, [0.5, 0.4, 0.3]]);
    }
  });
  test('a turn in a component and one in the item come in that order, and a mirrored part stays right side out', async () => {
    // turned a quarter about z (x becomes y), then twice as wide along x; mirrored in x
    const c = await convertPrintModel('3mf', await threemf(modelXml(object(1, meshXml(CUBE)) + object(2, '<components><component objectid="1" transform="0 1 0 -1 0 0 0 0 1 0 0 0"/></components>'), item(2, '-2 0 0 0 1 0 0 0 1 5 6 7'))));
    expect(sizeIn(c.extent, c.unit)).toEqual([0.6, 0.4, 0.2]);
    const g = readGlb(c.glb).nodes[0]!.mesh.groups.values().next().value!;
    for (let i = 0; i < g.pos.length; i += 9) {
      const [a, b, d] = [0, 3, 6].map((o) => g.pos.slice(i + o, i + o + 3)), u = b!.map((v, k) => v - a![k]!), w = d!.map((v, k) => v - a![k]!);
      const n = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      expect(n[0]! * a![0]! + n[1]! * a![1]! + n[2]! * (a![2]! - 0.1)).toBeGreaterThan(0);
    }
  });
  test('colours by triangle and by corner, the object\'s own otherwise; a colour group is solid', async () => {
    const xml = modelXml(`<m:colorgroup id="5"><m:color color="#FF0000"/><m:color color="#00FF0040"/></m:colorgroup><basematerials id="6"><base name="Glass" displaycolor="#0000FF80"/></basematerials>`
      + object(1, meshXml(CUBE, (i) => (i < 2 ? 'pid="5" p1="0"' : i < 5 ? 'pid="5" p1="1" p2="0" p3="1"' : '')), 'pid="6" pindex="0"'), item(1));
    expect(read(await convertPrintModel('3mf', await threemf(xml))).colours).toEqual({ '#ff0000': 2, '#00ff00': 3, '#0000ff/0.5': 7 });
    // p1 without pid: the object's group
    const own = modelXml('<m:colorgroup id="5"><m:color color="#FF0000"/><m:color color="#00FF00"/></m:colorgroup>' + object(1, meshXml(CUBE, (i) => (i ? '' : 'p1="1"')), 'pid="5" pindex="0"'), item(1));
    expect(read(await convertPrintModel('3mf', await threemf(own))).colours).toEqual({ '#00ff00': 1, '#ff0000': 11 });
  });
  test('mixed materials and colours over each other', async () => {
    const xml = modelXml(`<basematerials id="1"><base name="a" displaycolor="#FF0000"/><base name="b" displaycolor="#0000FF"/></basematerials>
      <m:compositematerials id="2" matid="1" matindices="0 1"><m:composite values="0 1"/></m:compositematerials><m:colorgroup id="3"><m:color color="#00FF00"/><m:color color="#00FF0000"/></m:colorgroup>
      <m:multiproperties id="4" pids="1 3"><m:multi pindices="0 0"/><m:multi pindices="0 1"/></m:multiproperties>` + object(9, meshXml(CUBE, (i) => (i < 4 ? 'pid="2" p1="0"' : i < 8 ? 'pid="4" p1="0"' : 'pid="4" p1="1"')), 'pid="1" pindex="0"'), item(9));
    expect(read(await convertPrintModel('3mf', await threemf(xml))).colours).toEqual({ '#0000ff': 4, '#00ff00': 4, '#ff0000': 4 });
  });
  test('without colours, or in one: that one can be changed', async () => {
    const plain = ownModel('My box.3mf', await convertPrintModel('3mf', await threemf(modelXml(object(1, meshXml(CUBE)), item(1)))));
    expect([plain.name, plain.fileName, ownExtra({ ...plain, path: 'models/my-box.glb' }, [1, 1, 1])]).toEqual(['My box', 'My box.glb', { model: 'models/my-box.glb', size: [1, 1, 1], material: '#c9c5be' }]);
    const one = await convertPrintModel('3mf', await threemf(modelXml('<basematerials id="5"><base name="x" displaycolor="#123456"/></basematerials>' + object(1, meshXml(CUBE), 'pid="5" pindex="0"'), item(1))));
    expect(one.paint).toBe('#123456');
    expect(ownExtra({ path: 'a.glb' }, [1, 1, 1])).toEqual({ model: 'a.glb', size: [1, 1, 1], keep_materials: true });
  });
  test('supports and "other" are not shown, nor what the build leaves out', async () => {
    const far: Box = { at: [9000, 0, 0], size: [10, 10, 10] };
    const xml = modelXml(object(1, meshXml(CUBE)) + object(2, meshXml(far), 'type="support"') + object(3, meshXml(far), 'type="other"') + object(4, meshXml(far)) + object(5, '<components><component objectid="1"/><component objectid="2"/><component objectid="3"/></components>'), item(5));
    expect(sizeIn((await convertPrintModel('3mf', await threemf(xml))).extent, 'm')).toEqual([0.4, 0.3, 0.2]);
  });
  test('parts in other model files (production), with their own unit; their build does not count', async () => {
    const part = modelXml(object(7, meshXml({ at: [0, 0, 0], size: [40, 30, 20] })), item(7) + item(7, '1 0 0 0 1 0 0 0 1 900 0 0'), 'unit="centimeter"');
    const xml = modelXml(object(1, '<components><component p:path="/3D/Objects/a%20b.model" objectid="7"/></components>'), item(1) + item(7, '1 0 0 0 1 0 0 0 1 600 0 0', 'p:path="/3D/Objects/a b.model"'), 'requiredextensions="p"');
    const c = await convertPrintModel('3mf', await threemf(xml, { '3D/Objects/a b.model': part }));
    expect([c.triangles, sizeIn(c.extent, 'm')]).toEqual([24, [1, 0.3, 0.2]]);
    expect(await refused('3mf', await threemf(xml))).toBe('damaged');      // the part is not there
    expect(await refused('3mf', await threemf(xml, { '3D/Objects/a b.model': xml }))).toBe('damaged');      // only the root names other files
  });
  test('a texture is plain, and that is said', async () => {
    const xml = modelXml(`<m:texture2d id="1" path="/3D/a.png" contenttype="image/png"/><m:texture2dgroup id="2" texid="1"><m:tex2coord u="0" v="0"/></m:texture2dgroup>` + object(3, meshXml(CUBE), 'pid="2" pindex="0"'), item(3), 'requiredextensions="m"');
    const c = await convertPrintModel('3mf', await threemf(xml));
    expect([c.textures, c.paint]).toEqual([1, '#c9c5be']);
  });
  test('hundreds of colours become a few, near their own', async () => {
    const n = 300, cubes = Array.from({ length: n }, (_, i) => object(i + 10, meshXml({ at: [i * 10, 0, 0], size: [9, 9, 9] }), `pid="1" pindex="${i}"`)).join('');
    const xml = modelXml(`<m:colorgroup id="1">${Array.from({ length: n }, (_, i) => `<m:color color="#${(i % 256).toString(16).padStart(2, '0')}${((i * 7) % 256).toString(16).padStart(2, '0')}40"/>`).join('')}</m:colorgroup>` + cubes, Array.from({ length: n }, (_, i) => item(i + 10)).join(''));
    const g = read(await convertPrintModel('3mf', await threemf(xml))), made = Object.keys(g.colours).length;
    expect(made).toBeGreaterThan(8);
    expect(made).toBeLessThanOrEqual(MAX_COLOURS);
    expect(Object.values(g.colours).reduce((a, b) => a + b)).toBe(n * 12);
  });

  test('what cannot be used is refused', async () => {
    const good = modelXml(object(1, meshXml(CUBE)), item(1)), of = async (xml: string) => refused('3mf', await threemf(xml));
    expect(await of(good)).toBe('read');
    const zip = await threemf(good);
    expect(await refused('3mf', zip.slice(0, zip.length - 30))).toBe('damaged');
    expect(await refused('3mf', enc('PK\x03\x04 and nothing more'))).toBe('damaged');
    expect(await refused('3mf', await zipEntries([['notes.txt', enc('hello')]]))).toBe('zip');
    expect(await refused('3mf', await threemf(good, { '_rels/.rels': RELS.replace('/>', ' TargetMode="External"/>') }))).toBe('zip');
    expect(await refused('3mf', await threemf(good, { '_rels/.rels': RELS.replace('/3D/shape.model', 'http://example.com/a.model') }))).toBe('damaged');
    expect(await refused('3mf', await threemf(good, { '_rels/.rels': RELS.replace('/3D/shape.model', '/../a.model') }))).toBe('damaged');
    expect(await of(good.slice(0, good.length / 2))).toBe('damaged');
    expect(await of(good.replace('<model', '<!DOCTYPE model><model'))).toBe('damaged');
    expect(await of(good.replace('<model', '<!DOCTYPE model [<!ENTITY a "b">]><model').replace('x="100"', 'x="&a;"'))).toBe('damaged');
    expect(await of(good.replace('x="100"', 'x="NaN"'))).toBe('damaged');
    expect(await of(good.replace('x="100"', 'x="1e999"'))).toBe('damaged');
    expect(await of(good.replace('v1="0"', 'v1="8"'))).toBe('damaged');
    expect(await of(good.replace('v1="0"', 'v1="0.5"'))).toBe('damaged');
    expect(await of(modelXml(object(1, meshXml(CUBE)), item(1, '1 0 0 0 1 0')))).toBe('damaged');
    expect(await of(modelXml(object(1, meshXml(CUBE)), item(2)))).toBe('damaged');
    expect(await of(modelXml(object(1, meshXml(CUBE)), item(1), 'unit="parsec"'))).toBe('damaged');
    expect(await of(modelXml(object(1, meshXml(CUBE)), ''))).toBe('empty');
    expect(await of(modelXml(object(1, '<mesh><vertices/><triangles/></mesh>'), item(1)))).toBe('empty');
    expect(await of('<html/>')).toBe('zip');
  });
  test('an extension it cannot do without is named; one it can is not', async () => {
    const xml = (required: string) => modelXml(object(1, meshXml(CUBE)), item(1), `xmlns:b="http://schemas.microsoft.com/3dmanufacturing/beamlattice/2017/02" ${required}`);
    const e = await convertPrintModel('3mf', await threemf(xml('requiredextensions="m b"'))).catch((e) => e);
    expect([e.problem, e.more.what]).toEqual(['needs', 'beamlattice']);
    expect(await refused('3mf', await threemf(xml('')))).toBe('read');
  });
  test('loops, depth and parts that multiply', async () => {
    const link = (id: number, to: number, times = 1) => object(id, `<components>${`<component objectid="${to}"/>`.repeat(times)}</components>`);
    const chain = (n: number, times: number) => modelXml(object(1, meshXml(CUBE)) + Array.from({ length: n }, (_, i) => link(i + 2, i + 1, times)).join(''), item(n + 1));
    expect(await refused('3mf', await threemf(modelXml(link(1, 2) + link(2, 1), item(1))))).toBe('nested');
    expect(await refused('3mf', await threemf(chain(60, 1)))).toBe('nested');
    expect(await refused('3mf', await threemf(chain(10, 1)))).toBe('read');
    expect(await refused('3mf', await threemf(chain(30, 10)))).toBe('triangles');
    expect(await refused('3mf', await threemf(chain(30, 10).replace(/<mesh>.*<\/mesh>/, '<mesh/>')))).toBe('nested');
  });
  test('a small zip that becomes huge', async () => {
    const xml = modelXml(object(1, meshXml(CUBE)), item(1)).replace('<resources>', '<resources>' + ' '.repeat(170 << 20));
    expect(await refused('3mf', await threemf(xml))).toBe('unpacked');
  }, 60_000);
});

test('a file is known by what is in it; STEP and others are refused in words', async () => {
  const z = await shelf();
  expect([modelKind('a.glb', enc('glTF....')), modelKind('a.stl', enc('glTF....')), modelKind('A.STL', enc('solid')), modelKind('a.3MF', z), modelKind('a.stl', z)]).toEqual(['glb', 'glb', 'stl', '3mf', '3mf']);
  expect(() => modelKind('Shelf.step', enc('ISO-10303-21;'))).toThrow('Shelf.step is a STEP file, which cannot be opened here. Export the model as 3MF instead.');
  expect(() => modelKind('Shelf.stl', enc('ISO-10303-21;'))).toThrow(/STEP/);
  expect(() => modelKind('plan.pdf', enc('%PDF-1.7'))).toThrow(/not a model that can be read/);
  expect(() => modelKind('house.zip', z)).toThrow(/not a model that can be read/);
});

test('every refusal is one sentence or two, with the file in it', () => {
  for (const p of ['damaged', 'empty', 'triangles', 'unpacked', 'zip', 'nested', 'needs'] as const) {
    const s = printProblem('Shelf.3mf', new PrintModelError(p, { n: 900_000, what: 'beamlattice' }));
    expect(s).toMatch(/^Shelf\.3mf /);
    expect(s).not.toMatch(/[{}]|undefined|_/);
  }
  expect(printProblem('a.stl', new PrintModelError('triangles', { n: 900_000 }))).toContain('900,000 triangles, and at most 750,000');
});

test('the largest file that is taken fits where a .glb does, and a corner where very many faces meet costs little', async () => {
  const n = MAX_TRIANGLES, bytes = new Uint8Array(84 + 50 * n), dv = new DataView(bytes.buffer);
  dv.setUint32(80, n, true);
  const at = (i: number) => [Math.cos(i) * 900, Math.sin(i) * 900, (i % 977) * 2];
  for (let i = 0; i < n; i++) [0, 0, 0, ...at(i), ...at(i + 1)].forEach((v, k) => dv.setFloat32(84 + 50 * i + 12 + 4 * k, v, true));
  const c = await convertPrintModel('stl', bytes);
  expect(c.triangles).toBeGreaterThan(n * 0.99);
  expect(c.glb.length).toBeLessThan(MAX_BYTES);
}, 60_000);
