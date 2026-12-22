// #205: per-house palettes. All made-up colours; temp folders only, HOME_STUDIO_CONFIG never points at the real ~/.config.
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PALETTE_CSV_TEMPLATE, mergePalettes } from '../src/core/palette.ts';
import { detectFormat, importPalette, loadPalettes, readCsv, readGpl, runPalette } from '../src/cli/palette.ts';
import { handleImport, handlePalettes, handleTemplate, vendorFromFile } from '../src/app/palettes-api.ts';
import { serveEditor } from '../src/app/server.ts';

const root = mkdtempSync(join(tmpdir(), 'palette-house-'));
process.env.HOME_STUDIO_CONFIG = join(root, 'cfg');   // the server reads the config folder too: never the real one
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
/** A config folder and a house folder (with house.yaml) side by side. */
function setup() {
  const base = join(root, 's' + n++);
  const config = join(base, 'config'), house = join(base, 'house');
  mkdirSync(config, { recursive: true }); mkdirSync(house, { recursive: true });
  writeFileSync(join(house, 'house.yaml'), 'format: x\n');
  return { config, house, yaml: join(house, 'house.yaml') };
}
const enc = (s: string) => new TextEncoder().encode(s);
const pal = (vendor: string, hex: string) => ({ format: 'home-studio-palette/1', vendor, colours: [{ code: '1', hex }] });

describe('gpl', () => {
  const GPL = `GIMP Palette
Name: Test
Columns: 4
# a comment
255   0   0 0101 Test Red
  0 128 255 Plain Blue
 10  20  30
300 0 0 Too much
`;
  test('reads R G B name, splits code and name, hex when nameless, skips bad lines', () => {
    const r = readGpl(GPL);
    expect(r.rows).toEqual([
      { hex: '#ff0000', code: '0101', name: 'Test Red' },
      { hex: '#0080ff', code: 'Plain Blue' },
      { hex: '#0a141e', code: '0a141e' },
    ]);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0].where).toBe('line 8');
  });
  test('rejects other files, is detected by content and extension', () => {
    expect(() => readGpl('hello')).toThrow(/GIMP Palette/);
    expect(detectFormat(enc(GPL))).toBe('gpl');
    expect(detectFormat(enc('x'), 'a.gpl')).toBe('gpl');
  });
  test('imports into a folder', () => {
    const s = setup();
    const r = importPalette(enc(GPL), { dir: s.config, outDir: join(s.house, 'palettes'), vendor: 'gpltest' });
    expect(r.kept).toBe(3);
    expect(existsSync(join(s.house, 'palettes/gpltest.json'))).toBe(true);
    expect(existsSync(join(s.config, 'palettes'))).toBe(false);
  });
});

describe('csv template', () => {
  test('the template parses with the importer', () => {
    const r = readCsv(PALETTE_CSV_TEMPLATE);
    expect(r.skipped).toEqual([]);
    expect(r.rows.map((x) => x.code)).toEqual(['0101', '0102']);
    expect(r.rows[0].ncs).toBe('S 1002-G');
  });
  test('GET template.csv and the CLI print it', async () => {
    const res = handleTemplate();
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(await res.text()).toBe(PALETTE_CSV_TEMPLATE);
    const out: string[] = [];
    expect(await runPalette(['template'], { log: (x) => out.push(x) })).toBe(0);
    expect(out.join('\n')).toBe(PALETTE_CSV_TEMPLATE.trimEnd());
  });
});

describe('lookup order', () => {
  test('mergePalettes: the house vendor hides the same vendor of the user, others stay', () => {
    const merged = mergePalettes([pal('a', '#111111'), pal('b', '#222222')] as any, [pal('b', '#999999'), pal('c', '#333333')] as any);
    expect(merged.map((p) => [p.vendor, p.colours[0].hex])).toEqual([['a', '#111111'], ['b', '#222222'], ['c', '#333333']]);
  });
  test('loadPalettes with a house reads its palettes/ first', () => {
    const s = setup();
    mkdirSync(join(s.config, 'palettes')); mkdirSync(join(s.house, 'palettes'));
    writeFileSync(join(s.config, 'palettes/shared.json'), JSON.stringify(pal('shared', '#aaaaaa')));
    writeFileSync(join(s.config, 'palettes/mine.json'), JSON.stringify(pal('mine', '#bbbbbb')));
    writeFileSync(join(s.house, 'palettes/shared.json'), JSON.stringify(pal('shared', '#cccccc')));
    const r = loadPalettes({ dir: s.config, house: s.yaml });
    expect(r.palettes.map((p) => [p.vendor, p.colours[0].hex])).toEqual([['shared', '#cccccc'], ['mine', '#bbbbbb']]);
    expect(loadPalettes({ dir: s.config }).palettes.find((p) => p.vendor === 'shared')!.colours[0].hex).toBe('#aaaaaa');
  });
  test('the API lists the house palettes first and names them in `own`', async () => {
    const s = setup();
    mkdirSync(join(s.config, 'palettes')); mkdirSync(join(s.house, 'palettes'));
    writeFileSync(join(s.config, 'palettes/shared.json'), JSON.stringify(pal('shared', '#aaaaaa')));
    writeFileSync(join(s.house, 'palettes/shared.json'), JSON.stringify(pal('shared', '#cccccc')));
    const body = await handlePalettes(new Request('http://x/api/palettes'), { dir: join(s.config, 'palettes'), houseDir: s.house }).json() as any;
    expect(body.palettes).toHaveLength(1);
    expect(body.palettes[0].colours[0].hex).toBe('#cccccc');
    expect(body.own).toEqual(['shared']);
  });
});

describe('palette import --house', () => {
  test('writes into <house folder>/palettes and not the config folder', async () => {
    const s = setup();
    const csv = join(root, 'in' + n + '.csv');
    writeFileSync(csv, 'code,name,hex\n7,Test Seven,#102030\n');
    const out: string[] = [];
    expect(await runPalette(['import', csv, '--vendor', 'mine', '--house', s.yaml], { dir: s.config, log: (x) => out.push(x) })).toBe(0);
    expect(JSON.parse(readFileSync(join(s.house, 'palettes/mine.json'), 'utf8')).colours[0]).toMatchObject({ code: '7', hex: '#102030' });
    expect(existsSync(join(s.config, 'palettes'))).toBe(false);
    const list: string[] = [];
    await runPalette(['list', '--house', s.yaml], { dir: s.config, log: (x) => list.push(x) });
    expect(list.join('\n')).toContain('mine');
    expect(await runPalette(['remove', 'mine', '--house', s.yaml], { dir: s.config, log: () => {} })).toBe(0);
    expect(existsSync(join(s.house, 'palettes/mine.json'))).toBe(false);
  });
});

describe('POST /api/palettes/import', () => {
  const post = (qs: string, body: string, headers: Record<string, string> = { 'x-home-studio': '1' }) =>
    new Request('http://x/api/palettes/import?' + qs, { method: 'POST', headers, body });

  test('vendor from the file name', () => {
    expect(vendorFromFile('My Paints (2).csv')).toBe('my_paints_2');
    expect(vendorFromFile('Färger.gpl')).toBe('farger');
    expect(vendorFromFile('???.csv')).toBe('');
  });
  test('writes only inside the house folder', async () => {
    const s = setup();
    const res = await handleImport(post('file=My%20Paints.csv', 'code,name,hex\n1,One,#112233\n'), { houseDir: s.house });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, vendor: 'my_paints', kept: 1 });
    expect(readdirSync(join(s.house, 'palettes'))).toEqual(['my_paints.json']);
  });
  test('refuses path tricks, missing header, no folder, bad content', async () => {
    const s = setup();
    const csv = 'code,hex\n1,#112233\n';
    expect((await handleImport(post('file=a.csv&vendor=..%2F..%2Fevil', csv), { houseDir: s.house })).status).toBe(400);
    expect(existsSync(join(s.house, 'palettes'))).toBe(false);
    expect((await handleImport(post('file=a.csv', csv, {}), { houseDir: s.house })).status).toBe(403);
    expect((await handleImport(post('file=a.csv', csv), {})).status).toBe(409);
    const bad = await handleImport(post('file=a.csv', 'code,hex\n1,nothex\n'), { houseDir: s.house });
    expect(bad.status).toBe(422);
    expect(existsSync(join(s.house, 'palettes/a.json'))).toBe(false);
    expect((await handleImport(new Request('http://x/api/palettes/import', { method: 'GET' }), { houseDir: s.house })).status).toBe(405);
  });
  test('the server resolves ?house= only against its own houses', async () => {
    const s = setup();
    const server = serveEditor(() => new Map([['mine', s.house]]));
    try {
      const url = (q: string) => `${server.url}api/palettes/import?${q}`;
      const h = { 'x-home-studio': '1' };
      const ok = await fetch(url('house=mine&file=t.csv'), { method: 'POST', headers: h, body: 'code,hex\n1,#112233\n' });
      expect(ok.status).toBe(200);
      expect(existsSync(join(s.house, 'palettes/t.json'))).toBe(true);
      const other = await fetch(url('house=%2Ftmp&file=t.csv'), { method: 'POST', headers: h, body: 'code,hex\n1,#112233\n' });
      expect(other.status).toBe(409);
      const list = await (await fetch(`${server.url}api/palettes?house=mine`)).json() as any;
      expect(list.own).toEqual(['t']);
    } finally { server.stop(true); }
  });
});
