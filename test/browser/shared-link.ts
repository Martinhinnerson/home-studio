// #645: the published site makes a shared view without a server, also offline, and view.html opens one from a link or
// a file. The site is built into a temp folder; three other origins serve what a link may point at: one that lets other
// sites read it, one that does not, and one that must never be asked. Checked: nothing is asked for before Open and
// nothing but the link after it, refusals in plain words, hostile names stay text, and the editor's storage is untouched.
// bun test/browser/shared-link.ts (installed Chrome or CHROME_PATH). KEEP_PNG: screenshots.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, stepTimeout, track, type Page } from './guard.ts';
import { buildSite } from '../../tools/site.ts';
import { runShare } from '../../src/cli/share.ts';

deadline(400000);
stepTimeout(90000);   // software-rendered frames on a loaded machine
const temp = mkdtempSync(join(tmpdir(), 'hs-shared-link-'));
track(() => rmSync(temp, { recursive: true, force: true }));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const step = (s: string) => console.log(`  ${(performance.now() / 1000).toFixed(1)}s ${s}`);

const site = join(temp, 'site'), shared = join(temp, 'shared');
await buildSite(site, { offline: true });
const house = join(import.meta.dir, '../../examples/small-villa/house.yaml');
const NAME = '</script><img src="http://evil.invalid/x" onerror="alert(1)">';
assert.equal(await runShare([house, '--out', join(shared, 'view.html'), '--single-file', '--name', NAME]), 0);
assert.equal(await runShare([house, '--out', join(shared, 'folder'), '--name', 'Folder house']), 0);
writeFileSync(join(shared, 'page.html'), '<!doctype html><title>Hello</title><script>parent.postMessage(1, "*")</script>');
writeFileSync(join(shared, 'cut.html'), readFileSync(join(shared, 'view.html'), 'utf8').slice(0, 5000));

interface Asked { path: string; method: string; cookie: string | null; referer: string | null }
/** A server on its own port; `cors` false is a host that says nothing about other sites. */
function host(cors: boolean, redirectTo = () => '') {
  const asked: Asked[] = [];
  const server = track(Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname.slice(1);
      asked.push({ path, method: req.method, cookie: req.headers.get('cookie'), referer: req.headers.get('referer') });
      const headers: Record<string, string> = cors ? { 'access-control-allow-origin': '*' } : {};
      if (path === 'moved.html') return new Response('', { status: 302, headers: { ...headers, location: redirectTo() } });
      if (path === 'huge.html') {
        const block = new Uint8Array(1 << 20).fill(32);
        let n = 0;
        return new Response(new ReadableStream({ pull(c) { if (n++ < 70) c.enqueue(block); else c.close(); } }), { headers });
      }
      const file = Bun.file(join(shared, path));
      return await file.exists() ? new Response(file, { headers }) : new Response('not found', { status: 404, headers });
    },
  }));
  return { asked, url: `http://127.0.0.1:${server.port}/`, name: `127.0.0.1:${server.port}`, server };
}
const never = host(true), open_ = host(true, () => never.url + 'view.html'), closed = host(false, () => never.url + 'view.html');
const gone = host(true), goneUrl = gone.url;
await gone.server.stop(true);

let online = true;
const serveSite = (port = 0) => track(Bun.serve({
  port, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname).slice('/home-studio/'.length) || 'index.html';
    const file = path.includes('..') ? null : Bun.file(join(site, path));
    return file && await file.exists() ? new Response(file) : new Response('not found', { status: 404 });
  },
}));
let web = serveSite();
const port = web.port!, origin = `http://127.0.0.1:${port}`, base = `${origin}/home-studio/`;

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [], requests: string[] = [], dialogs: string[] = [];
type Ctx = Awaited<ReturnType<typeof browser.newContext>>;
async function context(width: number, height: number, locale = 'en-GB'): Promise<Ctx> {
  const ctx = await browser.newContext({ viewport: { width, height }, locale, acceptDownloads: true, ...(width < 1000 ? { hasTouch: true, isMobile: true } : {}) });
  ctx.on('request', (r) => { if (!/^(blob|data|about):/.test(r.url())) requests.push(r.url()); });
  await ctx.addInitScript(() => { delete (window as any).showSaveFilePicker; });
  return ctx;
}
async function page(ctx: Ctx, link?: string): Promise<Page> {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
  await p.goto(base + 'view.html' + (link === undefined ? '' : '#view=' + link));
  await p.waitForSelector('#app h1');
  return p;
}
const inside = async (p: Page) => {
  await p.waitForSelector('iframe');
  const frame = (await (await p.$('iframe'))!.contentFrame())!;
  await frame.waitForSelector('body[data-ready]');
  return frame;
};
const colours = (frame: Awaited<ReturnType<typeof inside>>) => frame.evaluate(() => {
  const { core } = (window as any).shareViewer;
  core._renderer.render(core._scene, core._camera);
  const c = document.createElement('canvas'); c.width = 96; c.height = 64;
  const g = c.getContext('2d')!;
  g.drawImage(core._renderer.domElement, 0, 0, 96, 64);
  const d = g.getImageData(0, 0, 96, 64).data, seen = new Set<number>();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) seen.add((d[i]! >> 4) << 8 | (d[i + 1]! >> 4) << 4 | (d[i + 2]! >> 4));
  return seen.size;
});
const fits = async (p: Page) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
/** Everything the editor keeps in this browser. */
const storage = (p: Page) => p.evaluate(async () => {
  const dbs: Record<string, unknown> = {};
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise<IDBDatabase>((res, rej) => { const r = indexedDB.open(name!); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    for (const s of db.objectStoreNames) dbs[`${name}/${s}`] = await new Promise((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); });
    db.close();
  }
  return JSON.stringify([Object.entries(localStorage).sort(), Object.entries(sessionStorage).sort(), dbs, document.cookie]);
});

try {
  step('the start page, and a person\'s storage');
  const ctx = await context(1440, 900);
  let p = await page(ctx);
  await p.evaluate(async () => {
    localStorage.setItem('home-studio:language', 'sv');      // the editor's choice: the view page does not read it
    localStorage.setItem('home-studio-walls', 'full');
    document.cookie = 'mine=1; path=/';
    await new Promise<void>((res) => {
      const r = indexedDB.open('home-studio-drafts', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('drafts', { keyPath: 'id' });
      r.onsuccess = () => { const tx = r.result.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put({ id: 'a', text: 'secret draft' }); tx.oncomplete = () => { r.result.close(); res(); }; };
    });
  });
  const before = await storage(p);
  assert.equal(await p.textContent('h1'), 'Open a shared view');
  await shot(p, 'start-1440');
  for (const [w, h] of [[390, 844], [844, 390]] as const) { await p.setViewportSize({ width: w, height: h }); await fits(p); await shot(p, `start-${w}x${h}`); }
  await p.setViewportSize({ width: 1440, height: 900 });

  step('a link: the host first, then the view');
  requests.length = 0;
  await p.fill('[name=link]', open_.url + 'view.html');
  await p.press('[name=link]', 'Enter');
  await p.waitForSelector('button.primary');
  assert.equal(await p.textContent('.source strong'), open_.name);
  await p.waitForLoadState('networkidle');
  assert.equal(open_.asked.length, 0, 'asked before Open');
  assert.deepEqual(requests.filter((u) => !u.startsWith(base)), []);
  await shot(p, 'confirm-1440');
  await p.click('button.primary');
  let frame = await inside(p);
  assert.equal(await frame.textContent('.badge'), 'View only');
  assert.equal(await p.textContent('.bar .from'), `From ${open_.name}`);
  assert.equal(await frame.textContent('h1'), NAME);
  assert((await colours(frame)) > 8, 'blank');
  await frame.click('.floors button >> nth=0');
  assert((await colours(frame)) > 8, 'blank floor');
  await frame.click('button.about');
  await frame.waitForSelector('dialog[open]');
  await frame.click('dialog[open] button');
  await frame.waitForSelector('dialog[open]', { state: 'detached' });
  await frame.click('button.walk');
  await frame.waitForSelector('.walk-bar');
  await frame.click('.walk-leave');
  await frame.click('.floors [data-floor="outdoor"]');
  await shot(p, 'open-1440');
  for (const [w, h] of [[390, 844], [844, 390]] as const) { await p.setViewportSize({ width: w, height: h });
    await fits(p);
    // drawn again at the new size before the picture
    await frame.waitForFunction((width) => innerWidth === width, w);
    await frame.evaluate(() => new Promise<void>((done) => { (window as any).shareViewer.viewer.invalidate(); requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
    await p.waitForTimeout(1500);
    assert((await colours(frame)) > 8, `blank at ${w}x${h}`);
    await shot(p, `open-${w}x${h}`);
  }
  assert.deepEqual(open_.asked, [{ path: 'view.html', method: 'GET', cookie: null, referer: null }]);
  assert.deepEqual(requests.filter((u) => !u.startsWith(base)), [open_.url + 'view.html']);
  // the frame has an origin of its own: the editor's storage is out of its reach
  assert.deepEqual(await frame.evaluate(() => ['localStorage', 'indexedDB', 'cookie'].map((what) => {
    try { if (what === 'localStorage') return `${localStorage.length}`; if (what === 'cookie') return document.cookie || 'refused'; indexedDB.open('x'); return 'open'; } catch { return 'refused'; }
  })), ['refused', 'refused', 'refused']);
  // and the page can now connect to that host alone
  assert.equal(await p.evaluate((u) => fetch(u).then(() => 'fetched', () => 'refused'), never.url + 'view.html'), 'refused');
  assert.equal(errors.join('\n'), '');
  await p.close();

  step('a shared folder, by the address of its page and of its house.js');
  for (const name of ['folder/index.html', 'folder/house.js']) {
    open_.asked.length = 0;
    p = await page(ctx, open_.url + name);
    await p.click('button.primary');
    frame = await inside(p);
    assert.equal(await frame.textContent('h1'), 'Folder house');
    assert.deepEqual(open_.asked.map((a) => a.path), name.endsWith('.js') ? ['folder/house.js'] : ['folder/index.html', 'folder/house.js']);
    await p.close();
  }
  assert.equal(errors.join('\n'), '');

  step('refusals, in words');
  const refused: [string, RegExp][] = [
    [closed.url + 'view.html', /does not let other sites read the file/],
    [goneUrl + 'view.html', /Could not reach/],
    [open_.url + 'nothing.html', /error 404/],
    [open_.url + 'moved.html', /leads on to another address/],
    [closed.url + 'moved.html', /does not let other sites read|Could not reach|leads on/],      // never followed elsewhere
    [open_.url + 'huge.html', /too large\. The limit is 60 MB/],
    [open_.url + 'page.html', /not a shared view/],
    [open_.url + 'cut.html', /not a shared view/],
  ];
  never.asked.length = 0;
  for (const [link, words] of refused) {
    p = await page(ctx, link);
    await p.click('button.primary');
    await p.waitForFunction(() => document.querySelector('[role=alert]')!.textContent !== '');
    assert.match((await p.textContent('[role=alert]'))!, words, link);
    if (link === closed.url + 'moved.html') console.log('    a redirect without CORS says:', await p.textContent('[role=alert]'));
    assert.equal(await p.locator('iframe').count(), 0);
    if (link.startsWith(closed.url)) { await p.setViewportSize({ width: 390, height: 844 }); await fits(p); await shot(p, 'refused-390'); }
    await p.close();
  }
  assert.equal(never.asked.length, 0, 'a redirect was followed');
  requests.length = 0;
  for (const link of ['javascript:alert(document.domain)', 'data:text/html,<script>alert(1)</script>', 'http://example.invalid/view.html', 'file:///etc/hosts']) {
    p = await page(ctx, link);
    assert.match((await p.textContent('[role=alert]'))!, /has to start with https/, link);
    assert.equal(await p.locator('button.primary').count(), 0);
    await p.close();
  }
  assert.deepEqual(requests.filter((u) => !u.startsWith(base)), []);
  assert.deepEqual(dialogs, []);

  step('a file from the device');
  requests.length = 0;
  errors.length = 0;
  p = await page(ctx);
  await p.setInputFiles('[name=file]', join(shared, 'folder/index.html'));
  await p.waitForFunction(() => /house\.js/.test(document.querySelector('[role=alert]')!.textContent!));
  await p.setInputFiles('[name=file]', join(shared, 'page.html'));
  await p.waitForFunction(() => /not a shared view/.test(document.querySelector('[role=alert]')!.textContent!));
  await p.setInputFiles('[name=file]', join(shared, 'view.html'));
  frame = await inside(p);
  assert.equal(await frame.textContent('h1'), NAME);
  assert.equal(await p.textContent('.bar .from'), 'From a file on this device');
  assert.deepEqual(requests.filter((u) => !u.startsWith(base)), []);
  assert.equal(errors.join('\n'), '');
  await p.click('.bar a');
  await p.waitForSelector('[name=file]');
  assert.equal(await storage(p), before, 'the storage changed');
  await ctx.close();

  step('Swedish follows the browser');
  const sv = await context(390, 844, 'sv-SE');
  p = await page(sv, open_.url + 'view.html');
  assert.equal(await p.textContent('h1'), 'Öppna en delad vy');
  await fits(p);
  await shot(p, 'confirm-sv-390');
  await p.click('button.primary');
  assert.equal(await (await inside(p)).textContent('.badge'), 'Endast visning');
  await sv.close();

  step('the online editor makes a view, without a network');
  requests.length = 0;
  errors.length = 0;
  const editorContext = await context(1440, 900);
  const editor = await editorContext.newPage();
  editor.on('pageerror', (e) => errors.push(e.message));
  await editor.goto(base + '?example=small-villa&view=plan');
  await editor.waitForFunction(() => (window as any).studio?.ed.ready);
  await editor.waitForFunction(() => !!navigator.serviceWorker.controller);
  await web.stop(true);
  online = false;
  await editorContext.setOffline(true);
  await editor.reload();
  await editor.waitForFunction(() => (window as any).studio?.ed.ready);
  await editor.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Offline house')));
  await editor.click('#file-button');
  await editor.click('#menu-share');
  await editor.waitForSelector('.share-dialog [type=submit]:not([disabled])');
  assert((await editor.textContent('.share-dialog'))!.includes(`${base}view.html#view=https://example.com/`));
  await shot(editor, 'dialog-1440');
  for (const [w, h] of [[390, 844], [844, 390]] as const) {
    await editor.setViewportSize({ width: w, height: h });
    assert.equal(await editor.locator('.share-dialog').evaluate((e) => e.scrollWidth <= e.clientWidth), true);
    await shot(editor, `dialog-${w}x${h}`);
  }
  await editor.setViewportSize({ width: 1440, height: 900 });
  const [download] = await Promise.all([editor.waitForEvent('download'), editor.click('.share-dialog [type=submit]')]);
  assert.equal(download.suggestedFilename(), 'Offline house-view.html');
  const made = join(temp, 'made.html');
  writeFileSync(made, readFileSync((await download.path())!));
  // and view.html opens it there, still without a network
  const offline = await page(editorContext);
  await offline.setInputFiles('[name=file]', made);
  frame = await inside(offline);
  assert.equal(await frame.textContent('h1'), 'Offline house');
  assert((await colours(frame)) > 8);
  assert.deepEqual(requests.filter((u) => !u.startsWith(base)), []);
  assert.equal(errors.join('\n'), '');
  await editorContext.close();
  console.log('shared-link: ok');
} finally {
  await browser.close();
  if (online) await web.stop(true);
  for (const h of [never, open_, closed]) await h.server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
