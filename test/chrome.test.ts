import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { closeChrome, PLAYWRIGHT_DISABLED } from '../src/cli/chrome.ts';

// launchChrome's --disable-features replaces Playwright's, so it must still contain all of it.
test('Playwright\'s disabled features are the ones chrome.ts repeats', () => {
  const lib = readFileSync(join(dirname(Bun.resolveSync('playwright-core/package.json', import.meta.dir)), 'lib/coreBundle.js'), 'utf8');
  const list = lib.match(/disabledFeatures = \[([\s\S]*?)\n\s*\]/)?.[1];
  expect(list).toBeDefined();
  expect([...list!.matchAll(/^\s*"([A-Za-z]+)"/gm)].map((m) => m[1]).sort()).toEqual([...PLAYWRIGHT_DISABLED].sort());
});

// A Chrome that disconnects at once and exits late is not a hang: nothing on stderr (it failed finished previews).
test('a slow exit after disconnecting is silent', async () => {
  const err = console.error, said: unknown[] = [];
  console.error = (...a) => { said.push(a); };
  try {
    let gone = () => {};
    const b: any = { isConnected: () => true, once: (_: string, f: () => void) => { gone = f; }, close: () => new Promise<void>((r) => { gone(); setTimeout(r, 120); }) };
    await closeChrome(b, 40, 2000);
    expect(said).toEqual([]);
  } finally { console.error = err; }
});
