// `check` leaves out the findings the house file sets aside (`inspect: {ignore}`) as the tour does, and says how many (#668).
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';

const cmd = join(import.meta.dir, '../src/cli/main.ts');
const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, ...a]); return { code: p.exitCode, err: p.stderr.toString(), out: p.stdout.toString() }; };
// two sofas through the outer walls
const house = (ignore: string, more = '') => `house: Cabin
${ignore}floors:
  - id: ground
    z: 0
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 8], outer: true}
      - {from: [8, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
${more}    rooms:
      - {key: main, name: Main, rects: [[0, 0, 8, 8]]}
    furniture:
      - {id: west, type: sofa, at: [0, 4]}
      - {id: east, type: sofa, at: [8, 4]}
`;

const dir = mkdtempSync(join(tmpdir(), 'check-ignore-'));
const check = (text: string, ...flags: string[]) => { const f = join(dir, 'house.yaml'); writeFileSync(f, text); return { ...run('check', f, ...flags), tour: run('tour', f, '--no-images', '--json').out }; };
const warned = (out: string) => out.split('\n').filter((l) => l.startsWith('warning:'));
const json = (text: string) => JSON.parse(check(text, '--json').out) as { ok: boolean; warnings: string[]; errors: string[]; setAside: number };

test('check sets aside what the tour sets aside, and counts it', () => {
  try {
    const all = check(house(''));
    expect(warned(all.out).length).toBeGreaterThanOrEqual(2);
    expect(all.out).not.toContain('set aside');
    expect(json(house('')).setAside).toBe(0);
    const n = warned(all.out).length;

    // one of them, by its id
    const one = check(house('inspect: {ignore: [west]}\n'));
    expect(JSON.parse(one.tour).findings.map((f: { ref: string }) => f.ref)).not.toContain('west');
    expect(one.out).not.toContain('[west]');
    expect(one.out).toContain('[east]');
    const gone = n - warned(one.out).length;
    expect(gone).toBeGreaterThan(0);
    expect(one.out).toContain(`${gone} set aside in inspect.ignore`);
    expect(json(house('inspect: {ignore: [west]}\n')).setAside).toBe(gone);

    // by detector: nothing left to warn about
    const none = check(house('inspect: {ignore: [placement, doors, windows, walkway]}\n'));
    expect(warned(none.out)).toEqual([]);
    expect(none.out).toContain(`${n} set aside in inspect.ignore`);
    expect(none.out).toContain('; ok');
    expect(none.code).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('errors are never set aside', () => {
  const d = mkdtempSync(join(tmpdir(), 'check-ignore-'));
  try {
    const f = join(d, 'house.yaml');
    // the same wall twice is an error; every detector and the walls set aside
    writeFileSync(f, house('inspect: {ignore: [placement, doors, windows, walkway, clipping, w1, w5, ground]}\n', '      - {from: [0, 0], to: [8, 0], outer: true}\n'));
    const r = run('check', f);
    expect(r.code).toBe(2);
    expect(r.err).toContain('error:');
    expect(JSON.parse(run('check', f, '--json').out).errors.length).toBeGreaterThan(0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('health sets the same layout warnings aside, counts them and keeps its errors (#671)', () => {
  const d = mkdtempSync(join(tmpdir(), 'check-ignore-'));
  try {
    const f = join(d, 'house.yaml');
    const health = (ignore: string, more = '') => {
      writeFileSync(f, house(ignore, more));
      const j = JSON.parse(run('health', f, '--json').out) as { setAside: number; counts: { error: number }; issues: { code: string; ids: string[] }[] };
      const r = run('health', f);
      return { ...j, text: r.out, code: r.code, layout: j.issues.filter((i) => i.code === 'layout').map((i) => i.ids.join()) };
    };
    const all = health('');
    expect(all.layout.sort()).toEqual(['east', 'west']);
    expect(all.setAside).toBe(0);
    expect(all.text).not.toContain('set aside');

    const one = health('inspect: {ignore: [west]}\n');
    expect(one.layout).toEqual(['east']);
    expect(one.setAside).toBe(1);
    expect(one.text).toContain('1 set aside in inspect.ignore');

    // a doubled wall is an error whatever is set aside
    const bad = health('inspect: {ignore: [placement, doors, windows, walkway, west, east]}\n', '      - {from: [0, 0], to: [8, 0], outer: true}\n');
    expect(bad.layout).toEqual([]);
    expect(bad.setAside).toBe(2);
    expect(bad.counts.error).toBeGreaterThan(0);
    expect(bad.code).toBe(2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
