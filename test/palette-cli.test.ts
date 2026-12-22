import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importPalette, loadPalettes, readAse, readCsv, readText, runPalette } from '../src/cli/palette.ts';

const root = mkdtempSync(join(tmpdir(), 'palette-cli-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let dir = '';
let n = 0;
beforeEach(() => { dir = join(root, 'c' + n++); });

/** An .ase file: groups and swatches, all invented. */
function ase(items: ({ group: string } | { end: true } | { name: string; model?: string; rgb: number[] })[]): Uint8Array {
  const parts: number[][] = [];
  const u16 = (v: number) => [v >> 8, v & 255];
  const u32 = (v: number) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  const str = (s: string) => [...u16(s.length + 1), ...[...s].flatMap((c) => u16(c.charCodeAt(0))), 0, 0];
  for (const it of items) {
    let type: number, body: number[];
    if ('group' in it) { type = 0xc001; body = str(it.group); }
    else if ('end' in it) { type = 0xc002; body = []; }
    else {
      type = 1;
      const f = new DataView(new ArrayBuffer(12));
      it.rgb.forEach((v, i) => f.setFloat32(i * 4, v));
      body = [...str(it.name), ...[...(it.model ?? 'RGB ')].map((c) => c.charCodeAt(0)), ...new Uint8Array(f.buffer), ...u16(2)];
    }
    parts.push([...u16(type), ...u32(body.length), ...body]);
  }
  return new Uint8Array([...'ASEF'].map((c) => c.charCodeAt(0)).concat(0, 1, 0, 0, ...u32(parts.length), ...parts.flat()));
}

const CSV = `Code,Name,Hex,NCS,LRV
0101,Test Snow,#F0F0F0,S 0500-N,85
0202,Test Clay,#B07050,S 3040-Y60R,
0303,Broken,zzz,,
,No code,#112233,,
`;

describe('readers', () => {
  test('csv: header aliases, leading zeros, skipped rows', () => {
    const r = readCsv(CSV);
    expect(r.rows).toEqual([
      { code: '0101', hex: '#f0f0f0', name: 'Test Snow', ncs: 'S 0500-N', lrv: 85 },
      { code: '0202', hex: '#b07050', name: 'Test Clay', ncs: 'S 3040-Y60R' },
    ]);
    expect(r.skipped.map((s) => s.where)).toEqual(['line 4', 'line 5']);
  });
  test('csv: tab separated with r,g,b columns and quotes', () => {
    const r = readCsv('number\tcolour name\tr\tg\tb\n7\t"Say ""hi"""\t255\t0\t16\n8\tX\t300\t0\t0\n');
    expect(r.rows).toEqual([{ code: '7', name: 'Say "hi"', hex: '#ff0010' }]);
    expect(r.skipped).toHaveLength(1);
  });
  test('csv: a header without hex is an error', () => {
    expect(() => readCsv('code,name\n1,a\n')).toThrow(/hex/);
  });
  test('ase: RGB swatches, groups, name split, other models skipped', () => {
    const r = readAse(ase([
      { group: 'Greens' }, { name: '4638 Test Moss', rgb: [0, 0.5, 1] }, { end: true },
      { name: 'Plain', rgb: [1, 1, 1] }, { name: 'Ink', model: 'CMYK', rgb: [0, 0, 0] },
    ]));
    expect(r.rows).toEqual([
      { hex: '#0080ff', code: '4638', name: 'Test Moss', collection: 'Greens' },
      { hex: '#ffffff', code: 'Plain' },
    ]);
    expect(r.skipped[0].reason).toMatch(/CMYK/);
  });
  test('ase: rejects other files and truncation', () => {
    expect(() => readAse(new TextEncoder().encode('not an ase file at all'))).toThrow(/ASEF/);
    expect(() => readAse(ase([{ name: 'A', rgb: [0, 0, 0] }]).slice(0, 20))).toThrow(/truncated/);
  });
  test('text: pipes, spaces, NCS and LRV, skipped lines', () => {
    const r = readText(`4638 TEST MOSS | #657078 | S 6010-R90B
0101  Test Snow  #F0F0F0  LRV 85,5
9999 no colour here
S0502-Y 12 #ffeecc
`);
    expect(r.rows[0]).toEqual({ code: '4638', name: 'TEST MOSS', hex: '#657078', ncs: 'S 6010-R90B' });
    expect(r.rows[1]).toEqual({ code: '0101', name: 'Test Snow', hex: '#f0f0f0', lrv: 85.5 });
    expect(r.rows[2]).toMatchObject({ ncs: 'S0502-Y', code: '12' });
    expect(r.skipped).toEqual([{ where: 'line 3', reason: 'no #rrggbb hex' }]);
  });
});

describe('import', () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  test('writes <config>/palettes/<vendor>.json from each format, detected without --format', () => {
    const a = importPalette(enc(CSV), { dir, vendor: 'test_csv', label: 'Test' });
    expect(a.kept).toBe(2);
    expect(a.skipped).toHaveLength(2);
    const saved = JSON.parse(readFileSync(join(dir, 'palettes', 'test_csv.json'), 'utf8'));
    expect(saved).toMatchObject({ format: 'home-studio-palette/1', vendor: 'test_csv', label: 'Test' });
    expect(importPalette(ase([{ name: '1 A', rgb: [1, 0, 0] }]), { dir, vendor: 'test_ase' }).kept).toBe(1);
    expect(importPalette(enc('1 A | #ff0000\n'), { dir, vendor: 'test_text' }).kept).toBe(1);
    expect(importPalette(enc(readFileSync(join(dir, 'palettes', 'test_csv.json'), 'utf8')), { dir, vendor: 'copy' }).palette.vendor).toBe('copy');
    expect(loadPalettes({ dir }).palettes.map((p) => p.vendor)).toEqual(['copy', 'test_ase', 'test_csv', 'test_text']);
  });
  test('errors: bad vendor, no colours, nothing written', () => {
    expect(() => importPalette(enc(CSV), { dir })).toThrow(/--vendor/);
    expect(() => importPalette(enc(CSV), { dir, vendor: 'Bad Vendor' })).toThrow(/vendor/);
    expect(() => importPalette(enc('nothing\nhere\n'), { dir, vendor: 'x' })).toThrow(/no colours/);
    expect(() => importPalette(enc('1 A | #ff0000 | LRV 500'), { dir, vendor: 'x' })).toThrow(/colours\[0\]\.lrv/);
    expect(existsSync(join(dir, 'palettes'))).toBe(false);
  });
  test('warnings: lrv far from the hex luminance, repeated code', () => {
    const r = importPalette(enc('1 A | #000000 | LRV 80\n1 B | #ffffff\n'), { dir, vendor: 'w' });
    expect(r.warnings.map((w) => w.path)).toEqual(['colours[0].lrv', 'colours[1].code']);
  });
});

describe('runPalette', () => {
  async function run(...argv: string[]) {
    const out: string[] = [], err: string[] = [];
    const code = await runPalette(argv, { dir, log: (s) => out.push(s), err: (s) => err.push(s), stdin: async () => new TextEncoder().encode('0101 Test Snow | #f0f0f0 | S 0500-N\n0202 Test Clay | #b07050\n') });
    return { code, out: out.join('\n'), err: err.join('\n') };
  }
  test('import from stdin, list, search, remove', async () => {
    let r = await run('import', '-', '--vendor', 'tst', '--label', 'Test paints');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/kept 2 colours/);
    r = await run('list');
    expect(r.out).toMatch(/tst\s+2 colours\s+Test paints/);
    r = await run('search', 'snow');
    expect(r.out).toBe('tst  0101  #f0f0f0  Test Snow  S 0500-N');
    r = await run('search', 's0500n', '--json');
    expect(JSON.parse(r.out).matches).toEqual([{ vendor: 'tst', code: '0101', hex: '#f0f0f0', name: 'Test Snow', ncs: 'S 0500-N' }]);
    expect((await run('search', 'zzz')).out).toBe('no matches');
    r = await run('remove', 'tst');
    expect(r.out).toBe('removed tst');
    expect((await run('remove', 'tst')).code).toBe(1);
    expect((await run('list')).out).toMatch(/no palettes/);
  });
  test('--json output and errors', async () => {
    const r = await run('import', '-', '--vendor', 'tst', '--json');
    expect(JSON.parse(r.out)).toMatchObject({ ok: true, vendor: 'tst', kept: 2, skipped: [], warnings: [] });
    expect(JSON.parse((await run('list', '--json')).out).palettes).toEqual([{ vendor: 'tst', colours: 2 }]);
    const bad = await run('import', '-', '--vendor', 'BAD', '--json');
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.out)).toMatchObject({ ok: false, issues: [{ path: 'vendor' }] });
    expect((await run('import', '-', '--vendor', 'x', '--format', 'xml')).code).toBe(1);
    expect((await run('nope')).code).toBe(1);
    expect((await run('import', join(dir, 'missing.csv'), '--vendor', 'x')).err).toMatch(/ENOENT/);
  });
  test('import from a file, and HOME_STUDIO_CONFIG via env', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'in.csv'), CSV);
    const out: string[] = [];
    const code = await runPalette(['import', join(dir, 'in.csv'), '--vendor', 'viaenv'], { env: { HOME_STUDIO_CONFIG: join(dir, 'cfg') }, log: (s) => out.push(s), err: () => {} });
    expect(code).toBe(0);
    expect(existsSync(join(dir, 'cfg', 'palettes', 'viaenv.json'))).toBe(true);
  });
});
