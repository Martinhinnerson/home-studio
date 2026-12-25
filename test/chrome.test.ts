import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { closeChrome, PLAYWRIGHT_DISABLED, startAgainOnTimeout } from '../src/cli/chrome.ts';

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

test('a start that ran out of time is tried once more, after tidying up; other failures are not (#649)', async () => {
  const log = console.error, said: string[] = [];
  console.error = (m: string) => { said.push(m); };
  try {
    const run = async (...results: (string | Error)[]) => {
      const did: string[] = [];
      const got = await startAgainOnTimeout(async () => { did.push('start'); const r = results.shift()!; if (r instanceof Error) throw r; return r; }, () => { did.push('tidy'); })
        .catch((e: Error) => `threw ${e.message}`);
      return [got, ...did];
    };
    const slow = () => new Error('_wrapApiCall: Timeout 30000ms exceeded.\nCall log:');
    expect(await run('up')).toEqual(['up', 'start']);
    expect(said).toEqual([]);
    expect(await run(slow(), 'up')).toEqual(['up', 'start', 'tidy', 'start']);
    expect(said.length).toBe(1);
    expect((await run(slow(), slow()))[0]).toStartWith('threw');
    expect(await run(new Error('no Chrome installed'), 'up')).toEqual(['threw no Chrome installed', 'start']);
  } finally { console.error = log; }
});
