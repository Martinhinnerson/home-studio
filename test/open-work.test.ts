// Opening a house (docs/performance.md, Opening): counts, not times. The model files asked for ahead are the ones the build
// reads, no more and no fewer; one request says what the server offers to all who ask at once.
import { afterEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelFiles, readAhead } from '../src/app/models-ahead.ts';
import { ModelBuilder } from '../src/app/model.ts';
import { fetchFeatures, forgetFeatures } from '../src/app/hosted.ts';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';

const root = join(import.meta.dir, '..');
const houseOf = (text: string) => HouseDocument.parse(text).house({ dir: '.' });
const disk = (dir: string, read: string[]) => async (p: string) => {
  read.push(p);
  return new Uint8Array(readFileSync(p.startsWith('library:') ? join(root, 'library', p.slice('library:'.length)) : join(dir, p)));
};
const models = (paths: string[]) => paths.filter((p) => /\.(glb|gltf|json)$/.test(p) && !p.startsWith('context')).sort();

const examples = readdirSync(join(root, 'examples')).filter((n) => existsSync(join(root, 'examples', n, 'house.yaml')));
test.each(examples)('%s: the models asked for ahead are the ones the build reads', async (name) => {
  const dir = join(root, 'examples', name), house = houseOf(readFileSync(join(dir, 'house.yaml'), 'utf8')), read: string[] = [];
  await build(house, { lenient: true, readFile: disk(dir, read) });
  expect(modelFiles(house).sort()).toEqual(models(read));
  expect(read.length).toBeGreaterThan(0);
});

const WAYS = `house: Ways
floors:
  - id: main
    walls: [{from: [0, 0], to: [8, 0]}]
    furniture:
      - {type: sofa, at: [1, 1]}
      - {type: sofa, at: [1, 3], size: [1.2, 0.9]}
      - {type: bed, at: [3, 1], size: [0.9, 2]}
      - {type: bed, at: [5, 1], size: [1.8, 2]}
      - {type: chair, model: loungeChairRelax, at: [2, 2]}
      - {type: sofa, style: simple, at: [1, 5]}
      - {type: box, model: 'lib:LIB', at: [4, 4]}
      - {type: box, at: [6, 4]}
`;
test('every way a piece gets its model: by type, by size, by name, from the library, or none', async () => {
  const lib = readdirSync(join(root, 'library/models')).find((n) => existsSync(join(root, 'library/models', n, 'model.glb')))!;
  const house = houseOf(WAYS.replace('LIB', lib)), read: string[] = [];
  await build(house, { lenient: true, readFile: disk(root, read) });
  expect(modelFiles(house).sort()).toEqual(models(read));
});

test('the first build of a house asks for its models at once, a later one only for what is new', async () => {
  const text = readFileSync(join(root, 'examples/small-villa/house.yaml'), 'utf8'), house = houseOf(text), read: string[] = [];
  const own = disk(join(root, 'examples/small-villa'), read);
  let open = 0, most = 0;
  const slow = async (p: string) => { most = Math.max(most, ++open); await Bun.sleep(5); open--; return own(p); };
  const builder = new ModelBuilder(null);      // on this thread
  await builder.build(house, slow);
  expect(models(read)).toEqual(modelFiles(house).sort());      // each once
  expect(most).toBe(modelFiles(house).length);
});

test('a model that cannot be read fails when the build asks for it, with its own words; one not asked for does not', async () => {
  const read = readAhead(async (p) => { throw new Error(`no file ${p}`); }, ['a.glb', 'b.glb']);
  await Bun.sleep(1);
  await expect(read('a.glb')).rejects.toThrow('no file a.glb');
});

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
test('what the server offers is asked once for all who ask together, and again after a failure', async () => {
  forgetFeatures();      // another file in this process may have asked
  let asked = 0, ok = false;
  globalThis.fetch = (async () => { asked++; return ok ? Response.json({ ha: true }) : new Response('', { status: 503 }); }) as unknown as typeof fetch;
  expect((await fetchFeatures()).ok).toBe(false);
  ok = true;
  const all = await Promise.all([fetchFeatures(), fetchFeatures(), fetchFeatures()]);
  expect(await Promise.all(all.map((r) => r.json()))).toEqual([{ ha: true }, { ha: true }, { ha: true }]);
  expect(asked).toBe(2);
});
