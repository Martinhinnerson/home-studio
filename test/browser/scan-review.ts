// #389: a room scan opened over a house. It lies on the house's walls, the list says what is new, different and the same,
// ticks and clicks in the plan choose, Add is one step of undo, and the same scan again adds nothing. Confirmed
// measurements ask first. Broken files say why. Without a house the scan is a new house with a report. Feet, Swedish,
// dark, a phone and the keyboard. Made-up scans only. HS_SHOTS=<folder> keeps pictures.
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BIG_ROOM, HOUSE, roomPlan, WIDER } from '../fixtures/scan/made-up.ts';
import { answerAsks } from './ask.ts';
import { chromium, serveEditor } from './guard.ts';

const tmp = mkdtempSync(join(tmpdir(), 'hs-scan-')), houses = new Map<string, string>();
for (const [name, text] of [['plain', HOUSE], ['held', HOUSE.replace('{id: between,', '{id: between, confirmed: [position],')]] as const) {
  mkdirSync(join(tmp, name));
  writeFileSync(join(tmp, name, 'house.yaml'), text);
  houses.set(name, join(tmp, name));
}
const file = (name: string, text: string) => { const p = join(tmp, name); writeFileSync(p, text); return p; };
const good = file('Annas flat.json', JSON.stringify(roomPlan(BIG_ROOM, { deg: 35, ox: 3, oy: -2 }))), wider = file('wider.json', JSON.stringify(roomPlan(WIDER)));
const server = serveEditor(() => houses), errors: string[] = [], sent: string[] = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
}).catch((e) => { server.stop(true); throw e; });
try {
  const open = async (house: string, o: { width?: number; height?: number; lang?: string; units?: string; scheme?: 'light' | 'dark'; touch?: boolean } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: o.width ?? 1280, height: o.height ?? 900 }, colorScheme: o.scheme ?? 'light', hasTouch: !!o.touch });
    await ctx.addInitScript(({ lang, units }) => {
      for (const k of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete (window as any)[k];
      if (lang) localStorage.setItem('home-studio:language', lang);
      if (units) localStorage.setItem('home-studio:units', units);
    }, { lang: o.lang ?? '', units: o.units ?? '' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { const body = r.postData(); if (body && /parentIdentifier|Annas flat/.test(body)) sent.push(r.url()); });
    const ask = await answerAsks(page);
    await page.goto(`${server.url}${house ? `?example=${house}&view=plan` : ''}`);
    if (house) await page.waitForFunction(() => (window as any).studio?.ed.ready);
    else await page.waitForSelector('#start-open');
    const shot = async (name: string) => { if (process.env.HS_SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(process.env.HS_SHOTS, `${name}.png`) }); } };
    const pick = async (path: string) => {
      if (house) await page.click('#file-button');
      const [c] = await Promise.all([page.waitForEvent('filechooser'), page.click(house ? '#open' : '#start-open')]);
      await c.setFiles(path);
    };
    const drop = async (name: string, text: string, on: string) => {
      const dt = await page.evaluateHandle(({ name, text }) => { const d = new DataTransfer(); d.items.add(new File([text], name)); return d; }, { name, text });
      await page.dispatchEvent(on, 'drop', { dataTransfer: dt });
    };
    const text = () => page.evaluate(() => (window as any).studio.ed.doc.toString() as string);
    const review = () => page.innerText('.scan-review');
    return { ctx, page, ask, shot, pick, drop, text, review };
  };

  // over a house with an unsaved change: nothing is asked about it, nothing changes before Add
  const a = await open('plain');
  await a.page.evaluate(() => { (window as any).studio.ed.edit((d: any) => d.set(['house'], 'Made up too')); });
  const before = await a.text();
  await a.pick(good);
  await a.page.waitForSelector('.scan-review');
  assert.equal(a.ask.asked.length, 0);
  let said = await a.review();
  for (const s of ['3 new · 0 differ · 7 the same', 'laid on the walls', 'Window, 1.40 m × 1.20 m', 'Sofa', 'unsure', '7 already the same', 'Add 2 things']) assert.ok(said.includes(s), `${s} in: ${said}`);
  assert.equal(await a.text(), before);
  assert.equal(await a.page.evaluate(() => (window as any).studio.vp.mode), 'plan');
  await a.shot('review');
  await a.page.click('.scan-review li:has-text("Chair") input');
  await a.page.click('.scan-review li:has-text("Chair") input');
  // the plan and the list are one: a click on the sofa leaves it out, a second takes it in
  const at = (x: number, y: number) => a.page.evaluate(([x, y]) => { const { vp } = (window as any).studio, r = vp.renderer.domElement.getBoundingClientRect(), p = vp.toScreen([x, y, vp.floorZ()]); return [r.left + p[0], r.top + p[1]]; }, [x, y]) as Promise<[number, number]>;
  const sofa = a.page.locator('.scan-review li', { hasText: 'Sofa' }).locator('input');
  await a.page.mouse.click(...await at(2.5, 4.2));
  assert.equal(await sofa.isChecked(), false);
  await a.shot('left-out');
  await a.page.mouse.click(...await at(2.5, 4.2));
  assert.equal(await sofa.isChecked(), true);
  // dragged off its place and laid back
  const [x0, y0] = await at(1.8, 1.6), [x1, y1] = await at(4.8, 2.9);
  await a.page.mouse.move(x0, y0); await a.page.mouse.down(); await a.page.mouse.move((x0 + x1) / 2, y1, { steps: 4 }); await a.page.mouse.move(x1, y1, { steps: 4 }); await a.page.mouse.up();
  await a.page.waitForFunction(() => /lies where you put it/.test(document.querySelector('.scan-review')!.textContent!));
  assert.ok(!(await a.review()).includes('7 the same'));
  await a.shot('dragged');
  await a.page.click('[data-scan=turn]');
  await a.page.click('[data-scan=fit]');
  assert.ok((await a.review()).includes('3 new · 0 differ · 7 the same'));
  assert.equal(await a.text(), before);
  // one step, and undo
  await a.page.click('[data-scan=add]');
  await a.page.waitForFunction(() => !document.querySelector('.scan-review'));
  const after = await a.text();
  assert.match(after, /name: Sofa/);
  assert.match(after, /source: room scan|type: window/);
  assert.ok(!/Annas|json/.test(after), 'the file has no name in the house');
  assert.ok(after.includes('# a comment that must survive'));
  await a.page.evaluate(() => (window as any).studio.ed.undo());
  assert.equal(await a.text(), before);
  await a.page.evaluate(() => (window as any).studio.ed.redo());
  assert.equal(await a.text(), after);
  // the same scan again: only what was left out
  await a.drop('again.json', JSON.stringify(roomPlan(BIG_ROOM, { deg: -80 })), '#viewport');
  await a.page.waitForSelector('.scan-review');
  said = await a.review();
  assert.ok(said.includes('1 new · 0 differ · 9 the same'), said);
  assert.equal(await a.page.isDisabled('[data-scan=add]'), true);
  // the keyboard: an arrow moves it, Escape ends it; choices are there when it is opened again
  await a.page.locator('.scan-review li input').first().focus();
  await a.page.keyboard.press('Space');
  assert.equal(await a.page.isDisabled('[data-scan=add]'), false);
  await a.page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await a.page.keyboard.press('ArrowRight');
  await a.page.waitForFunction(() => /lies where you put it/.test(document.querySelector('.scan-review')!.textContent!));
  await a.page.keyboard.press('Escape');
  await a.page.waitForFunction(() => !document.querySelector('.scan-review'));
  assert.equal(await a.text(), after);
  await a.drop('again.json', JSON.stringify(roomPlan(BIG_ROOM, { deg: -80 })), '#viewport');
  await a.page.waitForSelector('.scan-review');
  assert.equal(await a.page.locator('.scan-review li input').first().isChecked(), true);
  await a.page.locator('.scan-review li input').first().focus();      // Escape works from a tick too
  await a.page.keyboard.press('Escape');
  await a.page.waitForFunction(() => !document.querySelector('.scan-review'));
  assert.ok(await a.page.locator('#panel h3').count(), 'the panel is back');
  // a design alternative on show ends it, and none starts over one
  await a.drop('again.json', JSON.stringify(roomPlan(BIG_ROOM)), '#viewport');
  await a.page.waitForSelector('.scan-review');
  await a.page.evaluate(() => { const { ed } = (window as any).studio; return ed.showAlternative('Other', ed.doc.toString()); });
  assert.equal(await a.page.locator('.scan-review').count(), 0);
  await a.drop('again.json', JSON.stringify(roomPlan(BIG_ROOM)), '#viewport');
  await a.page.waitForFunction(() => /You are looking at/.test(document.querySelector('#toast')?.textContent ?? ''));
  assert.equal(await a.page.locator('.scan-review').count(), 0);
  await a.page.evaluate(() => (window as any).studio.ed.leaveAlternative());
  // it goes when another tool is taken
  await a.drop('again.json', JSON.stringify(roomPlan(BIG_ROOM)), '#viewport');
  await a.page.waitForSelector('.scan-review');
  await a.page.keyboard.press('l');
  await a.page.waitForFunction(() => !document.querySelector('.scan-review'));
  await a.page.keyboard.press('Escape');
  await a.page.keyboard.press('Escape');
  // files that are no scan leave everything as it is
  for (const [name, text, why] of [['broken.json', '{"walls": [', 'damaged or is no room scan'], ['package.json', '{"name": "x"}', 'not a room scan that can be read'], ['room.usdz', 'PK', 'export the room as JSON'],
    ['<img src=x onerror=1>.json', '[]', '<img src=x onerror=1>.json: This is not a room scan']] as const) {
    await a.drop(name, text, '#viewport');
    // said in a dialog that stays until it is closed (#703)
    const told = a.page.locator('dialog[data-file-problem]');
    await told.waitFor();
    assert.ok((await told.innerText()).includes(why), await told.innerText());
    assert.equal(await a.page.locator('.scan-review, dialog[data-file-problem] img').count(), 0);
    await told.locator('[data-ask=cancel]').click();
    await a.page.waitForFunction(() => !document.querySelector('dialog[data-file-problem]'));
  }
  assert.equal(await a.text(), after);
  await a.ctx.close();

  // a wall elsewhere, confirmed where it is: shown with both, off by itself, and asked about apart
  const b = await open('held', { units: 'ft-in' });
  await b.pick(wider);
  await b.page.waitForSelector('.scan-review');
  said = await b.review();
  assert.ok(said.includes('0 new · 1 differs') && said.includes('confirmed in the house') && /\d′|\d″|ft|in\b/.test(said), said);
  assert.equal(await b.page.isDisabled('[data-scan=add]'), true);
  const held = await b.text();
  await b.page.locator('.scan-review li input').first().check();
  await b.shot('differs-feet');
  await b.page.click('[data-scan=add]');
  await b.page.waitForSelector('dialog.alt-dialog[open]');
  assert.equal(await b.page.isDisabled('[data-act=scan-ok]'), true);
  assert.match(await b.page.innerText('dialog.alt-dialog'), /\[16′ 4|\[16' 4/);
  await b.shot('confirmed');
  await b.page.click('dialog.alt-dialog [data-act=cancel]');
  assert.equal(await b.text(), held);
  await b.page.click('[data-scan=add]');
  await b.page.check('[data-act=unlock]');
  await b.page.click('[data-act=scan-ok]');
  await b.page.waitForFunction(() => !document.querySelector('.scan-review'));
  const moved = await b.page.evaluate(() => (window as any).studio.ed.raw.floors[0].walls[4]);
  assert.deepEqual([moved.from, moved.confirmed], [[5.3, 0], undefined]);
  await b.ctx.close();

  // a phone, Swedish and dark
  const c = await open('plain', { width: 390, height: 780, lang: 'sv', scheme: 'dark', touch: true });
  await c.drop('rum.json', JSON.stringify(roomPlan(BIG_ROOM)), '#viewport');
  await c.page.waitForSelector('.scan-review');
  said = await c.review();
  assert.ok(said.includes('3 nya · 0 skiljer sig · 7 stämmer') && said.includes('Lägg till 2 saker'), said);
  assert.ok(!/\{\w+\}|\b(wall|floor|room|house)s?\b/i.test(said), said);
  assert.ok(await c.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
  await c.shot('phone-sv');
  await c.page.locator('.scan-review [data-scan=add]').click();
  await c.page.waitForFunction(() => /name: Soffa/.test((window as any).studio.ed.doc.toString()));
  await c.shot('phone-added');
  await c.ctx.close();

  // no house: a new one, with what came in
  const d = await open('');
  await d.pick(good);
  await d.page.waitForSelector('dialog.import-report[open]');
  said = await d.page.innerText('dialog.import-report');
  for (const s of ['Annas flat from a room scan', 'not saved yet', '1 floor, 4 walls, 1 door, 1 window, 1 room, 2 pieces of furniture', 'turned -35°', 'usual thickness', 'unsure of 1 thing']) assert.ok(said.includes(s), `${s} in: ${said}`);
  await d.shot('new-house-report');
  await d.page.keyboard.press('Escape');
  await d.page.waitForFunction(() => (window as any).studio.ed.ready);
  assert.equal(await d.page.evaluate(() => (window as any).studio.ed.dirty), true);
  await d.shot('new-house');
  // the same scan over it adds nothing; as a new house instead asks about the unsaved one
  await d.drop('x.json', JSON.stringify(roomPlan(BIG_ROOM, { deg: 90 })), '#viewport');
  await d.page.waitForSelector('.scan-review');
  assert.ok((await d.review()).startsWith('Room scan') && (await d.review()).includes('0 new · 0 differ'), await d.review());
  d.ask.answer = false;
  await d.page.click('[data-scan=as-house]');
  await d.ask.until(1);
  assert.equal(await d.page.locator('dialog.import-report').count(), 0);
  assert.equal(await d.page.locator('.scan-review').count(), 1);
  await d.ctx.close();

  assert.deepEqual(sent, [], 'the scan is sent nowhere');
  assert.deepEqual(errors, []);
  console.log('scan-review: ok');
} finally {
  await browser.close();
  server.stop(true);
}
