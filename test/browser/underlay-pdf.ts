// #477: a PDF page as the underlay. A made-up PDF of two pages (the second turned by /Rotate) is opened on a house
// in a folder: pdf.js is fetched only then, the page is chosen from thumbnails by keyboard, kept as a PNG beside the
// house with its source, calibrated, saved and reopened. Another page keeps the calibration; a stated drawing scale
// sets the width. Broken, protected, huge and too long files are said; cancel leaves nothing. A PDF's script and
// links ask nothing of anyone. The GitHub Pages build does the same from its own files, and a phone can choose.
// Screenshots go to $UNDERLAY_SHOTS when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';
import { buildSite } from '../../tools/site.ts';
import { pdf } from '../fixtures/pdf.ts';

deadline(180_000);
const tmp = mkdtempSync(join(tmpdir(), 'hs-pdf-'));
track(() => rmSync(tmp, { recursive: true, force: true }));
const file = (name: string, bytes: Uint8Array) => { const p = join(tmp, name); writeFileSync(p, bytes); return p; };
// two pages of one paper size: the second is stored upright and shown turned
const two = [{ width: 842, height: 595, label: 'MADE-UP GROUND FLOOR' }, { width: 595, height: 842, rotate: 90 as const, label: 'MADE-UP LOFT' }];
const plans = file('Made up plans.pdf', pdf(two, { script: true }));
const single = file('single.pdf', pdf([{ width: 595, height: 420, label: 'ONE PAGE' }]));
const broken = file('broken.pdf', new TextEncoder().encode('%PDF-1.7\nnot really a document\n%%EOF\n'));
const locked = file('locked.pdf', pdf(two, { encrypted: true }));
const long = file('long.pdf', pdf(Array.from({ length: 201 }, (_, i) => ({ width: 200, height: 100, label: `P${i}` }))));
const huge = join(tmp, 'huge.pdf');
{ const b = Buffer.alloc(51 * 1048576); b.write('%PDF-1.7\n'); writeFileSync(huge, b); }

const house = join(tmp, 'house');
mkdirSync(house);
const yaml = '# a comment that must survive\n' + readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
writeFileSync(join(house, 'house.yaml'), yaml);
const shots = process.env.UNDERLAY_SHOTS ?? tmp;
mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['workshop', house]]));
const site = join(tmp, 'site');
await buildSite(site);
const BASE = '/home-studio/';
const pages = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname);
    const f = path.startsWith(BASE) && !path.includes('..') ? Bun.file(join(site, path.slice(BASE.length) || 'index.html')) : null;
    return f && await f.exists() ? new Response(f) : new Response('not found', { status: 404 });
  },
}));

const errors: string[] = [], outside: string[] = [], asked: string[] = [], sizes = new Map<string, number>();
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });
const watch = (page: Page, where = '') => {
  page.on('pageerror', e => errors.push(where + e.message));
  page.on('dialog', d => { errors.push('a browser dialog: ' + d.message()); void d.dismiss(); });
  page.context().on('request', r => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !['data:', 'blob:'].includes(u.protocol)) outside.push(r.url());
    if (u.pathname.includes('pdf.min') || u.pathname.includes('/pdfjs/')) asked.push(u.pathname);
  });
  page.context().on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.includes('/pdfjs/')) void r.body().then((b) => sizes.set(path.split('/pdfjs/')[1], b.length), () => {});
  });
};

const underlay = (page: Page) => page.evaluate(() => (window as any).studio.ed.raw.floors[0].underlay ?? null);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready);
const at = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => {
  const vp = (window as any).studio.vp, r = vp.el.getBoundingClientRect(), [u, v] = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + u, r.top + v] as [number, number];
}, [x, y]);
const clickAt = async (page: Page, x: number, y: number) => { const [u, v] = await at(page, x, y); await page.mouse.click(u, v); };
const openTool = async (page: Page) => { if (await page.isVisible('#tools-more')) await page.click('#tools-more'); await page.click('[data-tool=underlay]'); };
const pick = async (page: Page, path: string) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-underlay=add]')]);
  await chooser.setFiles(path);
};
const source = (page: Page, want: string) => page.waitForFunction((want) => (window as any).studio.ed.raw.floors[0].underlay?.source === want, want);
const shown = (page: Page) => page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
const thumbs = (page: Page, n: number) => page.waitForFunction((n) => document.querySelectorAll('dialog.pdf-pages button[data-drawn] canvas').length === n, n);
const noDialog = (page: Page) => page.waitForFunction(() => !document.querySelector('dialog.pdf-pages'));
const says = async (page: Page, path: string, re: RegExp) => {
  await pick(page, path);
  await page.waitForFunction((s) => new RegExp(s).test(document.querySelector('dialog.pdf-pages [role=alert]')?.textContent ?? ''), re.source);
  await page.click('dialog.pdf-pages .pdf-close');
  await noDialog(page);
};
/** Pixel size of a PNG in the house folder; null when it is not there. */
const onDisk = (page: Page, path: string) => page.evaluate(async (path) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house');
  const parts = path.split('/');
  try {
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    const f = await (await d.getFileHandle(parts.at(-1)!)).getFile();
    const head = new DataView(await f.slice(0, 24).arrayBuffer());
    return { bytes: f.size, size: path.endsWith('.png') ? [head.getUint32(16), head.getUint32(20)] : null };
  } catch { return null; }
}, path);
const openFolder = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#open-folder');
  await page.waitForFunction(() => /house\/house\.yaml/.test((window as any).studio.ed.source?.label ?? ''));
  await ready(page);
  await page.click('#views [data-view=plan]');
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true }); });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(String(server.url));
  await page.evaluate(async (yaml) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('house', { create: true });
    const w = await (await d.getFileHandle('house.yaml', { create: true })).createWritable();
    await w.write(yaml); await w.close();
  }, yaml);
  await openFolder(page);
  await openTool(page);
  assert.equal(asked.length, 0, 'a start fetches no PDF reader');

  // files that cannot be used are said, and change nothing
  await says(page, broken, /damaged or incomplete/);
  assert.ok(asked.some((p) => p.endsWith('pdf.min.mjs')), 'fetched when a PDF is opened');
  await says(page, locked, /protected with a password/);
  await says(page, long, /201 pages, at most 200/);
  await says(page, huge, /too large \(51 MB/);
  assert.equal(await underlay(page), null);

  // two pages: thumbnails, the keyboard moves between them, Escape leaves nothing behind
  await pick(page, plans);
  await thumbs(page, 2);
  await page.screenshot({ path: join(shots, 'pdf-desktop-pages.png') });
  const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.page);
  assert.equal(await focused(), '1');
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(), '2');
  await page.keyboard.press('Escape');
  await noDialog(page);
  assert.equal(await underlay(page), null);
  assert.equal(await onDisk(page, 'references/made-up-plans.pdf'), null);

  // page 2 by keyboard: drawn turned as the PDF says, about 200 dpi, kept beside the house with the PDF
  await pick(page, plans);
  await thumbs(page, 2);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await source(page, 'references/made-up-plans.pdf#page=2');
  await shown(page);
  await ready(page);
  let u = await underlay(page);
  assert.equal(u.image, 'references/made-up-plans-page-2.png');
  assert.deepEqual((await onDisk(page, u.image))!.size, [2339, 1653]);
  assert.equal((await onDisk(page, 'references/made-up-plans.pdf'))!.bytes, readFileSync(plans).length);
  const added = u.width;

  // calibrate: two points 4 m apart are said to be 6 m
  await page.click('[data-underlay=scale]');
  await clickAt(page, 1, 1);
  await clickAt(page, 5, 1);
  await page.fill('[data-underlay=distance]', '6 m');
  await page.click('[data-underlay=apply]');
  await page.waitForFunction((w) => (window as any).studio.ed.raw.floors[0].underlay.width !== w, added);
  const calibrated = await underlay(page);
  await page.screenshot({ path: join(shots, 'pdf-desktop.png') });

  // saved and reopened: the same place from the PNG alone, and no reader fetched for it
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  asked.length = 0;
  await page.reload();
  await openFolder(page);
  await openTool(page);
  await shown(page);
  assert.deepEqual(await underlay(page), calibrated);
  assert.equal(asked.length, 0, 'reopening needs only the picture');

  // another page of the same paper size keeps position, scale and turn
  await page.click('[data-underlay=page]');
  await thumbs(page, 2);
  assert.equal(await page.getAttribute('dialog.pdf-pages button[data-page="2"]', 'aria-current'), 'page');
  await page.click('dialog.pdf-pages button[data-page="1"]');
  await source(page, 'references/made-up-plans.pdf#page=1');
  u = await underlay(page);
  assert.equal(u.image, 'references/made-up-plans-page-1.png');
  assert.deepEqual([u.at, u.width, u.rot ?? 0], [calibrated.at, calibrated.width, calibrated.rot ?? 0]);

  // the drawing scale is the person's statement: 842 pt of paper at 1:100 is 29.70 m
  await page.selectOption('[data-underlay=drawn]', '100');
  await page.waitForFunction(() => Math.abs((window as any).studio.ed.raw.floors[0].underlay.width - 29.704) < 0.002);
  assert.deepEqual((await underlay(page)).at, calibrated.at);

  // a single page is used directly; its other paper size keeps the calibration, as replacing a picture does
  await pick(page, single);
  await source(page, 'references/single.pdf#page=1');
  await noDialog(page);
  assert.equal((await underlay(page)).width, 29.704);
  assert.equal((await underlay(page)).image, 'references/single.png');
  await shown(page);

  // the static build: its own files only, nothing kept on disk, so the source is the name alone
  asked.length = 0;
  sizes.clear();
  const online = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const web = await online.newPage();
  watch(web, 'pages build: ');
  await web.goto(`http://127.0.0.1:${pages.port}${BASE}?example=small-villa&view=plan`);
  await ready(web);
  await openTool(web);
  assert.equal(asked.length, 0);
  await pick(web, plans);
  await thumbs(web, 2);
  await web.click('dialog.pdf-pages button[data-page="2"]');
  await source(web, 'Made up plans.pdf#page=2');
  await shown(web);
  assert.equal((await underlay(web)).image, 'references/made-up-plans-page-2.png');
  assert.match((await web.textContent('.underlay-note'))!, /picture could not be saved next to the house/);
  assert.ok(asked.every((p) => p.startsWith(`${BASE}pdfjs/`)), asked.join());
  await web.click('[data-underlay=page]');           // the PDF is still at hand in this page
  await thumbs(web, 2);
  await web.click('dialog.pdf-pages .pdf-close');
  await noDialog(web);
  console.log('pdf.js bytes for this PDF:', JSON.stringify(Object.fromEntries(sizes)), 'total', [...sizes.values()].reduce((a, b) => a + b, 0));

  // a phone: the thumbnails and Cancel fit, and every option can be scrolled into view
  const phone = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const small = await phone.newPage();
  watch(small, 'phone: ');
  await small.goto(server.url + '?example=workshop&view=plan');
  await ready(small);
  await openTool(small);
  await pick(small, plans);
  await thumbs(small, 2);
  const fits = () => small.evaluate(() => {
    const parts = [...document.querySelectorAll('dialog.pdf-pages button')].map((e) => e.getBoundingClientRect());
    return parts.every((r) => r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && r.height >= 39.5);
  });
  assert.ok(await fits(), 'the dialog fits the phone');
  await small.screenshot({ path: join(shots, 'pdf-phone-pages.png') });
  await small.click('dialog.pdf-pages button[data-page="2"]');
  await source(small, 'Made up plans.pdf#page=2');
  await shown(small);
  const bad = await small.evaluate(() => [...document.querySelectorAll('.underlay-options :is(button, label, select)')]
    .filter((e) => e.getBoundingClientRect().width && !(e.closest('label') && e.tagName === 'SELECT' && e.getBoundingClientRect().height < 39.5))
    // the options scroll sideways on a phone (#219): each control must come fully into view there
    .flatMap((e) => { e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5 || r.top < 0 || r.bottom > innerHeight || r.height < 39.5 ? [`${e.textContent} ${r.left} ${r.right} ${r.height}`] : []; }));
  assert.deepEqual(bad, []);
  await small.evaluate(() => { document.querySelector('.underlay-options')!.scrollLeft = 0; });
  await small.screenshot({ path: join(shots, 'pdf-phone.png') });

  assert.deepEqual(outside, [], 'nothing was asked of another host');
  assert.deepEqual(errors, []);
  console.log('underlay-pdf: ok');
} finally {
  await browser.close();
  server.stop(true);
  pages.stop(true);
}
