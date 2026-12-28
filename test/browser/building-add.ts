// #602: add a building on the Site level. A box by drag and by two clicks, a template and another house file by one
// click: each stands on the ground, is one undo step and is chosen afterwards. Then Swedish on a phone.
// Run with bun test/browser/building-add.ts. Screenshots: BUILDING_ADD_SHOTS (default a temporary folder).
import { strict as assert } from 'node:assert';
import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, serveEditor, type Page } from './guard.ts';

const dir = mkdtempSync(join(tmpdir(), 'building-add-')), shots = process.env.BUILDING_ADD_SHOTS ?? dir;
mkdirSync(shots, { recursive: true });
cpSync(join(import.meta.dir, '../fixtures/building/cottage.yaml'), join(dir, 'house.yaml'));
const server = serveEditor(() => new Map([['plot', dir]])), errors: string[] = [];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }).catch((e) => { server.stop(true); throw e; });
const OTHER = `house: Lake house\nsite: {plot: [-20, -20, 20, 20]}\nfloors:\n  - id: ground\n    z: 0\n    walls: [[0, 0, 6, 0], [6, 0, 6, 4], [6, 4, 0, 4], [0, 4, 0, 0]]\n    rooms: [{key: hall, name: Hall, rects: [[0.1, 0.1, 5.9, 3.9]]}]\n    lamps: [{entity: light.lake, at: [3, 2]}]\n`;

const text = (p: Page) => p.evaluate(() => (window as any).studio.ed.doc.toString() as string);
const floors = (p: Page) => p.evaluate(() => (window as any).studio.ed.raw.floors as any[]);
const steps = (p: Page) => p.evaluate(() => (window as any).studio.ed.history.changes.length as number);
const picked = (p: Page, name: string) => p.waitForFunction((n) => document.querySelector<HTMLElement>('.site-building-bar:not([hidden])')?.dataset.name === n, name);
const at = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => {
  const { vp } = (window as any).studio, r = vp.el.getBoundingClientRect(), s = vp.toScreen([x, y, vp.floorZ()]);
  return [r.left + s[0], r.top + s[1]] as [number, number];
}, [x, y]);
const site = async (p: Page) => {
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(server.url + '?example=plot&view=plan');
  await p.waitForFunction(() => (window as any).studio?.ed.ready);
  await p.locator('#floors [data-site]').first().evaluate((e: HTMLElement) => e.click());
  await p.waitForFunction(() => (window as any).studio.vp.site);
  await p.keyboard.press('f');
  await p.waitForFunction(() => {
    const w = window as any, s = String(w.studio.vp.toScreen([0, 0, 0]).map(Math.round));
    w.__n = w.__at === s ? (w.__n ?? 0) + 1 : 0; w.__at = s;
    return w.__n > 8;
  }, null, { polling: 'raf' });
};
const tool = (p: Page) => p.locator('#tools [data-tool=building]').evaluate((e: HTMLElement) => e.click());

try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await site(page);
  const before = await text(page);

  // a box by drag: its outer size, the height asked for, chosen afterwards, one step back
  await tool(page);
  await page.fill('#building-height', '2.7');
  await page.fill('#building-name', 'Garage');
  await page.mouse.move(...await at(page, -20, -10));
  await page.mouse.down();
  await page.mouse.move(...await at(page, -16, -8), { steps: 3 });
  await page.mouse.move(...await at(page, -14, -5), { steps: 3 });
  await page.screenshot({ path: join(shots, 'draw.png') });
  await page.mouse.up();
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.some((f: any) => f.building === 'Garage'));
  const garage = (await floors(page)).find((f) => f.building === 'Garage');
  assert.deepEqual([garage.height, garage.walls.length], [2.7, 4]);
  await picked(page, 'Garage');
  assert.equal(await steps(page), 1);
  await page.click('#undo');
  assert.equal(await text(page), before, 'one undo takes it away');

  // two clicks; Escape after the first gives it up
  await tool(page);
  await page.mouse.click(...await at(page, -20, 10));
  await page.keyboard.press('Escape');
  assert.equal(await text(page), before);
  await tool(page);
  await page.mouse.click(...await at(page, -20, 10));
  await page.mouse.move(...await at(page, -17, 12));
  await page.mouse.click(...await at(page, -15, 14));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.some((f: any) => f.building === 'Building'));
  await page.click('#undo');
  // too small is said and changes nothing
  await tool(page);
  await page.mouse.click(...await at(page, -20, 10));
  await page.mouse.move(...await at(page, -19.8, 10.3));
  await page.mouse.click(...await at(page, -19.5, 10.5));
  assert.equal(await text(page), before);

  // a template: the outline follows, a click puts it there with its roof, on the ground, under a name of its own
  await tool(page);
  await page.click('#building-from [data-value=template]');
  await page.selectOption('#building-template', 'cottage');
  await page.fill('#building-width', '8');
  await page.keyboard.press('Tab');
  await page.fill('#building-rot', '20');
  await page.mouse.move(...await at(page, -16, 10));
  await page.waitForFunction(() => /8\.\d\d/.test([...document.querySelectorAll('#viewport *')].map((e) => (e.childElementCount ? '' : e.textContent ?? '')).join('|')));
  await page.screenshot({ path: join(shots, 'template.png') });
  await page.mouse.click(...await at(page, -16, 10));
  await page.waitForFunction(() => (window as any).studio.ed.raw.floors.some((f: any) => f.building === 'Cottage 2'));
  await picked(page, 'Cottage 2');
  const made = await page.evaluate(() => { const { ed } = (window as any).studio; return { entry: ed.raw.buildings.find((b: any) => b.name === 'Cottage 2'), roofs: JSON.stringify(ed.raw).match(/"floor":"[^"]+"/g)?.length ?? 0 }; });
  assert.equal(made.entry.rot, 20);
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  await page.screenshot({ path: join(shots, 'placed.png') });

  // another house file, twice: no clash, and its links to Home Assistant stay behind
  for (const [x, y, name] of [[-20, -10, 'Lake house'], [-8, -12, 'Lake house 2']] as const) {
    await tool(page);
    await page.click('#building-from [data-value=file]');
    await page.setInputFiles('#building-file', { name: 'lake.yaml', mimeType: 'text/yaml', buffer: Buffer.from(OTHER) });
    await page.waitForSelector('.building-source');
    await page.mouse.move(...await at(page, x, y));
    await page.mouse.click(...await at(page, x, y));
    await page.waitForFunction((n) => (window as any).studio.ed.raw.floors.some((f: any) => f.building === n), name);
  }
  await page.waitForFunction(() => (window as any).studio.ed.ready);
  assert.equal(await page.evaluate(() => (window as any).studio.ed.error), null);
  assert.ok(!(await text(page)).includes('light.lake'));
  assert.ok((await text(page)).startsWith(before.split('\n')[0]!), 'the first comment is kept');
  assert.equal(await page.locator('#tool-options').innerText(), '', 'the bar of the Select tool, also when a file was read late');
  assert.equal(await page.locator('.room-list button[data-building]').count(), 4, 'the list has them all at once');
  await page.screenshot({ path: join(shots, 'files.png') });

  // a file that is no house is said
  await tool(page);
  await page.click('#building-from [data-value=file]');
  const now = await text(page);
  await page.setInputFiles('#building-file', { name: 'x.yaml', mimeType: 'text/yaml', buffer: Buffer.from('house: Empty\nfloors: [{id: a, z: 0}]\n') });
  await page.waitForFunction(() => /no walls to place/.test(document.querySelector('#viewport')!.textContent!));
  assert.equal(await text(page), now);

  // #861: a shed is one room with a door, one step; a placed hedge is made a drawn one with a button, one step
  const plain = await text(page);
  await tool(page);
  await page.click('#building-from [data-value=shed]');
  await page.mouse.click(...await at(page, -8, 12));
  await page.waitForFunction(() => (window as any).studio.ed.house.floors.some((f: any) => f.building === 'Shed'));
  const shed = await page.evaluate(() => { const f = (window as any).studio.ed.house.floors.find((x: any) => x.building === 'Shed'); return [f.rooms.length, f.doors.length]; });
  assert.deepEqual(shed, [1, 1]);
  await page.click('#undo');
  assert.equal(await text(page), plain);
  await page.evaluate(() => (window as any).studio.ed.edit((d: any) => d.set(['site', 'outdoor'], [{ type: 'hedge', id: 'screen', at: [-8, 14], size: [4, 0.6, 1.2] }])));
  const placedHedge = await text(page);
  await page.evaluate(() => { const { ed } = (window as any).studio; ed.select(ed.selectionFrom({ uid: 'screen' })); });
  await page.click('#properties [data-act=make-drawn]');
  await page.waitForFunction(() => (window as any).studio.ed.house.site.features?.some((f: any) => f.uid === 'screen'));
  await page.screenshot({ path: join(shots, 'drawn-hedge.png') });
  await page.click('#undo');
  assert.equal(await text(page), placedHedge);

  const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await phone.addInitScript(() => { try { localStorage.setItem('home-studio:language', 'sv'); } catch { /* none */ } });
  await site(phone);
  await tool(phone);
  await phone.locator('#building-from [data-value=template]').tap();
  await phone.waitForFunction(() => /Mall/.test(document.querySelector('#context-bar')!.textContent!));
  await phone.screenshot({ path: join(shots, 'phone-sv.png') });
  // placed in Swedish, the template's names are Swedish (#710); undo and redo give the same text back
  await phone.selectOption('#building-template', 'small-cottage');
  const was = await text(phone);
  await phone.touchscreen.tap(...await at(phone, -12, 9));
  await phone.waitForFunction(() => (window as any).studio.ed.raw.floors.some((f: any) => f.building === 'Liten stuga'));
  const little = (await floors(phone)).find((f) => f.building === 'Liten stuga');
  assert.deepEqual(little.rooms.map((r: any) => r.name), ['Stugrum', 'Badrum']);
  const placed = await text(phone);
  await phone.click('#undo');
  assert.equal(await text(phone), was);
  await phone.click('#redo');
  assert.equal(await text(phone), placed);
  await phone.screenshot({ path: join(shots, 'phone-sv-placed.png') });
  assert.deepEqual(errors, []);
  console.log('building-add ok');
} finally {
  await browser.close();
  server.stop(true);
}
