// `home-studio mcp` (#238): the server as a process, spoken to over stdio. Results are compared with the CLI's.
// Here: health with a snapshot, and the 3D view. The client and the made-up project are in mcp-client.ts.
import { beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { copyFile, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { json, mcpProject, textOf } from './mcp-client.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const { start, cli, house, dirs } = mcpProject();
let base: string, outside: string, env: Record<string, string>;
beforeAll(() => { ({ base, outside, env } = dirs()); });

describe('health with a snapshot and the 3D view', () => {
  test('health reads snapshots from the folder only, with the CLI results', async () => {
    const dir = join(base, 'health-snap'); await mkdir(dir);
    const fixtures = resolve(import.meta.dir, 'fixtures/health');   // public, synthetic
    await copyFile(join(fixtures, 'house.yaml'), join(dir, 'house.yaml'));
    await copyFile(join(fixtures, 'snap.json'), join(dir, 'snap.json'));
    await copyFile(join(fixtures, 'snap.json'), join(outside, 'health.json'));
    await symlink(join(outside, 'health.json'), join(dir, 'link.json'));
    await writeFile(join(dir, 'broken.json'), 'SECRET-not-json');
    await writeFile(join(dir, 'odd.json'), '{"SECRET": 1}');
    const c = await start(dir).init(), file = join(dir, 'house.yaml');
    const want = JSON.parse((await cli('health', file, '--snapshot', join(dir, 'snap.json'), '--json')).out);
    const got = json(await c.call('health', { snapshot: ['snap.json'], json: true }));
    expect(got).toEqual(want);
    expect(got.issues.some((i: any) => i.source === 'ha')).toBe(true);
    expect(textOf(await c.call('health', { snapshot: ['snap.json'] }))).toBe((await cli('health', file, '--snapshot', join(dir, 'snap.json'))).out);
    for (const name of ['../outside/health.json', join(outside, 'health.json'), 'link.json', 'house.yaml'])
      expect([name, json(await c.call('health', { snapshot: [name] })).error?.code]).toEqual([name, 'path_refused']);
    expect(json(await c.call('health', { snapshot: Array(5).fill('snap.json') })).error.code).toBe('invalid_input');
    for (const name of ['broken.json', 'odd.json']) {
      const said = textOf(await c.call('health', { snapshot: ['snap.json', name] }));
      expect(said).toContain(`'${name}' is not a readable`);
      expect(said).not.toContain('SECRET');
      expect(said).not.toContain(dir);
    }
    await c.close();
  });

  // No Chrome starts here: test/browser/mcp-preview.ts draws, cancels and shuts down with a real one.
  test('a 3D preview refuses what it cannot draw, and says when Chrome cannot start', async () => {
    env.CODEX_SANDBOX = 'seatbelt';   // launchChrome refuses
    delete env.HS_ALLOW_SANDBOXED_CHROME;
    try {
      const c = await start().init();
      expect(json(await c.call('preview', { view: 'iso' })).error).toMatchObject({ code: 'render_failed', message: expect.stringContaining('needs Chrome') });
      for (const [args, says] of [[{ view: 'iso', focus: 'living' }, 'is a room'], [{ view: 'iso', bounds: '0,0,1,1' }, '--view plan'], [{ view: 'iso', floor: 'site' }, '--view plan'],
        [{ view: 'iso', pixels: 2e9 }, 'pixels'], [{ view: '3d' }, 'must be one of']] as const)
        expect(json(await c.call('preview', args)).error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining(says) });
      await c.close();
    } finally { delete env.CODEX_SANDBOX; }
  });
});
