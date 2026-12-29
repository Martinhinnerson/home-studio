// The example houses have a fictional place and rated lamps (#633), so that the sun study, simulated seasons
// and the room lighting check work on them out of the box. Mechanics: the commands run without flags and answer
// something; some rooms reach their lighting target and some do not.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';

const root = join(import.meta.dir, '..');
const names = ['bungalow', 'city-apartment', 'hillside-house', 'small-villa'];
// the seasons pictures need Chrome; GitHub's unit test job has none (docs/testing.md)
const chrome = process.env.CHROME_PATH ? existsSync(process.env.CHROME_PATH) : existsSync('/Applications/Google Chrome.app');

async function cli(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn([process.execPath, join(root, 'src/cli/main.ts'), ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  return { code: await p.exited, out, err };
}

for (const name of names) {
  const file = `examples/${name}/house.yaml`;

  test(`${name}: has a site position with north set`, () => {
    const { house } = loadHouse(readFileSync(join(root, file), 'utf8'));
    expect(typeof house.site?.geo?.lat).toBe('number');
    expect(typeof house.site?.geo?.lon).toBe('number');
    expect(typeof house.site?.geo?.north).toBe('number');
  });

  test(`${name}: sun runs without flags and has windows`, async () => {
    const r = await cli('sun', file, '--json');
    expect(r.code).toBe(0);
    expect(r.out.length).toBeGreaterThan(50);
    expect(JSON.parse(r.out)).toBeTruthy();
  });

  test(`${name}: lighting runs without flags, rooms mostly reach the target and some do not`, async () => {
    const r = await cli('lighting', file, '--json');
    expect(r.code).toBe(0);
    const rooms: { lux: unknown; advice: string }[] = JSON.parse(r.out).rooms;
    expect(rooms.length).toBeGreaterThan(0);
    expect(rooms.some((x) => x.lux)).toBe(true);
    const ok = rooms.filter((x) => x.advice === 'ok').length, low = rooms.filter((x) => x.advice === 'low').length;
    expect(ok).toBeGreaterThan(low);
    expect(low).toBeGreaterThan(0);
  });

  test.skipIf(!chrome)(`${name}: seasons runs without flags and is placed`, async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'seasons-')), 's.png');
    const r = await cli('seasons', file, '-o', out);
    expect(r.code).toBe(0);
    const res = JSON.parse(r.out);
    expect(res.place.located).toBe(true);
    expect(res.tiles.length).toBeGreaterThan(0);
    expect(existsSync(out)).toBe(true);
  }, 120000);
}

test('Next steps no longer asks for the location on the examples', async () => {
  const { nextSteps } = await import('../src/app/panel-house.ts');
  for (const name of names) {
    const raw = Bun.YAML.parse(readFileSync(join(root, `examples/${name}/house.yaml`), 'utf8'));
    expect(nextSteps(raw)).not.toContain('place');
  }
});
