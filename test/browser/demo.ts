// The online demo (tools/site.ts) as GitHub Pages serves it: plain files under /home-studio/, no server behind it.
// bun test/browser/demo.ts [--shots DIR]   DIR: also write the README's pictures there.
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, track } from './guard.ts';
import { buildSite } from '../../tools/site.ts';

const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const site = mkdtempSync(join(tmpdir(), 'hs-site-'));
track(() => rmSync(site, { recursive: true, force: true }));
await buildSite(site);

const BASE = '/home-studio/';
const missed: string[] = [];
const server = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const f = path.startsWith(BASE) && !path.includes('..') ? Bun.file(join(site, path.slice(BASE.length) || 'index.html')) : null;
    if (f && await f.exists()) return new Response(f);
    missed.push(path);
    return new Response('not found', { status: 404 });
  },
}));
const url = `http://127.0.0.1:${server.port}${BASE}`;
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [], workers: string[] = [], saves: string[] = [];
  page.on('request', r => { if (r.url().includes('house-save')) saves.push(r.url()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('worker', w => workers.push(w.url()));
  const built = async (name: string) => {
    await page.waitForFunction(n => { const ed = (window as any).studio?.ed; return ed?.source?.example === n && (ed.ready || ed.error); }, name);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.error ?? null), null, name);
  };
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(1500); await page.screenshot({ path: join(shots, name) }); } };

  // the start screen offers the examples, and a click opens one
  await page.goto(url);
  await page.waitForSelector('#start-examples [data-example]');
  const names = await page.$$eval('#start-examples [data-example]', bs => bs.map(b => (b as HTMLElement).dataset.example!));
  assert.deepEqual(names, ['bungalow', 'city-apartment', 'hillside-house', 'small-villa']);
  await page.click('#start-examples [data-example=small-villa]');
  await built('small-villa');
  assert(workers.some(u => u === url + 'build-worker.js'), 'the worker loads from the subfolder: ' + workers.join());
  await shot('editor-3d.png');

  // every example opens by link
  for (const n of names) {
    await page.goto(`${url}?example=${n}&view=plan`);
    await built(n);
    if (n === 'bungalow') await shot('editor-plan.png');
  }

  // furniture pictures and paint: library files load, and no import is offered where it can't work
  await page.click('#panel-tabs [data-tab=furniture]');
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('#properties img')].some(i => i.complete && i.naturalWidth > 0));
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector<HTMLElement>('#tools [data-tool=paint]')!.click());
  await page.locator('[data-fold=makers] summary').click();
  await page.waitForFunction(() => document.querySelector('.pp-note')?.textContent?.includes('your own computer'));
  assert.equal(await page.isVisible('.pp-import'), false);

  // Save asks the browser, never a server: the local server's way to write (#804) is not reached from the published build
  await page.evaluate(() => {
    const w = window as any;
    w.showSaveFilePicker = async () => { w.picked = true; throw new DOMException('', 'AbortError'); };
    w.studio.ed.edit((d: any) => d.set(['house'], 'Edited here'));
  });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return !ed.saving; });
  assert.equal(await page.evaluate(() => (window as any).studio.ed.source.handle), null);
  assert.deepEqual(saves, []);
  await page.evaluate(() => (window as any).studio.ed.undo());

  assert.deepEqual(errors, []);
  assert.deepEqual(missed, [], 'the page asks only for files the site has');

  // Render builds the draft in the shared viewer
  await page.goto(`${url}?example=small-villa`);
  await built('small-villa');
  await page.click('#render-button');
  await page.waitForFunction(() => { const r = (window as any).studio.render; return r.active && !r.building && !!r.shownText; });
  await shot('render.png');
  assert.deepEqual(errors, []);
  console.log('Demo runs from plain files under', BASE, names.join(', '));
} finally { await browser.close(); server.stop(true); }
