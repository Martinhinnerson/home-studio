import { expect, test } from 'bun:test';
import { join } from 'node:path';

test('library --json prints materials and furniture from the builder tables', () => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'library', '--json']);
  expect(p.exitCode).toBe(0);
  const lib = JSON.parse(p.stdout.toString());
  expect(Object.keys(lib.materials).length).toBeGreaterThan(5);
  expect(typeof Object.values(lib.materials)[0]).toBe('string');
  expect(Object.keys(lib.furniture).length).toBeGreaterThan(5);
  expect(Object.values(lib.furniture)[0]).toHaveProperty('main');
});
