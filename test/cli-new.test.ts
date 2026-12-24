import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNew } from '../src/cli/new.ts';

test('new <dir>/house.yaml creates the missing folder (#467)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-new-'));
  try {
    const file = join(dir, 'a', 'cabin', 'house.yaml');
    expect(await runNew([file, '--template', 'cottage', '--json'])).toBe(0);
    expect(existsSync(file)).toBe(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
