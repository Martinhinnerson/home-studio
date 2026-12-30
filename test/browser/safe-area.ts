// #991: bun test/browser/safe-area.ts (installed Chrome or CHROME_PATH). A phone's notch and home indicator: the page takes the whole screen, its bars reach the edges, and nothing to tap or read
// lies under an inset. Upright and sideways, light and dark. The insets are Chrome's emulation, not an iPhone's;
// display-mode: standalone cannot be emulated, and no rule depends on it.
// Pictures, with the insets drawn in red, go to KEEP_PNG or a temporary folder.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';
import { openShow } from './show-open.ts';

deadline(420000);
const root = join(import.meta.dir, '../..');
const shots = process.env.KEEP_PNG ?? mkdtempSync(join(tmpdir(), 'safe-area-'));
mkdirSync(shots, { recursive: true });
assert.match(readFileSync(join(root, 'src/app/index.html'), 'utf8'), /name="viewport" content="[^"]*viewport-fit=cover/);
const server = serveEditor(() => new Map([['hill', join(root, 'examples/hillside-house')]]));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const errors: string[] = [];

type Insets = { top: number; right: number; bottom: number; left: number };
const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

async function open(width: number, height: number, insets: Insets, theme: 'light' | 'dark', query = '?example=hill&view=plan', language = 'en') {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, colorScheme: theme });
  await context.addInitScript((l) => localStorage.setItem('home-studio:language', l), language);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets } as any);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  await page.goto(`${server.url}${query}`);
  if (query.includes('example=')) await page.waitForFunction(() => (window as any).studio?.ed.ready && document.querySelector('#plan-paper [data-room-index]'));
  else await page.waitForFunction(() => (window as any).studio && document.querySelector('#start-examples button'));
  return { context, page };
}
const frames = (page: Page) => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const click = (page: Page, selector: string) => page.evaluate((s) => document.querySelector<HTMLElement>(s)!.click(), selector);
const shown = (page: Page, selector: string) => page.waitForFunction((s) => document.querySelector(s)?.checkVisibility(), selector);

/** What can be tapped or read, and is on top where it is seen, that reaches into an inset. */
const under = (page: Page, i: Insets) => page.evaluate((i) => {
  const found: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>('body *')) {
    const control = e.matches('button, input, select, textarea, summary, a[href], [role=button], [tabindex="0"]:not(#viewport, canvas)');
    const words = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
    if (!(control || words) || e.closest('svg') || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    let { left, top, right, bottom } = e.getBoundingClientRect();
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const r = p.getBoundingClientRect();
      left = Math.max(left, r.left); top = Math.max(top, r.top); right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom);
    }
    left = Math.max(left, 0); top = Math.max(top, 0); right = Math.min(right, innerWidth); bottom = Math.min(bottom, innerHeight);
    if (right - left < 2 || bottom - top < 2) continue;
    if (left >= i.left - 1 && top >= i.top - 1 && right <= innerWidth - i.right + 1 && bottom <= innerHeight - i.bottom + 1) continue;
    const at = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    if (at && (e.contains(at) || at.contains(e))) found.push(`${e.id || e.className || e.tagName} "${e.textContent!.trim().slice(0, 24)}" ${[left, top, right, bottom].map(Math.round).join(',')}`);
  }
  return found;
}, i);

const problems: string[] = [];
async function check(page: Page, i: Insets, what: string): Promise<void> {
  await frames(page);
  for (const f of await under(page, i)) problems.push(`${what}: ${f}`);
  // the insets drawn in for the picture, and taken away again
  await page.evaluate((i) => {
    const d = document.createElement('div');
    d.id = 'inset-marks'; d.popover = 'manual';
    d.style.cssText = `position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;background:none;pointer-events:none;box-sizing:border-box;border:solid #e0245e55;border-width:${i.top}px ${i.right}px ${i.bottom}px ${i.left}px`;
    document.body.append(d); d.showPopover();
  }, i);
  await page.screenshot({ path: join(shots, `${what}.png`) });
  await page.evaluate(() => document.querySelector('#inset-marks')!.remove());
}

/** The app is the window: the body's box is all of it, and the bars start and end at the insets. */
async function fills(page: Page, i: Insets, what: string): Promise<void> {
  const g = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect().toJSON() as DOMRect;
    return { body: box('body'), bar: box('#toolbar'), tools: box('#tools'), w: innerWidth, h: innerHeight,
      scrolls: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth };
  });
  assert.deepEqual([g.body.left, g.body.top, g.body.right, g.body.bottom], [0, 0, g.w, g.h], `${what}: the app's box is the window`);
  assert.deepEqual([g.bar.top, g.bar.left, g.bar.right, g.tools.bottom, g.scrolls], [i.top, i.left, g.w - i.right, g.h - i.bottom, false], `${what}: the bars meet the insets`);
}

/** Walk's pad and Use button: at least 44 px, clear of the box under them, and on top at their middle and edges. */
async function walkFree(width: number, height: number, i: Insets, language: string): Promise<void> {
  const { context, page } = await open(width, height, i, 'light', undefined, language);
  await click(page, '#render-button');
  await page.waitForFunction(() => !!document.querySelector('.rendering .render-canvas canvas'), null, { timeout: 90000 });
  await click(page, '#walk');
  await shown(page, '.walk-bar #lens');
  await page.waitForFunction(() => document.querySelector('.walk-bar [data-k=room]')!.textContent);
  await frames(page);
  const found = await page.evaluate(() => {
    const bar = document.querySelector('.walk-bar')!.getBoundingClientRect();
    return ['.walk-stick', '.walk-use'].flatMap((s) => {
      const e = document.querySelector(s)!, r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, d = r.width * 0.3;
      const covered = [[x, y], [x, y + d], [x, y - d], [x - d, y], [x + d, y]].filter(([a, b]) => !e.contains(document.elementFromPoint(a!, b!)));
      return r.width >= 44 && r.height >= 44 && r.bottom <= bar.top && !covered.length ? [] : [`${s}: ${Math.round(r.width)}x${Math.round(r.height)}, bottom ${Math.round(r.bottom)}, box from ${Math.round(bar.top)}, ${covered.length} points covered`];
    });
  });
  for (const f of found) problems.push(`walk ${width}x${height} ${language}: ${f}`);
  await check(page, i, `walk-${width}x${height}-${language}`);
  await context.close();
}

/** The app is the window whatever happens to it: turned, shortened as by a keyboard, scrolled, or with a root that
 *  is shorter than the window (the fault of 100%, 100dvh and innerHeight in a home screen app on iOS). */
async function keepsHeight(): Promise<void> {
  const { context, page } = await open(390, 844, NONE, 'light');
  for (const [width, height] of [[390, 844], [390, 500], [390, 844], [844, 390], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await frames(page);
    await page.evaluate(() => scrollTo(0, 300));
    await fills(page, NONE, `resized to ${width}x${height}`);
  }
  await page.addStyleTag({ content: 'html { height: 70% !important }' });
  await fills(page, NONE, 'a short root');
  await context.close();
}

async function phone(width: number, height: number, i: Insets, theme: 'light' | 'dark'): Promise<void> {
  const name = `${width}x${height}-${theme}`, side = width > height;
  const start = await open(width, height, i, theme, '');
  await check(start.page, i, `${name}-start`);
  await click(start.page, '#menu-new');
  await shown(start.page, '.new-house-dialog');
  await check(start.page, i, `${name}-new-house`);
  await start.context.close();

  const { context, page } = await open(width, height, i, theme);
  const at = (what: string) => check(page, i, `${name}-${what}`);
  const escape = async () => { await page.keyboard.press('Escape'); await frames(page); };
  await fills(page, i, name);
  await at('plan');
  for (const [what, button, part] of [
    ['file-menu', '#file-button', '#file-menu'], ['settings', '#settings-button', '#settings-menu'], ['history', '#undo-list-button', '#undo-list'],
    ['search', '#find-button', '#find'], ['more', '#tools-more', '#extra-tools'], ['show', '#show-button', '#show-list'],
  ] as const) {
    if (!await page.locator(button).isVisible()) continue;
    if (what === 'show') await openShow(page); else await click(page, button);
    if (!side && what === 'more' && width > 430) continue;
    await shown(page, part);
    await at(what);
    if (what === 'search') assert.ok(await page.evaluate(() => { const b = document.querySelector('#find .find-head button')!, r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), `${name}: nothing lies over Search's Close`);
    if (what === 'show') await click(page, '#show-button'); else await escape();
    if (await page.locator(part).isVisible()) await click(page, button);
  }
  await click(page, '#open-house-settings');
  await shown(page, '#house-settings');
  await at('house-settings');
  await escape();
  await click(page, '#help-button');
  await shown(page, '#help');
  await at('help');
  await escape();
  if (side) { await click(page, '#side-handle'); await shown(page, '#panel'); await at('panel'); await click(page, '#side-handle'); }
  else { await page.locator('#tools [data-tool=furniture]').tap(); await shown(page, '#panel-body'); await at('sheet'); await page.locator('#tools [data-tool=select]').tap(); }

  await click(page, '#render-button');
  await page.waitForFunction(() => !!document.querySelector('.rendering .render-canvas canvas'), null, { timeout: 90000 });
  await at('live');
  await click(page, '#walk');
  await shown(page, '.walk-bar');
  await at('walk');
  await context.close();
}

await phone(390, 844, { ...NONE, top: 47, bottom: 34 }, 'light');
await phone(393, 852, { ...NONE, top: 59, bottom: 34 }, 'dark');
await phone(844, 390, { top: 0, bottom: 21, left: 47, right: 47 }, 'light');
for (const language of ['en', 'sv']) {
  await walkFree(390, 844, { ...NONE, top: 47, bottom: 34 }, language);
  await walkFree(375, 667, NONE, language);
}
await keepsHeight();
// without insets, as on a computer and in an ordinary browser: the body has no padding
{
  const { context, page } = await open(390, 844, NONE, 'light');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).padding), '0px');
  await fills(page, NONE, 'no insets');
  await context.close();
}
assert.deepEqual(problems, [], 'under a notch or the home indicator');
assert.deepEqual(errors, []);
console.log(`safe-area: ok, pictures in ${shots}`);
await browser.close();
server.stop(true);
