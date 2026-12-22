import { afterAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { paletteDrift, parsePalette } from '../src/core/palette.ts';
import { runPalette } from '../src/cli/palette.ts';

const root = mkdtempSync(join(tmpdir(), 'palette-drift-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const example = join(import.meta.dir, 'fixtures/palettes/example.json');
const palette = (() => { const r = parsePalette(readFileSync(example, 'utf8')); if (!r.ok) throw new Error('fixture'); return r.palette; })();

describe('paletteDrift', () => {
  test('lists only materials whose colour differs from the palette hex', () => {
    const mats = {
      same: { color: '#E4E7E2', paint: { vendor: 'example', code: '0101' } },
      old: { color: '#ffffff', paint: { vendor: 'example', code: '0102' } },
      unknownCode: { color: '#000000', paint: { vendor: 'example', code: '9999' } },
      unknownVendor: { color: '#000000', paint: { vendor: 'other', code: '0101' } },
      plain: { color: '#123456' },
    };
    expect(paletteDrift(mats, [palette])).toEqual([{ id: 'old', vendor: 'example', code: '0102', color: '#ffffff', hex: '#efece4' }]);
    expect(paletteDrift(mats, [])).toEqual([]);
    expect(paletteDrift(undefined, [palette])).toEqual([]);
  });
});

describe('palette drift CLI', () => {
  const setup = () => {
    const dir = mkdtempSync(join(root, 'c'));
    mkdirSync(join(dir, 'palettes'));
    copyFileSync(example, join(dir, 'palettes/example.json'));
    const house = join(dir, 'house.yaml');
    writeFileSync(house, `house: T\nsite: {ground: false}\nmaterials:\n  wall_a: {name: Wall A, color: "#ffffff", paint: {vendor: example, code: "0102"}} # keep\n  wall_b: {name: Wall B, color: "#e4e7e2", paint: {vendor: example, code: "0101"}}\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - {from: [0, 0], to: [4, 0]}\n      - {from: [4, 0], to: [4, 4]}\n      - {from: [4, 4], to: [0, 4]}\n      - {from: [0, 4], to: [0, 0]}\n    rooms: []\n`);
    return { dir, house };
  };
  const run = async (args: string[], dir: string) => {
    const out: string[] = [];
    const code = await runPalette(args, { dir, log: (s) => out.push(s), err: (s) => out.push(s) });
    return { code, out: out.join('\n') };
  };

  test('reports drift and leaves the file alone', async () => {
    const { dir, house } = setup();
    const before = readFileSync(house, 'utf8');
    const r = await run(['drift', house], dir);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('wall_a');
    expect(r.out).not.toContain('wall_b:');
    expect(readFileSync(house, 'utf8')).toBe(before);
  });

  test('--fix sets the palette colour with material.set and keeps comments', async () => {
    const { dir, house } = setup();
    const r = await run(['drift', house, '--fix', '--json'], dir);
    expect(JSON.parse(r.out).fixed, r.out).toBe(true);
    const text = readFileSync(house, 'utf8');
    expect(text).toContain('#efece4');
    expect(text).toContain('# keep');
    expect((await run(['drift', house, '--json'], dir)).out).toContain('"drift":[]');
  });
});
