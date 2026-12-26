// #139: a house that names a material it does not define still opens: the item is drawn with a fallback colour,
// the Properties panel marks it, the console says why and a message shows. Ops refuse to add such an id.
import { strict as assert } from 'node:assert';
import { join } from 'node:path';
import { chromium, serveEditor } from './guard.ts';

const shots = process.env.SHOT_DIR;
const server = serveEditor(() => new Map([['badmat', join(import.meta.dir, '../fixtures/badmat')]]));
const errors: string[] = [], warnings: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'warning') warnings.push(m.text()); });
  await page.goto(server.url + '?example=badmat&view=floor');
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name) }); };

  // it opened, and says why the cabinet looks wrong
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error), null, 'the file opens');
  assert.match(await page.locator('#toast').innerText(), /unknown material.*no_such_paint/);
  assert(warnings.some(w => /floors\[0\]\.furniture\[0\]\.material.*no_such_paint/.test(w)), 'the console logs the reason');
  await shot('01-opened-with-message.png');

  // select the item: the panel marks it; the other item is clean
  const mark = (index: number) => page.evaluate((i) => {
    (window as any).studio.ed.select({ kind: 'item', uid: i ? 'shelf' : 'cabinet', path: ['floors', 0, 'furniture', i], label: 'item' });
    return document.querySelectorAll('[data-bad-material]').length;
  }, index);
  assert.equal(await mark(0), 1, 'the bad item is marked in the panel');
  assert.match(await page.locator('[data-bad-material]').innerText(), /unknown material 'no_such_paint'/);
  await shot('02-item-marked.png');
  assert.equal(await mark(1), 0, 'a good item is not marked');

  // any other build failure on opening also shows its reason (not only the console)
  await page.evaluate(() => {
    const ed = (window as any).studio.ed;
    ed.load(ed.doc.toString().replace('type: box, name: Shelf', 'type: no_such_type, name: Shelf'), null);
  });
  await page.waitForFunction(() => (window as any).studio.ed.error);
  const told = page.locator('dialog[data-file-problem]');
  await told.waitFor();
  assert.match(await told.innerText(), /The house could not be built[\s\S]*mistake[\s\S]*Correct it/);
  assert.match(await told.locator('p.detail').innerText(), /no_such_type/);
  // the line that stays by the tool says it in the editor's words too, the parser's own in its tooltip
  assert.match(await page.locator('#hint').innerText(), /has a mistake in it/);
  assert.match((await page.locator('#hint').getAttribute('title'))!, /no_such_type/);
  await shot('03-other-failure-message.png');
  assert.deepEqual(errors, []);
  console.log('Bad material passed');
} finally { await browser.close(); server.stop(true); }
