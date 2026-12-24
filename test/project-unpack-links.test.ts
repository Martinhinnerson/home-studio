// unpack --project, relinked alternative ops, default links file (#412 leftovers).
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { defaultLinksFile } from '../src/io/project.ts';

const MAIN = join(import.meta.dir, '../src/cli/main.ts');
const cli = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, MAIN, ...a], { stdout: 'pipe', stderr: 'pipe' });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'hs-unpack-')));
const HOUSE = `house: Villa
site: {ground: false}
floors:
  - id: main
    z: 0
    walls: [{from: [0, 0], to: [4, 0]}]
    rooms: []
    underlay: {image: references/plan.png, at: [0, 0], width: 5}
`;
const alt = (house: string) => stringify({ name: 'a', created: '2026-01-01T00:00:00Z', base: { revision: 'x', text: house }, ops: [{ op: 'floor.set', id: 'main', underlay: { image: 'references/plan.png' } }] });

function loose() {
  const d = join(tmp(), 'v');
  mkdirSync(join(d, 'references'), { recursive: true });
  mkdirSync(join(d, 'villa.alts'), { recursive: true });
  writeFileSync(join(d, 'villa.yaml'), HOUSE);
  writeFileSync(join(d, 'references', 'plan.png'), 'plan');
  writeFileSync(join(d, 'villa.alts', 'a.yaml'), alt(HOUSE));
  return d;
}

describe('#412 leftovers', () => {
  test('unpack --project makes a project folder from a loose archive, ops relinked', () => {
    const d = loose();
    expect(cli('pack', join(d, 'villa.yaml'), '--out', join(d, 'v.hstudio')).code).toBe(0);
    const out = join(tmp(), 'P.hstudio');
    const r = cli('unpack', join(d, 'v.hstudio'), '--project', '--out', out);
    expect(r.code).toBe(0);
    expect(existsSync(join(out, 'project.yaml'))).toBe(true);
    expect(readFileSync(join(out, 'assets/references/plan.png'), 'utf8')).toBe('plan');
    expect(readFileSync(join(out, 'house.yaml'), 'utf8')).toContain('assets/references/plan.png');
    const a = readFileSync(join(out, 'alts/a.yaml'), 'utf8');
    expect(a).toContain('image: assets/references/plan.png');
    expect(a).not.toMatch(/image: references\//);
  });
  test('migrate relinks alternative ops and unmigrate puts them back', () => {
    const d = loose();
    const to = join(tmp(), 'M.hstudio');
    expect(cli('project', 'migrate', join(d, 'villa.yaml'), '--to', to).code).toBe(0);
    expect(readFileSync(join(to, 'alts/a.yaml'), 'utf8')).toContain('image: assets/references/plan.png');
    const back = tmp();
    expect(cli('project', 'unmigrate', to, '--to', back).code).toBe(0);
    expect(readFileSync(join(back, 'villa.alts/a.yaml'), 'utf8')).not.toContain('assets/');
  });
  test('the project links file is the default when it exists', () => {
    const d = loose();
    expect(defaultLinksFile(join(d, 'villa.yaml'))).toBeUndefined();
    writeFileSync(join(d, 'villa.links.json'), '[]');
    expect(defaultLinksFile(join(d, 'villa.yaml'))).toBe(join(d, 'villa.links.json'));
  });
});
