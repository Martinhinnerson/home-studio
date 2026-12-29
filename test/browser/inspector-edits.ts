import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium } from './guard.ts';
import { serveEditor } from './guard.ts';
import { unfold } from './sections.ts';

const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url + '?example=workshop&view=plan');
  const ready = () => page.waitForFunction(() => (window as any).studio.ed.ready);
  await ready();
  await page.evaluate(() => {
    const w = window as any, { ed } = w.studio;
    ed.load(ed.doc.toString().replace('id: main', 'id: main\n    name: Ground floor\n    height: 2.5'), ed.source);
    w.writes = [];
    w.showSaveFilePicker = async () => ({
      name: 'stub.yaml', isSameEntry: async () => false,
      createWritable: async () => ({ write: async (s: string) => w.writes.push(s), close: async () => {} }),
    });
  });
  await ready();
  const panel = page.locator('#properties');
  // the floor's height is the first field of This floor (#346, #868)
  const field = (name: string) => (name === 'height' ? panel.locator('#prop-floors-0-height') : panel.getByLabel(name, { exact: true }));
  const state = () => page.evaluate(() => {
    const { ed } = (window as any).studio;
    return { text: ed.doc.toString(), dirty: ed.dirty, writes: (window as any).writes, undo: ed.history.canUndo };
  });
  await unfold(page, '#properties [data-house-more=floor]');   // the floor's own fields are folded (#572)
  const initial = await state();
  for (const key of ['id', 'name', 'Level', 'height']) {
    await (key === 'height' ? panel.locator('.this-floor > .f label[for="prop-floors-0-height"]') : panel.getByText(key, { exact: true }).first()).click();
    assert(await field(key).evaluate(el => el === document.activeElement), key);
  }
  await field('name').fill('Cancelled');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  assert.deepEqual(await state(), initial);
  // an unusable number is named beside the field and changes nothing; Escape puts the file's value back
  const message = async (input: ReturnType<typeof field>) => page.locator(`#${await input.getAttribute('aria-describedby')}`).textContent();
  await field('height').fill('tall');   // (emptying it takes the floor's own height away: the house's applies, #346)
  await page.keyboard.press('Tab');
  assert.equal(await field('height').getAttribute('aria-invalid'), 'true');
  assert.equal(await message(field('height')), '"tall" has no digits');
  assert.deepEqual(await state(), initial);
  await field('height').focus();
  await page.keyboard.press('Escape');
  assert.equal(await field('height').inputValue(), '2.50');
  assert.equal(await field('height').getAttribute('aria-invalid'), null);
  for (const value of ['tall', '-1']) {
    await field('height').fill(value);
    await page.keyboard.press('Control+s');
    assert.deepEqual(await state(), initial);
  }
  await field('height').fill('3');
  await page.keyboard.press('Enter');
  assert.equal(await field('height').inputValue(), '3.00');
  await page.click('#undo');
  assert.deepEqual(await state(), initial);
  await field('name').fill('Renamed');
  await page.keyboard.press('Enter');
  assert.match((await state()).text, /name: Renamed/);
  await page.click('#undo');
  assert.deepEqual(await state(), initial);
  for (const [i, shortcut] of ['Control+s', 'Meta+Shift+s'].entries()) {
    await field('name').fill('SavedName' + i);
    await page.keyboard.press(shortcut);
    await page.waitForFunction(n => (window as any).writes.length === n, i + 1);
    const saved = await state();
    assert.equal(saved.dirty, false);
    assert.equal(saved.writes[i], saved.text);
    assert(saved.text.includes('name: SavedName' + i));
    await page.click('#undo');
    assert.equal((await state()).text, initial.text);
  }
  await panel.locator('.element-info summary').click();
  const notes = field('Element notes');
  await notes.fill('First');
  await notes.press('Enter');
  await notes.pressSequentially('Second');
  assert.equal(await notes.inputValue(), 'First\nSecond');
  await notes.blur();
  await ready();
  await page.evaluate(() => {
    const { ed } = (window as any).studio;
    ed.select(ed.selectionFrom({ uid: 'cabinet' }));
  });
  assert.equal(await field('At x').inputValue(), '3.00');
  assert.equal(await field('At y').inputValue(), '2.00');
  const beforeInvalid = await state();
  await panel.locator('#elevation-height').fill('-1');
  await page.keyboard.press('Meta+Shift+s');
  assert.deepEqual(await state(), beforeInvalid);
  assert.match((await message(panel.locator('#elevation-height')))!, /At least 0\.001 m/);

  // Properties numbers: units, one undo step, the focus on the next field after the panel is rebuilt
  await field('At x').fill('250 cm');
  await page.keyboard.press('Tab');
  await ready();
  assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.floors[0].furniture[0].at), [2.5, 2]);
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'At y');
  assert.match((await state()).text, /# preserve/);
  await page.click('#undo');
  await ready();
  assert.equal((await state()).text, beforeInvalid.text, 'one edit, one undo step');
  await field('At x').fill('wide');
  await page.keyboard.press('Tab');
  assert.equal(await field('At x').inputValue(), 'wide', 'kept to be corrected');
  assert.match((await message(field('At x')))!, /has no digits/);
  assert.equal((await state()).text, beforeInvalid.text);
  await field('At x').focus();
  await page.keyboard.press('Escape');
  assert.equal(await field('At x').inputValue(), '3.00');
  // a wall's thickness: cm in, empty takes the default again
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ src: 'main.walls[0]' })); });
  const wall = () => page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[0]);
  await field('Thickness').fill('35 cm');
  await page.keyboard.press('Tab');
  await ready();
  assert.equal((await wall()).thickness, 0.35);
  await field('Thickness').fill('');
  await page.keyboard.press('Tab');
  await ready();
  assert.equal((await wall()).thickness, undefined);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'cabinet' })); });
  await panel.locator('details.adv > summary').click();
  assert.equal(await field('at 1').inputValue(), '3');
  assert.equal(await field('at 2').inputValue(), '2');
  assert.deepEqual(errors, []);
  console.log('Inspector save, invalid numbers, labels, keyboard edits and multiline notes passed');
} finally { await browser.close(); server.stop(true); }
