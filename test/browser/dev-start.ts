// The editor as `bun run dev` serves it, and with live reload (`bun run dev:live`), where Bun's bundler loads modules
// in another way than the built page the other suites use. It must open without an error, in English and in Swedish (#405).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, track } from './guard.ts';

deadline(90000);
const root = join(import.meta.dir, '../..'), config = mkdtempSync(join(tmpdir(), 'hs-dev-'));
track(() => rmSync(config, { recursive: true, force: true }));
const { HOME_STUDIO_HMR: _, NODE_ENV: __, ...env } = process.env;
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
async function check(live: boolean): Promise<void> {
  const server = Bun.spawn([process.execPath, '--hot', 'src/app/server.ts'], {
    cwd: root, stdout: 'pipe', stderr: 'inherit',
    env: { ...env, PORT: '0', XDG_CONFIG_HOME: config, HOME_STUDIO_EXAMPLES: join(root, 'examples'), HOME_STUDIO_HOUSES: '', ...(live ? { HOME_STUDIO_HMR: '1' } : {}) },   // never this computer's own settings or houses
  });
  track(() => server.kill());
  let out = '', url: string | undefined;
  for await (const chunk of server.stdout) {
    out += new TextDecoder().decode(chunk);
    if ((url = /home-studio editor: (\S+)/.exec(out)?.[1])) break;
  }
  assert(url, `the dev server did not start: ${out}`);
  // live reload only when asked for: its bundler can keep half-replaced files empty (#445)
  assert.equal((await (await fetch(url)).text()).includes('/_bun/client/'), live);
  for (const [lang, title] of [['en', 'New house'], ['sv', 'Nytt hus']] as const) {
    const context = await browser.newContext(), page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((l) => localStorage.setItem('home-studio:language', l), lang);
    await page.goto(url);
    await page.waitForFunction(() => (window as any).studio, undefined, { timeout: 15000 })
      .catch(async () => { throw new Error(`${lang}: the editor did not start: ${errors.join('; ') || (await page.locator('body').innerText()).slice(0, 400)}`); });
    assert.deepEqual(errors, [], `${lang}: the page loads without errors`);
    assert.equal((await page.locator('#new-house').textContent())!.trim(), title);
    await page.goto(`${url}?example=small-villa&view=plan`);
    await page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
    assert.deepEqual(errors, [], `${lang}: a house opens without errors`);
    // a key sent to the window itself, as `bun run perf` does: it has no element under it (#790)
    await page.evaluate(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })); });
    assert.deepEqual(errors, [], `${lang}: a key with no element under it is no error`);
    await context.close();
  }
  server.kill();
  await server.exited;
}
await Promise.all([check(false), check(true)]);
await browser.close();
console.log('dev-start: ok');
