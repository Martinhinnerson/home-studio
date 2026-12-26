// #426: File > Export drawing set saves the current draft as one PDF, a page per floor, with the chosen extras;
// a page that had to use another scale is named, a failure is said plainly, and the dialog works by keyboard.
// bun test/browser/drawing-export.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const house = (w: number) => `house: Räkne/stuga
floors:
  - id: ground
    name: Ground
    z: 0
    walls:
      - {from: [0, 0], to: [${w}, 0]}
      - {from: [${w}, 0], to: [${w}, 4]}
      - {from: [${w}, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, ${w}, 4]]}
  - id: upper
    name: Upper
    z: 3
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
    rooms: []
`;
const temp = mkdtempSync(join(tmpdir(), 'hs-drawings-'));
for (const [name, w] of [['plain', 6], ['wide', 25], ['huge', 400]] as const) {
  mkdirSync(join(temp, name));
  writeFileSync(join(temp, name, 'house.yaml'), house(w));
}
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map([...['plain', 'wide', 'huge'].map((n) => [n, join(temp, n)] as [string, string]), ['wired', join(import.meta.dir, '../fixtures/electrical')]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });

const open = async (page: Page, name: string) => {
  await page.goto(`${server.url}?example=${name}&view=plan`);
  await page.waitForFunction(() => (window as any).studio?.ed.ready);
};
const openDialog = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#export-drawing-set');
  await page.waitForSelector('.drawing-set-dialog[open]');
};
const exportPdf = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('.drawing-set-dialog [type=submit]')]);
  const bytes = readFileSync((await download.path())!);
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const text = bytes.toString('latin1');
  return { name: download.suggestedFilename(), bytes, text, pages: text.match(/\/Type \/Page\b/g)!.length };
};

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page, 'plain');

  // keyboard: opens with focus inside, Escape closes and focus returns to the File button
  await openDialog(page);
  assert.equal(await page.getByRole('dialog', { name: 'Export drawing set' }).count(), 1);
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.drawing-set-dialog')), true);
  assert.equal(await page.locator('.drawing-set-dialog [name=paper]').inputValue(), 'A3');
  assert.equal(await page.locator('.drawing-set-dialog [name=scale]').inputValue(), '50');
  // no lamps or electrical points and no site in this house: neither extra is offered
  assert.equal(await page.locator('.drawing-set-dialog [name=electrical], .drawing-set-dialog [name=site]').count(), 0);
  await shot(page, 'dialog-desktop');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.drawing-set-dialog', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'file-button');

  // the single drawing's dialog the same (#729): named for a screen reader, Escape closes, focus back on File
  await page.focus('#file-button');
  await page.keyboard.press('Enter');
  await page.focus('#export-drawing');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.drawing-dialog[open]');
  assert.equal(await page.getByRole('dialog', { name: 'Export drawing', exact: true }).count(), 1);
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.drawing-dialog')), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.drawing-dialog', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'file-button');

  // an unsaved edit is in the PDF; the dialog closes when every page is at the chosen scale
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'name'], 'Zebra floor')));
  await openDialog(page);
  let pdf = await exportPdf(page);
  assert.equal(pdf.name, 'Räkne-stuga-drawings.pdf');
  assert.equal(pdf.pages, 2);
  assert.ok(pdf.text.includes('Zebra floor'), 'the unsaved floor name');
  await page.waitForSelector('.drawing-set-dialog', { state: 'detached' });
  if (shots) writeFileSync(join(shots, 'set.pdf'), pdf.bytes);

  // a section cut in the house: sections are offered, on, and add its page
  assert.equal(await page.locator('.drawing-set-dialog').count(), 0);
  await openDialog(page);
  assert.equal(await page.locator('.drawing-set-dialog [name=sections]').count(), 0, 'nothing to show yet');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.drawing-set-dialog', { state: 'detached' });
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['sections'], [{ id: 'a', from: [-1, 2], to: [7, 2] }])));
  await openDialog(page);
  assert.equal(await page.locator('.drawing-set-dialog').getByLabel(/^Sections/).isChecked(), true);
  assert.equal((await exportPdf(page)).pages, 3);
  await page.evaluate(() => (window as any).studio.ed.undo());

  // letters outside the PDF's own font: the page fetches one, and only then (#720)
  const fetched: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('.ttf')) fetched.push(r.url()); });
  await openDialog(page);
  await exportPdf(page);
  assert.deepEqual(fetched, []);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'name'], 'Łódź')));
  await openDialog(page);
  assert.match((await exportPdf(page)).bytes.toString('latin1'), /FontFile2/);
  assert.equal(fetched.length, 2, 'the two weights');
  await page.evaluate(() => (window as any).studio.ed.undo());

  // schedules add pages
  await openDialog(page);
  await page.getByLabel(/^Schedules/).check();
  pdf = await exportPdf(page);
  assert.ok(pdf.pages > 2, `schedule pages (${pdf.pages})`);

  // a house with electrical points: its electrical plans are offered, on, and can be left out; the site plan too when there is a site
  await open(page, 'wired');
  await openDialog(page);
  assert.equal(await page.getByLabel('Electrical plans').isChecked(), true);
  const withElectrical = (await exportPdf(page)).pages;
  await openDialog(page);
  await page.getByLabel('Electrical plans').uncheck();
  const without = (await exportPdf(page)).pages;
  assert.ok(withElectrical > without, `electrical pages (${withElectrical} > ${without})`);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site'], { ground: false })));
  await openDialog(page);
  await page.getByLabel('Site plan').check();
  assert.equal((await exportPdf(page)).pages, without + 1);

  // phone width, and a floor that does not fit the chosen scale
  await page.setViewportSize({ width: 390, height: 740 });
  await open(page, 'wide');
  await openDialog(page);
  await page.locator('.drawing-set-dialog [name=paper]').selectOption('A4');
  await page.getByLabel(/^Schedules/).uncheck();   // the choice is remembered from above
  pdf = await exportPdf(page);
  assert.equal(pdf.pages, 2);
  const note = (await page.locator('.drawing-set-dialog [role=status]').textContent())!;
  assert.match(note, /Ground: too large for A4 at 1:50, so it is drawn at 1:\d+\./);
  assert.ok(!note.includes('Upper:'), 'only the page that fell back');
  await shot(page, 'dialog-phone-fallback');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.waitForSelector('.drawing-set-dialog', { state: 'detached' });

  // a house no scale can hold: said plainly, nothing downloaded
  await open(page, 'huge');
  await openDialog(page);
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.click('.drawing-set-dialog [type=submit]');
  await page.waitForFunction(() => document.querySelector('.drawing-set-dialog [role=alert]')?.textContent);
  assert.match((await page.locator('.drawing-set-dialog [role=alert]').textContent())!, /too large for A4 at every scale/);
  await shot(page, 'dialog-phone-failure');
  await page.waitForTimeout(300);
  assert.equal(downloads, 0);

  assert.deepEqual(errors, []);
  console.log('drawing-export: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
