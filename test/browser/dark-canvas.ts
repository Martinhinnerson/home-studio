// #582: the dark drawing area. Off by default and without effect in the light theme; with the dark theme the
// plan, the Site level, 3D and side by side are dark at once, remembered across a reload, and light again when
// switched off. Exported drawings are the same bytes either way. Screenshots: SHOT_DIR.
import { strict as assert } from 'node:assert';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { chromium, serveEditor, deadline, stepTimeout } from './guard.ts';
import { pressInShow } from './show-open.ts';
import { DARK_PAPER, DARK_ROOM } from '../../src/app/canvas-colours.ts';

deadline(240000);
stepTimeout(60000);
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['hill', join(import.meta.dir, '../../examples/hillside-house')]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const PAPER = 'rgb(241, 239, 233)';

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', reducedMotion: 'reduce', acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await page.goto(server.url + '?example=hill&view=plan');
  await ready();
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .plan-walls'));

  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
  const css = (selector: string, property: string) => page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s!)!).getPropertyValue(p!), [selector, property]);
  const marked = () => page.evaluate(() => ({ canvas: document.documentElement.dataset.canvas ?? null, style: !!document.getElementById('canvas-dark') }));
  /** Mean brightness (0-255) of a 3D canvas's top left corner: the sky, with the surroundings off. */
  const sky = (selector = '#viewport > canvas') => page.evaluate((s) => {
    const c = document.querySelector<HTMLCanvasElement>(s)!, out = document.createElement('canvas');
    out.width = out.height = 8;
    const g = out.getContext('2d')!;
    g.drawImage(c, 0, 0, 8, 8, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i]! + d[i + 1]! + d[i + 2]!;
    return sum / (d.length / 4) / 3;
  }, selector);
  const until = async (what: () => Promise<boolean>, message: string) => {
    for (let i = 0; i < 100; i++) { if (await what()) return; await page.waitForTimeout(100); }
    assert.fail(message);
  };
  const settings = async (f: () => Promise<unknown>) => {
    await page.click('#settings-button');
    await f();
    await page.keyboard.press('Escape');
  };

  /** The drawing downloaded from the dialog, floor plan and site plan, as SVG, PNG and PDF. */
  const exports = async () => {
    const out: Buffer[] = [];
    for (const plan of ['ground', 'site']) for (const format of ['SVG', 'PNG', 'PDF']) {
      await page.click('#file-button');
      await page.click('#export-drawing');
      const dialog = page.locator('.drawing-dialog[open]');
      await dialog.locator('[name=plan]').selectOption(plan === 'site' ? 'site' : { index: 0 });
      await dialog.locator('[name=scale], [name=ratio]').first().selectOption('');
      await dialog.locator('[name=format]').selectOption(format);
      const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('[type=submit]').click()]);
      out.push(readFileSync((await download.path())!));
      await page.waitForSelector('.drawing-dialog', { state: 'detached' });
    }
    return out;
  };

  // off by default, and nothing changes: light theme, then dark theme
  assert.equal(await page.isChecked('#dark-canvas'), false);
  assert.equal(await css('#plan-paper', 'background-color'), PAPER);
  const wallLight = await css('#plan-paper .plan-walls', 'fill');
  await settings(() => page.check('#dark-canvas'));
  assert.deepEqual(await marked(), { canvas: null, style: false }, 'no effect in the light theme');
  assert.equal(await css('#plan-paper', 'background-color'), PAPER);
  await settings(() => page.uncheck('#dark-canvas'));
  await settings(() => page.selectOption('#theme-choice', 'dark'));
  assert.deepEqual(await marked(), { canvas: null, style: false }, 'off: the dark theme alone leaves the drawing light');
  assert.equal(await css('#plan-paper', 'background-color'), PAPER);
  const before = await exports();
  await shot('1440-off-plan');

  // on: at once
  await settings(() => page.check('#dark-canvas'));
  assert.deepEqual(await marked(), { canvas: 'dark', style: true });
  assert.equal(await css('#plan-paper', 'background-color'), rgb(DARK_PAPER));
  assert.equal(await css('#plan-paper [data-room-index]', 'fill'), rgb(DARK_ROOM));
  assert.notEqual(await css('#plan-paper .plan-walls', 'fill'), wallLight);
  await shot('1440-plan');

  // exports: the same bytes with the option on
  const after = await exports();
  assert.equal(before.length, 6);
  before.forEach((b, i) => {
    if (b.equals(after[i]!)) return;
    // seen once, in the PNG only, on a busy machine (#915): kept outside the checked copy, to see what differs
    const kept = join(tmpdir(), 'home-studio-dark-canvas-differ'); mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, `${i}-before`), b); writeFileSync(join(kept, `${i}-after`), after[i]!);
    assert.fail(`export ${i} differs with the dark drawing area: both are in ${kept}`);
  });

  // the Site level, with terrain
  await page.click('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site && !!document.querySelector('#plan-paper [data-feature]'));
  await page.click('#frame');
  await shot('1440-site');
  assert.equal(await css('#plan-paper text', 'stroke'), rgb(DARK_PAPER), 'the labels have a dark halo');

  // the roof level
  if (await page.locator('#floors [data-roof]').count()) {
    await page.click('#floors [data-roof]');
    await page.waitForFunction(() => (window as any).studio.vp.roof);
    await shot('1440-roof');
  }

  // 3D: a dark sky; the materials are the model's own
  await page.click('#floors button:not([data-site]):not([data-roof])');
  await page.click('#views [data-view=floor]');
  await shot('1440-3d');
  await pressInShow(page, '#site');                                 // the surroundings off: the sky round the house
  await until(async () => await sky() < 80, 'the 3D view has a dark background');
  await shot('1440-3d-alone');

  // side by side: both panes
  await page.click('#views [data-view=plan]');
  await page.click('#split-view');
  await page.waitForSelector('#split-3d canvas');
  await until(async () => await sky('#split-3d canvas') < 80, 'the 3D pane of side by side is dark');
  assert.equal(await css('#plan-paper', 'background-color'), rgb(DARK_PAPER));
  await shot('1440-split');
  await page.click('#views [data-view=plan]');

  // remembered across a reload
  await page.reload();
  await ready();
  assert.equal(await page.isChecked('#dark-canvas'), true);
  assert.deepEqual(await marked(), { canvas: 'dark', style: true });

  // following a dark or light system
  await settings(() => page.selectOption('#theme-choice', 'system'));
  assert.deepEqual(await marked(), { canvas: null, style: false }, 'the system is light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await until(async () => (await marked()).canvas === 'dark', 'follows the dark system');

  // phone width
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(server.url + '?example=hill&view=plan');
  await ready();
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .plan-walls'));
  await page.click('#frame');
  await shot('390-plan');
  await page.click('#floor-current');
  await page.click('#floors [data-site]');
  await page.waitForFunction(() => (window as any).studio.vp.site);
  await page.click('#frame');
  await shot('390-site');
  await page.goto(server.url + '?example=hill&view=floor');
  await ready();
  await page.waitForTimeout(500);
  await shot('390-3d');
  await pressInShow(page, '#site');
  await until(async () => await sky() < 80, 'the phone 3D view is dark');
  await shot('390-3d-alone');

  // switched off: the light colours are back, everywhere
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(server.url + '?example=hill&view=plan');
  await ready();
  await page.evaluate(() => { const b = document.querySelector<HTMLInputElement>('#dark-canvas')!; b.click(); });
  assert.deepEqual(await marked(), { canvas: null, style: false });
  await page.waitForFunction(() => !!document.querySelector('#plan-paper .plan-walls'));
  assert.equal(await css('#plan-paper', 'background-color'), PAPER);
  assert.equal(await css('#plan-paper .plan-walls', 'fill'), wallLight);
  await page.click('#views [data-view=floor]');
  await pressInShow(page, '#site');
  await until(async () => await sky() > 150, 'the 3D sky is light again');
  assert.deepEqual(errors, []);
  console.log('dark-canvas: ok');
} finally {
  await browser.close();
  server.stop(true);
}
