// #716: the editor's DXF, GLB and IFC (File > Export for other programs) are the files the command line writes.
import { afterAll, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportFileName, holdsHaNames } from '../src/app/model-export.ts';
import { HouseDocument } from '../src/core/document.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { globalId } from '../src/export/ifc.ts';
import { houseModelFile } from '../src/export/model-file.ts';
import { shareReader } from '../src/share/reader.ts';
import { lowDoors, sameExport } from './same-export.ts';

const root = join(import.meta.dir, '..'), dir = mkdtempSync(join(tmpdir(), 'hs-model-file-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
cpSync(join(root, 'examples/bungalow'), dir, { recursive: true });
const file = join(dir, 'house.yaml');
const cli = async (...args: string[]) => {
  const r = Bun.spawn(['bun', join(root, 'src/cli/main.ts'), ...args], { cwd: dir, stdout: 'ignore', stderr: 'pipe', env: { ...process.env, HOME_STUDIO_CONFIG: join(dir, 'config') } });
  const said = await new Response(r.stderr).text();
  expect(await r.exited, said).toBe(0);
};
const BUSY = 30_000;        // the command line is started: seconds on a loaded machine
const reader = shareReader(async (p) => new Uint8Array(readFileSync(join(dir, p))), async (p) => new Uint8Array(readFileSync(join(root, 'library', p.slice(8)))));
/** The house as the editor hands it to its worker. */
const edited = () => structuredClone(HouseDocument.parse(readFileSync(file, 'utf8')).house({ dir: '.' }));

test('GLB and IFC are the command line’s, but for the time and the doors’ height; its house.glb is the card’s, with the names', async () => {
  await cli('build', file, '--out', join(dir, 'out'), '--ifc');
  for (const [kind, haNames] of [['glb', true], ['ifc', false]] as const) {
    const bytes = await houseModelFile(edited(), kind, { readFile: reader, haNames });
    expect(bytes.length).toBeGreaterThan(100_000);
    const written = new Uint8Array(readFileSync(join(dir, 'out', `house.${kind}`)));
    expect(sameExport(kind, kind === 'glb' ? lowDoors(bytes) : bytes, written)).toBe('');
  }
}, BUSY);

test('a door in a GLB for other programs is as high as it is, not as low as the cut-open view has it', async () => {
  const bytes = await houseModelFile(edited(), 'glb', { readFile: reader }), j = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true))));
  const doors = j.nodes.filter((n: any) => n.extras?.role === 'door' && n.mesh !== undefined);
  expect(doors.length).toBeGreaterThan(2);
  for (const n of doors) expect(Math.max(...j.meshes[n.mesh].primitives.map((p: any) => j.accessors[p.attributes.POSITION].max[1])) * (n.scale?.[1] ?? 1)).toBeGreaterThan(1.9);
});

test('DXF of a floor and of the site is the command line’s', async () => {
  const house = edited();
  await Promise.all([house.floors.at(-1)!.id, 'site'].map(async (floor) => {
    await cli('drawing', file, '--floor', floor, '--out', join(dir, `${floor}.dxf`));
    expect(drawingDxf(house, { floor }).dxf).toBe(readFileSync(join(dir, `${floor}.dxf`), 'utf8'));
  }));
}, BUSY);

test('GlobalIds are still from SHA-1 of the element id', () => {
  const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
  for (const key of ['door:front-door', 'storey/våning', 'x'.repeat(200)]) {
    let n = BigInt('0x' + createHash('sha1').update(key).digest('hex').slice(0, 32)), want = '';
    for (let i = 0; i < 22; i++) { want = B64[Number(n & 63n)] + want; n >>= 6n; }
    expect(globalId(key)).toBe(want);
  }
});

test('a missing own model and a private one stop the file, naming it', async () => {
  for (const model of ['models/gone.glb', 'private/secret.glb']) {
    const doc = HouseDocument.parse(readFileSync(file, 'utf8'));
    doc.set(['floors', 0, 'furniture', 0], { type: 'box', at: [2, 2], size: [1, 1, 1], model });
    writeFileSync(join(dir, 'm.yaml'), doc.toString());
    await expect(houseModelFile(doc.house({ dir: '.' }), 'glb', { readFile: reader })).rejects.toThrow(model);
  }
});

test('file names keep the format’s ending and drop what file systems refuse', () => {
  expect(exportFileName('Räkne/stuga', 'dxf')).toBe('Räkne-stuga.dxf');
  expect(exportFileName('villa.glb', 'ifc')).toBe('villa.ifc');
  expect(exportFileName(' ..', 'glb')).toBe('house.glb');
});

test('the choice about Home Assistant names is shown only when the file has them', async () => {
  const walls = '\n    walls: [{from: [0, 0], to: [4, 0]}, {from: [4, 0], to: [4, 4]}, {from: [4, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]';
  const house = (more: string) => HouseDocument.parse(`house: T\nfloors:\n  - id: g\n    name: G\n    z: 0${walls}\n${more}`).house({ dir: '.' });
  const text = async (h: ReturnType<typeof house>, kind: 'glb' | 'ifc') => new TextDecoder().decode(await houseModelFile(h, kind, { readFile: reader }));
  const none = house(''), area = house('    rooms: [{key: a, name: A, area: my_area, rects: [[0, 0, 4, 4]]}]\n'), lamp = house('    furniture: [{type: box, at: [2, 2], size: [1, 1, 1], entity: switch.my_plug}]\n');
  expect((['dxf', 'glb', 'ifc'] as const).map((k) => holdsHaNames(none, k))).toEqual([false, false, false]);
  expect((['dxf', 'glb', 'ifc'] as const).map((k) => holdsHaNames(area, k))).toEqual([false, false, true]);
  expect((['dxf', 'glb', 'ifc'] as const).map((k) => holdsHaNames(lamp, k))).toEqual([false, true, true]);
  expect((await text(area, 'glb')).includes('my_area')).toBe(false);
  expect((await text(area, 'ifc')).includes('my_area')).toBe(false);
  for (const k of ['glb', 'ifc'] as const) expect((await text(lamp, k)).includes('switch.my_plug')).toBe(false);
  expect(drawingDxf(lamp).dxf.includes('my_plug')).toBe(false);
});
