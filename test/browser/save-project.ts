// #398: File > Save as project makes a Name.hstudio folder with the house, its models and images and the editor moves
// into it; a name that exists, an unreadable model, an edit made meanwhile and a failure half way lose nothing; the
// project's archive carries nothing private and opens again; without folder access a folder opens read-only.
// Folders are real handles from the browser's private file system; the picker hands one out by name.
// bun test/browser/save-project.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { answerAsks } from './ask.ts';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unpackArchive } from '../../src/io/archive.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const glb = readFileSync(join(import.meta.dir, '../../library/kenney/sideTableDrawers.glb')).toString('base64');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const house = (name: string) => `# a comment that must survive
house: ${name}
site: {ground: false}
floors:
  - id: main
    z: 0
    underlay: {image: references/plan.png, at: [3, 2], width: 6}
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], floor: wood_floor}
    furniture:
      - {id: table, type: box, name: Table, at: [3, 2], size: [1, 0.6, 0.8], model: models/table.glb}
`;
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const server = serveEditor(() => new Map());
const errors: string[] = [];
const temp = mkdtempSync(join(tmpdir(), 'hs-import-'));
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const pickers = () => {
  const w = window as any;
  w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(sessionStorage.getItem('pick')!, { create: true });
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
  // a test can make writing one file name fail, or hold it until window.release()
  const F = w.FileSystemFileHandle?.prototype;
  if (!F) return;
  const create = F.createWritable;
  F.createWritable = async function (this: FileSystemFileHandle, ...a: unknown[]) {
    if (w.failOn === this.name) throw new Error('disk full');
    if (w.holdOn === this.name) { w.holdOn = null; await new Promise<void>((done) => { w.release = done; }); }
    return create.apply(this, a);
  };
};
const write = (page: Page, path: string, data: string, base64 = false) => page.evaluate(async ([path, data, base64]) => {
  const parts = (path as string).split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(base64 ? Uint8Array.from(atob(data as string), (c) => c.charCodeAt(0)) : data as string);
  await out.close();
}, [path, data, base64] as const);
/** Every file under an OPFS folder. */
const tree = (page: Page, at: string) => page.evaluate(async (at) => {
  const out: string[] = [];
  const walk = async (dir: any, prefix: string) => { for await (const [n, h] of dir.entries()) { if (h.kind === 'file') out.push(prefix + n); else await walk(h, prefix + n + '/'); } };
  let dir = await navigator.storage.getDirectory();
  for (const p of at.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(p);
  await walk(dir, '');
  return out.sort();
}, at);
const read = (page: Page, path: string) => page.evaluate(async (path) => {
  const parts = path.split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
  return (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text();
}, path);
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const ed = <T>(page: Page, f: (ed: any) => T) => page.evaluate(`(${f})((window).studio.ed)`) as Promise<Awaited<T>>;
const menu = async (page: Page, item: string) => { await page.click('#file-button'); await page.click(item); };
const pick = (page: Page, name: string) => page.evaluate((n) => sessionStorage.setItem('pick', n), name);
const openFolder = async (page: Page, name: string, label: string) => {
  await pick(page, name);
  await menu(page, '#open-folder');
  await page.waitForFunction((l) => (window as any).studio.ed.source?.label === l, label);
  await ready(page);
};
const rename = (page: Page, name: string) => page.evaluate((name) => { (window as any).studio.ed.edit((d: any) => d.set(['house'], name)); }, name);
const message = (page: Page, re: RegExp) => page.waitForFunction((s) => new RegExp(s).test(document.querySelector('.pj-error')?.textContent ?? ''), re.source);
const closed = (page: Page) => page.waitForSelector('.pj-dialog', { state: 'detached' });
/** The model was read through the source and the house built with it. */
const model = async (page: Page, path: string) => {
  await ready(page);
  const size = await page.evaluate(async (p) => (await (window as any).studio.ed.source.readFile(p)).length, path);
  assert.equal(size, Buffer.from(glb, 'base64').length, `${path} is readable`);
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  await ctx.addInitScript(pickers);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await answerAsks(page);
  await page.goto(String(server.url));
  await write(page, 'Old/house.yaml', house('Summer cottage'));
  await write(page, 'Old/models/table.glb', glb, true);
  await write(page, 'Old/references/plan.png', png, true);
  await write(page, 'Old/palettes/own.json', '{}');
  await write(page, 'Old/house.records.yaml', 'secret: 1\n');
  await write(page, 'Homes/Taken.hstudio/mine.txt', 'keep');
  const old = await tree(page, 'Old');

  // --- the main path, with a name that exists first -----------------------------------------------
  await openFolder(page, 'Old', 'Old/house.yaml');
  await rename(page, 'Summer house');
  await ed(page, (e) => e.drafts.flush());
  await menu(page, '#menu-save-project');
  assert.equal(await page.inputValue('#pj-name'), 'Summer house');
  await shot(page, 'dialog');
  await pick(page, 'Homes');
  await page.fill('#pj-name', 'Taken');
  await page.keyboard.press('Enter');
  await message(page, /already exists in Homes/);
  await shot(page, 'name-taken');
  assert.deepEqual(await tree(page, 'Homes'), ['Taken.hstudio/mine.txt'], 'an existing folder is left alone');
  await page.fill('#pj-name', 'Summer house');
  await page.click('.pj-dialog .primary');
  await closed(page);
  await page.waitForFunction(() => (window as any).studio.ed.source.label === 'Summer house');
  const made = 'Homes/Summer house.hstudio';
  assert.deepEqual(await tree(page, made), ['.gitignore', 'assets/models/table.glb', 'assets/palettes/own.json', 'assets/references/plan.png', 'house.yaml', 'project.yaml']);
  const yaml = await read(page, `${made}/house.yaml`);
  assert.match(yaml, /^# a comment that must survive\nhouse: Summer house/);
  assert.match(yaml, /model: assets\/models\/table\.glb/);
  assert.match(yaml, /image: assets\/references\/plan\.png/);
  assert.deepEqual(await tree(page, 'Old'), old, 'the originals are as they were');
  assert.equal(await read(page, 'Old/house.yaml'), house('Summer cottage'));
  assert.deepEqual(await ed(page, (e) => [e.dirty, !!e.source.handle, e.source.project.name, e.history.canUndo, e.doc.toString().includes('assets/models')]), [false, true, 'Summer house', true, true]);
  assert.match((await page.locator('#house-name .source').textContent())!, /Summer house/);
  await model(page, 'assets/models/table.glb');
  // undo goes back to the older name with references that work in the new folder
  await ed(page, (e) => e.undo());
  assert.deepEqual(await ed(page, (e) => [e.raw.house, e.raw.floors[0].furniture[0].model]), ['Summer cottage', 'assets/models/table.glb']);
  await ed(page, (e) => e.redo());
  assert.equal(await ed(page, (e) => e.dirty), false);
  await page.waitForFunction(() => new Promise((done) => {
    const open = indexedDB.open('home-studio');
    open.onsuccess = () => { const r = open.result.transaction('recent').objectStore('recent').getAll(); r.onsuccess = () => { open.result.close(); done(r.result.some((e: any) => e.name === 'Summer house' && e.kind === 'folder')); }; };
  }));
  assert.equal(await ed(page, (e) => e.drafts.flush().then(() => new Promise((done) => {
    const open = indexedDB.open('home-studio');
    open.onsuccess = () => { const r = open.result.transaction('autosave').objectStore('autosave').count(); r.onsuccess = () => { open.result.close(); done(r.result); }; };
  }))), 0, 'no draft left of a house that is saved');

  // reopening the made folder
  await openFolder(page, 'Old', 'Old/house.yaml');
  await pick(page, 'Homes');
  await page.click('#file-button');
  await page.click('#menu-recent-toggle');
  await page.click('#menu-recent .recent-item:has-text("Summer house")');
  await page.waitForFunction(() => (window as any).studio.ed.source.label === 'Summer house');
  await model(page, 'assets/models/table.glb');

  // --- the project's archive: nothing private, and it opens --------------------------------------
  await write(page, `${made}/private/records.yaml`, 'secret: 1\n');
  await write(page, `${made}/history/then.yaml`, 'secret: 1\n');
  await write(page, `${made}/out/model.glb`, 'x');
  await write(page, `${made}/.home-studio/proposals/p.json`, '{}');
  const [dl] = await Promise.all([page.waitForEvent('download'), menu(page, '#export-archive')]);
  assert.match(dl.suggestedFilename(), /^Summer house-\d{4}-\d\d-\d\d\.hstudio$/);
  const zip = readFileSync(await dl.path());
  const { manifest, files } = await unpackArchive(new Uint8Array(zip));
  assert.equal(manifest.project, 'project.yaml');
  assert.deepEqual([...files.keys()].sort(), ['assets/models/table.glb', 'assets/palettes/own.json', 'assets/references/plan.png', 'house.yaml', 'hstudio.json', 'project.yaml']);
  await openFolder(page, 'Old', 'Old/house.yaml');
  await page.evaluate(() => { (window as any).showOpenFilePicker = undefined; });
  const archive = join(temp, 'a.hstudio');
  writeFileSync(archive, zip);
  await page.goto(page.url().split('?')[0]!);
  await page.evaluate(async (b64) => {
    const file = new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'a.hstudio');
    (window as any).showOpenFilePicker = async () => [{ getFile: async () => file }];
  }, zip.toString('base64'));
  await menu(page, '#open-archive');
  await page.waitForFunction(() => (window as any).studio.ed.source?.label === 'Summer house');
  await model(page, 'assets/models/table.glb');

  // --- where the house is: left out unless asked for (#411); the Eiffel Tower ------------------------
  const spot = house('Tower').replace('site: {ground: false}', 'site: {ground: false, geo: {lat: 48.8584, lon: 2.2945}, context: assets/around.geojson}')
    .replace('models/', 'assets/models/').replace('references/', 'assets/references/');
  await write(page, 'Tower.hstudio/project.yaml', 'format: home-studio-project\nversion: 1\nid: tower\nname: Tower\n');
  await write(page, 'Tower.hstudio/house.yaml', spot);
  await write(page, 'Tower.hstudio/assets/models/table.glb', glb, true);
  await write(page, 'Tower.hstudio/assets/references/plan.png', png, true);
  await write(page, 'Tower.hstudio/assets/around.geojson', '{"type":"FeatureCollection","features":[]}');
  await write(page, 'Tower.hstudio/alts/other.yaml', spot);
  await openFolder(page, 'Tower.hstudio', 'Tower');
  for (const include of [false, true]) {
    await menu(page, '#export-archive');
    assert.equal(await page.isChecked('#pj-position'), false);
    assert.doesNotMatch((await page.locator('.pj-dialog').textContent())!, /48\.8|2\.29/);
    if (!include) await shot(page, 'position');
    if (include) await page.check('#pj-position');
    const [out] = await Promise.all([page.waitForEvent('download'), page.click('.pj-dialog .primary')]);
    const packed = (await unpackArchive(new Uint8Array(readFileSync(await out.path())))).files;
    assert.equal(packed.has('assets/around.geojson'), include);
    for (const name of ['house.yaml', 'alts/other.yaml']) assert.equal(/48\.8584|2\.2945/.test(new TextDecoder().decode(packed.get(name))), include, name);
  }
  assert.equal(await read(page, 'Tower.hstudio/house.yaml'), spot, 'the house file is as it was');
  assert.equal(await ed(page, (e) => e.dirty), false);

  // --- an unreadable model: said before anything is written --------------------------------------
  await write(page, 'Broken/house.yaml', house('Broken').replace('models/table.glb', 'models/missing.glb'));
  await write(page, 'Broken/references/plan.png', png, true);
  await page.evaluate(() => sessionStorage.setItem('pick', 'Broken'));
  await menu(page, '#open-folder');
  await page.waitForFunction(() => (window as any).studio.ed.source?.label === 'Broken/house.yaml');
  await pick(page, 'Homes');
  await menu(page, '#menu-save-project');
  await page.click('.pj-dialog .primary');
  await message(page, /cannot be read/);
  assert.deepEqual(await page.locator('.pj-missing li').allTextContents(), ['models/missing.glb']);
  await shot(page, 'missing');
  await page.keyboard.press('Escape');
  await closed(page);
  assert.equal((await tree(page, 'Homes')).some((p) => p.startsWith('Broken.hstudio')), false, 'cancel writes nothing');
  await menu(page, '#menu-save-project');
  await page.click('.pj-dialog .primary');
  await message(page, /cannot be read/);
  await page.click('.pj-dialog .primary');
  await closed(page);
  assert.deepEqual(await tree(page, 'Homes/Broken.hstudio'), ['.gitignore', 'assets/references/plan.png', 'house.yaml', 'project.yaml']);

  // --- a failure half way: what was made is removed, the editor stays where it was ----------------
  await openFolder(page, 'Old', 'Old/house.yaml');
  await rename(page, 'Half');
  await pick(page, 'Homes');
  const before = await tree(page, 'Homes');
  await page.evaluate(() => { (window as any).failOn = 'house.yaml'; });
  await menu(page, '#menu-save-project');
  await page.click('.pj-dialog .primary');
  await message(page, /disk full.*was removed/);
  await shot(page, 'failed');
  assert.deepEqual(await tree(page, 'Homes'), before);
  assert.equal(await page.evaluate(async () => (await (await navigator.storage.getDirectory()).getDirectoryHandle('Homes')).getDirectoryHandle('Half.hstudio').then(() => true, () => false)), false);
  assert.deepEqual(await ed(page, (e) => [e.source.label, e.dirty, e.raw.house]), ['Old/house.yaml', true, 'Half']);
  await page.evaluate(() => { (window as any).failOn = null; });
  await page.keyboard.press('Escape');
  await closed(page);

  // --- an edit made while the project is being written stays an unsaved edit -----------------------
  await page.evaluate(() => { (window as any).holdOn = 'house.yaml'; });
  await menu(page, '#menu-save-project');
  await page.click('.pj-dialog .primary');
  await page.waitForFunction(() => (window as any).release);
  await rename(page, 'Edited meanwhile');
  await page.evaluate(() => (window as any).release());
  await closed(page);
  await page.waitForFunction(() => (window as any).studio.ed.source.label === 'Half');
  assert.deepEqual(await ed(page, (e) => [e.dirty, e.raw.house, e.raw.floors[0].furniture[0].model]), [true, 'Edited meanwhile', 'assets/models/table.glb']);
  assert.match(await read(page, 'Homes/Half.hstudio/house.yaml'), /house: Half\n/);
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  assert.match(await read(page, 'Homes/Half.hstudio/house.yaml'), /house: Edited meanwhile[\s\S]*assets\/models\/table\.glb/);
  assert.equal(await read(page, 'Old/house.yaml'), house('Summer cottage'));

  // --- phone, dark, Swedish ------------------------------------------------------------------------
  await page.setViewportSize({ width: 375, height: 720 });
  await menu(page, '#menu-save-project');
  await shot(page, 'phone');
  const box = (await page.locator('.pj-dialog').boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 375 && box.y >= 0 && box.y + box.height <= 720, 'the dialog fits a phone');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.evaluate(() => { localStorage.setItem('home-studio:theme', 'dark'); localStorage.setItem('home-studio:language', 'sv'); });
  await page.goto(page.url().split('?')[0]!);
  await openFolder(page, 'Old', 'Old/house.yaml');
  await menu(page, '#menu-save-project');
  assert.equal(await page.locator('#pj-title').textContent(), 'Spara som projekt');
  await shot(page, 'dark-swedish');
  await page.keyboard.press('Escape');

  // --- no folder access (Safari, Firefox): a folder opens read-only ------------------------------
  const plain = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  await plain.addInitScript(() => { for (const k of ['showDirectoryPicker', 'showOpenFilePicker', 'showSaveFilePicker']) delete (window as any)[k]; });
  const safari = await plain.newPage();
  safari.on('pageerror', e => errors.push(e.message));
  const folder = join(temp, 'Summer.hstudio');
  mkdirSync(join(folder, 'private'), { recursive: true });
  mkdirSync(join(folder, 'assets/models'), { recursive: true });
  mkdirSync(join(folder, 'assets/references'), { recursive: true });
  writeFileSync(join(folder, 'project.yaml'), 'format: home-studio-project\nversion: 1\nid: s-1\nname: Summer\n');
  writeFileSync(join(folder, 'house.yaml'), house('Summer').replace('models/', 'assets/models/').replace('references/', 'assets/references/'));
  writeFileSync(join(folder, 'private/records.yaml'), 'secret: 1\n');
  writeFileSync(join(folder, 'assets/models/table.glb'), Buffer.from(glb, 'base64'));
  writeFileSync(join(folder, 'assets/references/plan.png'), Buffer.from(png, 'base64'));
  await safari.goto(String(server.url));
  await safari.click('#file-button');
  assert.equal(await safari.locator('#menu-save-project').isVisible(), false, 'no folder to pick: no Save as project');
  await safari.click('#open-folder');
  await shot(safari, 'import');
  const [chooser] = await Promise.all([safari.waitForEvent('filechooser'), safari.click('.pj-dialog .primary')]);
  await chooser.setFiles(folder);
  await safari.waitForFunction(() => (window as any).studio.ed.source?.label === 'Summer');
  await model(safari, 'assets/models/table.glb');
  assert.deepEqual(await ed(safari, (e) => [e.source.handle, !!e.source.writeFile]), [null, false]);
  assert.equal(await safari.evaluate(() => (window as any).studio.ed.source.readFile('private/records.yaml').then(() => 'read', () => 'refused')), 'refused');
  await rename(safari, 'Changed');
  // Save keeps it in the browser (#714); a copy holds the house and its files, never the private ones
  await safari.click('#save');
  await safari.locator('.kept-dialog').getByRole('button', { name: 'OK' }).click();
  assert.deepEqual(await ed(safari, (e) => [!!e.source.kept, e.dirty]), [true, false]);
  const [copy] = await Promise.all([safari.waitForEvent('download'), menu(safari, '#save-as')]);
  assert.equal(copy.suggestedFilename(), 'Changed.hstudio');
  const inside = (await unpackArchive(new Uint8Array(readFileSync(await copy.path())))).files;
  assert.match(new TextDecoder().decode(inside.get('house.yaml')!), /house: Changed/);
  assert.ok(inside.has('assets/models/table.glb') && inside.has('assets/references/plan.png') && !inside.has('private/records.yaml'));
  assert.deepEqual(errors, []);
  console.log('save-project: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
