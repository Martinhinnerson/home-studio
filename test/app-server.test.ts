import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { exampleFile, listExamples } from '../src/app/server.ts';

const dir = join(import.meta.dir, '..', 'src');
test('examples are folders with a house.yaml; paths stay inside', () => {
  expect(Array.isArray(listExamples('/nonexistent'))).toBe(true);
  expect(exampleFile('app/main.ts', dir)).toBe(join(dir, 'app/main.ts'));
  expect(exampleFile('../package.json', dir)).toBeNull();
  expect(exampleFile('app/%2e%2e/%2e%2e/package.json', dir)).toBeNull();
});
