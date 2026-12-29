// #910: the published site's first visit in both languages. In English no Swedish text is fetched before the house is on
// the screen, and a Swedish word typed in a search waits for them. In Swedish they are asked for together with the
// editor, and no English is ever shown; when they cannot be had, the editor opens in English. Switching goes both ways.
// bun test/browser/language-start.ts   Pictures go to $SHOTS when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, track, type Page } from './guard.ts';
import { startFiles, withImports } from '../../src/app/first-scripts.ts';
import { buildSite } from '../../tools/site.ts';

deadline(150_000);
const site = mkdtempSync(join(tmpdir(), 'hs-language-')), shots = process.env.SHOTS;
track(() => rmSync(site, { recursive: true, force: true }));
if (shots) mkdirSync(shots, { recursive: true });
await buildSite(site, { offline: true });
const files = startFiles(site)!, { swedish } = files;
// what the small first script does not need itself
const own = withImports(site, [...readFileSync(join(site, 'index.html'), 'utf8').matchAll(/<script[^>]* src="\.\/([^"]+)"/g)].map((m) => m[1]!));
const editor = files.editor.filter((p) => !own.includes(p));

let paths: string[] = [], refuse = false;
/** Files that are answered only when the test says so. */
const held = new Map<string, Promise<void>>();
const hold = (p: string) => { let go = () => {}; held.set(p, new Promise((r) => { go = r; })); return () => { held.delete(p); go(); }; };
const server = track(Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 120, async fetch(req) {
  const path = decodeURIComponent(new URL(req.url).pathname).slice(1) || 'index.html';
  paths.push(path);
  await held.get(path);
  if (refuse && path === swedish) return new Response('gone', { status: 503 });
  const f = path.includes('..') ? null : Bun.file(join(site, path));
  return f && await f.exists() ? new Response(f) : new Response('not found', { status: 404 });
} }));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];
async function visit(locale: string, path = '?example=small-villa'): Promise<Page> {
  paths = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale });
  // every frame from the first: what the New house button says while it can be seen
  await ctx.addInitScript(() => {
    const said: string[] = (window as any).__said = [];
    const look = () => {
      const b = document.querySelector('#new-house');
      if (b && getComputedStyle(b).visibility !== 'hidden') { const s = b.textContent!.trim(); if (!said.includes(s)) said.push(s); }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(String(server.url) + path, { waitUntil: 'commit' });
  return page;
}
const ready = (page: Page) => page.waitForFunction(() => { const ed = (window as any).studio?.ed; return ed?.ready && !!ed.lastBuild; });
const said = (page: Page) => page.evaluate(() => (window as any).__said as string[]);
const asked = async (what: () => boolean) => { while (!what()) await Bun.sleep(20); };      // the suite's deadline ends it
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name) }); };

try {
  // English: the words come after the house (the service worker keeps them), or with the first search
  {
    const go = hold(swedish), page = await visit('en-US');
    await ready(page);
    const before = paths.slice(0, paths.includes('sw.js') ? paths.indexOf('sw.js') : undefined);
    assert(!before.includes(swedish), 'English fetches no Swedish before the house is there');
    await page.evaluate(() => document.querySelector<HTMLElement>('#panel-tabs [data-tab=furniture]')!.click());
    const search = page.locator('#panel .library input[type=search]').first();
    // a word that only the Swedish names have: the library's own search words hold the common ones (#937)
    await search.fill('bergvärmepump');
    await page.getByText('Searching…', { exact: true }).first().waitFor();
    await shot(page, 'english-search-waits.png');
    go();
    await page.locator('#panel .library .card').first().waitFor();
    assert.equal(await search.inputValue(), 'bergvärmepump');
    await shot(page, 'english-search-found.png');
    // Ctrl+K, now that they are here
    await page.keyboard.press('Control+k');
    await page.locator('#find-input').fill('säng');
    await page.locator('#find .find-row').first().waitFor();
    assert.deepEqual(await said(page), ['New house']);
    await page.context().close();
  }
  // Swedish: asked for while the editor's own scripts are still on their way, and nothing is shown without them
  {
    const goWords = hold(swedish), goEditor = editor.map(hold), page = await visit('sv-SE');
    await asked(() => [swedish, ...editor].every((p) => paths.includes(p)));
    assert.deepEqual(await said(page), [], 'nothing is shown before the words are here');
    // the page's frame is there meanwhile, with the name and no other word
    const seen = await page.evaluate(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), out: string[] = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) { const e = n.parentElement!; if (n.nodeValue!.trim() && e.checkVisibility({ visibilityProperty: true })) out.push(n.nodeValue!.trim()); }
      return { words: out.join(''), frame: document.querySelector('#toolbar')!.checkVisibility({ visibilityProperty: true }) };
    });
    assert.deepEqual(seen, { words: 'hshome-studio', frame: true });
    await shot(page, 'swedish-frame.png');
    goWords();
    await page.waitForFunction(() => (window as any).__said.length > 0);
    assert.deepEqual(await said(page), ['Nytt hus'], 'the page is there before the editor');
    await shot(page, 'swedish-before-the-editor.png');
    for (const go of goEditor) go();
    await ready(page);
    assert.deepEqual(await said(page), ['Nytt hus']);
    assert.equal(paths.filter((p) => p === swedish).length <= 2, true, 'once for the page, and once for the service worker');
    assert.equal(await page.locator('html').getAttribute('lang'), 'sv');
    await shot(page, 'swedish.png');
    // to English and back
    const change = async (to: string) => {
      const loaded = page.waitForEvent('load');
      await page.evaluate((l) => { const s = document.querySelector<HTMLSelectElement>('#language-choice')!; s.value = l; s.dispatchEvent(new Event('change')); }, to);
      await loaded;
      await ready(page);
    };
    await change('en');
    assert.deepEqual([await said(page), await page.locator('html').getAttribute('lang')], [['New house'], 'en']);
    await change('sv');
    assert.deepEqual([await said(page), await page.locator('html').getAttribute('lang')], [['Nytt hus'], 'sv']);
    await page.context().close();
  }
  // the words cannot be had: the editor opens all the same
  {
    refuse = true;
    const page = await visit('sv-SE');
    await ready(page);
    assert.deepEqual([await said(page), await page.locator('html').getAttribute('lang'), await page.locator('#language-choice').inputValue()], [['New house'], 'en', 'en']);
    await page.context().close();
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); server.stop(true); }
console.log('language-start: ok');
