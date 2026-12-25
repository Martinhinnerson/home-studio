// #329: File > House handbook makes a contractor copy and an own copy from the house as it is now; the contractor copy
// carries no private marker, the PDF has the pictures without their position, the cost schedule only when asked, a note
// marked private in the inspector stays out, and the handbook is in the editor's language. bun test/browser/handbook.ts (installed Chrome or CHROME_PATH). KEEP_PNG: screenshots.
import { strict as assert } from 'node:assert';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { chromium, serveEditor, type Page } from './guard.ts';
import { encodeJpeg } from '../../src/io/jpeg-encode.ts';

const temp = mkdtempSync(join(tmpdir(), 'hs-handbook-ui-')), project = join(temp, 'Fiction.hstudio');
// never the owner's Home Assistant: a device with an entity is selected below
delete process.env.HA_URL;
delete process.env.HA_TOKEN;
process.env.HOME_STUDIO_CONFIG = join(temp, 'config');
cpSync(join(import.meta.dir, '../fixtures/handbook/Fiction.hstudio'), project, { recursive: true });
appendFileSync(join(project, 'private/records.yaml'), '\n  router:\n    model: Nimbus 5\n    serial: PRIVATE-MARKER-4242\n');
/** A made-up photo as a phone writes one: wider than 1600 px, to be turned upright, with a position (a marker). */
function phonePhoto(): Uint8Array {
  const W = 2400, H = 1200, px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set([x < W / 2 ? 200 : 60, y < H / 2 ? 170 : 90, 110, 255], (y * W + x) * 4);
  const plain = encodeJpeg(px, W, H), te = new TextEncoder();
  const body = [...te.encode('Exif\0\0'), 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, ...te.encode('GPSMARK 59.1N')];
  return new Uint8Array([...plain.subarray(0, 2), 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body, ...plain.subarray(2)]);
}
writeFileSync(join(project, 'assets/photos/boiler.png'), phonePhoto());      // a JPEG whatever it is called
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
  assert.equal(await page.locator('.handbook-dialog [name=section]:checked').count(), 9);
  assert.equal(await page.locator('.handbook-dialog [name=section][value=costs]').isVisible(), false);      // its own box instead
  assert.equal(await page.locator('.handbook-dialog [name=include-costs]').isChecked(), false);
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
  assert.doesNotMatch(pdf.text, /PRIVATE-MARKER|SN-SECRET|Imaginary Lane|GPSMARK|Spare key|Costs per room/);
  // the picture: turned upright by the page, 1600 px on its longer side
  assert.match(pdf.text, /\/Subtype \/Image \/Width 800 \/Height 1600/);
  if (shots) writeFileSync(join(shots, 'sample-contractor.pdf'), Buffer.from(pdf.text, 'latin1'));
  await closed(page);

  // a contractor gets the cost schedule only by its box, and the list of what is left out says so
  await openDialog(page);
  await page.check('.handbook-dialog [name=include-costs]');
  assert.doesNotMatch((await page.locator('.handbook-dialog .left-out').textContent())!, /cost schedule/);
  const priced = await make(page);
  assert.match(priced.text, /Costs per room/);
  assert.doesNotMatch(priced.text, /PRIVATE-MARKER|SN-SECRET|Spare key/);
  await closed(page);

  // the web pages, by keyboard
  await openDialog(page);
  await page.selectOption('.handbook-dialog [name=format]', 'html');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.handbook-dialog [type=submit]').press('Enter')]);
  const web = textOf(readFileSync((await download.path())!));
  assert.equal(download.suggestedFilename(), 'Fiction Cottage-handbook-contractor.zip');
  assert.match(web, /index\.html[\s\S]*Nimbus 5/);
  assert.match(web, /assets\/manuals\/boiler\.pdf/);
  assert.match(web, /assets\/photos\/01-boiler\.png/);
  assert.doesNotMatch(web, /GPSMARK/);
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

  // the note is marked private where it is written: it leaves the owner's copy unless private details are asked for
  await page.evaluate(() => { const ed = (window as any).studio.ed; ed.edit((d: any) => d.set(['floors', 0, 'devices', 0, 'info'], { notes: 'NOTE-MARKER bleed it' })); ed.select(ed.selectionFrom({ uid: 'boiler' })); });
  if (!await page.locator('.element-info .note-private input').isVisible()) await page.click('.element-info summary');
  await page.check('.element-info .note-private input');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].devices[0].info.private === true);
  await page.locator('.element-info').scrollIntoViewIfNeeded();
  await shot(page, 'note-private-1440');
  for (const [secret, want] of [[false, false], [true, true]] as const) {
    await openDialog(page);
    await page.check('.handbook-dialog [value=owner]');
    await page.locator('.handbook-dialog [name=include-private]').setChecked(secret);
    for (const box of await page.locator('.handbook-dialog [name=section]').all()) await box.check();
    await page.selectOption('.handbook-dialog [name=format]', 'pdf');
    const got = await make(page);
    assert.equal(got.text.includes('NOTE-MARKER'), want, `private note, asked ${secret}`);
    if (secret && shots) writeFileSync(join(shots, 'sample-owner.pdf'), Buffer.from(got.text, 'latin1'));
    await page.keyboard.press('Escape');
    await closed(page);
  }

  // 390 px, dark, Swedish
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, colorScheme: 'dark' });
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.addInitScript(() => { localStorage.setItem('home-studio:language', 'sv'); localStorage.setItem('home-studio:theme', 'dark'); });
  await phone.goto(`${server.url}?example=fiction&view=plan`);
  await phone.waitForFunction(() => (window as any).studio?.ed.ready);
  await openDialog(phone);
  assert.equal(await phone.getByRole('dialog', { name: 'Husets pärm' }).count(), 1);
  assert.match((await phone.locator('.handbook-dialog').textContent())!, /ritningarna är på engelska.*Till en hantverkare.*kostnadssammanställningen.*utelämnar.*kostnadssammanställningen/);
  await fits(phone);
  await shot(phone, 'dialog-390-sv-dark');
  await phone.locator('.handbook-dialog [type=submit]').scrollIntoViewIfNeeded();
  await shot(phone, 'dialog-390-sv-dark-bottom');
  const svPdf = await make(phone);
  assert.match(svPdf.text, /Rum och ytskikt/);
  assert.doesNotMatch(svPdf.text, /Rooms and finishes/);
  if (shots) writeFileSync(join(shots, 'sample-sv.pdf'), Buffer.from(svPdf.text, 'latin1'));
  await openDialog(phone);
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
