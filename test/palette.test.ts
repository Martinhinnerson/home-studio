import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { foldText, formatIssues, hexLuminance, lrvMismatch, parsePalette, searchPalettes, type Palette } from '../src/core/palette.ts';

const fixture = readFileSync(new URL('./fixtures/palettes/example.json', import.meta.url), 'utf8');
const load = (): Palette => { const r = parsePalette(fixture); if (!r.ok) throw new Error(formatIssues(r.errors)); return r.palette; };
const base = (colours: unknown[]) => ({ format: 'home-studio-palette/1', vendor: 'x', colours });
const errs = (v: unknown) => { const r = parsePalette(v); return r.ok ? [] : r.errors; };

describe('parsePalette', () => {
  test('reads the example fixture', () => {
    const r = parsePalette(fixture);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.palette.vendor).toBe('example');
    expect(r.palette.colours).toHaveLength(5);
    expect(r.palette.colours[0]).toMatchObject({ code: '0101', hex: '#e4e7e2', lrv: 78, names: { en: 'Wave Foam' } });
    expect(r.warnings).toEqual([]);
  });
  test('lowercases hex and keeps leading zeros', () => {
    const r = parsePalette(base([{ code: '0007', hex: '#ABCDEF' }]));
    expect(r.ok && r.palette.colours[0]).toEqual({ code: '0007', hex: '#abcdef' });
  });
  test('bad JSON, wrong root', () => {
    expect(errs('{nope')[0]!.message).toMatch(/not valid JSON/);
    expect(errs([])[0]!.message).toMatch(/object/);
  });
  test('header errors', () => {
    const paths = errs({ format: 'other', vendor: 'Jo Tun', colours: {} }).map((e) => e.path);
    expect(paths).toEqual(['format', 'vendor', 'colours']);
  });
  test('errors name the row and field, and all are collected', () => {
    const e = errs(base([
      { code: '1', hex: '#fff' },
      { hex: '#123456' },
      { code: 12, hex: '#123456' },
      { code: '4', hex: '#123456', lrv: 140, names: { 'sv!': 'x', en: '' } },
      'text',
    ]));
    expect(e.map((x) => x.path)).toEqual(['colours[0].hex', 'colours[1].code', 'colours[2].code', 'colours[3].names.sv!', 'colours[3].names.en', 'colours[3].lrv', 'colours[4]']);
    expect(e[2]!.message).toMatch(/leading zeros/);
    expect(formatIssues(e.slice(0, 1))).toBe('colours[0].hex: hex is required, as "#rrggbb"');
  });
  test('LRV far from the hex luminance is a warning, not an error', () => {
    const r = parsePalette(base([{ code: '1', hex: '#ffffff', lrv: 20 }, { code: '2', hex: '#ffffff', lrv: 95 }]));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings.map((w) => w.path)).toEqual(['colours[0].lrv']);
  });
  test('repeated code is a warning', () => {
    const r = parsePalette(base([{ code: '1', hex: '#111111' }, { code: '1', hex: '#222222' }]));
    expect(r.ok && r.warnings[0]!.message).toMatch(/repeats colours\[0\]/);
  });
});

describe('LRV check', () => {
  test('luminance of white, black and mid grey', () => {
    expect(hexLuminance('#ffffff')).toBeCloseTo(100, 1);
    expect(hexLuminance('#000000')).toBe(0);
    expect(hexLuminance('#808080')).toBeCloseTo(21.6, 1);
  });
  test('tolerance', () => {
    expect(lrvMismatch('#808080', 25)).toBeUndefined();
    expect(lrvMismatch('#808080', 50)).toMatch(/differs/);
  });
});

describe('searchPalettes', () => {
  const ps = [load()];
  const codes = (q: string) => searchPalettes(ps, q).map((m) => m.colour.code);
  test('accent folding', () => {
    expect(foldText('Vågskum')).toBe('vagskum');
    expect(codes('vagskum')).toEqual(['0101']);
    expect(codes('VÅGSKUM')).toEqual(['0101']);
    expect(codes('ortkrus')).toEqual(['0310']);
  });
  test('any language name', () => { expect(codes('wave foam')).toEqual(['0101']); expect(codes('pine')).toEqual(['0207']); });
  test('code, with exact code first', () => { expect(codes('0102')).toEqual(['0102']); expect(codes('01')).toEqual(['0101', '0102']); });
  test('NCS, ignoring spaces and hyphens', () => {
    expect(codes('s 1002-g')).toEqual(['0101']);
    expect(codes('s1002g')).toEqual(['0101']);
    expect(codes('6020')).toEqual(['0207']);
  });
  test('every word must match; empty query and misses find nothing', () => {
    expect(codes('kalk dimma')).toEqual(['0102']);
    expect(codes('kalk skog')).toEqual([]);
    expect(codes('  ')).toEqual([]);
  });
  test('reports the vendor', () => { expect(searchPalettes(ps, 'tallskog')[0]!.vendor).toBe('example'); });
});
