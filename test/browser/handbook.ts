// #329: File > House handbook makes a contractor copy and an own copy from the house as it is now; the contractor copy
// carries no private marker. bun test/browser/handbook.ts (installed Chrome or CHROME_PATH). KEEP_PNG: screenshots.
import { strict as assert } from 'node:assert';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { chromium, serveEditor, type Page } from './guard.ts';

const temp = mkdtempSync(join(tmpdir(), 'hs-handbook-ui-')), project = join(temp, 'Fiction.hstudio');
cpSync(join(import.meta.dir, '../fixtures/handbook/Fiction.hstudio'), project, { recursive: true });
appendFileSync(join(project, 'private/records.yaml'), '\n  router:\n    model: Nimbus 5\n    serial: PRIVATE-MARKER-4242\n');
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map([['fiction', project]]), 0, true, join(temp, 'tasks'));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

/** The text of every entry of a zip, or a PDF's bytes as they are. */
function textOf(b: Buffer): string {
  if (b.subarray(0, 5).toString() === '%PDF-') return b.toString('latin1');
  let out = '', p = b.readUInt32LE(b.length - 6);
  for (let i = b.readUInt16LE(b.length - 12); i > 0; i--) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), n = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const start = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), data = b.subarray(start, start + size);
    out += `${b.subarray(p + 46, p + 46 + n)}\n${(method ? inflateRawSync(data) : data).toString('utf8')}\n`;
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
const openDialog = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#menu-handbook');
  await page.waitForSelector('.handbook-dialog[open]');
};
const make = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.handbook-dialog [type=submit]')]);
  return { name: download.suggestedFilename(), text: textOf(readFileSync((await download.path())!)) };
};
const fits = async (page: Page) => {
  const box = (await page.locator('.handbook-dialog').boundingBox())!, width = page.viewportSize()!.width;
  assert(box.x >= 0 && box.x + box.width <= width, `dialog ${JSON.stringify(box)} in ${width}`);
  assert.equal(await page.locator('.handbook-dialog').evaluate((e) => e.scrollWidth <= e.clientWidth), true);
};
const closed = (page: Page) => page.waitForSelector('.handbook-dialog', { state: 'detached' });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}?example=fiction&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);

  // opens on the contractor copy, says what it leaves out; Escape returns to the File button
  await openDialog(page);
  assert.equal(await page.getByRole('dialog', { name: 'House handbook' }).count(), 1);
  assert.equal(await page.locator('.handbook-dialog [value=contractor]:checked:focus').count(), 1);
  assert.match((await page.locator('.handbook-dialog .left-out').textContent())!, /address and map position.*serial numbers/);
  assert.equal(await page.locator('.handbook-dialog [name=include-private]').isVisible(), false);
  assert.equal(await page.locator('.handbook-dialog [name=section]:checked').count(), 8);
  assert.equal(await page.locator('.handbook-dialog [name=format]').inputValue(), 'pdf');
  await shot(page, 'dialog-1440');
  await page.keyboard.press('Escape');
  await closed(page);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'file-button');

  // an unsaved edit is in it
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'name'], 'Zebra lounge')));
  await openDialog(page);
  const pdf = await make(page);
  assert.equal(pdf.name, 'Fiction Cottage-handbook-contractor.pdf');
  assert.match(pdf.text, /Zebra lounge/);
  assert.doesNotMatch(pdf.text, /PRIVATE-MARKER|SN-SECRET|Imaginary Lane/);
  await closed(page);

  // the web pages, by keyboard
  await openDialog(page);
  await page.selectOption('.handbook-dialog [name=format]', 'html');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.handbook-dialog [type=submit]').press('Enter')]);
  const web = textOf(readFileSync((await download.path())!));
  assert.equal(download.suggestedFilename(), 'Fiction Cottage-handbook-contractor.zip');
  assert.match(web, /index\.html[\s\S]*Nimbus 5/);
  assert.match(web, /assets\/manuals\/boiler\.pdf/);
  assert.doesNotMatch(web, /PRIVATE-MARKER|SN-SECRET|Imaginary Lane|light\.living_ceiling/);
  await closed(page);

  // for yourself, with the private details: they are in it, private files are not, and the dialog says so
  await openDialog(page);
  await page.check('.handbook-dialog [value=owner]');
  assert.equal(await page.locator('.handbook-dialog .left-out').isVisible(), false);
  await page.check('.handbook-dialog [name=include-private]');
  const own = await make(page);
  assert.equal(own.name, 'Fiction Cottage-handbook-own.zip');
  assert.match(own.text, /PRIVATE-MARKER-4242/);
  assert.match(own.text, /Imaginary Lane/);
  await page.waitForSelector('.handbook-dialog [role=status] li');
  assert.match((await page.locator('.handbook-dialog [role=status]').textContent())!, /does not read private files/);
  await shot(page, 'owner-done-1440');

  // no section chosen
  for (const box of await page.locator('.handbook-dialog [name=section]').all()) await box.uncheck();
  await page.click('.handbook-dialog [type=submit]');
  assert.equal(await page.locator('.handbook-dialog [role=alert]').textContent(), 'Choose at least one section.');
  await page.keyboard.press('Escape');
  await closed(page);

  // 390 px, dark, Swedish
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, colorScheme: 'dark' });
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.addInitScript(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); });
  await phone.goto(`${server.url}?example=fiction&view=plan`);
  await phone.waitForFunction(() => (window as any).studio?.ed.ready);
  await openDialog(phone);
  assert.equal(await phone.getByRole('dialog', { name: 'Husets pärm' }).count(), 1);
  assert.match((await phone.locator('.handbook-dialog').textContent())!, /Till en hantverkare.*utelämnar.*skrivs på engelska|skrivs på engelska.*Till en hantverkare.*utelämnar/);
  await fits(phone);
  await shot(phone, 'dialog-390-sv-dark');
  await phone.locator('.handbook-dialog [type=submit]').scrollIntoViewIfNeeded();
  await shot(phone, 'dialog-390-sv-dark-bottom');
  await phone.setViewportSize({ width: 390, height: 1300 });
  await phone.check('.handbook-dialog [value=owner]');
  await shot(phone, 'dialog-390-sv-dark-owner');

  assert.deepEqual(errors, []);
  console.log('handbook: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
