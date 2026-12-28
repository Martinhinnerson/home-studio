// #819: a house opened from an archive has no home: it says so, asks where the house will live, and Save asks the same.
// Not choosing loses nothing. Export is for someone else (nothing says where the house is) or for oneself; exported for
// oneself, opened and saved as a folder, the place on the map is still there. Made-up houses; the pickers hand out
// real handles from the browser's private file system.
// bun test/browser/archive-home.ts [part of a name]. Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packArchive, unpackArchive } from '../../src/io/archive.ts';
import { answerAsks } from './ask.ts';
import { exportFor } from './export.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240_000);
const only = process.argv[2] ?? '', shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const enc = new TextEncoder(), dec = new TextDecoder();
const plain = readFileSync(join(import.meta.dir, '../fixtures/editor/house.yaml'), 'utf8');
const LAT = 58.123456, LON = 19.654321;
const yaml = `# Hittepågatan 7\n${plain}`.replace(/^house: .*$/m, 'house: Lake house')
  .replace('site: {ground: false}', `site:\n  ground: false\n  geo: {lat: ${LAT}, lon: ${LON}}\n  context: near.context.geojson`);
assert.match(yaml, /geo: \{lat: 58/);
const folder: Record<string, string> = { 'house.yaml': yaml, 'near.context.geojson': '{"type":"FeatureCollection","features":[]}', 'models/a.glb': 'x', 'house.records.yaml': 'measured: by-hand\n', 'house.alts/wide.yaml': `name: wide\nbase:\n  revision: x\n  text: |\n${yaml.split('\n').map((l) => `    ${l}`).join('\n')}\nops: []\n` };
const archive = async (more: { leftOut?: string[] } = {}) => [...(await packArchive({ house: 'house.yaml', files: new Map(Object.entries(folder).map(([p, s]) => [p, enc.encode(s)])), private: true, ...more })).bytes];
const parcel = await archive(), shared = await archive({ leftOut: ['position', 'private', 'nonsense'] });

const server = serveEditor(() => new Map());
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const errors: string[] = [];
const pickers = () => {
  const w = window as any;
  w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(sessionStorage.getItem('pick') ?? 'Homes', { create: true });
  w.showSaveFilePicker = async () => { w.savedAs = true; throw new DOMException('', 'AbortError'); };
  const p = w.FileSystemHandle.prototype;
  p.queryPermission = p.requestPermission = async () => 'granted';
};
const noPickers = () => { for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k]; };

const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const start = async (page: Page) => { await page.goto(String(server.url)); await page.locator('#start-open').waitFor(); };
const write = (page: Page, path: string, text: string) => page.evaluate(async ([path, text]) => {
  const parts = path!.split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(text!);
  await out.close();
}, [path, text]);
/** Every file under a folder there, with its text. */
const tree = (page: Page, at: string) => page.evaluate(async (at) => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, prefix: string) => { for await (const [n, h] of dir.entries()) if (h.kind === 'file') out[prefix + n] = await (await h.getFile()).text(); else await walk(h, `${prefix}${n}/`); };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(at, { create: true }), '');
  return out;
}, at);
const menu = async (page: Page, id: string) => { await page.click('#file-button'); await page.click(id); };
type Route = 'menu' | 'open' | 'drop';
async function openArchive(page: Page, bytes: number[], how: Route = 'menu', name = 'Lake house.hstudio'): Promise<void> {
  if (how === 'drop') {
    await page.evaluate(([bytes, name]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(bytes as number[])], name as string));
      const at = document.body;
      for (const type of ['dragenter', 'dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, [bytes, name] as const);
  } else {
    await page.evaluate(([bytes, name]) => {
      const file = new File([new Uint8Array(bytes as number[])], name as string);
      (window as any).showOpenFilePicker = async () => [{ name, getFile: async () => file }];
    }, [bytes, name] as const);
    if (how === 'menu') await menu(page, '#open-archive'); else await page.click('#start-open');
  }
  await page.waitForFunction(() => !!(window as any).studio.ed.source?.archive);
  await ready(page);
}
const source = (page: Page) => page.evaluate(async () => {
  const { ed } = (window as any).studio, s = ed.source;
  return { house: ed.raw.house, handle: !!s.handle, kept: !!s.kept, archive: s.archive?.name ?? null, extra: [...(s.extra?.keys() ?? [])], model: await s.readFile('models/a.glb').then((b: Uint8Array) => b.length, () => 'no'), dirty: ed.dirty };
});
const card = (page: Page) => page.locator('#home-offer');
const asked = (page: Page) => page.locator('dialog.home-ask');
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
const drafts = (page: Page) => page.evaluate(() => (window as any).studio.ed.drafts.flush().then(() => new Promise((done) => {
  const r = indexedDB.open('home-studio');
  r.onsuccess = () => { const q = r.result.transaction('autosave').objectStore('autosave').getAll(); q.onsuccess = () => { r.result.close(); done(q.result.map((x: any) => ({ id: x.id, tab: x.tab, archive: x.archive?.name }))); }; };
}))) as Promise<{ id: string; tab?: string; archive?: string }[]>;
const fits = (page: Page, sel: string) => page.evaluate((sel) => {
  const box = document.querySelector(sel)!.getBoundingClientRect();
  const out = [...document.querySelectorAll(`${sel} :is(button, strong, p, li, label)`)].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -0.5 || r.right > innerWidth + 0.5); });
  return box.left >= -0.5 && box.right <= innerWidth + 0.5 && document.documentElement.scrollWidth <= innerWidth && !out.length;
}, sel);

async function part(name: string, o: { files?: boolean; width?: number; locale?: string; dark?: boolean }, run: (page: Page) => Promise<void>): Promise<void> {
  if (!name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 844 }, acceptDownloads: true, ...(o.locale ? { locale: o.locale } : {}) });
  await context.addInitScript(o.files === false ? noPickers : pickers);
  if (o.dark) await context.addInitScript(() => localStorage.setItem('home-studio:theme', 'dark'));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await answerAsks(page);
  try {
    await start(page);
    await run(page);
    console.log(`  ${name}: ok`);
  } catch (e) { await shot(page, `failed-${name}`.replace(/\W+/g, '-')); throw e; } finally { await context.close(); }
}

try {
  for (const how of ['menu', 'open', 'drop'] as const) {
    await part(`asks where it will live, opened by ${how}`, {}, async (page) => {
      await openArchive(page, parcel, how);
      assert.match(await card(page).innerText(), /Opened from Lake house\.hstudio\. Choose where this house will live[\s\S]*Save as project folder…[\s\S]*Keep in this browser[\s\S]*Not now/);
      assert.doesNotMatch(await card(page).innerText(), /left out/i);
      assert.deepEqual(await source(page), { house: 'Lake house', handle: false, kept: false, archive: 'Lake house.hstudio', extra: ['house.records.yaml'], model: 1, dirty: false });
      if (how === 'menu') await shot(page, 'card');
    });
  }

  await part('says that the place on the map was left out', {}, async (page) => {
    await openArchive(page, shared);
    const said = await card(page).innerText();
    assert.match(said, /Its place on the map was left out[\s\S]*Also left out: private files/);
    assert.doesNotMatch(said, /nonsense/);
    await shot(page, 'card-left-out');
  });

  await part('Save asks, and a project folder gets everything', {}, async (page) => {
    await openArchive(page, parcel);
    await page.click('#save');
    assert.match(await asked(page).innerText(), /Choose where this house will live[\s\S]*Cancel\s+Keep in this browser\s+Save as project folder…/);
    assert.equal(await page.evaluate(() => (window as any).savedAs), undefined, 'no lone house file');
    await shot(page, 'save-asks');
    await asked(page).getByText('Save as project folder…').click();
    await page.locator('.pj-dialog').waitFor();
    assert.match(await page.locator('.pj-dialog').innerText(), /Everything that came with the house goes along/);
    await page.click('.pj-dialog .primary');
    await page.waitForFunction(() => !!(window as any).studio.ed.source.handle);
    await page.waitForSelector('.pj-dialog', { state: 'detached' });
    assert.equal(await card(page).count(), 0);
    const got = await tree(page, 'Homes'), at = 'Lake house.hstudio/';
    for (const p of ['house.yaml', 'project.yaml', 'near.context.geojson', 'assets/models/a.glb', 'private/records.yaml', 'alts/wide.yaml']) assert.ok(`${at}${p}` in got, p);
    assert.match(got[`${at}house.yaml`]!, /geo: \{lat: 58\.123456, lon: 19\.654321\}/);
    await page.click('#save');
    assert.equal(await asked(page).count(), 0, 'asked once');
    assert.deepEqual((await drafts(page)).filter((d) => d.tab !== 'opened'), [], 'no draft of a house that has a place');
  });

  await part('kept in this browser', {}, async (page) => {
    await openArchive(page, parcel);
    await card(page).getByText('Keep in this browser').click();
    await page.locator('.kept-dialog').getByRole('button', { name: 'OK' }).click();
    assert.equal(await card(page).count(), 0);
    assert.deepEqual(await source(page), { house: 'Lake house', handle: false, kept: true, archive: null, extra: ['house.records.yaml'], model: 1, dirty: false });
    await page.evaluate(() => { (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Lake house 2')); });
    await page.click('#save');
    await page.waitForFunction(() => !(window as any).studio.ed.dirty);
    await start(page);
    await page.click('#start-kept [data-kept] .recent-item');
    await ready(page);
    assert.deepEqual(await source(page), { house: 'Lake house 2', handle: false, kept: true, archive: null, extra: ['house.records.yaml'], model: 1, dirty: false });
  });

  await part('not choosing loses nothing', {}, async (page) => {
    await openArchive(page, shared);
    await card(page).getByText('Not now').click();
    assert.equal(await card(page).count(), 0);
    assert.equal((await source(page)).house, 'Lake house');
    assert.ok((await drafts(page)).some((d) => !d.tab && d.archive === 'Lake house.hstudio'), 'a draft is kept');
    // a change that is undone does not take the draft away
    await page.evaluate(() => { const { ed } = (window as any).studio; ed.edit((d: any) => d.set(['house'], 'Other')); ed.undo(); });
    assert.ok((await drafts(page)).some((d) => !d.tab), 'still a draft');
    // Save still asks
    await page.click('#save');
    await asked(page).getByText('Cancel').click();
    await page.waitForSelector('dialog.home-ask', { state: 'detached' });
    // loaded again: the same house, and the question is open again
    await page.reload();
    await ready(page);
    assert.equal((await source(page)).archive, 'Lake house.hstudio');
    assert.match(await card(page).innerText(), /Its place on the map was left out/);
    // left for the start page: under Unsaved drafts, with everything that came in the archive
    await menu(page, '#menu-start');
    await page.locator('#restore [data-act=restore]').first().waitFor();
    assert.equal(await page.locator('#restore [data-act=restore]').count(), 1);
    await page.locator('#restore [data-act=restore]').first().click();
    await ready(page);
    const back = await source(page);
    assert.deepEqual([back.house, back.archive, back.extra, back.model], ['Lake house', 'Lake house.hstudio', ['house.records.yaml'], 1]);
  });

  await part('a browser that cannot write files keeps it', { files: false, width: 390 }, async (page) => {
    const file = join(mkdtempSync(join(tmpdir(), 'hs-parcel-')), 'Lake house.hstudio');
    writeFileSync(file, new Uint8Array(parcel));
    const [choose] = await Promise.all([page.waitForEvent('filechooser'), page.click('#start-open')]);
    await choose.setFiles(file);
    await ready(page);
    assert.match(await card(page).innerText(), /Choose where this house will live[\s\S]*Keep in this browser[\s\S]*Not now/);
    assert.doesNotMatch(await card(page).innerText(), /folder/);
    assert.ok(await fits(page, '#home-offer'));
    await shot(page, 'card-390');
    await menu(page, '#menu-save');      // the only place there is: no question
    await page.locator('.kept-dialog').getByRole('button', { name: 'OK' }).click();
    assert.deepEqual([(await source(page)).kept, await card(page).count()], [true, 0]);
  });

  await part('export for someone else or for myself, and back again', {}, async (page) => {
    for (const [p, s] of Object.entries(folder)) await write(page, `Old/${p}`, s);
    const openOld = async () => {
      await page.evaluate(() => sessionStorage.setItem('pick', 'Old'));
      await menu(page, '#open-folder');
      await page.waitForFunction(() => (window as any).studio.ed.source?.label === 'Old/house.yaml');
      await ready(page);
    };
    await openOld();
    const before = await tree(page, 'Old');
    await menu(page, '#export-archive');
    await page.locator('.pj-export .primary:enabled').waitFor();
    assert.equal(await page.isChecked('#pj-for-others'), true, 'the careful choice when nothing is remembered');
    const list = await page.locator('.pj-left').innerText();
    assert.match(list, /Left out[\s\S]*its place on the map[\s\S]*the neighbouring buildings \(near\.context\.geojson\)[\s\S]*private files[\s\S]*\(house\.records\.yaml\)[\s\S]*comments/);
    assert.doesNotMatch(list, /58\.1|19\.6|Hitte/);
    await shot(page, 'export-others');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pj-export', { state: 'detached' });
    const others = await exportFor(page, 'others', () => menu(page, '#export-archive'));
    await page.waitForFunction(() => /Exported project archive\. Left out: its place on the map, the neighbouring buildings/.test(document.body.innerText));
    const given = await unpackArchive(new Uint8Array(readFileSync(await others.path())));
    for (const [p, b] of given.files) assert.doesNotMatch(p + dec.decode(b), /58\.123|19\.654|Hittep|by-hand/, p);
    assert.deepEqual(given.manifest.left_out, ['position', 'neighbours', 'private', 'comments']);

    const mine = await exportFor(page, 'me', () => menu(page, '#export-archive')), bytes = [...readFileSync(await mine.path())];
    const own = await unpackArchive(new Uint8Array(bytes));
    assert.equal(dec.decode(own.files.get('house.yaml')!), yaml);
    assert.ok(own.files.has('house.records.yaml') && own.files.has('near.context.geojson') && own.manifest.left_out === undefined);
    // remembered for this house
    await menu(page, '#export-archive');
    await page.locator('.pj-export .primary:enabled').waitFor();
    assert.equal(await page.isChecked('#pj-for-me'), true);
    assert.match(await page.locator('.pj-left').innerText(), /Nothing is left out[\s\S]*Keep it to yourself/);
    await shot(page, 'export-me');
    await page.keyboard.press('Escape');
    assert.deepEqual(await tree(page, 'Old'), before, 'the house itself is as it was');

    // for myself, opened, saved as a folder: the place on the map is still there
    await start(page);
    await openArchive(page, bytes);
    await page.evaluate(() => sessionStorage.setItem('pick', 'Homes'));
    await card(page).getByText('Save as project folder…').click();
    await page.click('.pj-dialog .primary');
    await page.waitForFunction(() => !!(window as any).studio.ed.source.handle);
    assert.deepEqual(await page.evaluate(() => (window as any).studio.ed.raw.site.geo), { lat: LAT, lon: LON });
    assert.match((await tree(page, 'Homes'))['Lake house.hstudio/house.yaml']!, /geo: \{lat: 58\.123456, lon: 19\.654321\}/);
  });

  for (const width of [390, 1280]) {
    await part(`Swedish and dark, ${width}`, { width, locale: 'sv-SE', dark: true }, async (page) => {
      await openArchive(page, shared, 'open');
      assert.match(await card(page).innerText(), /Öppnat från Lake house\.hstudio\. Välj var huset ska sparas[\s\S]*Läget på kartan utelämnades/);
      assert.ok(await fits(page, '#home-offer'));
      await shot(page, `card-sv-${width}`);
      await menu(page, '#menu-save');
      await asked(page).waitFor();
      assert.ok(await fits(page, 'dialog.home-ask'));
      await shot(page, `save-asks-sv-${width}`);
      await page.keyboard.press('Escape');
      await menu(page, '#export-archive');
      await page.locator('.pj-export .primary:enabled').waitFor();
      assert.match(await page.locator('.pj-export').innerText(), /Till någon annan[\s\S]*Till mig själv[\s\S]*Utelämnat[\s\S]*läget på kartan/);
      assert.ok(await fits(page, '.pj-export'));
      await shot(page, `export-sv-${width}`);
    });
  }
  assert.deepEqual(errors, []);
  console.log('archive-home: ok');
} finally {
  await browser.close();
  server.stop(true);
}
