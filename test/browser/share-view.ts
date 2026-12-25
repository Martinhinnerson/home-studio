// #631: the shared read-only view opens from disk (one file and the folder), asks for nothing outside itself, shows
// every floor, turns, walks and draws; File > Share a view downloads the same from the editor.
// bun test/browser/share-view.ts (installed Chrome or CHROME_PATH). KEEP_PNG: screenshots.
import { strict as assert } from 'node:assert';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, deadline, serveEditor, stepTimeout, track, type Page } from './guard.ts';
import { runShare } from '../../src/cli/share.ts';

deadline(400000);
stepTimeout(90000);   // software-rendered frames on a loaded machine
const root = join(import.meta.dir, '../..');
const temp = mkdtempSync(join(tmpdir(), 'hs-share-ui-'));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

const villa = join(temp, 'villa'), hill = join(temp, 'hill');
cpSync(join(root, 'examples/small-villa'), villa, { recursive: true });
cpSync(join(root, 'examples/hillside-house'), hill, { recursive: true });
appendFileSync(join(villa, 'house.yaml'), `
views:
  - {id: corner, name: "Corner <b>'\\"</b>", floor: outdoor, camera: {position: [-12, -12, 9], target: [4, 3, 1]}}
`);

const errors: string[] = [], outside: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

async function open(url: string, folder: string, width: number, height: number, locale = 'en-GB', offline = true): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, locale, ...(width < 1000 ? { hasTouch: true, isMobile: true } : {}) });
  if (offline) await context.setOffline(true);
  const own = offline ? pathToFileURL(folder + '/').href : new URL('.', url).href;
  context.on('request', (r) => { const u = r.url(); if (!u.startsWith(own) && !u.startsWith('blob:') && !u.startsWith('data:')) outside.push(u); });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // Chrome's software WebGL says it is slow as a warning; anything the page itself or its policy says is an error
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForSelector('body[data-ready]');
  return page;
}

/** How many different colours the view has right now. */
const colours = (page: Page) => page.evaluate(() => {
  const { core } = (window as any).shareViewer;
  core._renderer.render(core._scene, core._camera);
  const c = document.createElement('canvas'); c.width = 96; c.height = 64;
  const g = c.getContext('2d')!;
  g.drawImage(core._renderer.domElement, 0, 0, 96, 64);
  const d = g.getImageData(0, 0, 96, 64).data, seen = new Set<number>();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) seen.add((d[i]! >> 4) << 8 | (d[i + 1]! >> 4) << 4 | (d[i + 2]! >> 4));
  return seen.size;
});
const camera = (page: Page) => page.evaluate(() => (window as any).shareViewer.viewer.getCamera());
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('header')!.scrollWidth <= innerWidth), true);

async function exercise(page: Page, tag: string): Promise<void> {
  assert.equal(await page.textContent('.badge'), 'View only');
  const floors = await page.locator('.floors button').evaluateAll((b) => b.map((x) => (x as HTMLElement).dataset.floor!));
  assert(floors.length >= 3, `floors: ${floors}`);
  for (const f of floors) {
    await page.click(`.floors [data-floor="${f}"]`);
    assert.equal((await camera(page)).floor, f);
    assert((await colours(page)) > 8, `${tag} ${f} is blank`);
  }
  await page.click('.floors [data-floor="outdoor"]');
  const before = (await camera(page)).azimuth;
  await page.focus('.turn-right');
  await page.keyboard.press('Enter');
  assert.notEqual((await camera(page)).azimuth, before);
  // turning by dragging the picture
  const box = (await page.locator('#stage canvas').boundingBox())!, at = (await camera(page)).azimuth;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction((a) => (window as any).shareViewer.viewer.getCamera().azimuth !== a, at);
  await shot(page, `${tag}-outside`);
  await page.click(`.floors [data-floor="${floors[0]}"]`);
  await shot(page, `${tag}-floor`);
  await page.click('button.walk');
  await page.waitForSelector('.walk-bar');
  assert.equal(await page.evaluate(() => !!(window as any).shareViewer.core._game), true);
  await shot(page, `${tag}-walk`);
  await page.click('.walk-leave');
  await page.waitForSelector('.walk-bar', { state: 'detached' });
  await page.click('button.about');
  await page.waitForSelector('dialog[open]');
  assert.match((await page.textContent('dialog[open]'))!, /Home Assistant/);
  await shot(page, `${tag}-about`);
  await page.keyboard.press('Escape');
  await fits(page);
}

const server = serveEditor(() => new Map([['villa', villa]]), 0, true, join(temp, 'tasks'));
try {
  for (const [name, dir] of [['small-villa', villa], ['hillside', hill]] as const) {
    const single = join(temp, `${name}-single`), folder = join(temp, `${name}-folder`);
    assert.equal(await runShare([join(dir, 'house.yaml'), '--out', join(single, 'view.html'), '--single-file', '--name', '</script><i>"Test"']), 0);
    assert.equal(await runShare([join(dir, 'house.yaml'), '--out', folder]), 0);

    for (const [w, h] of [[1440, 900], [390, 844], [844, 390]] as const) {
      const page = await open(pathToFileURL(join(single, 'view.html')).href, single, w, h);
      assert.equal(await page.textContent('h1'), '</script><i>"Test"');
      if (w === 1440 || name === 'small-villa') await exercise(page, `${name}-${w}x${h}`);
      else { assert((await colours(page)) > 8); await fits(page); await shot(page, `${name}-${w}x${h}-start`); }
      await page.context().close();
    }
    const page = await open(pathToFileURL(join(folder, 'index.html')).href, folder, 1440, 900);
    await exercise(page, `${name}-folder`);
    if (name === 'small-villa') {
      await page.selectOption('select', 'v1');
      await page.waitForFunction(() => Math.abs((window as any).shareViewer.viewer.getView().camera.position[0] + 12) < 0.1);
    }
    await page.context().close();
  }

  // the folder on a plain web server too
  const files = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (r) => new Response(Bun.file(join(temp, 'small-villa-folder', new URL(r.url).pathname.slice(1) || 'index.html'))) });
  track(files);
  const web = await open(`${files.url}index.html`, '', 1440, 900, 'en-GB', false);
  assert((await colours(web)) > 8);
  await web.context().close();
  await files.stop(true);

  // Swedish follows the browser
  const sv = await open(pathToFileURL(join(temp, 'small-villa-folder/index.html')).href, join(temp, 'small-villa-folder'), 390, 844, 'sv-SE');
  assert.equal(await sv.textContent('.badge'), 'Endast visning');
  await fits(sv);
  await shot(sv, 'small-villa-sv-390');
  await sv.context().close();
  assert.equal(outside.join('\n'), '');
  assert.equal(errors.join('\n'), '');

  // File > Share a view in the editor, unsaved edits included
  const editor = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  editor.on('pageerror', (e) => errors.push(e.message));
  await editor.goto(`${server.url}?example=villa&view=plan`);
  await editor.waitForFunction(() => (window as any).studio?.ed.ready);
  await editor.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Zebra house')));
  const dialog = async () => { await editor.click('#file-button'); await editor.click('#menu-share'); await editor.waitForSelector('.share-dialog [type=submit]:not([disabled])'); };
  await dialog();
  assert.equal(await editor.inputValue('.share-dialog [name=share-name]'), 'Zebra house');
  assert.match((await editor.textContent('.share-dialog .left-out'))!, /inventory records/);
  await shot(editor, 'dialog-1440');
  await editor.setViewportSize({ width: 390, height: 844 });
  assert.equal(await editor.locator('.share-dialog').evaluate((e) => e.scrollWidth <= e.clientWidth), true);
  await shot(editor, 'dialog-390');
  await editor.setViewportSize({ width: 1440, height: 900 });
  const [download] = await Promise.all([editor.waitForEvent('download'), editor.click('.share-dialog [type=submit]')]);
  assert.equal(download.suggestedFilename(), 'Zebra house-view.html');
  const got = join(temp, 'downloaded');
  mkdirSync(got);
  writeFileSync(join(got, 'view.html'), readFileSync((await download.path())!));
  await editor.close();
  const page = await open(pathToFileURL(join(got, 'view.html')).href, got, 1440, 900);
  assert.equal(await page.textContent('h1'), 'Zebra house');
  assert((await colours(page)) > 8);
  await page.context().close();

  // a server without the page's code (the online editor) says so
  const online = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await online.route('**/api/share-runtime', (r) => r.fulfill({ status: 404, body: 'not found' }));
  await online.goto(`${server.url}?example=villa&view=plan`);
  await online.waitForFunction(() => (window as any).studio?.ed.ready);
  await online.click('#file-button');
  await online.click('#menu-share');
  await online.waitForFunction(() => /local app/.test(document.querySelector('.share-dialog [role=alert]')?.textContent ?? ''));
  assert.equal(await online.locator('.share-dialog [type=submit]').isDisabled(), true);
  await online.close();

  assert.equal(outside.join('\n'), '');
  assert.equal(errors.join('\n'), '');
  console.log('share-view: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
