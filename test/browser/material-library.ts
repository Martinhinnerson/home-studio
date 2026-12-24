// #449: the Materials tab as a library: search, stars kept in the file over a reload, "Used in this house", where a
// material is used (a place selects it), Replace with a preview that equals the result, and painting as before.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, track } from './guard.ts';

const HOUSE = `house: Two rooms
site: {ground: false}
materials:
  sage: {name: Sage, color: "#8fae9c", paint: {vendor: beckers, code: "G 12"}}
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, finish: {n: sage}}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {from: [4, 0], to: [4, 4], material: sage}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 4]], floor: floor_tiles}
      - {key: living, name: Living, rects: [[4, 0, 8, 4]], floor: wood_floor}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [2, 2], size: [1, 0.6, 0.8], material: sage}
`;
const dir = mkdtempSync(join(tmpdir(), 'hs-matlib-'));
writeFileSync(join(dir, 'house.yaml'), HOUSE);
track(() => rmSync(dir, { recursive: true, force: true }));
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const server = serveEditor(() => new Map([['two', dir]]));
const errors: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch(e => { server.stop(true); throw e; });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  const settle = () => page.waitForFunction(() => (window as any).studio?.ed.ready);
  const open = async () => {
    await page.goto(server.url + '?example=two&view=plan');
    await settle();
    await page.click('#panel-tabs [data-tab=materials]');
  };
  const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
  const raw = () => page.evaluate(() => (window as any).studio.ed.raw);
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name) }); };
  const cards = () => page.locator('.materials .card').evaluateAll(c => c.map(x => (x as HTMLElement).dataset.material));
  const search = (q: string) => page.fill('.materials input[type=search]', q);
  await open();

  // search by name, kind, paint code and near colour
  await search('beckers G 12');
  assert.deepEqual(await cards(), ['sage']);
  await search('tile');
  assert((await cards()).includes('floor_tiles'));
  await search('#8fae9d');
  assert.equal((await cards())[0], 'sage', 'nearest colour first');
  await search('');

  // a star: listed first, in the house file, kept after save and reload
  await page.click('[data-star=herringbone]');
  await settle();
  assert.deepEqual((await raw()).material_favourites, ['herringbone']);
  assert.equal((await cards())[0], 'herringbone');
  assert.equal((await cards()).filter(c => c === 'herringbone').length, 1, 'listed once');
  await shot('01-library-desktop.png');
  // Save through a stand-in file picker; what it wrote becomes the file the server gives back
  await page.evaluate(() => {
    const w = window as any;
    const handle: any = { name: 'house.yaml', kind: 'file', isSameEntry: async (h: unknown) => h === handle, getFile: async () => new Blob([w.written]),
      createWritable: async () => ({ write: async (s: string) => { w.written = s; }, close: async () => {} }) };
    w.showSaveFilePicker = async () => handle;
  });
  await page.click('#save');
  await page.waitForFunction(() => !(window as any).studio.ed.dirty);
  writeFileSync(join(dir, 'house.yaml'), await page.evaluate(() => (window as any).written as string));
  await open();
  assert.equal(await page.getAttribute('[data-star=herringbone]', 'aria-pressed'), 'true');
  assert.equal((await cards())[0], 'herringbone');

  // only what this house uses
  await page.click('.materials [data-filter=used]');
  assert.deepEqual((await cards()).sort(), ['floor_tiles', 'sage', 'wall', 'wood_floor']);
  await shot('02-used-desktop.png');

  // where it is used; a place selects it and the page stays
  await page.click('[data-where=sage]');
  const rows = () => page.locator('.material-uses .places li').evaluateAll(l => l.map(x => (x as HTMLElement).dataset.path));
  assert.deepEqual((await rows()).sort(), ['floors.0.furniture.0.material', 'floors.0.walls.0.finish.n', 'floors.0.walls.4.material']);
  assert.match(await page.locator('.material-uses .count').innerText(), /Used in 3 places/);
  await page.click('.material-uses li[data-path="floors.0.walls.0.finish.n"] button');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.src), 'g.walls[0]');
  assert.equal(await page.locator('.material-uses').count(), 1, 'still on the where-used page');
  await page.click('.material-uses li[data-path="floors.0.furniture.0.material"] button');
  assert.equal(await page.evaluate(() => (window as any).studio.ed.selection?.uid), 'cabinet');
  await shot('03-uses-desktop.png');

  // Replace: the preview, Cancel changes nothing
  const before = await text();
  const openReplace = async () => {
    await page.click('.material-uses button.replace');
    await page.fill('#replace-with', 'brick');
    await page.press('#replace-with', 'Enter');
    await page.waitForSelector('#replace-material .replace-preview li');
  };
  const preview = () => page.locator('#replace-material .replace-preview .places').first().locator('li').evaluateAll(l => l.map(x => (x as HTMLElement).dataset.path!));
  await openReplace();
  const planned = await preview();
  assert.deepEqual([...planned].sort(), ['floors.0.walls.0.finish.n', 'floors.0.walls.4.material']);
  assert.match(await page.locator('#replace-material .replace-preview').innerText(), /2 places change[\s\S]*1 place stays as it is[\s\S]*Cabinet/);
  await shot('04-replace-desktop.png');
  await page.click('#replace-material button:has-text("Cancel")');
  assert.equal(await text(), before, 'cancel writes nothing');

  // one room: the shared wall keeps what the other room sees and gets a finish of its own
  await openReplace();
  await page.selectOption('#replace-material select', { label: 'Room: Kitchen' });
  assert.match(await page.locator('#replace-material .replace-preview').innerText(), /1 place changes[\s\S]*stays? as[\s\S]*Kitchen, Living[\s\S]*also faces Living, outside the chosen part/);
  await page.click('#replace-material button:has-text("Cancel")');

  // the whole house: the result is the preview, in one undo step
  await openReplace();
  await page.click('#replace-material [type=submit]');
  await settle();
  const after = (await raw()).floors[0];
  assert.deepEqual([after.walls[0].finish.n, after.walls[4].material, after.furniture[0].material], ['brick', 'brick', 'sage']);
  assert.deepEqual(await rows(), ['floors.0.furniture.0.material']);
  await page.click('#undo');
  await settle();
  assert.equal(await text(), before, 'one undo restores everything');
  assert.equal((await rows()).length, 3);

  // painting works as before, from the list
  await page.click('.material-uses button.back');
  await page.click('.materials [data-filter=used]');
  await search('herring');
  await page.click('[data-material=herringbone]');
  assert.deepEqual(await page.evaluate(() => [(window as any).studio.tools.paint.material, (window as any).studio.tools.paint.name]), ['herringbone', 'paint']);
  assert.equal(await page.getAttribute('[data-material=herringbone]', 'aria-pressed'), 'true');
  await page.click('#frame');                 // choosing a place zoomed in on it
  await page.waitForTimeout(400);
  const at = await page.evaluate(() => {
    const { vp } = (window as any).studio;
    const rect = vp.el.getBoundingClientRect();
    const [x, y] = vp.toScreen([6, 2, vp.floorZ()]);
    return { x: x + rect.left, y: y + rect.top };
  });
  await page.mouse.click(at.x, at.y);
  await settle();
  assert.equal((await raw()).floors[0].rooms[1].floor, 'herringbone');

  // phone width
  await page.setViewportSize({ width: 390, height: 844 });
  await search('');
  await shot('05-library-phone.png');
  await page.locator('[data-where=sage]').scrollIntoViewIfNeeded();
  await page.click('[data-where=sage]');
  await shot('06-uses-phone.png');
  await openReplace();
  await shot('07-replace-phone.png');
  const box = await page.locator('#replace-material').boundingBox();
  assert(box && box.x >= 0 && box.x + box.width <= 391, 'the dialog fits a phone');
  assert.deepEqual(errors, []);
  console.log('material library: ok');
} finally {
  await browser.close();
  server.stop(true);
}
