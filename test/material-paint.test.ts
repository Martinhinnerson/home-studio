import { expect, test, describe } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { readFileFor } from './site-ref.ts';

const dir = join(import.meta.dir, 'fixtures/editor');
const source = readFileSync(join(dir, 'house.yaml'), 'utf8');
const stage = (cmds: unknown[], text = source) => stageCommands(text, cmds as any);
const fails = (cmds: unknown[], re: RegExp) => {
  let err: any;
  try { stage(cmds); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};
const paint = { vendor: 'jotun', code: '0000', name: 'Example', ncs: 'S 0502-Y' };
const add = { op: 'material.add', id: 'fp', color: '#E9E6DC', paint };

function glbJson(bytes: Uint8Array): any {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true))));
}
const onFloor = (raw: any) => { raw.floors[0].rooms[0].floor = 'fp'; return raw; };
async function glbOf(raw: any) {
  const { normalize } = await import('../src/core/normalize.ts');
  const r = await build(normalize(raw), { readFile: readFileFor(dir), now: new Date(0), lenient: true });
  return writeHouseGlb(r);
}

describe('paint on materials', () => {
  test('material.add / set / null round trip', () => {
    let r = stage([add]);
    expect(r.document.raw().materials.fp).toEqual({ color: '#e9e6dc', paint });
    r = stage([add, { op: 'material.set', id: 'fp', paint: { vendor: 'jotun', code: '1024' } }]);
    expect(r.document.raw().materials.fp.paint).toEqual({ vendor: 'jotun', code: '1024' });
    r = stage([add, { op: 'material.set', id: 'fp', paint: null }]);
    expect(r.document.raw().materials.fp.paint).toBeUndefined();
    expect(r.document.house().materials.fp.color).toBe('#e9e6dc');
    expect(stage([add]).document.toString()).toContain('paint:');
  });
  test('validation errors', () => {
    fails([{ ...add, paint: 'jotun' }], /paint is \{vendor/);
    fails([{ ...add, paint: { vendor: 'Jotun', code: '1' } }], /paint\.vendor/);
    fails([{ ...add, paint: { vendor: 'jotun' } }], /paint\.code/);
    fails([{ ...add, paint: { vendor: 'jotun', code: 12 } }], /paint\.code/);
    fails([{ ...add, paint: { vendor: 'jotun', code: '1', hex: '#fff' } }], /no field 'hex'/);
    fails([{ ...add, paint: { vendor: 'jotun', code: '1', name: '' } }], /paint\.name/);
  });
  test('normalize refuses a bad paint in a file', async () => {
    const { normalize } = await import('../src/core/normalize.ts');
    const raw = stage([add]).document.raw();
    raw.materials.fp.paint = { vendor: 'A B', code: '1' };
    expect(() => normalize(raw)).toThrow(/material fp: paint\.vendor/);
  });
  test('the GLB material carries it in extras; without paint output is unchanged', async () => {
    const withP = onFloor(stage([add]).document.raw());
    const j = glbJson(await glbOf(withP));
    const m = j.materials.find((x: any) => x.extras?.paint_code === '0000');
    expect(m.extras).toMatchObject({ paint_vendor: 'jotun', paint_code: '0000', paint_name: 'Example', paint_ncs: 'S 0502-Y' });
    const noP = onFloor(stage([{ op: 'material.add', id: 'fp', color: '#e9e6dc' }]).document.raw());
    const j2 = glbJson(await glbOf(noP));
    expect(JSON.stringify(j2)).not.toContain('paint_');
    const a = await glbOf(noP), b = await glbOf(structuredClone(noP));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
});
