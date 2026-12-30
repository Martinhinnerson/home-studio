// #722: GLB and IFC for other programs hold nothing from Home Assistant unless asked for, and house.glb of a build (the
// card's file) is as it was. A made-up house with every kind of link, searched whole for each id and area.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, writeHouseGlb } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { houseIfc, houseModelFile } from '../src/export/model-file.ts';
import { lowDoors, sameExport } from './same-export.ts';
import { withoutHa } from '../src/export/without-ha.ts';
import { shareReader } from '../src/share/reader.ts';

const root = join(import.meta.dir, '..');
const reader = shareReader(async (p) => { throw new Error(`no file ${p}`); }, async (p) => new Uint8Array(readFileSync(join(root, 'library', p.slice(8)))));

const YAML = `house: Test house
floors:
  - id: g
    name: Ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], openings: [{type: window, offset: 1, width: 1.2, covering: {type: roller, entity: cover.zz_blind}}, {type: door, offset: 4, width: 0.9, door: {name: Front door, entity: binary_sensor.zz_front}}]}
      - {from: [8, 0], to: [8, 5], openings: [{type: door, offset: 1, width: 3, door: {name: Garage door, entity: cover.zz_garage, lift: 2}}]}
      - {from: [8, 5], to: [0, 5], openings: [{type: door, offset: 2, width: 0.9, door: {entity: binary_sensor.zz_back}}]}
      - {from: [0, 5], to: [0, 0]}
    rooms: [{key: den, name: Snug, area: zz_area, temperature: sensor.zz_temperature, rects: [[0, 0, 8, 5]]}]
    furniture:
      - {type: washer, entity: binary_sensor.zz_washer, kind: running, at: [1, 1], remaining: sensor.zz_remaining, alert: binary_sensor.zz_filter, alert_text: Clean}
      - {type: tv, name: Big screen, entity: media_player.zz_tv, kind: screen, at: [3, 1]}
      - {type: closet, entity: binary_sensor.zz_closet, sensor_doors: [1], at: [6, 1], size: [2, 0.6, 2.2]}
    devices:
      - {type: box, entity: switch.zz_plug, kind: running, at: [4, 4], size: [0.2, 0.2, 0.2]}
    lamps:
      - {entity: light.zz_one, kind: ceiling, at: [2, 2]}
      - {entity: light.zz_two, kind: ceiling, at: [5, 2]}
      - {entity: light.zz_read, name: Reading lamp, kind: floor, at: [1, 4]}
      - {entity: light.zz_up, entity_down: light.zz_down, kind: wall, at: [0.2, 2], out: e}
      - {kind: ceiling, at: [6, 3]}
    motion: [{entity: binary_sensor.zz_motion, at: [4, 2], room: den}]
`;
const house = () => HouseDocument.parse(YAML).house({ dir: '.' });
/** Every id and area of the house, and what is left of one in a uid or a lamp's name. */
const SECRETS = [...new Set(YAML.match(/\b\w+\.zz_\w+|\bzz_area\b/g)!), 'zz_', 'zz-', 'Zz '];
const glbJson = (b: Uint8Array) => new TextDecoder().decode(b.subarray(20, 20 + new DataView(b.buffer, b.byteOffset).getUint32(12, true)));
const now = new Date(0);
const files = async (haNames?: boolean) => ({
  glb: glbJson(await houseModelFile(house(), 'glb', { readFile: reader, haNames, now })),
  ifc: new TextDecoder().decode(await houseModelFile(house(), 'ifc', { readFile: reader, haNames, now })),
});

test('nothing from Home Assistant is in either file unless asked for', async () => {
  expect(SECRETS.length).toBeGreaterThan(18);
  const off = await files(), on = await files(true);
  for (const id of SECRETS) for (const [kind, text] of Object.entries(off)) expect(text.includes(id), `${kind}: ${id}`).toBe(false);
  for (const key of ['entity_id', 'HAEntityId', 'HAArea', '"kind":', '"remaining"', '"alert']) for (const text of Object.values(off)) expect(text.includes(key), key).toBe(false);
  // asked for: the ids are where the card and a reader of the file look for them
  for (const id of ['cover.zz_blind', 'cover.zz_garage', 'binary_sensor.zz_front', 'light.zz_one', 'switch.zz_plug']) expect(on.glb, id).toContain(id);
  for (const id of ['cover.zz_garage', 'binary_sensor.zz_front', 'light.zz_one', 'switch.zz_plug', 'zz_area']) expect(on.ifc, id).toContain(id);
});

test('names the person gave stay; unnamed lamps and light materials get plain names, unique and the same each time', async () => {
  const off = await files(), again = await files();
  expect(again).toEqual(off);
  for (const name of ['Reading lamp', 'Front door', 'Garage door', 'Big screen', 'Snug']) expect(off.ifc, name).toContain(name);
  const g = JSON.parse(off.glb);
  const uids: string[] = g.nodes.filter((n: any) => n.extras?.role === 'lamp').map((n: any) => n.extras.uid);
  expect(uids.sort()).toEqual(['g:lamp:lamp', 'g:lamp:lamp-2', 'g:lamp:lamp-3', 'g:lamp:lamp-4', 'g:lamp:reading-lamp']);
  const names = g.nodes.filter((n: any) => n.extras?.role === 'lamp').map((n: any) => n.name);
  expect(names.filter((n: string) => n === 'Lamp Ceiling lamp').length).toBe(3);
  expect(names).toContain('Lamp Wall lamp');
  expect(names).toContain('Lamp Reading lamp');
  const glows = g.materials.map((m: any) => m.name).filter((n: string) => n.startsWith('Glow'));
  expect(glows.sort()).toEqual(['Glow', 'Glow 2', 'Glow 3', 'Glow 4', 'Glow 5']);
  expect(g.materials.some((m: any) => m.extras?.entity_id)).toBe(false);
});

test('the build itself, the card’s house.glb, is not changed; a house with no links comes out as it is built', async () => {
  const h = house(), r = await build(h, { readFile: reader, now });
  const before = writeHouseGlb(r);
  withoutHa(h, r);
  houseIfc(h, r, now);
  expect(Buffer.from(writeHouseGlb(r)).equals(Buffer.from(before))).toBe(true);
  expect(sameExport('glb', lowDoors(await houseModelFile(house(), 'glb', { readFile: reader, haNames: true, now })), before)).toBe('');
  const plain = HouseDocument.parse(YAML.replace(/(entity(_down)?|area|temperature|remaining|alert): [\w.]+,? ?/g, '').replace(/    motion: .*\n/, '')).house({ dir: '.' });
  const p = await build(plain, { readFile: reader, now });
  expect(Buffer.from(writeHouseGlb(withoutHa(plain, p))).equals(Buffer.from(writeHouseGlb(p)))).toBe(true);
});

test('DXF has none of them, also with the electrical layer', () => {
  for (const floor of ['g', 'site']) for (const electrical of [false, true]) {
    const { dxf } = drawingDxf(house(), { floor, electrical });
    for (const id of SECRETS) expect(dxf.includes(id), id).toBe(false);
  }
});

const dir = mkdtempSync(join(tmpdir(), 'hs-ha-names-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
test('build --ifc leaves them out of house.ifc, --ha-names keeps them; house.glb has them either way', async () => {
  writeFileSync(join(dir, 'house.yaml'), YAML);
  await Promise.all([[], ['--ha-names']].map(async (flags, i) => {
    const out = join(dir, String(i));
    const run = Bun.spawn(['bun', join(root, 'src/cli/main.ts'), 'build', join(dir, 'house.yaml'), '--out', out, '--ifc', ...flags], { stdout: 'ignore', stderr: 'pipe', env: { ...process.env, HOME_STUDIO_CONFIG: join(dir, 'config') } });
    const said = await new Response(run.stderr).text();
    expect(await run.exited, said).toBe(0);
    expect(readFileSync(join(out, 'house.ifc'), 'utf8').includes('zz_')).toBe(i === 1);
    expect(glbJson(new Uint8Array(readFileSync(join(out, 'house.glb'))))).toContain('Glow light.zz_one');
  }));
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
