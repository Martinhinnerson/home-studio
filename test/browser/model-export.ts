// #716: File > Export for other programs. The DXF, GLB and IFC downloaded from the published site's plain files are the
// command line's own; GLB and IFC leave out the Home Assistant names unless the box is ticked (#722); unsaved edits, a shown alternative and shown designs are in them and named; the page stays alive
// while a file is made, closing stops it; a missing model is named; Ctrl+K and a phone in Swedish.
// bun test/browser/model-export.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlt } from '../../src/cli/alt.ts';
import { readGlb } from '../../src/io/glb-read.ts';
import { buildSite } from '../../tools/site.ts';
import { lowDoors, sameExport, sameGlb } from '../same-export.ts';
import { chromium, deadline, serveEditor, track, type Page } from './guard.ts';

deadline(240000);
const root = join(import.meta.dir, '../..'), temp = mkdtempSync(join(tmpdir(), 'hs-model-export-'));
track(() => rmSync(temp, { recursive: true, force: true }));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

// what the command line writes for the example
const villa = join(root, 'examples/small-villa/house.yaml'), cli = join(temp, 'cli');
mkdirSync(cli);
const run = (...args: string[]) => {
  const r = Bun.spawnSync(['bun', join(root, 'src/cli/main.ts'), ...args], { env: { ...process.env, HOME_STUDIO_CONFIG: join(temp, 'config') } });
  assert.equal(r.exitCode, 0, r.stderr.toString());
};
run('build', villa, '--out', cli, '--ifc');
run('drawing', villa, '--out', join(cli, 'house.dxf'));

// the published site: plain files, no server behind them
const site = join(temp, 'site');
await buildSite(site, { offline: false });
const online = track(Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(req) {
    const f = Bun.file(join(site, decodeURIComponent(new URL(req.url).pathname).replaceAll('..', '') || 'index.html'));
    return await f.exists() ? new Response(f) : new URL(req.url).pathname === '/' ? new Response(Bun.file(join(site, 'index.html'))) : new Response('not found', { status: 404 });
  },
}));

// the local app without development mode: a house with a model that is not there, and cottages with a design
const gone = join(temp, 'gone'), cottages = join(temp, 'cottages');
mkdirSync(gone); mkdirSync(cottages);
writeFileSync(join(gone, 'house.yaml'), `house: Gone
floors:
  - id: ground
    name: Ground
    z: 0
    walls: [{from: [0, 0], to: [6, 0]}, {from: [6, 0], to: [6, 4]}, {from: [6, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]
    rooms: [{key: studio, name: Studio, rects: [[0, 0, 6, 4]]}]
    furniture: [{type: box, model: models/sofa.glb, at: [2, 2], size: [2, 1, 1]}, {type: box, model: models/lamp.glb, at: [4, 2], size: [1, 1, 1]}]
`);
cpSync(join(import.meta.dir, '../fixtures/buildings/two-cottages.yaml'), join(cottages, 'house.yaml'));
await createAlt(join(cottages, 'house.yaml'), 'with-bench', { building: 'Cottage 1', ops: [{ op: 'item.add', floor: 'c1', type: 'box', id: 'bench', name: 'Zebra bench', at: [2, 2], size: [1.2, 0.4, 0.45] }] });
const local = serveEditor(() => new Map([['gone', gone], ['small-villa', join(root, 'examples/small-villa')]]));
const dev = serveEditor(() => new Map([['cottages', cottages]]), 0, true);      // designs are read through the local server's own files

const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { throw e; });
const settled = (page: Page) => page.waitForFunction(() => { const e = (window as any).studio?.ed; return e?.doc && !e.building && (e.ready || e.error); });
const open = async (page: Page) => {
  await page.click('#file-button');
  await page.click('#export-model');
  await page.waitForSelector('.model-export-dialog[open]');
};
const pick = (page: Page, kind: string) => page.click(`.model-export-dialog .kind:has([value=${kind}])`);
const download = async (page: Page) => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('.model-export-dialog [type=submit]')]);
  const bytes = new Uint8Array(readFileSync((await d.path())!));
  await page.waitForSelector('.model-export-dialog', { state: 'detached' });
  return { name: d.suggestedFilename(), bytes, text: new TextDecoder().decode(bytes) };
};
const lineOf = (page: Page) => page.textContent('.model-export-dialog .what');
/** The width of the page's content beside the window's, and of the dialog's beside its own. */
const fits = (page: Page) => page.evaluate(() => { const d = document.querySelector('.model-export-dialog')!, r = d.getBoundingClientRect(); return d.scrollWidth <= d.clientWidth && r.left >= 0 && r.right <= innerWidth; });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, locale: 'en-GB' });
  page.on('pageerror', (e) => errors.push(e.message));
  const workers: string[] = [];
  page.on('worker', (w) => workers.push(w.url()));
  await page.goto(`http://127.0.0.1:${online.port}/?example=small-villa&view=plan`);
  await settled(page);
  const before = workers.length;

  // online, by keyboard: focus starts in the dialog, Escape closes it and focus returns to the File button
  await open(page);
  assert.equal(await page.getByRole('dialog', { name: 'Export for other programs' }).count(), 1);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement)?.value), 'dxf');
  assert.match((await lineOf(page))!, /unsaved changes included/);
  await shot(page, 'dialog-1280');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.model-export-dialog', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'file-button');

  // the three files are the command line's, but for the time; its house.glb is the card's, with the Home Assistant names
  const box = page.locator('.model-export-dialog [name=ha-names]');
  for (const kind of ['dxf', 'glb', 'ifc'] as const) {
    await open(page);
    await pick(page, kind);
    assert.equal(await page.textContent('.model-export-dialog .ending'), `.${kind}`);
    assert.equal(await box.isVisible(), kind !== 'dxf', 'the choice, only for the formats it changes');
    assert.equal(await box.isChecked(), false, 'off each time');
    if (kind === 'glb') {               // ticked by keyboard
      await box.focus();
      await page.keyboard.press('Space');
      assert.equal(await fits(page), true);
      await shot(page, 'ha-names-1280');
    }
    const file = await download(page);
    assert.match(file.name, new RegExp(`^.+\\.${kind}$`));
    const own = new Uint8Array(readFileSync(join(cli, `house.${kind}`)));
    assert.equal(kind === 'glb' ? sameGlb(lowDoors(file.bytes), own) : sameExport(kind, file.bytes, own), '', kind);
    if (kind === 'dxf') assert.ok(file.text.endsWith('EOF\n') && file.text.includes('AC1009'));
    if (kind === 'glb') assert.ok((await readGlb(file.bytes, { name: file.name })).nodes.length > 50 && file.text.includes('Glow light.hallway'));
    if (kind === 'ifc') assert.ok(file.text.startsWith('ISO-10303-21;') && file.text.trimEnd().endsWith('END-ISO-10303-21;') && file.text.includes('IFCWALL(') && !file.text.includes('HAEntityId'));
  }
  await open(page);
  await pick(page, 'glb');
  const plain = (await download(page)).text;
  assert.ok(plain.includes('"name":"Glow') && !plain.includes('light.hallway') && !plain.includes('entity_id'), 'left out unless ticked');
  assert.equal(workers.length, before + 3, 'GLB and IFC are made in a worker of their own');

  // an unsaved edit is in the file, under the name typed; the last format is remembered
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['floors', 0, 'rooms', 0, 'name'], 'Zebra room')));
  await settled(page);
  await open(page);
  assert.equal(await page.locator('.model-export-dialog [value=glb]').isChecked(), true);
  await pick(page, 'ifc');
  await page.fill('.model-export-dialog [name=file-name]', 'To/architect');
  let file = await download(page);
  assert.equal(file.name, 'To-architect.ifc');
  assert.ok(file.text.includes('Zebra room'), 'the unsaved room name');

  // an alternative on show is what the file has, and the dialog says so; the house itself is untouched
  await page.evaluate(() => { const { ed } = (window as any).studio; const d = ed.doc.clone(); d.set(['floors', 0, 'rooms', 0, 'name'], 'Quagga room'); return ed.showAlternative('Bigger kitchen', d.toString()); });
  await open(page);
  assert.match((await lineOf(page))!, /alternative “Bigger kitchen”/);
  file = await download(page);
  assert.ok(file.text.includes('Quagga room') && !file.text.includes('Zebra room'));
  await page.evaluate(() => (window as any).studio.ed.leaveAlternative());
  await settled(page);

  // the page stays alive while a file is made; closing the dialog stops it and saves nothing
  let release = () => {};
  const held = new Promise<void>((ok) => { release = ok; });
  await page.route('**/library/**', async (route) => { await held; await route.continue().catch(() => {}); });
  let saved = 0;
  page.on('download', () => saved++);
  await open(page);
  await pick(page, 'glb');
  await page.click('.model-export-dialog [type=submit]');
  await page.waitForSelector('.model-export-dialog progress');
  assert.ok(await page.evaluate(() => new Promise<number>((done) => { let n = 0; const t0 = performance.now(); const step = () => { n++; performance.now() - t0 > 400 ? done(n) : requestAnimationFrame(step); }; step(); })) > 3, 'frames while working');
  assert.equal(await page.locator('.model-export-dialog [type=submit]').isDisabled(), true);
  await shot(page, 'working-1280');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.model-export-dialog', { state: 'detached' });
  release();
  await page.waitForTimeout(500);
  assert.equal(saved, 0, 'nothing is saved after closing');
  await page.unroute('**/library/**');
  await page.close();

  // the local app without development mode, a phone in Swedish: found with Ctrl+K, inside the screen
  const phone = await browser.newPage({ viewport: { width: 390, height: 740 }, acceptDownloads: true, locale: 'sv-SE' });
  await phone.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  phone.on('pageerror', (e) => errors.push(e.message));
  await phone.goto(`${local.url}?example=small-villa&view=plan`);
  await settled(phone);
  await phone.keyboard.press('Control+k');
  await phone.fill('#find-input', 'byggnadsmodell');
  await phone.click('#find .cmd-row[data-command="export-model"]');
  await phone.waitForSelector('.model-export-dialog[open]');
  await pick(phone, 'ifc');
  assert.equal(await fits(phone), true, 'inside a 390 px screen');
  assert.ok((await phone.textContent('.model-export-dialog'))!.includes('Vad ska filen användas till?'));
  assert.ok((await phone.textContent('.model-export-dialog .ha-names'))!.includes('Ta med namnen från Home Assistant'));
  await shot(phone, 'dialog-390-sv');
  file = await download(phone);
  assert.ok(file.name.endsWith('.ifc') && file.text.includes('IFCWALL(') && !file.text.includes('HAArea'));
  // ticked: the worker is told, and the areas are in
  await open(phone);
  await phone.click('.model-export-dialog .ha-names label');
  assert.ok((await download(phone)).text.includes('HAArea'));

  // models that are not there: no file, each is named, and the CAD drawing can still be made
  await phone.goto(`${local.url}?example=gone&view=plan`);
  await settled(phone);
  await open(phone);
  assert.equal(await phone.locator('.model-export-dialog .ha-names').isVisible(), false, 'nothing is linked in this house');
  await pick(phone, 'glb');
  await phone.click('.model-export-dialog [type=submit]');
  await phone.waitForFunction(() => /sofa\.glb.*lamp\.glb|lamp\.glb.*sofa\.glb/.test(document.querySelector('.model-export-dialog [role=alert]')?.textContent ?? ''));
  assert.equal(await phone.locator('.model-export-dialog progress').count(), 0);
  assert.equal(await fits(phone), true);
  await shot(phone, 'missing-390-sv');
  await pick(phone, 'dxf');
  assert.ok((await download(phone)).text.includes('WALLS'));
  await phone.close();

  // designs shown on the plot are in the file, named, and still shown afterwards
  const plot = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, locale: 'sv-SE' });
  await plot.addInitScript(() => localStorage.setItem('home-studio:language', 'sv'));
  plot.on('pageerror', (e) => errors.push(e.message));
  await plot.goto(`${dev.url}?example=cottages&view=plan`);
  await settled(plot);
  await plot.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
  const section = '#properties details.designs[data-designs="Cottage 1"]';
  await plot.waitForSelector(section);
  if (!await plot.$eval(section, (e) => (e as HTMLDetailsElement).open)) await plot.click(`${section} > summary`);
  await plot.click(`${section} li[data-design]:not([data-design=present]) [data-act=show]`);
  await plot.waitForSelector('#design-shown');
  await settled(plot);
  await open(plot);
  assert.match((await lineOf(plot))!, /Cottage 1: /);
  await pick(plot, 'ifc');
  await shot(plot, 'designs-1280-sv');
  assert.ok((await download(plot)).text.includes('Zebra bench'));
  assert.equal(await plot.locator('#design-shown').count(), 1, 'the design is still shown');
  assert.deepEqual(errors, []);
  console.log('model export: ok');
} finally { await browser.close(); online.stop(true); local.stop(true); dev.stop(true); }
