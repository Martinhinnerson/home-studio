// #207: the shared property controls and the themes: inline errors that commit nothing, a searchable material
// menu from the keyboard, the focus kept across panel re-renders, the option bar's number field, and the
// Settings theme choice (kept across a reload, following the system otherwise).
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=floor');
  const ready = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  await ready();
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const yaml = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const focused = () => page.evaluate(() => document.activeElement?.id ?? '');
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.load(ed.doc.toString().replace('site: {ground: false}', '# keep me\nsite: {ground: false}'), ed.source); });
  await ready();
  await page.click('#panel-tabs [data-tab=house]');

  // an unreadable value shows beside the field and changes nothing
  const before = await yaml();
  const grade = page.locator('#hs-site-grade');
  await grade.fill('high');
  await grade.blur();
  assert.equal(await grade.getAttribute('aria-invalid'), 'true');
  const message = page.locator(`#${await grade.getAttribute('aria-describedby')}`);
  assert.equal(await message.getAttribute('role'), 'alert');
  assert.match((await message.textContent())!, /has no digits/);
  assert.equal(await yaml(), before);
  // Escape puts the file's value back
  await grade.focus();
  await grade.fill('x');
  await page.keyboard.press('Escape');
  await grade.fill('');
  assert.equal(await grade.getAttribute('aria-invalid'), null);
  // a value the command refuses shows its reason the same way
  const lat = page.locator('#hs-site-latitude');
  await lat.fill('120');
  await lat.blur();
  assert.equal(await lat.getAttribute('aria-invalid'), 'true');
  assert.match((await page.locator(`#${await lat.getAttribute('aria-describedby')}`).textContent())!, /±90/);
  assert.equal(await yaml(), before);

  // Tab commits, the panel rebuilds, and the focus is on the next field
  await grade.fill('-80 cm');
  await page.keyboard.press('Tab');
  await ready();
  assert.equal((await raw()).site.grade, -0.8);
  await page.waitForFunction(() => document.activeElement?.id === 'hs-site-plot-x0');
  assert.match(await yaml(), /# keep me/, 'comments stay');
  // a re-render from elsewhere keeps the focus too
  await page.locator('#hs-site-longitude').focus();
  await page.evaluate(() => (window as any).studio.ed.undo());
  await ready();
  assert.equal(await focused(), 'hs-site-longitude');
  assert.equal((await raw()).site.grade, undefined);

  // the material menu: type to filter, arrows, Enter, Escape
  await page.click('[data-add-layer]');
  await ready();
  const mat = page.locator('#bu-0-material');
  assert.equal(await mat.getAttribute('role'), 'combobox');
  await mat.focus();
  assert.equal(await mat.getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('ArrowDown');
  assert.equal(await mat.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Escape');
  assert.equal(await mat.getAttribute('aria-expanded'), 'false');
  assert.equal(await focused(), 'bu-0-material', 'Escape closes the list only');
  await mat.fill('oak');
  const options = page.locator('#bu-0-material-list [role=option]');
  const names = await options.allTextContents();
  assert(names.length > 0 && names.every(n => n.includes('oak')), names.join());
  await page.keyboard.press('ArrowDown');
  const id = await mat.getAttribute('aria-activedescendant');
  const chosen = await page.locator(`#${id}`).getAttribute('data-value');
  if (shots) await page.screenshot({ path: join(shots, 'menu-light.png') });
  await page.keyboard.press('Enter');
  await ready();
  assert.equal((await raw()).floors[0].buildup[0].material, chosen);
  assert.equal(await focused(), 'bu-0-material', 'the menu keeps the focus after picking');
  await mat.fill('unobtainium');
  await mat.blur();
  assert.equal(await mat.getAttribute('aria-invalid'), 'true');
  assert.equal((await raw()).floors[0].buildup[0].material, chosen);

  // the option bar: a too small width is named and not handed to the tool
  await page.click('#tools [data-tool=walls]');
  const width = page.locator('#wall-t');
  await width.fill('0.25');
  await width.fill('0.001');
  await width.blur();
  assert.equal(await width.getAttribute('aria-invalid'), 'true');
  assert.match((await page.locator('#wall-t-l [role=alert]').textContent())!, /At least 0\.02 m/);
  await width.fill('0.2');
  assert.equal(await width.getAttribute('aria-invalid'), null);
  if (shots) await page.screenshot({ path: join(shots, 'optionbar-light.png') });
  await page.click('#tools [data-tool=select]');

  // the theme: follows the system, or the choice, kept across a reload
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const panelColour = () => page.evaluate(() => getComputedStyle(document.querySelector('#panel')!).backgroundColor);
  assert.equal(await theme(), 'light');
  const light = await panelColour();
  if (shots) await page.screenshot({ path: join(shots, 'theme-light.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.notEqual(await panelColour(), light);
  await page.click('#settings-button');
  await page.selectOption('#theme-choice', 'light');
  assert.equal(await theme(), 'light');
  assert.equal(await panelColour(), light);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.selectOption('#theme-choice', 'dark');
  assert.equal(await theme(), 'dark');
  if (shots) await page.screenshot({ path: join(shots, 'settings-dark.png') });
  await page.reload();
  await ready();
  assert.equal(await theme(), 'dark');
  assert.equal(await page.inputValue('#theme-choice'), 'dark');
  await page.click('#panel-tabs [data-tab=house]');
  if (shots) await page.screenshot({ path: join(shots, 'theme-dark.png') });
  await page.click('#tools [data-tool=walls]');
  if (shots) await page.screenshot({ path: join(shots, 'optionbar-dark.png') });
  await page.click('#tools [data-tool=furniture]');
  if (shots) await page.screenshot({ path: join(shots, 'furniture-dark.png') });
  assert.deepEqual(errors, []);
  console.log('controls: ok');
} finally {
  await browser.close();
  server.stop(true);
}
