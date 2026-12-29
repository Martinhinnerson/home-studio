// #424: File > Earlier versions… in an opened folder and on an example house of the dev server. Save a version and the
// one a save keeps by itself, the list, a look at one, restore as a copy with the house file untouched, the same
// history/ layout as the CLI both ways, a history folder that cannot be written, and houses that have no versions.
// Folders are real handles from the browser's private file system. Only temporary houses.
// bun test/browser/versions.ts (installed Chrome or CHROME_PATH). Screenshots go to KEEP_PNG when set.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createSnapshot, diffSnapshot, listSnapshots, restoreSnapshot } from '../../src/io/snapshots.ts';
import { answerAsks } from './ask.ts';
import { chromium, deadline, serveEditor, type Page } from './guard.ts';

deadline(240000);
const house = (name: string) => `# a comment that must survive
house: ${name}
site: {ground: false}
floors:
  - id: main
    name: Ground floor
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [6, 0]}
      - {id: w2, from: [6, 0], to: [6, 4]}
      - {id: w3, from: [6, 4], to: [0, 4]}
      - {id: w4, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]], floor: wood_floor}
    furniture:
      - {id: table, type: box, name: Table, at: [3, 2], size: [1, 0.6, 0.8], model: models/table.glb}
`;
const glb = readFileSync(join(import.meta.dir, '../../library/kenney/sideTableDrawers.glb'));
const shots = process.env.KEEP_PNG;
if (shots) mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

const temp = mkdtempSync(join(tmpdir(), 'hs-versions-'));
const put = (path: string, data: string | Uint8Array) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); };
// a house the CLI has kept a version of, and an example house for the server
const cli = join(temp, 'cli');
put(join(cli, 'house.yaml'), house('Cabin').replace('to: [6, 0]', 'to: [5, 0]'));
put(join(cli, 'models/table.glb'), glb);
const made = createSnapshot(join(cli, 'house.yaml'), { name: 'Made by the CLI', now: new Date('2026-01-02T10:00:00Z') });
put(join(cli, 'house.yaml'), house('Cabin'));
const example = join(temp, 'example');
put(join(example, 'house.yaml'), house('Example'));
put(join(example, 'models/table.glb'), glb);

const server = serveEditor(() => new Map([['shed', example]]), 0, true);
const errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch(e => { server.stop(true); throw e; });

const pickers = () => {
  const w = window as any;
  const root = () => navigator.storage.getDirectory();
  w.showDirectoryPicker = async () => (await root()).getDirectoryHandle(sessionStorage.getItem('pick')!, { create: true });
  w.showOpenFilePicker = async () => [await (await (await root()).getDirectoryHandle(sessionStorage.getItem('pick')!)).getFileHandle('house.yaml')];
  const p = (w.FileSystemHandle ?? {}).prototype;
  if (p) { p.queryPermission = async () => 'granted'; p.requestPermission = async () => 'granted'; }
};
const write = (page: Page, path: string, bytes: Uint8Array) => page.evaluate(async ([path, data]) => {
  const parts = (path as string).split('/');
  let dir = await navigator.storage.getDirectory();
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const out = await (await dir.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
  await out.write(Uint8Array.from(atob(data as string), (c) => c.charCodeAt(0)));
  await out.close();
}, [path, Buffer.from(bytes).toString('base64')] as const);
/** Every file under an OPFS folder, as base64. */
const tree = (page: Page, at: string) => page.evaluate(async (at) => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, prefix: string) => {
    for await (const [n, h] of dir.entries()) {
      if (h.kind !== 'file') { await walk(h, prefix + n + '/'); continue; }
      out[prefix + n] = btoa(String.fromCharCode(...new Uint8Array(await (await h.getFile()).arrayBuffer())));
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(at), '');
  return out;
}, at);
const upload = async (page: Page, from: string, to: string) => {
  for (const name of readdirSync(from, { recursive: true }) as string[]) if (statSync(join(from, name)).isFile()) await write(page, `${to}/${name}`, readFileSync(join(from, name)));
};
/** An OPFS folder as real files, for the CLI. */
const download = async (page: Page, at: string) => {
  const to = mkdtempSync(join(temp, 'out-'));
  for (const [name, data] of Object.entries(await tree(page, at))) put(join(to, name), Buffer.from(data, 'base64'));
  return to;
};
const ready = (page: Page) => page.waitForFunction(() => (window as any).studio?.ed.ready && !(window as any).studio.ed.error);
const ed = <T>(page: Page, f: (ed: any) => T) => page.evaluate(`(${f})((window).studio.ed)`) as Promise<Awaited<T>>;
const menu = async (page: Page, item: string) => { await page.click('#file-button'); await page.click(item); };
const openFolder = async (page: Page, name: string, label: string) => {
  await page.evaluate((n) => sessionStorage.setItem('pick', n), name);
  await menu(page, '#open-folder');
  await page.waitForFunction((l) => (window as any).studio.ed.source?.label === l, label);
  await ready(page);
};
const rename = (page: Page, name: string) => page.evaluate((name) => { (window as any).studio.ed.edit((d: any) => d.set(['house'], name)); }, name);
const save = async (page: Page) => {
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
};
const history = async (page: Page) => {
  if (await page.isVisible('#undo-list-button')) await page.click('#undo-list-button');
  else { await page.click('#file-button'); await page.click('#menu-history'); }       // a phone's bar has no room for it (#757)
  await page.waitForFunction(() => !/^(Reading…|)$/.test(document.querySelector('.hl-versions .hl-note')!.textContent!)); };      // #757
/** Until the folder's History has this many: they are written after the save. */
const kept = (page: Page, at: string, n: number) => page.waitForFunction(async ([at, n]) => {
  try {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(at as string);
    return JSON.parse(await (await (await (await dir.getDirectoryHandle('house.history')).getFileHandle('index.json')).getFile()).text()).snapshots.length === n;
  } catch { return false; }
}, [at, n] as const);
const versions = async (page: Page) => { await history(page); await page.click('#menu-versions'); await page.waitForSelector('.versions-dialog .ver-body > *'); };
const rows = (page: Page) => page.$$eval('.ver-list button strong', (l) => l.map((x) => x.textContent));
const rowCount = (page: Page, n: number) => page.waitForFunction((n) => document.querySelectorAll('.ver-list button').length === n, n);
const close = async (page: Page) => { await page.click('.versions-dialog header button'); await page.waitForSelector('.versions-dialog', { state: 'detached' }); };
const why = async (page: Page, re: RegExp) => {
  // History says so itself and offers nothing; from Search the dialog says the same
  await history(page);
  assert.match((await page.textContent('.hl-versions .hl-note'))!, re);
  assert.equal(await page.isVisible('#menu-versions'), false);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.getElementById('menu-versions')!.click());
  await page.waitForSelector('.versions-dialog .ver-body > *');
  assert.match((await page.textContent('.ver-why'))!, re);
  assert.equal(await page.$('.ver-save'), null);
  await close(page);
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(pickers);
  const page = await ctx.newPage();
  const ask = await answerAsks(page);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url.href);
  await page.waitForFunction(() => !!(window as any).studio);
  await upload(page, cli, 'cabin');

  // a version the CLI made is listed, shown and compared
  await openFolder(page, 'cabin', 'cabin/house.yaml');
  await versions(page);
  await rowCount(page, 1);
  assert.deepEqual(await rows(page), ['Made by the CLI']);
  await page.waitForSelector('.ver-picture img');
  await page.waitForFunction(() => /Since then: 1 thing changed/.test(document.querySelector('.ver-since')!.textContent!));
  assert.match((await page.textContent('.ver-look'))!, /Changed since this version\s*1 wall · Ground floor/);

  // "Save a version" with a name, with unsaved work in it
  await close(page);
  await rename(page, 'Cabin two');
  await versions(page);
  assert.equal(await page.isEnabled('.ver-save button'), false);
  await page.fill('.ver-save input', 'Before the sauna');
  await page.click('.ver-save button');
  await rowCount(page, 2);
  assert.deepEqual(await rows(page), ['Before the sauna', 'Made by the CLI']);
  await page.waitForFunction(() => /Same as the open house/.test(document.querySelector('.ver-since')!.textContent!));
  await close(page);
  assert.equal((await tree(page, 'cabin'))['house.yaml'], Buffer.from(house('Cabin')).toString('base64'), 'keeping a version does not save the house');

  // saving keeps the text it replaced, and each time what was saved (#896)
  await save(page);
  await page.waitForFunction(async () => {
    try {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('cabin');
      const file = await (await (await dir.getDirectoryHandle('house.history')).getFileHandle('index.json')).getFile();
      return (await file.text()).includes('"saved"');
    } catch (e) {
      // the editor has not made the history yet, or wrote the file while it was read: look again
      if (['NotReadableError', 'NotFoundError'].includes((e as Error).name)) return false;
      throw e;
    }
  });
  await rename(page, 'Cabin three');
  await save(page);
  await kept(page, 'cabin', 5);
  await versions(page);
  await rowCount(page, 5);
  assert.deepEqual(await rows(page), ['Saved by you', 'Saved by you', 'Before saving', 'Before the sauna', 'Made by the CLI']);
  await page.waitForSelector('.ver-picture img');
  await shot(page, 'desktop');

  // the CLI reads what the editor wrote
  const back = join(await download(page, 'cabin'), 'house.yaml');
  const listed = listSnapshots(back);
  assert.deepEqual(listed.map((s) => s.reason), ['saved', 'saved', 'before-save', 'manual', 'manual']);
  assert.equal(diffSnapshot(back, 'Before the sauna').diff.changed, 1);
  assert.equal(listed[3]!.assets, 1);
  const restored = restoreSnapshot(back, listed[2]!.id, { to: join(temp, 'restored.hstudio') });
  assert.match(readFileSync(join(restored.folder, 'house.yaml'), 'utf8'), /house: Cabin\n/);

  // restore as a copy: asks about unsaved work, opens unsaved with the version's text and files, writes nothing
  await close(page);
  await rename(page, 'Cabin four');
  const before = await tree(page, 'cabin');
  await versions(page);
  await page.click('.ver-list button:has-text("Made by the CLI")');
  await page.waitForFunction(() => document.querySelector('.ver-look h3')?.textContent === 'Made by the CLI' && !!document.querySelector('.ver-acts button.on'));
  ask.answer = false;
  await page.click('.ver-acts button.on');
  await ask.until(1);
  assert.match(ask.last(), /Discard/);
  assert.equal(await ed(page, (e) => e.raw.house), 'Cabin four', 'saying no keeps the open house');
  ask.answer = true;
  await page.click('.ver-acts button.on');
  await page.waitForSelector('.versions-dialog', { state: 'detached' });
  await ready(page);
  const copy = await ed(page, (e) => ({ label: e.source.label, name: e.source.name, handle: !!e.source.handle, dir: !!e.source.dir, dirty: e.dirty, text: e.doc.toString() }));
  assert.match(copy.label, /^cabin \(restored \d{4}-\d\d-\d\d\)$/);
  assert.equal(copy.name, copy.label + '.yaml');
  assert.deepEqual([copy.handle, copy.dir, copy.dirty], [false, false, true]);
  assert.match(copy.text, /to: \[5, 0\]/);
  assert.equal(await page.evaluate(async () => (await (window as any).studio.ed.source.readFile('models/table.glb')).length), glb.length);
  assert.deepEqual(await tree(page, 'cabin'), before, 'the house, its history and files are byte-identical');
  await why(page, /not in one yet/);

  // a history folder that cannot be written: the save works, and the dialog says why nothing was kept
  await write(page, 'broken/house.yaml', Buffer.from(house('Broken')));
  await write(page, 'broken/models/table.glb', glb);
  await write(page, 'broken/house.history', Buffer.from('in the way'));
  await openFolder(page, 'broken', 'broken/house.yaml');
  await rename(page, 'Broken two');
  await save(page);
  assert.match(Buffer.from((await tree(page, 'broken'))['house.yaml']!, 'base64').toString(), /house: Broken two/);
  await page.waitForFunction(() => /Saved/.test(document.querySelector('#toast')!.textContent!));
  await versions(page);
  await page.waitForSelector('.versions-dialog [role=alert]:not(:empty)');
  await page.fill('.ver-save input', 'x');
  await page.click('.ver-save button');
  await page.waitForFunction(() => /Could not save the version/.test(document.querySelector('.versions-dialog > [role=alert]')!.textContent!));
  await close(page);

  // a project folder keeps them in history/
  await write(page, 'Proj.hstudio/project.yaml', Buffer.from('format: home-studio-project\nversion: 1\nid: abc\nname: Proj\n'));
  await write(page, 'Proj.hstudio/house.yaml', Buffer.from(house('Proj')));
  await write(page, 'Proj.hstudio/models/table.glb', glb);
  await write(page, 'Proj.hstudio/alts/a.yaml', Buffer.from('name: a\n'));
  await openFolder(page, 'Proj.hstudio', 'Proj');
  await versions(page);
  await page.fill('.ver-save input', 'First');
  await page.click('.ver-save button');
  await rowCount(page, 1);
  assert.ok((await tree(page, 'Proj.hstudio'))['history/index.json']);
  await page.click('.ver-acts button.on');
  await page.waitForSelector('.versions-dialog', { state: 'detached' });
  assert.match(await ed(page, (e) => e.source.label), /^Proj \(restored /);
  assert.deepEqual(await ed(page, async (e) => (await e.source.list()).filter((p: string) => p.startsWith('alts/'))), ['alts/a.yaml']);

  // one file on its own: this browser keeps them, says so, and has them after a reload
  await page.evaluate(() => sessionStorage.setItem('pick', 'cabin'));
  await menu(page, '#open');
  await page.waitForFunction(() => (window as any).studio.ed.source?.label === 'house.yaml');
  await versions(page);
  assert.match((await page.textContent('.ver-note'))!, /no folder, so its versions are only in this browser/);
  await close(page);
  await rename(page, 'Alone');
  await save(page);
  await write(page, 'cabin/house.yaml', Buffer.from(house('Script')));
  await page.reload();
  await page.waitForFunction(() => !!(window as any).studio);
  await menu(page, '#open');
  await page.waitForFunction(() => (window as any).studio.ed.raw?.house === 'Script');
  await versions(page);
  await page.waitForFunction(() => document.querySelector('.ver-list button strong')?.textContent === 'Saved by you');
  await page.waitForSelector('.ver-picture img');
  await shot(page, 'single-file');
  await page.click('.ver-acts button.on');
  await page.waitForSelector('.versions-dialog', { state: 'detached' });
  assert.equal(await ed(page, (e) => e.raw.house), 'Alone');

  // an example house: the dev server keeps them beside it, at a phone's width
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(new URL('?example=shed&view=plan', server.url).href);
  await ready(page);
  await versions(page);
  await page.waitForFunction(() => /No versions yet/.test(document.querySelector('.ver-list')!.textContent!));
  await page.fill('.ver-save input', 'Phone version');
  await page.click('.ver-save button');
  await rowCount(page, 1);
  await page.waitForSelector('.ver-picture img');
  assert.equal(listSnapshots(join(example, 'house.yaml'))[0]!.name, 'Phone version');
  await shot(page, 'phone');
  await page.$eval('.ver-body', (e) => { e.scrollTop = e.scrollHeight; });
  await shot(page, 'phone-look');
  assert.ok(await page.$eval('.versions-dialog', (d) => d.getBoundingClientRect().right <= innerWidth && d.scrollWidth <= d.clientWidth), 'fits the phone');
  await page.click('.ver-acts button.on');
  await page.waitForSelector('.versions-dialog', { state: 'detached' });
  assert.match(await ed(page, (e) => e.source.label), /^shed \(restored /);
  assert.equal(readFileSync(join(example, 'house.yaml'), 'utf8'), house('Example'));

  assert.deepEqual(errors, []);
  console.log('versions: ok');
} finally {
  await browser.close();
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
