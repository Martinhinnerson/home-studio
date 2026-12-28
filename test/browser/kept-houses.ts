// #714 and #715: a phone-sized browser that cannot write files. Start from a plan picture, draw the first room, Save
// (kept in the browser, nothing downloaded), reload, open it from the start page with the picture, save again into the
// same house, download a copy, two tabs, drafts, remove; storage blocked; full storage. SHOTS=<dir> keeps screenshots
// in English and Swedish at 390 and 1440 px.
// bun test/browser/kept-houses.ts (installed Chrome or CHROME_PATH).
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { unpackArchive } from '../../src/io/archive.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(300000);
/** A white 400 × 300 "scan" with a black rectangle. */
function picture(): Buffer {
  const W = 400, H = 300, raw = Buffer.alloc((W * 3 + 1) * H, 255);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) if (x > 40 && x < 360 && y > 40 && y < 260 && (x < 46 || x > 354 || y < 46 || y > 254)) raw.fill(30, y * (W * 3 + 1) + 1 + x * 3, y * (W * 3 + 1) + 4 + x * 3);
  }
  const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const tmp = mkdtempSync(join(tmpdir(), 'hs-kept-'));
const scan = join(tmp, 'My plan.png');
writeFileSync(scan, picture());
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map([['workshop', join(import.meta.dir, '../fixtures/editor')]]));
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });

/** Safari, Firefox and phones: no file system pickers. */
const noPickers = () => { for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k]; };
async function phone(o: { width?: number; locale?: string; init?: () => void } = {}) {
  const context = await browser.newContext({ viewport: { width: o.width ?? 390, height: o.width && o.width > 800 ? 900 : 844 }, ...(o.locale ? { locale: o.locale } : {}) });
  await context.addInitScript(noPickers);
  if (o.init) await context.addInitScript(o.init);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  return { context, page, downloads };
}
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const studio = <T>(page: Page, get: string) => page.evaluate((get) => new Function('s', `return ${get}`)((window as any).studio), get) as Promise<T>;
const dirty = (page: Page) => studio<boolean>(page, 's.ed.dirty');
const clean = (page: Page) => page.waitForFunction(() => { const ed = (window as any).studio.ed; return !!ed.doc && !ed.dirty && !ed.saving; });
const imageShown = (page: Page) => page.waitForFunction(() => !!document.querySelector('#plan-paper .underlay-image'));
const keptNames = (page: Page) => page.locator('#start-kept [data-kept] .menu-label').allTextContents();
const save = async (page: Page) => { await page.click('#save'); await clean(page); };
/** Save is off the phone's toolbar on some widths: the File menu always has it. */
const menu = async (page: Page, id: string) => { await page.click('#file-button'); await page.click(id); };
const rename = (page: Page, name: string) => page.evaluate((name) => (window as any).studio.ed.edit((d: any) => d.set(['house'], name)), name);
const start = async (page: Page) => { await page.goto(String(server.url)); await page.locator('#start-plan').waitFor(); };
const chooser = async (page: Page, button: string) => (await Promise.all([page.waitForEvent('filechooser'), page.click(button)]))[0];
const closeTold = async (page: Page) => { const d = page.locator('.kept-dialog'); await d.waitFor(); await d.getByRole('button', { name: 'OK' }).click(); await d.waitFor({ state: 'detached' }); };
const firstRoom = async (page: Page) => {
  await page.click('[data-tool=select]');
  await page.locator('#first-room button').click();
  await page.locator('#room-size-width').fill('420 cm');
  await page.locator('#room-size-width').press('Enter');
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors[0].rooms?.length === 1);
  await ready(page);
};
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.start-card')].every((e) => e.scrollWidth <= e.clientWidth + 1));

try {
  const { context, page, downloads } = await phone();
  const ask = await answerAsks(page, true);
  // a draft of the person's from before (the drafts' database at its old version): it stays as it is
  await page.goto(String(new URL('api/features', server.url)));
  await page.evaluate(() => new Promise<void>((done, fail) => {
    const r = indexedDB.open('home-studio', 2);
    r.onupgradeneeded = () => { r.result.createObjectStore('autosave'); r.result.createObjectStore('recent'); };
    r.onsuccess = () => {
      const t = r.result.transaction('autosave', 'readwrite');
      t.objectStore('autosave').put({ id: 'old', text: 'house: Old draft\nfloors:\n  - {id: g, z: 0}\n', name: 'house.yaml', label: 'house.yaml', time: 1700000000000 }, 'old');
      t.oncomplete = () => { r.result.close(); done(); };
      t.onerror = () => fail(t.error);
    };
  }));

  // the start page: what this is, a way in from a plan picture, the examples with their pictures
  await start(page);
  assert.equal(await page.locator('.start-lead').textContent(), 'Draw your home to scale. It stays on this device: nothing is uploaded.');
  await page.locator('#start-examples [data-example=workshop]').scrollIntoViewIfNeeded();
  await page.waitForSelector('#start-examples [data-example=workshop] img');
  assert(await noSideways(page), 'the start page fits 390 px');
  assert.equal(await page.locator('#panel').isVisible(), false, 'with no house the start page has the whole phone');
  await page.locator('#empty').evaluate((e) => e.scrollTo(0, 0));
  await shot(page, 'start-first-390-en');

  // cancelling the picker, a wrong file: still the start page, no house
  await chooser(page, '#start-plan');
  assert.equal(await studio(page, '!!s.ed.doc'), false);
  const pick = await chooser(page, '#start-plan');
  await pick.setFiles(scan);
  await imageShown(page);
  await ready(page);
  assert.equal(await studio(page, 's.tool?.name ?? document.querySelector("#context-bar").dataset.tool'), 'underlay');
  const image = await studio<string>(page, 's.ed.raw.floors[0].underlay.image');
  assert.equal(image, 'references/my-plan.png');
  await shot(page, 'plan-picture-390-en');
  await rename(page, 'Stugan');
  await firstRoom(page);

  // Save: kept here, nothing downloaded, reads as saved
  assert.equal(await dirty(page), true);
  await page.click('#file-button');
  assert.equal(await page.locator('#save-as').innerText().then((s) => s.split('\n')[0]!.trim()), 'Download a copy');
  await page.click('#menu-save');
  await clean(page);
  await page.locator('.kept-dialog').waitFor();
  assert.match(await page.locator('.kept-dialog').innerText(), /keeps your house here[\s\S]*Clearing this browser’s data/);
  await shot(page, 'first-save-390-en');
  await closeTold(page);
  assert.match(await page.locator('#toast').innerText(), /Saved Stugan in this browser/);
  assert.deepEqual(downloads, []);
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-kept [data-kept]').waitFor();
  assert.deepEqual(await keptNames(page), ['Stugan']);
  await page.waitForSelector('#start-kept [data-kept] img');
  await page.waitForSelector('#restore [data-draft=old]');
  assert.equal(await page.locator('#restore [data-draft]').count(), 1, 'only the old draft: the saved house is not listed as unsaved');
  await shot(page, 'start-kept-390-en');

  // open it: the picture is there; change, Save: the same house
  await page.click('#start-kept [data-kept] .recent-item');
  await ready(page);
  await page.click('#views [data-view=plan]');
  await imageShown(page);
  assert.equal(await dirty(page), false);
  assert.equal(await studio(page, 's.ed.raw.floors[0].rooms.length'), 1);
  await rename(page, 'Stugan vid sjön');
  await save(page);
  assert.equal(await page.locator('.kept-dialog').count(), 0, 'said once');
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-kept [data-kept]').waitFor();
  assert.deepEqual(await keptNames(page), ['Stugan vid sjön']);

  // unsaved changes after a save: the draft belongs to the house and says so
  await page.click('#start-kept [data-kept] .recent-item');
  await ready(page);
  await rename(page, 'Stugan 2');
  await page.evaluate(() => (window as any).studio.ed.drafts.flush());
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#restore [data-draft] >> nth=1').waitFor();
  await page.waitForFunction(() => document.querySelector('#restore')!.textContent!.includes('since you saved'));
  await shot(page, 'start-draft-390-en');
  // opened from the list: offered back; restored into the same house
  await page.click('#start-kept [data-kept] .recent-item');
  await page.locator('#draft-offer').getByRole('button', { name: 'Restore' }).click();
  await page.waitForFunction(() => (window as any).studio.ed.raw.house === 'Stugan 2' && (window as any).studio.ed.dirty);
  await save(page);
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-kept [data-kept]').waitFor();
  assert.deepEqual(await keptNames(page), ['Stugan 2']);

  // Download a copy: the house's name, with its picture in an archive
  await page.click('#start-kept [data-kept] .recent-item');
  await ready(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), menu(page, '#save-as')]);
  assert.equal(dl.suggestedFilename(), 'Stugan 2.hstudio');
  const copy = join(tmp, 'Stugan 2.hstudio');
  await dl.saveAs(copy);
  const { files } = await unpackArchive(new Uint8Array(readFileSync(copy)));
  assert.equal(files.get('references/my-plan.png')!.length, picture().length);
  assert.match(new TextDecoder().decode(files.get('house.yaml')!), /house: Stugan 2/);
  // and Open file… takes it back, as another house once saved
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-open').waitFor();
  const back = await chooser(page, '#start-open');
  await back.setFiles(copy);
  await ready(page);
  await page.click('#views [data-view=plan]');
  await imageShown(page);
  await menu(page, '#menu-save');      // nothing unsaved, so the toolbar's button may be off
  await page.waitForFunction(() => !!(window as any).studio.ed.source.kept);
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-kept [data-kept] >> nth=1').waitFor();
  assert.deepEqual(await keptNames(page), ['Stugan 2', 'Stugan 2'], 'two houses of one name stay two');

  // two tabs: the second save asks
  await page.click('#start-kept [data-kept] >> nth=0 >> .recent-item');
  await ready(page);
  const other = await context.newPage();
  other.on('pageerror', (e) => errors.push(e.message));
  await answerAsks(other);
  await start(other);
  await other.click('#start-kept [data-kept] >> nth=0 >> .recent-item');
  await ready(other);
  await rename(other, 'From the other tab');
  await save(other);
  await rename(page, 'From this tab');
  await page.click('#save');
  const conflict = page.locator('.kept-dialog');
  await conflict.getByText('saved in another tab', { exact: false }).waitFor();
  assert.equal(await conflict.locator('.primary').textContent(), 'Combine…');
  await shot(page, 'conflict-390-en');
  await conflict.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await dirty(page), true);
  await page.click('#save');
  await conflict.getByRole('button', { name: 'Combine…' }).click();
  await page.locator('#disk-offer').getByText('another tab', { exact: false }).first().waitFor();
  await page.click('#disk-offer [data-act=mine-wins]');
  await page.locator('#disk-offer').waitFor({ state: 'detached' });
  await save(page);
  assert.equal(await page.locator('.kept-dialog').count(), 0);
  await other.close();
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-kept [data-kept] >> nth=1').waitFor();
  assert.deepEqual(await keptNames(page), ['From this tab', 'Stugan 2']);

  // the File menu lists them too
  await page.click('#start-kept [data-kept] >> nth=1 >> .recent-item');
  await ready(page);
  await page.click('#file-button');
  await page.locator('#menu-kept [data-kept]').first().waitFor();
  assert.equal(await page.locator('#menu-kept [data-kept]').count(), 2);
  await page.locator('#menu-kept [data-kept]').first().scrollIntoViewIfNeeded();
  await shot(page, 'menu-390-en');
  await page.keyboard.press('Escape');

  // remove: asks, naming it; no copy was downloaded of this save
  await page.goto(page.url().split('?')[0]!);
  await page.locator('#start-kept [data-kept]').first().waitFor();
  ask.answer = false;
  await page.click('#start-kept [data-kept] >> nth=0 >> .card-remove');
  await ask.until(ask.asked.length + 1);
  assert.match(ask.last(), /Remove From this tab from this browser\?[\s\S]*can’t be undone/);
  assert.equal((await keptNames(page)).length, 2);
  ask.answer = true;
  await page.click('#start-kept [data-kept] >> nth=0 >> .card-remove');
  await page.waitForFunction(() => document.querySelectorAll('#start-kept [data-kept]').length === 1);
  assert.deepEqual(await keptNames(page), ['Stugan 2']);
  await page.waitForSelector('#restore [data-draft=old]');
  await context.close();

  // storage blocked: said in plain words, Save does not claim success and offers a copy
  {
    const { context, page, downloads } = await phone({ init: () => { indexedDB.open = () => { throw new DOMException('blocked', 'SecurityError'); }; } });
    await start(page);
    await page.locator('#restore .storage-problem').waitFor();
    assert.match(await page.locator('#restore').innerText(), /does not let Home Studio store anything[\s\S]*SecurityError: blocked/);
    await page.locator('#empty').evaluate((e) => e.scrollTo(0, 0));
    await shot(page, 'blocked-390-en');
    await page.click('#new-house');
    await page.getByRole('button', { name: 'Create' }).click();
    await ready(page);
    await firstRoom(page);
    await page.click('#save');
    const dialog = page.locator('dialog[data-ask-dialog]');
    await dialog.getByText('The house is not saved').waitFor();
    assert.equal(await dirty(page), true);
    assert.equal(await dialog.locator('.primary').textContent(), 'Download a copy');
    await shot(page, 'not-saved-390-en');
    await dialog.getByRole('button', { name: 'Download a copy' }).click();
    for (let i = 0; i < 100 && !downloads.length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(downloads, ['New house.yaml']);
    assert.equal(await dirty(page), true);
    await context.close();
  }
  // storage full
  {
    const { context, page } = await phone({ init: () => { IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError'); }; } });
    await start(page);
    await page.click('#new-house');
    await page.getByRole('button', { name: 'Create' }).click();
    await ready(page);
    await firstRoom(page);
    await page.click('#save');
    await page.locator('dialog[data-ask-dialog]').getByText('storage is full', { exact: false }).waitFor();
    assert.equal(await dirty(page), true);
    await context.close();
  }

  // Swedish, and a wide screen
  for (const [width, locale] of [[1440, 'en-US'], [390, 'sv-SE'], [1440, 'sv-SE']] as const) {
    const tag = `${width}-${locale.slice(0, 2)}`;
    const { context, page } = await phone({ width, locale });
    await start(page);
    await page.waitForSelector('#start-examples img');
    assert(await noSideways(page), `the start page fits ${width} px`);
    await shot(page, `start-first-${tag}`);
    const pick = await chooser(page, '#start-plan');
    await pick.setFiles(scan);
    await imageShown(page);
    await ready(page);
    await menu(page, '#menu-save');
    await clean(page);
    await page.locator('.kept-dialog').waitFor();
    await shot(page, `first-save-${tag}`);
    await page.locator('.kept-dialog .primary').click();
    await shot(page, `saved-${tag}`);
    await rename(page, 'Sommarstugan vid den långa sjön');
    await page.evaluate(() => (window as any).studio.ed.drafts.flush());
    await page.goto(page.url().split('?')[0]!);
    await page.locator('#start-kept [data-kept]').waitFor();
    await page.locator('#restore [data-draft]').waitFor();
    assert(await noSideways(page), `the start page with a house fits ${width} px`);
    await shot(page, `start-kept-${tag}`);
    await context.close();
  }

  // a file that is no plan picture: said why, and still the start page
  {
    const { context, page } = await phone();
    await start(page);
    const wrong = await chooser(page, '#start-plan');
    await wrong.setFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
    await page.locator('dialog[data-file-problem]').getByRole('button', { name: 'Close' }).click();
    assert.equal(await studio(page, '!!s.ed.doc'), false);
    await context.close();
  }

  // a browser that writes files keeps today's Save
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await start(page);
    await page.click('#file-button');
    assert.match(await page.locator('#save-as').innerText(), /Save as \/ download…/);
    assert.equal(await page.locator('#start-kept').innerText(), '');
    // and its picker takes a downloaded copy too, as the hint of Open file… says
    await page.keyboard.press('Escape');
    const bytes = [...readFileSync(copy)];
    await page.evaluate((bytes) => {
      (window as any).showOpenFilePicker = async (o: any) => {
        (window as any).offered = JSON.stringify(o.types);
        return [{ name: 'Stugan 2.hstudio', getFile: async () => new File([new Uint8Array(bytes)], 'Stugan 2.hstudio') }];
      };
    }, bytes);
    await page.click('#start-open');
    await page.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Stugan 2');
    assert.match(await page.evaluate(() => (window as any).offered), /\.hstudio/);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('kept houses: ok');
} finally {
  await browser.close();
  server.stop(true);
}
