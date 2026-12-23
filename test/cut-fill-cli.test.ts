// cutfill CLI (#381): boundaries from site features, git revisions, zones, swell/shrink.
import { afterAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cutFillReport, runCutFill } from '../src/cli/cutfill.ts';

const TEXT = readFileSync(join(import.meta.dir, 'fixtures/terrain/retain.yaml'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'cutfill-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const FEATURES = `  features:\n    - {id: pad, type: terrace, name: Pad, points: [[2, -9], [8, -9], [8, -7], [2, -7]]}\n    - {id: track, type: path, name: Track, width: 2, points: [[-8, -2], [18, -2]]}\n`;
const withExtras = TEXT.replace('  features:\n', FEATURES);
const FLAT = withExtras.replace('corners: [-0.3, -0.3, 2.6, 2.6]', 'corners: [0, 0, 0, 0]');
const write = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
const to = write('to.yaml', withExtras), from = write('from.yaml', FLAT);

test('boundary: plot, lawn and feature:<id|name>', () => {
  expect(cutFillReport([from, to, '--boundary', 'plot']).area).toBeCloseTo(750, 6);
  expect(cutFillReport([from, to, '--boundary', 'lawn']).area).toBeCloseTo(28 * 23, 6);
  expect(cutFillReport([from, to, '--boundary', 'feature:lawn']).area).toBeCloseTo(644, 6);
  expect(cutFillReport([from, to, '--boundary', 'feature:pad']).area).toBeCloseTo(12, 6);
  expect(cutFillReport([from, to, '--boundary', 'feature:Pad']).area).toBeCloseTo(12, 6);
  expect(cutFillReport([from, to, '--boundary', 'feature:track']).area).toBeCloseTo(52, 6);   // a line at its width
  expect(() => cutFillReport([from, to, '--boundary', 'feature:nope'])).toThrow(/no site feature/);
});

test('zones split the boundary: areas and volumes add up to the whole', () => {
  const r = cutFillReport([from, to, '--zones']);
  const names = r.zones!.map((z) => z.name);
  expect(names).toEqual(['terraces', 'paths', 'lawn', 'rest']);
  expect(r.zones!.reduce((s, z) => s + z.area, 0)).toBeCloseTo(r.area, 6);
  expect(r.zones!.find((z) => z.name === 'terraces')!.area).toBeCloseTo(12, 6);
  expect(r.zones!.find((z) => z.name === 'paths')!.area).toBeCloseTo(52, 6);
  const tol = 0.01 * (r.cut + r.fill);
  expect(Math.abs(r.zones!.reduce((s, z) => s + z.fill, 0) - r.fill)).toBeLessThan(tol);
  expect(Math.abs(r.zones!.reduce((s, z) => s + z.cut, 0) - r.cut)).toBeLessThan(tol + 1e-9);
});

test('swell and shrink: bank, loose, compacted and the net haul', () => {
  const plain = cutFillReport([from, to]);
  expect(plain.swell).toBe(1); expect(plain.volumes.cutLoose).toBeCloseTo(plain.cut, 9);
  const r = cutFillReport([from, to, '--swell', '1.25', '--shrink', '0.9']);
  expect(r.cut).toBeCloseTo(plain.cut, 9);
  expect(r.volumes.cutLoose).toBeCloseTo(plain.cut * 1.25, 9);
  expect(r.volumes.cutCompacted).toBeCloseTo(plain.cut * 0.9, 9);
  expect(r.volumes.fillBank).toBeCloseTo(plain.fill / 0.9, 9);
  expect(r.haul.bank).toBeCloseTo(plain.cut - plain.fill / 0.9, 9);
  expect(r.haul.loose).toBeCloseTo(r.haul.bank * 1.25, 9);
  expect(r.haul.direction).toBe(r.haul.bank > 0 ? 'export' : 'import');
  expect(() => cutFillReport([from, to, '--swell', '0'])).toThrow();
});

test('a surplus exports, a shortfall imports, equal is balanced', () => {
  const up = cutFillReport([join(dir, 'from.yaml'), join(dir, 'to.yaml'), '--boundary', 'feature:pad']);
  expect(up.haul.direction).toBe(up.haul.bank > 0 ? 'export' : 'import');
  expect(cutFillReport([to, to]).haul.direction).toBe('balanced');
});

test('--from git:<rev> compares the file at a commit with the file now', () => {
  const repo = mkdtempSync(join(tmpdir(), 'cutfill-git-'));
  try {
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
    const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { env, stdio: 'pipe' });
    git('init', '-q'); const f = join(repo, 'house.yaml');
    writeFileSync(f, FLAT); git('add', 'house.yaml'); git('commit', '-q', '-m', 'flat');
    writeFileSync(f, withExtras);
    const r = cutFillReport([f, '--from', 'git:HEAD']);
    const direct = cutFillReport([from, to]);
    expect(r.fill).toBeCloseTo(direct.fill, 9); expect(r.cut).toBeCloseTo(direct.cut, 9);
    expect(r.fill + r.cut).toBeGreaterThan(100);
    expect(cutFillReport([f, '--from', 'git:HEAD', '--boundary', 'feature:pad']).area).toBeCloseTo(12, 6);
    expect(() => cutFillReport([f, '--from', 'git:nosuchrev'])).toThrow(/git revision/);
    expect(() => cutFillReport([f, '--from', 'abc123'])).toThrow(/only git revisions/);
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test('runCutFill prints and returns codes', () => {
  const log = console.log, err = console.error; const lines: string[] = [];
  console.log = (s: string) => { lines.push(String(s)); }; console.error = () => {};
  try {
    expect(runCutFill([from, to, '--zones', '--swell', '1.2'])).toBe(0);
    expect(lines.join('\n')).toMatch(/cut .* fill .*\n.*net haul/s);
    expect(lines.join('\n')).toContain('terraces');
    expect(runCutFill([from])).toBe(1);
    expect(runCutFill([from, to, '--boundary', 'feature:nope'])).toBe(2);
  } finally { console.log = log; console.error = err; }
});
