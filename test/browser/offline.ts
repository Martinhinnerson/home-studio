// #632: the published site as an app, served as GitHub Pages does under /home-studio/. One visit, then the network goes
// away: every example opens, is edited and saved, and a dialog that loads its own script opens. A model that was never
// downloaded is left out and comes back. A new deploy waits until the person agrees, and is refused while another tab
// is open; the draft survives; the next start takes it by itself. The way out removes it all and only that. Also:
// installable, without service worker support, in Home Assistant's ?host=ha, and in Swedish.
// bun test/browser/offline.ts   Pictures go to $OFFLINE_SHOTS when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, track, type Page } from './guard.ts';
import { buildSite } from '../../tools/site.ts';
import { pdf } from '../fixtures/pdf.ts';

deadline(240_000);
const tmp = mkdtempSync(join(tmpdir(), 'hs-offline-'));
track(() => rmSync(tmp, { recursive: true, force: true }));
const shots = process.env.OFFLINE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

/** A later deploy: other script names (the old ones are gone from the site) and another build worker. */
function later(out: string): void {
  const all = readdirSync(out).filter((f) => /\.(js|css|html)$/.test(f));
  for (const f of all) writeFileSync(join(out, f), readFileSync(join(out, f), 'utf8').replaceAll('chunk-', 'chunk-2') + (f === 'build-worker.js' ? '\n// deploy 2\n' : ''));
  for (const f of all) if (f.startsWith('chunk-')) renameSync(join(out, f), join(out, f.replace('chunk-', 'chunk-2')));
}
const sites = { one: join(tmp, 'one'), two: join(tmp, 'two'), removed: join(tmp, 'removed') };
await Promise.all([buildSite(sites.one, { offline: true }), buildSite(sites.two, { offline: true, change: later }), buildSite(sites.removed, { offline: false })]);

const BASE = '/home-studio/';
let site = sites.one, port = 0, asked = 0;
const paths: string[] = [];
const serve = () => track(Bun.serve({
  port, hostname: '127.0.0.1',
  async fetch(req) {
    asked++;
    const path = decodeURIComponent(new URL(req.url).pathname);
    paths.push(path.slice(BASE.length) || 'index.html');
    const f = path.startsWith(BASE) && !path.includes('..') ? Bun.file(join(site, path.slice(BASE.length) || 'index.html')) : null;
    // as GitHub Pages: files may be kept for ten minutes
    return f && await f.exists() ? new Response(f, { headers: { 'cache-control': 'max-age=600' } }) : new Response('not found', { status: 404 });
  },
}));
let server = serve();
port = server.port!;
const url = `http://127.0.0.1:${port}${BASE}`;

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
const errors: string[] = [], dialogs: string[] = [];
async function open(ctx: Ctx, path = ''): Promise<Page> {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => { dialogs.push(d.type()); void d.accept(); });
  await page.goto(url + path);
  return page;
}
/** Really no network: the server is gone, and the browser knows. */
async function network(ctx: Ctx, up: boolean): Promise<void> {
  if (up) server = serve(); else await server.stop(true);
  await ctx.setOffline(!up);
}
const built = (page: Page, name: string) => page.waitForFunction((n) => { const ed = (window as any).studio?.ed; return ed?.source?.example === n && ed.ready; }, name);
const controlled = (page: Page) => page.waitForFunction(() => !!navigator.serviceWorker.controller);
const version = (page: Page) => page.evaluate(() => document.querySelector<HTMLMetaElement>('meta[name=home-studio-version]')?.content ?? null);
const noteText = (page: Page) => page.evaluate(() => document.querySelector('#site-note')?.textContent ?? '');
const waitNote = (page: Page, id: string) => page.waitForFunction((n) => document.querySelector<HTMLElement>('#site-note')?.dataset.note === n, id);
const update = (page: Page) => page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()).then(() => {}));
const caches_ = (page: Page) => page.evaluate(() => caches.keys());
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, name) }); } };
const rename = (page: Page, name: string) => page.evaluate((n) => (window as any).studio.ed.edit((d: any) => d.set(['house'], n)), name);
const click = (page: Page, sel: string) => page.evaluate((s) => document.querySelector<HTMLElement>(s)!.click(), sel);
const noteButton = (page: Page, i = 0) => page.evaluate((n) => document.querySelectorAll<HTMLElement>('#site-note button')[n]!.click(), i);
const newContext = async (viewport: { width: number; height: number }, init?: () => void): Promise<Ctx> => {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  await ctx.addInitScript(() => { delete (window as any).showSaveFilePicker; });      // Save downloads
  if (init) await ctx.addInitScript(init);
  return ctx;
};
const step = (s: string) => console.log(`  ${((performance.now()) / 1000).toFixed(1)}s ${s}`);

async function journey(label: string, viewport: { width: number; height: number }): Promise<void> {
  site = sites.one;
  const ctx = await newContext(viewport);
  // one visit to the start screen, nothing opened
  let page = await open(ctx);
  await controlled(page);
  const one = await version(page);
  await page.evaluate(async () => { await caches.open('another-site-v1'); await caches.open('home-studio:/home-studio-2/:shell:x'); });
  await page.close();

  // the network goes away
  await network(ctx, false);
  const before = asked;
  for (const n of ['bungalow', 'hillside-house', 'small-villa']) {
    page = await open(ctx, `?example=${n}`);
    await built(page, n);
    assert.equal(await page.evaluate(() => (window as any).studio.ed.lastBuild.engine), 'worker', 'the build worker runs offline');
    const name = `Offline ${n}`;
    assert.equal(await rename(page, name), true);
    await built(page, n);
    const saved = page.waitForEvent('download');
    await click(page, '#save-as');
    const file = await (await saved).path();
    assert(readFileSync(file, 'utf8').includes(name), `${n}: the saved file has the edit`);
    assert.equal(await noteText(page), '', `${n}: nothing to say, everything it needs is here`);
    if (n === 'small-villa') {
      await shot(page, `${label}-offline-villa.png`);
      await click(page, '#export-drawing');      // its script is loaded only now
      await page.waitForSelector('dialog[open]');
      await shot(page, `${label}-offline-drawing.png`);
    }
    await page.close();
  }
  assert.equal(asked, before, 'the network was not used');
  step(`${label}: examples open, change and save offline`);

  // furniture that was never downloaded: the rest is drawn, and it comes back with the network
  page = await open(ctx, '?example=small-villa');
  await built(page, 'small-villa');
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.insert(['floors', 0, 'furniture'], 0, { type: 'chair', model: 'loungeChairRelax', at: [2, 2], size: [0.8, 0.8, 0.9] })));
  await waitNote(page, 'offline');
  await built(page, 'small-villa');
  assert.deepEqual(await page.evaluate(() => [...(window as any).studio.ed.skipModels]), ['loungeChairRelax']);
  assert.match(await noteText(page), /You are offline.*not changed/);
  await shot(page, `${label}-offline-note.png`);
  // the same house opened again in this page starts that list afresh
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString(), ed.source); });
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && ed.skipModels.size === 1; });
  // the browser says it is online a while before anything gets through: it tries again by itself
  await ctx.setOffline(false);
  await page.waitForTimeout(1500);
  assert.match(await noteText(page), /You are offline/);
  server = serve();
  await page.waitForFunction(() => { const { ed } = (window as any).studio; return ed.ready && ed.skipModels.size === 0 && !document.querySelector('#site-note'); });
  await page.close();
  step(`${label}: missing furniture is left out and comes back`);

  // a new deploy while a house has unsaved edits
  page = await open(ctx, '?example=small-villa');
  await built(page, 'small-villa');
  await page.evaluate(() => { (window as any).samePage = true; });
  await rename(page, 'My unsaved villa');
  site = sites.two;
  await update(page);
  await waitNote(page, 'update');
  assert.match(await noteText(page), /A new version is ready\. Your unsaved changes are kept as a draft/);
  await shot(page, `${label}-update.png`);
  assert.equal(await version(page), one, 'the page is still the old version');
  // which goes on with its own files, though the site no longer has them
  await built(page, 'small-villa');      // Export drawing waits for no build: it says so instead of opening
  await click(page, '#export-drawing');
  await page.waitForSelector('dialog[open]');
  await page.evaluate(() => document.querySelector<HTMLDialogElement>('dialog[open]')!.close());
  assert.equal(await page.evaluate(async () => (await (await fetch('build-worker.js')).text()).includes('deploy 2')), false);

  // another tab is open: nothing is taken from under it
  const other = await open(ctx, '?example=bungalow');
  await built(other, 'bungalow');
  assert.equal(await version(other), one, 'a second tab has the first tab’s version');
  await noteButton(page);
  await page.waitForFunction(() => /open in 1 other tab/.test(document.querySelector('#site-note')?.textContent ?? ''));
  await shot(page, `${label}-update-other-tab.png`);
  assert.equal(await page.evaluate(() => (window as any).samePage), true);
  await other.close();

  // the person agrees
  await noteButton(page);
  await page.waitForFunction((v) => { const m = document.querySelector<HTMLMetaElement>('meta[name=home-studio-version]'); return !!m && m.content !== v && document.readyState === 'complete'; }, one);
  await built(page, 'small-villa');
  const two = await version(page);
  assert.equal(await page.evaluate(async () => (await (await fetch('build-worker.js')).text()).includes('deploy 2')), true);
  assert.equal(await noteText(page), '');
  assert.deepEqual((await caches_(page)).filter((n) => !n.endsWith(':later')).sort(), ['another-site-v1', 'home-studio:/home-studio-2/:shell:x', `home-studio:${BASE}:shell:${two}`]);
  await page.waitForFunction(() => (window as any).studio.ed.dirty);      // the unsaved changes are back by themselves (#821)
  await shot(page, `${label}-after-update.png`);
  const drafts = await page.evaluate(() => new Promise<string[]>((done) => {
    const r = indexedDB.open('home-studio');
    r.onsuccess = () => { const q = r.result.transaction('autosave').objectStore('autosave').getAll(); q.onsuccess = () => { r.result.close(); done(q.result.map((d: any) => d.text)); }; };
  }));
  assert(drafts.some((d) => d.includes('My unsaved villa')), 'the draft survived the update');
  await page.close();
  step(`${label}: the update waits for the person, the draft survives`);

  // another deploy is taken by the next start on its own
  site = sites.one;
  page = await open(ctx);
  assert.equal(await version(page), two);
  await waitNote(page, 'update');
  await noteButton(page, 1);      // Not now
  assert.equal(await noteText(page), '');
  await page.close();
  await Bun.sleep(500);
  page = await open(ctx);
  assert.equal(await version(page), one, 'the next start is the new version');
  await page.waitForSelector('#restore [data-draft]');      // and the draft is still offered, once it is read from storage
  await shot(page, `${label}-start.png`);

  // the way out
  site = sites.removed;
  await update(page);
  await waitNote(page, 'update');
  await page.waitForFunction(async () => !(await caches.keys()).some((n) => n.startsWith('home-studio:/home-studio/:')));
  await noteButton(page);
  await page.waitForFunction(() => !document.querySelector('meta[name=home-studio-version]') && document.readyState === 'complete');
  await page.waitForSelector('#restore [data-draft]');
  await page.close();
  page = await open(ctx, '?example=bungalow');
  await built(page, 'bungalow');
  assert.deepEqual(await page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, !!navigator.serviceWorker.controller]), [0, false]);
  assert.deepEqual((await caches_(page)).sort(), ['another-site-v1', 'home-studio:/home-studio-2/:shell:x']);
  await ctx.close();
  step(`${label}: removed by a later deploy, other caches and drafts left`);
}

try {
  await journey('desktop', { width: 1440, height: 900 });
  await journey('phone', { width: 390, height: 844 });

  // a first visit to a house: what is kept for later is not fetched while the house is on its way (#788)
  {
    site = sites.one;
    paths.length = 0;
    const c = await newContext({ width: 1280, height: 800 }), p = await open(c, '?example=small-villa');
    await controlled(p);
    await built(p, 'small-villa');
    const first = paths.slice(0, paths.indexOf('sw.js'));
    for (const f of ['examples/small-villa/house.yaml', 'build-worker.js']) assert(first.includes(f), `${f} comes before the service worker`);
    assert(first.filter((f) => f.startsWith('library/')).length > 20, 'so do the models of the house');
    for (const f of ['api/share-runtime', 'view.js', 'examples/bungalow/house.yaml']) { assert(!first.includes(f), `${f} waits until the house is there`); assert(paths.includes(f), `${f} is kept all the same`); }
    assert(first.length <= 65, `${first.length} requests before the house is there: ${first.join(' ')}`);
    assert.deepEqual(first.filter((f, i) => first.indexOf(f) < i), [], 'nothing twice');
    await c.close();
    step(`a first visit: ${first.length} requests before the house is on the screen, ${paths.length} in all`);
  }

  // Chrome's own answer to "can this be installed?"
  site = sites.one;
  const ctx = await newContext({ width: 1280, height: 800 }, () => { localStorage.setItem('home-studio:language', 'sv'); });
  let page = await open(ctx);
  await controlled(page);
  const cdp = await ctx.newCDPSession(await ctx.pages()[0]!);
  const manifest = await cdp.send('Page.getAppManifest');
  assert.equal(manifest.url, `${url}manifest.webmanifest`);
  assert.deepEqual(manifest.errors, []);
  const problems = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId);
  // a test's browser context counts as a private window, which can install nothing: that is the only complaint allowed
  assert.deepEqual(problems.filter((p) => p !== 'in-incognito'), []);
  console.log('  installability errors:', JSON.stringify(problems));

  // Swedish, and a PDF without its reader
  await page.close();
  await network(ctx, false);
  page = await open(ctx, '?example=bungalow');
  await built(page, 'bungalow');
  await page.click('[data-tool=underlay]');      // real clicks: only a person's click may open a file dialog
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-underlay=add]')]);
  await chooser.setFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf([{ width: 595, height: 420, label: 'PLAN' }])) });
  await page.waitForFunction(() => /PDF-läsaren har inte hämtats än/.test(document.body.innerText));
  await shot(page, 'swedish-pdf.png');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.querySelector<HTMLElement>('#panel-tabs [data-tab=furniture]')!.click(); });
  await waitNote(page, 'offline');
  assert.match(await noteText(page), /^Du är offline/);
  await shot(page, 'swedish-offline.png');
  await network(ctx, true);
  await ctx.close();

  // no service worker support, and Home Assistant's own address: as before, nothing registered or said
  for (const [what, path, init] of [
    ['no support', '?example=bungalow', () => { delete (Navigator.prototype as any).serviceWorker; }],
    ['Home Assistant', '?host=ha', undefined],
  ] as const) {
    const c = await newContext({ width: 1280, height: 800 }, init);
    const p = await open(c, path);
    if (path.includes('example')) await built(p, 'bungalow'); else await p.waitForFunction(() => !!(window as any).studio?.ed);
    await p.waitForTimeout(500);
    assert.deepEqual(await caches_(p), [], what);
    assert.equal(await noteText(p), '', what);
    if (what === 'Home Assistant') assert.equal(await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
    await c.close();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(dialogs, [], 'the browser never had to ask about leaving');
  console.log('The published site works offline, updates when asked and can be removed');
} finally { await browser.close(); server.stop(true); }
