// Tests never reach the Home Assistant saved on this computer (test/no-home.ts).
import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

test('no test process has the saved settings: a folder in the temporary place, and no address', () => {
  const dir = process.env.HOME_STUDIO_CONFIG!;      // another file's own temporary folder is fine
  expect(dir.startsWith(tmpdir())).toBe(true);
  expect(process.env.HA_URL ?? 'http://localhost').toMatch(/^http:\/\/(localhost|127\.0\.0\.1)/);
});

test('every browser test loads it, through the guard', () => {
  const at = join(import.meta.dir, 'browser');
  expect(readFileSync(join(at, 'guard.ts'), 'utf8')).toContain("import '../no-home.ts';");
  const starts = readdirSync(at).filter((f) => f.endsWith('.ts') && f !== 'guard.ts').filter((f) => {
    const text = readFileSync(join(at, f), 'utf8');
    return /serveEditor|chromium|Bun\.spawn/.test(text) && !/(from |import\()'\.\/guard\.ts'/.test(text);
  });
  expect(starts).toEqual([]);
});

test('a real folder or address from the shell is replaced, a test\'s own stays', async () => {
  const run = async (env: Record<string, string>) => {
    const p = Bun.spawn(['bun', '-e', `await import(${JSON.stringify(join(import.meta.dir, 'no-home.ts'))}); console.log(JSON.stringify([process.env.HOME_STUDIO_CONFIG, process.env.HA_URL ?? null, process.env.HA_TOKEN ?? null]))`],
      { stdout: 'pipe', env: { ...process.env, ...env } });
    return JSON.parse(await new Response(p.stdout).text());
  };
  const [dir, url, token] = await run({ HOME_STUDIO_CONFIG: join(homedir(), '.config/home-studio'), HA_URL: 'http://homeassistant.example:8123', HA_TOKEN: 'made-up' });
  expect(dir).toContain('hs-no-home-');
  expect(existsSync(dir)).toBe(false);              // and it is gone when the process ends
  expect([url, token]).toEqual([null, null]);
  const own = join(tmpdir(), 'own-config');
  expect(await run({ HOME_STUDIO_CONFIG: own, HA_URL: 'http://localhost:1234', HA_TOKEN: 'fake' })).toEqual([own, 'http://localhost:1234', 'fake']);
});
